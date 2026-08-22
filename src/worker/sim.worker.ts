/// <reference lib="webworker" />
import { SimulationEngine, type EngineConfig } from '../core/sim/engine';
import { CREATURE_DEFAULTS } from '../core/sim/environment';
import { float32ToFloat16 } from '../core/data/float16';
import type { ToWorker, FromWorker, SeriesPoint, RunSummary, NeuronDetail } from './protocol';

/**
 * The simulation runs entirely here. The UI thread never touches engine state:
 * it receives immutable snapshots and sends commands. Swapping this worker for
 * a remote simulator (NEST/Brian/GPU service) only requires honouring this
 * message protocol.
 */

let engine: SimulationEngine | null = null;
let running = false;
let speed = 1;            // simulated seconds per real second
let cancelExperiment = false;
let lastTick = 0;
let stepsThisSecond = 0;
let stepsPerSec = 0;
let secondMark = 0;
let loopHandle: number | null = null;
const startedAt = Date.now();

const post = (m: FromWorker, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(m, transfer ?? []);

function sample(e: SimulationEngine, t: Telemetryish): SeriesPoint {
  return {
    t: e.simTimeSec,
    fitness: t.fitness,
    energy: e.body.energy,
    spikeRate: t.spikeRateHz,
    reward: t.rewardEMA,
    weightDelta: t.weightDeltaTotal,
    activeFraction: t.activeFraction,
    food: e.body.foodEaten,
    productivity: t.productivity,
    starvation: t.starvation,
    erraticness: t.erraticness,
    explorationCoverage: t.explorationCoverage,
  };
}
type Telemetryish = ReturnType<SimulationEngine['snapshot']>['telemetry'];

const SNAPSHOT_INTERVAL_MS = 50;
let lastSnapshot = 0;
let lastSeriesTime = -1;

function loop() {
  loopHandle = null;
  if (!engine) return;
  const now = performance.now();
  const dtReal = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;

  if (running) {
    const budget = dtReal * speed;
    const stepSec = engine.cfg.dtMs / 1000;
    let steps = Math.floor(budget / stepSec);
    // hard cap so a slow machine degrades in speed, not in responsiveness
    steps = Math.min(steps, 12000);
    for (let i = 0; i < steps; i++) engine.step();
    stepsThisSecond += steps;
  }

  if (now - secondMark >= 1000) {
    stepsPerSec = stepsThisSecond * (1000 / (now - secondMark));
    stepsThisSecond = 0;
    secondMark = now;
  }

  if (now - lastSnapshot >= SNAPSHOT_INTERVAL_MS) {
    lastSnapshot = now;
    const snap = engine.snapshot();
    let series: SeriesPoint | null = null;
    if (engine.simTimeSec - lastSeriesTime >= 0.25) {
      lastSeriesTime = engine.simTimeSec;
      series = sample(engine, snap.telemetry);
    }
    post(
      { type: 'snapshot', snapshot: snap, series, realTimeMs: Date.now() - startedAt, stepsPerSec },
      [snap.activity.buffer, snap.spikeCount.buffer, snap.sensory.buffer, snap.binKind.buffer,
       snap.motor.rates.buffer, snap.motor.drives.buffer, snap.regionSpikes.buffer],
    );
  }
  schedule();
}

function schedule() {
  if (loopHandle !== null) return;
  loopHandle = self.setTimeout(loop, running ? 8 : 60) as unknown as number;
}

function neuronDetail(index: number): NeuronDetail {
  const e = engine!;
  const cc = e.cc;
  const incoming: NeuronDetail['incoming'] = [];
  const outgoing: NeuronDetail['outgoing'] = [];
  for (let ed = cc.rowStart[index]; ed < cc.rowStart[index + 1] && outgoing.length < 60; ed++) {
    outgoing.push({ edge: ed, to: cc.colIdx[ed], toId: cc.ids[cc.colIdx[ed]], w0: e.initialWeight[ed], w: e.weight[ed] });
  }
  const a = e.inRowStart[index];
  const b = e.inRowStart[index + 1];
  const inDeg = b - a;
  let plasticIn = 0;
  for (let k = a; k < b; k++) {
    const ed = e.inEdgeIdx[k];
    if (e.plastic[ed]) plasticIn++;
    if (incoming.length < 60) {
      incoming.push({ edge: ed, from: cc.edgeSource[ed], fromId: cc.ids[cc.edgeSource[ed]], w0: e.initialWeight[ed], w: e.weight[ed] });
    }
  }
  return {
    index,
    id: cc.ids[index],
    type: cc.typeNames[cc.typeOf[index]],
    region: cc.regionNames[cc.regionOf[index]],
    inDegree: inDeg,
    outDegree: cc.rowStart[index + 1] - cc.rowStart[index],
    incoming,
    outgoing,
    v: e.neurons.v[index],
    activity: e.neurons.display[index],
    plasticIn,
  };
}

async function runExperiment(id: string, config: EngineConfig, durationSec: number, sampleHz: number) {
  if (!engine) return;
  cancelExperiment = false;
  const wasRunning = running;
  running = false;
  const e = new SimulationEngine(engine.cc, engine.binding, config);
  const stepSec = config.dtMs / 1000;
  const totalSteps = Math.ceil(durationSec / stepSec);
  const sampleEvery = Math.max(1, Math.round(1 / (sampleHz * stepSec)));
  const series: SeriesPoint[] = [];
  const chunk = Math.max(2000, Math.round(0.5 / stepSec));
  let done = 0;
  let spikeSum = 0;
  let spikeSamples = 0;
  let erraticSum = 0;

  while (done < totalSteps && !cancelExperiment) {
    const end = Math.min(totalSteps, done + chunk);
    for (; done < end; done++) {
      e.step();
      if (done % sampleEvery === 0) {
        const t = e.snapshot(false, 0).telemetry;
        series.push(sample(e, t));
        spikeSum += t.spikeRateHz;
        erraticSum += t.erraticness;
        spikeSamples++;
      }
      if (!e.body.alive) break;
    }
    post({ type: 'experimentProgress', id, progress: done / totalSteps, series: series.slice(-1) });
    await new Promise((r) => setTimeout(r, 0));
    if (!e.body.alive) break;
  }

  const half = Math.floor(series.length / 2);
  const first = series.slice(0, half);
  const second = series.slice(half);
  const avg = (a: SeriesPoint[], k: keyof SeriesPoint) =>
    a.length ? a.reduce((s, p) => s + (p[k] as number), 0) / a.length : 0;
  const rate1 = first.length > 1 ? (first[first.length - 1].food - first[0].food) / Math.max(1e-6, first[first.length - 1].t - first[0].t) : 0;
  const rate2 = second.length > 1 ? (second[second.length - 1].food - second[0].food) / Math.max(1e-6, second[second.length - 1].t - second[0].t) : 0;

  const finalT = e.snapshot(false, 0).telemetry;
  const summary: RunSummary = {
    duration: e.simTimeSec,
    fitness: e.fitness(),
    food: e.body.foodEaten,
    distance: e.body.distance,
    collisions: e.body.collisions,
    hazardTime: e.body.hazardTime,
    finalEnergy: e.body.energy,
    meanSpikeRate: spikeSamples ? spikeSum / spikeSamples : 0,
    weightDeltaTotal: finalT.weightDeltaTotal,
    weightChangedFrac: finalT.weightChangedFrac,
    survived: e.body.alive,
    learningIndex: rate2 - rate1,
    finalProductivity: finalT.productivity,
    finalStarvation: finalT.starvation,
    finalExplorationCoverage: finalT.explorationCoverage,
    meanErraticness: spikeSamples ? erraticSum / spikeSamples : 0,
  };
  void avg;
  post({ type: 'experimentDone', id, summary, series });
  running = wasRunning;
  schedule();
}

async function runEvolution(
  id: string, config: EngineConfig, population: number, generations: number,
  mutationRate: number, mutationScale: number, elitism: number, durationSec: number,
) {
  if (!engine) return;
  cancelExperiment = false;
  const wasRunning = running;
  running = false;
  const cc = engine.cc;
  const stepSec = config.dtMs / 1000;
  const totalSteps = Math.ceil(durationSec / stepSec);
  const history: { generation: number; best: number; mean: number; worst: number }[] = [];

  // genome = the synaptic weight vector; variation is applied to it directly
  let genomes: Float32Array[] = Array.from({ length: population }, (_, i) => {
    const g = Float32Array.from(cc.weight);
    if (i > 0) mutate(g, mutationRate, mutationScale, config.seed + i * 7919);
    return g;
  });

  for (let gen = 0; gen < generations && !cancelExperiment; gen++) {
    const scores: { i: number; f: number }[] = [];
    for (let i = 0; i < population && !cancelExperiment; i++) {
      const e = new SimulationEngine(cc, engine.binding, { ...config, seed: config.seed + gen });
      e.weight.set(genomes[i]);
      e.initialWeight.set(genomes[i]);
      for (let s = 0; s < totalSteps; s++) {
        e.step();
        if (!e.body.alive) break;
      }
      scores.push({ i, f: e.fitness() });
      await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelExperiment) break;
    scores.sort((a, b) => b.f - a.f);
    const best = scores[0].f;
    const worst = scores[scores.length - 1].f;
    const mean = scores.reduce((s, x) => s + x.f, 0) / scores.length;
    history.push({ generation: gen + 1, best, mean, worst });
    post({ type: 'evolutionProgress', id, generation: gen + 1, generations, best, mean, worst });

    const keep = Math.max(1, Math.round(population * elitism));
    const parents = scores.slice(0, keep).map((s) => genomes[s.i]);
    const next: Float32Array[] = parents.map((p) => Float32Array.from(p));
    let k = 0;
    while (next.length < population) {
      const child = Float32Array.from(parents[k % parents.length]);
      mutate(child, mutationRate, mutationScale, config.seed + gen * 104729 + next.length * 31);
      next.push(child);
      k++;
    }
    genomes = next;
  }
  post({ type: 'evolutionDone', id, history });
  running = wasRunning;
  schedule();
}

function mutate(g: Float32Array, rate: number, scale: number, seed: number) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < g.length; i++) {
    if (rnd() < rate) {
      const sign = g[i] < 0 ? -1 : 1;
      const mag = Math.abs(g[i]) * (1 + (rnd() - 0.5) * 2 * scale) + (rnd() - 0.5) * 0.05 * scale;
      g[i] = sign * Math.max(0.005, Math.min(4, mag));
    }
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'init':
        engine = new SimulationEngine(msg.connectome, msg.binding, msg.config);
        lastTick = performance.now();
        secondMark = lastTick;
        lastSeriesTime = -1;
        post({ type: 'ready' });
        schedule();
        break;
      case 'play': running = true; lastTick = performance.now(); schedule(); break;
      case 'pause': running = false; break;
      case 'setSpeed': speed = msg.speed; break;
      case 'stepOnce':
        if (engine) { for (let i = 0; i < msg.steps; i++) engine.step(); lastSnapshot = 0; }
        break;
      case 'reset':
        engine?.reset(msg.resetWeights);
        lastSeriesTime = -1;
        break;
      case 'config':
        if (engine) engine.cfg = { ...engine.cfg, ...msg.patch };
        break;
      case 'rebuild':
        engine?.rebuild(msg.patch);
        lastSeriesTime = -1;
        break;
      case 'neuronParams': engine?.setNeuronParams(msg.params); break;
      case 'plasticityRule': engine?.setPlasticityRule(msg.id); break;
      case 'plasticityParams': engine?.setPlasticityParams(msg.params); break;
      case 'plasticInhibitory': engine?.setPlasticInhibitory(msg.on); break;
      case 'envConfig':
        if (engine) {
          Object.assign(engine.env.cfg, msg.cfg);
          Object.assign(engine.cfg.env, msg.cfg);
          if (msg.regenerate) engine.env.regenerate();
        }
        break;
      case 'envEdit':
        if (engine) {
          const e = engine.env;
          if (msg.op === 'addFood') e.addFood(msg.x, msg.y);
          else if (msg.op === 'addObstacle') e.addObstacle(msg.x, msg.y);
          else if (msg.op === 'addLight') e.addLight(msg.x, msg.y);
          else if (msg.op === 'addHazard') e.addHazard(msg.x, msg.y);
          else e.removeNear(msg.x, msg.y);
        }
        break;
      case 'sensoryConfig':
        if (engine) Object.assign(engine.sensory.cfg, msg.cfg);
        break;
      case 'motorConfig':
        if (engine) Object.assign(engine.motor.cfg, msg.cfg);
        break;
      case 'bodyConfig':
        if (engine) Object.assign(engine.body.cfg, msg.cfg);
        break;
      case 'envZone':
        if (engine) {
          const e = engine.env;
          let message = '';
          let ok = true;
          if (msg.op === 'add') {
            const kind = (msg.kind ?? 'zone').toLowerCase();
            const x = msg.x ?? e.cfg.width / 2;
            const y = msg.y ?? e.cfg.height / 2;
            const r = msg.r ?? 8;
            if (x < 0 || y < 0 || x > e.cfg.width || y > e.cfg.height) {
              ok = false;
              message = `Position (${x}, ${y}) is outside the ${e.cfg.width}x${e.cfg.height} arena.`;
            } else {
              const z = e.addZone(kind, x, y, r, (msg.params ?? {}) as never);
              message = `Added ${z.kind} at (${z.x.toFixed(1)}, ${z.y.toFixed(1)}) radius ${z.r.toFixed(1)}` +
                ` [damage ${z.damage}, light ${z.light}, chem ${z.chem}, solid ${z.solid}, spread ${z.spread}/s, ttl ${z.ttl}]`;
            }
          } else if (msg.op === 'removeKind') {
            const removed = e.removeZones(msg.kind);
            message = `Removed ${removed} ${msg.kind ?? 'zone'} object(s).`;
          } else {
            const removed = e.removeZones();
            message = `Cleared ${removed} zone object(s).`;
          }
          if (msg.requestId) post({ type: 'envReport', requestId: msg.requestId, ok, message, env: e.serialize() });
        }
        break;
      case 'envRestore':
        if (engine) {
          // Swap the whole simulation: arena, organism and clock.
          engine.env.restore(msg.state);
          Object.assign(engine.cfg.env, engine.env.cfg);
          if (msg.body) engine.body.restoreState(msg.body);
          engine.simTimeSec = msg.simTimeSec;
          post({
            type: 'envReport', requestId: msg.requestId, ok: true,
            message: 'world loaded',
            env: { ...engine.env.serialize(), body: engine.body.serialize(), simTime: engine.simTimeSec },
          });
        }
        break;
      case 'bodyState':
        if (engine) {
          const b = engine.body;
          const p = msg.patch;
          if (typeof p.x === 'number') b.x = Math.max(0, Math.min(engine.env.cfg.width, p.x));
          if (typeof p.y === 'number') b.y = Math.max(0, Math.min(engine.env.cfg.height, p.y));
          if (typeof p.theta === 'number') b.theta = p.theta;
          if (typeof p.energy === 'number') b.energy = Math.max(0, p.energy);
          if (typeof p.alive === 'boolean') b.alive = p.alive;
          if (b.energy > 0) b.alive = true;
          post({
            type: 'envReport', requestId: msg.requestId, ok: true,
            message: 'organism updated',
            env: { ...engine.env.serialize(), body: b.serialize(), bodyState: b.captureState(), simTime: engine.simTimeSec },
          });
        }
        break;
      case 'creature':
        if (engine) {
          const e = engine.env;
          let message = '';
          if (msg.op === 'add') {
            const kind = (msg.kind ?? 'creature').toLowerCase();
            const x = msg.x ?? e.cfg.width / 2;
            const y = msg.y ?? e.cfg.height / 2;
            const c = e.addCreature(kind, x, y, (msg.params ?? {}) as never);
            message = `Spawned ${c.kind} at (${c.x.toFixed(1)}, ${c.y.toFixed(1)}) — ` +
              `behaviour ${c.behavior}, speed ${c.speed}, contact damage ${c.damage}/s, ` +
              `sense range ${c.senseRange}. SCRIPTED: reactive rule, no connectome.`;
          } else if (msg.op === 'setBehavior') {
            const b = String(msg.params?.behavior ?? 'wander') as 'aggressive';
            let n = 0;
            for (const c of e.creatures) {
              if (msg.kind && c.kind !== msg.kind.toLowerCase()) continue;
              c.behavior = b;
              const d = CREATURE_DEFAULTS[b] ?? {};
              c.speed = (msg.params?.speed as number) ?? d.speed ?? c.speed;
              c.damage = (msg.params?.damage as number) ?? d.damage ?? c.damage;
              c.senseRange = (msg.params?.senseRange as number) ?? d.senseRange ?? c.senseRange;
              c.color = d.color ?? c.color;
              n++;
            }
            message = `Set behaviour of ${n} creature(s) to ${b}.`;
          } else {
            const removed = e.removeCreatures(msg.op === 'removeKind' ? msg.kind : undefined);
            message = `Removed ${removed} creature(s).`;
          }
          post({ type: 'envReport', requestId: msg.requestId, ok: true, message, env: e.serialize() });
        }
        break;
      case 'envQuery':
        if (engine) {
          post({
            type: 'envReport', requestId: msg.requestId, ok: true,
            message: 'environment state',
            env: {
              ...engine.env.serialize(),
              body: engine.body.serialize(),
              // full organism state, for capturing this world's copy
              bodyState: engine.body.captureState(),
              simTime: engine.simTimeSec,
            },
          });
        }
        break;
      case 'exportWeights':
        if (engine) {
          const w = engine.exportWeights();
          if (msg.compact) {
            // Pack to float16 here, in the worker, rather than on the UI
            // thread: for a whole-brain connectome (millions of weights) that
            // conversion is multi-second work, and it also halves what
            // crosses the postMessage boundary. Defensive clamp: plasticity
            // keeps weights near their small clamped bounds, but a defensive
            // ceiling well under float16's ±65504 range guards against any
            // path (e.g. an unusual imported dataset) producing an outlier
            // that would otherwise silently become Infinity on save.
            const CEIL = 60000;
            let clamped = 0;
            for (let i = 0; i < w.length; i++) {
              if (w[i] > CEIL) { w[i] = CEIL; clamped++; }
              else if (w[i] < -CEIL) { w[i] = -CEIL; clamped++; }
            }
            const h = float32ToFloat16(w);
            if (clamped > 0) {
              post({ type: 'error', message: `Clamped ${clamped} weight(s) exceeding ±${CEIL} for float16 storage.` });
            }
            post({ type: 'weights', requestId: msg.requestId, weights: h, encoding: 'f16' }, [h.buffer]);
          } else {
            post({ type: 'weights', requestId: msg.requestId, weights: w, encoding: 'f32' }, [w.buffer]);
          }
        }
        break;
      case 'importWeights':
        if (engine) {
          const ok = engine.importWeights(msg.weights, msg.asBaseline);
          post({
            type: 'weightsLoaded', requestId: msg.requestId, ok,
            message: ok ? 'Synaptic state restored.'
              : `Saved state has ${msg.weights.length} weights but this network has ${engine.cc.m}. Not applied.`,
          });
        }
        break;
      case 'inspectNeuron':
        if (engine) post({ type: 'neuronDetail', detail: neuronDetail(msg.index) });
        break;
      case 'runExperiment':
        runExperiment(msg.id, msg.config, msg.durationSec, msg.sampleHz).catch((err) =>
          post({ type: 'error', message: 'Experiment failed: ' + (err instanceof Error ? err.message : String(err)) }));
        break;
      case 'runEvolution':
        runEvolution(msg.id, msg.config, msg.population, msg.generations, msg.mutationRate, msg.mutationScale, msg.elitism, msg.durationSec).catch((err) =>
          post({ type: 'error', message: 'Evolution failed: ' + (err instanceof Error ? err.message : String(err)) }));
        break;
      case 'cancelExperiment': cancelExperiment = true; break;
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
