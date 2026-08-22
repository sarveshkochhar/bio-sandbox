import type { CompiledConnectome } from '../types';
import type { IOBinding } from './io';
import { SENSOR_CHANNELS, MOTOR_CHANNELS } from './io';
import { RNG } from './rng';
import { NEURON_MODELS, neuronModelDefaults, type NeuronModel, type NeuronModelParams } from './neuronModels';
import { PLASTICITY_RULES, plasticityDefaults, type PlasticityRule, type PlasticityContext, type PlasticityParams } from './plasticity';
import { Environment, DEFAULT_ENV, type EnvConfig, type EnvSnapshot } from './environment';
import { Body, DEFAULT_BODY, type BodyConfig, type BodySnapshot } from './body';
import { SensorySystem, DEFAULT_SENSORY, type SensoryConfig } from './sensory';
import { MotorSystem, DEFAULT_MOTOR, type MotorConfig } from './motor';
import { SYNAPSE_MODELS, type SynapseModelId } from './synapseModels';

export interface EngineConfig {
  seed: number;
  dtMs: number;                 // integration step
  neuronModel: string;
  neuronParams: NeuronModelParams;
  synapseModel: SynapseModelId;
  synapseScale: number;
  /** homeostatic input scaling — see normaliseInputWeights() (MODEL ASSUMPTION) */
  normalizeInput: boolean;
  driveTarget: number;
  inhibitionBalance: number;
  plasticity: string;
  plasticityParams: PlasticityParams;
  plasticInhibitory: boolean;
  /**
   * Master switch for learning. When false the plasticity step is skipped and
   * every synapse holds its current weight, without discarding the selected
   * rule or its tuned parameters — so learning can be switched back on and
   * continue from exactly where it stopped.
   */
  plasticityEnabled: boolean;
  env: EnvConfig;
  body: BodyConfig;
  sensory: SensoryConfig;
  motor: MotorConfig;
  rewardOnFood: number;
  rewardOnHazard: number;
  rewardTauMs: number;
}

export function defaultEngineConfig(): EngineConfig {
  return {
    seed: 1,
    dtMs: 1,
    neuronModel: 'lif',
    neuronParams: neuronModelDefaults('lif'),
    synapseModel: 'instant',
    synapseScale: 1,
    normalizeInput: true,
    driveTarget: 40,
    inhibitionBalance: 1.2,
    plasticity: 'reward-stdp',
    plasticityParams: plasticityDefaults('reward-stdp'),
    plasticInhibitory: false,
    plasticityEnabled: true,
    env: { ...DEFAULT_ENV },
    body: { ...DEFAULT_BODY },
    sensory: { ...DEFAULT_SENSORY },
    motor: { ...DEFAULT_MOTOR },
    rewardOnFood: 1,
    rewardOnHazard: 1,
    rewardTauMs: 250,
  };
}

export interface Telemetry {
  simTimeSec: number;
  steps: number;
  spikesLastStep: number;
  spikeRateHz: number;         // per neuron
  activeFraction: number;
  meanPotential: number;
  reward: number;
  rewardEMA: number;
  fitness: number;
  weightDeltaTotal: number;
  weightMeanAbs: number;
  weightChangedFrac: number;
  plasticEdges: number;
  behavior: string;
  /** net energy economy (gained - spent), a real bioenergetic ledger that can go negative (MODEL/SIMULATED) */
  productivity: number;
  /** starvation index: energy deficit x time-since-last-meal, 0 when fed and full (MODEL/SIMULATED) */
  starvation: number;
  /** fraction of the coarse arena grid visited so far, 0..1 (MODEL/SIMULATED) */
  explorationCoverage: number;
  /** rolling volatility + reversal-rate of the motor turn command — a motor-signal
   *  coherence metric, informally "craziness"; NOT a psychological state (MODEL/SIMULATED) */
  erraticness: number;
}

export interface Snapshot {
  telemetry: Telemetry;
  /** spikes since the previous snapshot, summed per brain region */
  regionSpikes: Float32Array;
  /** neurons per region (constant, sent for convenience) */
  regionCounts: Uint32Array;
  body: BodySnapshot;
  env: EnvSnapshot | null;
  activity: Uint8Array;          // 0..255 per neuron
  spikeCount: Uint16Array;       // spikes since previous snapshot
  sensory: Float32Array;
  binKind: Uint8Array;
  motor: { rates: Float32Array; drives: Float32Array; cmd: { forward: number; turn: number; brake: number } };
  weightSample: { edge: number; w0: number; w: number }[];
  running: boolean;
}

const BEHAVIOR_STATES = ['quiescent', 'turning', 'cruising', 'avoiding', 'feeding'] as const;

export class SimulationEngine {
  cfg: EngineConfig;
  cc: CompiledConnectome;
  binding: IOBinding;

  neurons!: NeuronModel;
  plasticityRule!: PlasticityRule;
  env!: Environment;
  body!: Body;
  sensory!: SensorySystem;
  motor!: MotorSystem;

  weight!: Float32Array;
  initialWeight!: Float32Array;
  plastic!: Uint8Array;
  private plasticEdgeIndices!: Uint32Array;
  private input!: Float32Array;
  private delayBuf!: Float32Array;    // ring buffer [slot][neuron]
  private delaySlots = 1;
  private slot = 0;
  inRowStart!: Uint32Array;
  inEdgeIdx!: Uint32Array;
  private plCtx!: PlasticityContext;
  private rng!: RNG;

  steps = 0;
  simTimeSec = 0;
  reward = 0;
  rewardEMA = 0;
  private cumWeightDelta = 0;
  private spikeAccum!: Uint16Array;
  private spikesSinceSnapshot = 0;
  private stepsSinceSnapshot = 0;
  private activityTrace!: Float32Array;
  private plasticCount = 0;
  private behavior: string = 'quiescent';
  // rolling accumulators for the "erraticness" metric — cheap O(1)-per-step
  // stats on the motor turn command, reduced to a rolling stat at snapshot
  // time (same pattern as spikesSinceSnapshot).
  private turnSum = 0;
  private turnSqSum = 0;
  private turnCount = 0;
  private turnSignFlips = 0;
  private turnLastSign = 0;
  private regionCounts!: Uint32Array;

  constructor(cc: CompiledConnectome, binding: IOBinding, cfg: EngineConfig) {
    this.cc = cc;
    this.binding = binding;
    this.cfg = cfg;
    this.build();
  }

  private build() {
    const { cc, cfg } = this;
    this.rng = new RNG(cfg.seed);
    const spec = NEURON_MODELS.find((m) => m.id === cfg.neuronModel) ?? NEURON_MODELS[0];
    this.neurons = spec.create(cc.n, cfg.neuronParams, new RNG(cfg.seed ^ 0x1234));

    this.weight = Float32Array.from(cc.weight);
    if (cfg.normalizeInput) normaliseInputWeights(cc, this.weight, cfg.driveTarget, cfg.inhibitionBalance);
    this.initialWeight = Float32Array.from(this.weight);
    this.input = new Float32Array(cc.n);
    this.spikeAccum = new Uint16Array(cc.n);
    this.regionCounts = new Uint32Array(cc.regionNames.length);
    for (let i = 0; i < cc.n; i++) this.regionCounts[cc.regionOf[i]]++;
    this.activityTrace = new Float32Array(cc.n);

    let maxDelay = 1;
    for (let i = 0; i < cc.m; i++) if (cc.delay[i] > maxDelay) maxDelay = cc.delay[i];
    this.delaySlots = Math.max(2, Math.min(256, maxDelay + 1));
    this.delayBuf = new Float32Array(this.delaySlots * cc.n);
    this.slot = 0;

    // incoming CSR (needed by plasticity rules)
    const inCount = new Uint32Array(cc.n + 1);
    for (let e = 0; e < cc.m; e++) inCount[cc.colIdx[e] + 1]++;
    for (let i = 0; i < cc.n; i++) inCount[i + 1] += inCount[i];
    this.inRowStart = inCount;
    const cursor = Uint32Array.from(inCount.subarray(0, cc.n));
    this.inEdgeIdx = new Uint32Array(cc.m);
    for (let e = 0; e < cc.m; e++) this.inEdgeIdx[cursor[cc.colIdx[e]]++] = e;

    this.plastic = new Uint8Array(cc.m);
    this.plasticCount = 0;
    for (let e = 0; e < cc.m; e++) {
      const ok = cfg.plasticInhibitory || this.initialWeight[e] >= 0;
      this.plastic[e] = ok ? 1 : 0;
      if (ok) this.plasticCount++;
    }
    this.plasticEdgeIndices = new Uint32Array(this.plasticCount);
    for (let e = 0, k = 0; e < cc.m; e++) if (this.plastic[e]) this.plasticEdgeIndices[k++] = e;

    this.env = new Environment(cfg.env);
    this.body = new Body(cfg.body);
    this.body.reset(cfg.env.width / 2, cfg.env.height / 2, this.rng.range(-Math.PI, Math.PI));
    this.sensory = new SensorySystem(cfg.sensory, cfg.seed);
    this.motor = new MotorSystem(cfg.motor);

    this.plCtx = {
      n: cc.n, m: cc.m,
      weight: this.weight,
      initialWeight: this.initialWeight,
      edgeSource: cc.edgeSource,
      colIdx: cc.colIdx,
      rowStart: cc.rowStart,
      inRowStart: this.inRowStart,
      inEdgeIdx: this.inEdgeIdx,
      spike: this.neurons.spike,
      dtMs: cfg.dtMs,
      reward: 0,
      plastic: this.plastic,
      plasticEdgeIndices: this.plasticEdgeIndices,
    };
    const pspec = PLASTICITY_RULES.find((r) => r.id === cfg.plasticity) ?? PLASTICITY_RULES[0];
    this.plasticityRule = pspec.create(cfg.plasticityParams, this.plCtx);
    this.plasticityRule.reset(this.plCtx);

    this.steps = 0;
    this.simTimeSec = 0;
    this.reward = 0;
    this.rewardEMA = 0;
    this.cumWeightDelta = 0;
  }

  /** Snapshot of the learned synaptic state, for session persistence. */
  exportWeights(): Float32Array { return Float32Array.from(this.weight); }
  /** Restore a previously saved synaptic state. */
  importWeights(w: Float32Array, asBaseline = false): boolean {
    if (w.length !== this.weight.length) return false;
    this.weight.set(w);
    if (asBaseline) this.initialWeight.set(w);
    this.plasticityRule.reset(this.plCtx);
    return true;
  }

  /** Full rebuild, e.g. after changing the neuron model or connectome. */
  rebuild(cfg?: Partial<EngineConfig>) {
    if (cfg) this.cfg = { ...this.cfg, ...cfg };
    this.build();
  }

  /** Cheap reset that keeps the learned weights unless `resetWeights`. */
  reset(resetWeights = true) {
    this.neurons.reset(new RNG(this.cfg.seed ^ 0x1234));
    if (resetWeights) {
      this.weight.set(this.initialWeight);
      this.plasticityRule.reset(this.plCtx);
      this.cumWeightDelta = 0;
    }
    this.delayBuf.fill(0);
    this.input.fill(0);
    this.spikeAccum.fill(0);
    this.activityTrace.fill(0);
    this.env = new Environment(this.cfg.env);
    this.body.reset(this.cfg.env.width / 2, this.cfg.env.height / 2, new RNG(this.cfg.seed).range(-Math.PI, Math.PI));
    this.motor.reset();
    this.steps = 0;
    this.simTimeSec = 0;
    this.reward = 0;
    this.rewardEMA = 0;
    this.spikesSinceSnapshot = 0;
    this.stepsSinceSnapshot = 0;
    this.turnSum = 0; this.turnSqSum = 0; this.turnCount = 0;
    this.turnSignFlips = 0; this.turnLastSign = 0;
  }

  setNeuronParams(p: NeuronModelParams) {
    this.cfg.neuronParams = { ...this.cfg.neuronParams, ...p };
    this.neurons.setParams(p);
  }
  setPlasticityParams(p: PlasticityParams) {
    this.cfg.plasticityParams = { ...this.cfg.plasticityParams, ...p };
    this.plasticityRule.setParams(p);
  }
  setPlasticityRule(id: string) {
    this.cfg.plasticity = id;
    this.cfg.plasticityParams = plasticityDefaults(id);
    const spec = PLASTICITY_RULES.find((r) => r.id === id) ?? PLASTICITY_RULES[0];
    this.plasticityRule = spec.create(this.cfg.plasticityParams, this.plCtx);
    this.plasticityRule.reset(this.plCtx);
  }
  setPlasticInhibitory(on: boolean) {
    this.cfg.plasticInhibitory = on;
    this.plasticCount = 0;
    for (let e = 0; e < this.cc.m; e++) {
      const ok = on || this.initialWeight[e] >= 0;
      this.plastic[e] = ok ? 1 : 0;
      if (ok) this.plasticCount++;
    }
    this.plasticEdgeIndices = new Uint32Array(this.plasticCount);
    for (let e = 0, k = 0; e < this.cc.m; e++) if (this.plastic[e]) this.plasticEdgeIndices[k++] = e;
    this.plCtx.plasticEdgeIndices = this.plasticEdgeIndices;
  }

  step() {
    const { cc, cfg } = this;
    const dt = cfg.dtMs / 1000;
    const n = cc.n;

    // 1. sensory encoding
    this.sensory.sense(this.body, this.env);
    this.sensory.encode(this.input, this.binding.sensors, cfg.dtMs);

    // 2. deliver synaptic input scheduled for this slot
    const base = this.slot * n;
    const syn = SYNAPSE_MODELS[cfg.synapseModel] ?? SYNAPSE_MODELS.instant;
    syn.deliver(this.input, this.delayBuf, base, n, cfg.synapseScale);

    // 3. neuron dynamics
    this.neurons.step(cfg.dtMs, this.input);
    const spike = this.neurons.spike;

    // 4. propagate spikes into the delay ring
    let spikes = 0;
    for (let i = 0; i < n; i++) {
      if (!spike[i]) continue;
      spikes++;
      this.spikeAccum[i]++;
      const a = cc.rowStart[i];
      const b = cc.rowStart[i + 1];
      for (let e = a; e < b; e++) {
        const s = (this.slot + cc.delay[e]) % this.delaySlots;
        this.delayBuf[s * n + cc.colIdx[e]] += this.weight[e];
      }
    }
    this.slot = (this.slot + 1) % this.delaySlots;

    // 5. motor decoding and body/world update
    const cmd = this.motor.decode(spike, this.binding.motors, cfg.dtMs);
    this.turnSum += cmd.turn;
    this.turnSqSum += cmd.turn * cmd.turn;
    this.turnCount++;
    const turnSign = cmd.turn > 0.05 ? 1 : cmd.turn < -0.05 ? -1 : 0;
    if (turnSign !== 0 && this.turnLastSign !== 0 && turnSign !== this.turnLastSign) this.turnSignFlips++;
    if (turnSign !== 0) this.turnLastSign = turnSign;
    // Other creatures move first, so contact this tick is resolved against
    // where they actually are when the subject's body steps.
    this.env.stepCreatures(dt, this.body.x, this.body.y, this.body.alive);
    const impulse = this.body.step(dt, cmd, this.env, this.simTimeSec);
    this.env.step(dt);

    // 6. reward signal (environment-derived, scalar; feeds neuromodulated rules)
    let r = 0;
    if (impulse > 0) r += impulse * cfg.rewardOnFood;
    if (impulse < 0) r += impulse * cfg.rewardOnHazard;
    const rd = Math.exp(-cfg.dtMs / Math.max(1, cfg.rewardTauMs));
    this.reward = this.reward * rd + r;
    this.rewardEMA = this.rewardEMA * 0.999 + r * 0.001;

    // 7. plasticity — skipped entirely while learning is switched off, so
    // weights freeze at their current values and resume from there.
    if (cfg.plasticityEnabled !== false) {
      this.plCtx.reward = this.reward;
      this.plCtx.dtMs = cfg.dtMs;
      this.cumWeightDelta += this.plasticityRule.step(this.plCtx);
    }

    // 8. traces for display
    const decay = 0.86;
    const disp = this.neurons.display;
    for (let i = 0; i < n; i++) {
      const t = this.activityTrace[i] * decay;
      this.activityTrace[i] = disp[i] > t ? disp[i] : t;
    }

    this.steps++;
    this.simTimeSec += dt;
    this.spikesSinceSnapshot += spikes;
    this.stepsSinceSnapshot++;
    this.updateBehavior();
  }

  private updateBehavior() {
    const b = this.body;
    if (this.simTimeSec - b.lastAte < 0.4) this.behavior = 'feeding';
    else if (b.lastHazard > 0.05) this.behavior = 'avoiding';
    else if (Math.abs(b.omega) > 0.6 * b.cfg.maxTurnRate && b.v < 0.3 * b.cfg.maxSpeed) this.behavior = 'turning';
    else if (b.v > 0.25 * b.cfg.maxSpeed) this.behavior = 'cruising';
    else this.behavior = 'quiescent';
  }

  fitness(): number {
    const b = this.body;
    return (
      b.foodEaten * 10 +
      (b.energy / b.cfg.energyMax) * 5 +
      this.simTimeSec * 0.15 -
      b.hazardTime * 2 -
      b.collisions * 0.05
    );
  }

  snapshot(includeEnv = true, topWeights = 24): Snapshot {
    const n = this.cc.n;
    const activity = new Uint8Array(n);
    let sumV = 0;
    let active = 0;
    for (let i = 0; i < n; i++) {
      const a = this.activityTrace[i];
      activity[i] = Math.max(0, Math.min(255, Math.round(a * 255)));
      sumV += this.neurons.v[i];
      if (a > 0.35) active++;
    }
    const spikeCount = Uint16Array.from(this.spikeAccum);
    const regionSpikes = new Float32Array(this.cc.regionNames.length);
    for (let i = 0; i < n; i++) regionSpikes[this.cc.regionOf[i]] += this.spikeAccum[i];
    this.spikeAccum.fill(0);

    // weight statistics
    //
    // At whole-connectome scale (millions of edges) a full O(m) scan here,
    // even throttled to ~20 calls/sec by the worker loop, competes for the
    // same synchronous tick as the step loop. Above SAMPLE_CAP edges this
    // walks a deterministic fixed-stride sample instead of every edge and
    // extrapolates the aggregate stats from it; the returned numbers are then
    // an ESTIMATE, not an exact count, and callers should treat them as such
    // at that scale. Below the cap (every synthetic/subnetwork run) the scan
    // is exact, unchanged from before.
    const SAMPLE_CAP = 300_000;
    const stride = this.cc.m > SAMPLE_CAP ? Math.ceil(this.cc.m / SAMPLE_CAP) : 1;
    let sumAbs = 0;
    let changed = 0;
    let sampled = 0;
    const heap: { edge: number; w0: number; w: number; d: number }[] = [];
    for (let e = 0; e < this.cc.m; e += stride) {
      sampled++;
      const w = this.weight[e];
      const w0 = this.initialWeight[e];
      sumAbs += Math.abs(w);
      const d = Math.abs(w - w0);
      if (d > 1e-4) changed++;
      if (topWeights === 0) continue;
      if (heap.length < topWeights) {
        heap.push({ edge: e, w0, w, d });
        if (heap.length === topWeights) heap.sort((a, b) => a.d - b.d);
      } else if (d > heap[0].d) {
        heap[0] = { edge: e, w0, w, d };
        heap.sort((a, b) => a.d - b.d);
      }
    }
    heap.sort((a, b) => b.d - a.d);
    if (stride > 1) {
      sumAbs = (sumAbs / sampled) * this.cc.m;
      changed = Math.round((changed / sampled) * this.cc.m);
    }

    const dtSec = (this.stepsSinceSnapshot * this.cfg.dtMs) / 1000 || 1e-6;

    // erraticness: std-dev of the turn command (magnitude of oscillation)
    // scaled up by how often it's reversing sign (reversals/sec) — smooth,
    // committed turning scores low even if strong; rapid back-and-forth
    // scores high even if individually weak.
    const tn = Math.max(1, this.turnCount);
    const turnMean = this.turnSum / tn;
    const turnVar = Math.max(0, this.turnSqSum / tn - turnMean * turnMean);
    const turnVolatility = Math.sqrt(turnVar);
    const flipsPerSec = this.turnSignFlips / dtSec;
    const erraticness = turnVolatility * (1 + Math.min(3, flipsPerSec / 2));
    this.turnSum = 0; this.turnSqSum = 0; this.turnCount = 0; this.turnSignFlips = 0;

    const telemetry: Telemetry = {
      simTimeSec: this.simTimeSec,
      steps: this.steps,
      spikesLastStep: this.spikesSinceSnapshot,
      spikeRateHz: this.spikesSinceSnapshot / dtSec / Math.max(1, n),
      activeFraction: active / Math.max(1, n),
      meanPotential: sumV / Math.max(1, n),
      reward: this.reward,
      rewardEMA: this.rewardEMA,
      fitness: this.fitness(),
      weightDeltaTotal: this.cumWeightDelta,
      weightMeanAbs: sumAbs / Math.max(1, this.cc.m),
      weightChangedFrac: changed / Math.max(1, this.cc.m),
      plasticEdges: this.plasticCount,
      behavior: this.behavior,
      productivity: this.body.productivity,
      starvation: this.body.starvation,
      explorationCoverage: this.body.explorationCoverage,
      erraticness,
    };
    this.spikesSinceSnapshot = 0;
    this.stepsSinceSnapshot = 0;

    return {
      telemetry,
      regionSpikes,
      regionCounts: this.regionCounts,
      body: this.body.serialize(),
      env: includeEnv ? this.env.serialize() : null,
      activity,
      spikeCount,
      sensory: Float32Array.from(this.sensory.values),
      binKind: Uint8Array.from(this.sensory.binKind),
      motor: {
        rates: Float32Array.from(this.motor.rates),
        drives: Float32Array.from(this.motor.drives),
        cmd: this.motor.last,
      },
      weightSample: heap.map(({ edge, w0, w }) => ({ edge, w0, w })),
      running: this.body.alive,
    };
  }
}

/**
 * Homeostatic input scaling (MODEL ASSUMPTION, on by default).
 *
 * A structural connectome gives fan-in degrees spanning several orders of
 * magnitude, and raw synapse counts are not synaptic conductances. Without
 * scaling, a fixed spike threshold makes most cells permanently silent and a
 * few permanently saturated, which is an artefact of the arbitrary units rather
 * than a property of the circuit. Each neuron's excitatory input weights are
 * therefore rescaled to a common total drive, and its inhibitory input weights
 * to that total times `inhibitionBalance`.
 *
 * This preserves the RELATIVE weighting of a neuron's inputs — the measured
 * structure — while removing the arbitrary overall scale. It is a modelling
 * decision, not a measurement, and can be switched off in ORGANISM.
 */
export function normaliseInputWeights(
  cc: CompiledConnectome, weight: Float32Array, driveTarget: number, inhibitionBalance: number,
) {
  const n = cc.n;
  const sumExc = new Float64Array(n);
  const sumInh = new Float64Array(n);
  for (let e = 0; e < cc.m; e++) {
    const j = cc.colIdx[e];
    if (weight[e] >= 0) sumExc[j] += weight[e];
    else sumInh[j] -= weight[e];
  }
  for (let e = 0; e < cc.m; e++) {
    const j = cc.colIdx[e];
    if (weight[e] >= 0) {
      if (sumExc[j] > 1e-9) weight[e] = (weight[e] / sumExc[j]) * driveTarget;
    } else if (sumInh[j] > 1e-9) {
      weight[e] = (weight[e] / sumInh[j]) * driveTarget * inhibitionBalance;
    }
  }
}

export { SENSOR_CHANNELS, MOTOR_CHANNELS, BEHAVIOR_STATES };
