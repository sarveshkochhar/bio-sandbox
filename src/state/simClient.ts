import type { CompiledConnectome } from '../core/types';
import type { IOBinding } from '../core/sim/io';
import type { EngineConfig, Snapshot } from '../core/sim/engine';
import type { ToWorker, FromWorker, SeriesPoint, RunSummary, NeuronDetail } from '../worker/protocol';
import type { EnvState } from '../core/sim/environment';
import type { BodyState } from '../core/sim/body';

/**
 * Bridge between React and the simulation worker.
 *
 * High-frequency data never enters React state: canvases and meters subscribe
 * to snapshots directly and read from a mutable latest-value slot.
 */

export interface SimEvent { t: number; kind: string; text: string; }

type SnapshotListener = (s: Snapshot) => void;
type EventListener = (e: SimEvent[]) => void;

const SERIES_CAP = 2400;

class SimClient {
  private worker: Worker | null = null;
  private snapshotListeners = new Set<SnapshotListener>();
  private eventListeners = new Set<EventListener>();
  private detailListeners = new Set<(d: NeuronDetail) => void>();
  private expListeners = new Set<(m: Extract<FromWorker, { type: 'experimentProgress' | 'experimentDone' }>) => void>();
  private evoListeners = new Set<(m: Extract<FromWorker, { type: 'evolutionProgress' | 'evolutionDone' }>) => void>();
  private errorListeners = new Set<(m: string) => void>();
  private pending = new Map<string, (v: any) => void>();
  private readyResolvers: (() => void)[] = [];

  latest: Snapshot | null = null;
  stepsPerSec = 0;
  realTimeMs = 0;
  series: SeriesPoint[] = [];
  events: SimEvent[] = [];
  connectome: CompiledConnectome | null = null;
  binding: IOBinding | null = null;
  ready = false;
  lastError: string | null = null;

  private prevFood = 0;
  private prevBehavior = '';
  private prevAlive = true;

  private ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.handle(ev.data);
    this.worker.onerror = (e) => {
      this.lastError = e.message || 'Worker error';
      // eslint-disable-next-line no-console
      console.error('[sim worker]', e);
    };
    return this.worker;
  }

  private handle(msg: FromWorker) {
    switch (msg.type) {
      case 'ready':
        this.ready = true;
        this.readyResolvers.splice(0).forEach((r) => r());
        break;
      case 'snapshot': {
        this.latest = msg.snapshot;
        this.stepsPerSec = msg.stepsPerSec;
        this.realTimeMs = msg.realTimeMs;
        if (msg.series) {
          this.series.push(msg.series);
          if (this.series.length > SERIES_CAP) this.series.splice(0, this.series.length - SERIES_CAP);
        }
        this.deriveEvents(msg.snapshot);
        this.snapshotListeners.forEach((l) => l(msg.snapshot));
        break;
      }
      case 'neuronDetail':
        this.detailListeners.forEach((l) => l(msg.detail));
        break;
      case 'experimentProgress':
      case 'experimentDone':
        this.expListeners.forEach((l) => l(msg));
        break;
      case 'evolutionProgress':
      case 'evolutionDone':
        this.evoListeners.forEach((l) => l(msg));
        break;
      case 'envReport':
      case 'weightsLoaded': {
        const r = this.pending.get(msg.requestId);
        if (r) { this.pending.delete(msg.requestId); r(msg); }
        break;
      }
      case 'weights': {
        const r = this.pending.get(msg.requestId);
        if (r) { this.pending.delete(msg.requestId); r({ weights: msg.weights, encoding: msg.encoding }); }
        break;
      }
      case 'error':
        this.lastError = msg.message;
        this.pushEvent({ t: this.latest?.telemetry.simTimeSec ?? 0, kind: 'error', text: msg.message });
        this.errorListeners.forEach((l) => l(msg.message));
        break;
    }
  }

  private deriveEvents(s: Snapshot) {
    const t = s.telemetry.simTimeSec;
    if (s.body.foodEaten > this.prevFood) {
      this.pushEvent({ t, kind: 'feed', text: `Consumed food source (total ${s.body.foodEaten}), +energy` });
      this.prevFood = s.body.foodEaten;
    }
    if (s.telemetry.behavior !== this.prevBehavior) {
      this.pushEvent({ t, kind: 'behavior', text: `Behaviour state -> ${s.telemetry.behavior}` });
      this.prevBehavior = s.telemetry.behavior;
    }
    if (!s.body.alive && this.prevAlive) {
      this.pushEvent({ t, kind: 'death', text: 'Energy exhausted — organism inactive. Reset to continue.' });
    }
    if (s.body.alive && !this.prevAlive) {
      this.pushEvent({ t, kind: 'info', text: 'Organism re-initialised.' });
    }
    this.prevAlive = s.body.alive;
  }

  pushEvent(e: SimEvent) {
    this.events.push(e);
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
    this.eventListeners.forEach((l) => l(this.events));
  }

  private send(m: ToWorker, transfer?: Transferable[]) {
    this.ensureWorker().postMessage(m, transfer ?? []);
  }

  init(connectome: CompiledConnectome, binding: IOBinding, config: EngineConfig): Promise<void> {
    this.connectome = connectome;
    this.binding = binding;
    this.ready = false;
    this.series = [];
    this.events = [];
    this.prevFood = 0;
    this.prevBehavior = '';
    this.prevAlive = true;
    this.latest = null;
    const p = new Promise<void>((res) => this.readyResolvers.push(res));
    this.send({ type: 'init', connectome, binding, config });
    this.pushEvent({ t: 0, kind: 'info', text: `Instantiated ${connectome.name}: ${connectome.n} neurons, ${connectome.m} connections` });
    return p;
  }

  play() { this.send({ type: 'play' }); }
  pause() { this.send({ type: 'pause' }); }
  stepOnce(steps = 1) { this.send({ type: 'stepOnce', steps }); }
  setSpeed(speed: number) { this.send({ type: 'setSpeed', speed }); }
  reset(resetWeights: boolean) {
    this.series = [];
    this.prevFood = 0;
    this.send({ type: 'reset', resetWeights });
    this.pushEvent({ t: 0, kind: 'info', text: resetWeights ? 'Full reset (weights restored to initial).' : 'World reset, synaptic weights retained.' });
  }
  config(patch: Partial<EngineConfig>) { this.send({ type: 'config', patch }); }
  rebuild(patch: Partial<EngineConfig>) { this.series = []; this.send({ type: 'rebuild', patch }); }
  neuronParams(params: Record<string, number>) { this.send({ type: 'neuronParams', params }); }
  plasticityRule(id: string) { this.send({ type: 'plasticityRule', id }); }
  plasticityParams(params: Record<string, number>) { this.send({ type: 'plasticityParams', params }); }
  plasticInhibitory(on: boolean) { this.send({ type: 'plasticInhibitory', on }); }
  envConfig(cfg: Record<string, unknown>, regenerate = false) { this.send({ type: 'envConfig', cfg: cfg as never, regenerate }); }
  envEdit(op: 'addFood' | 'addObstacle' | 'addLight' | 'addHazard' | 'remove', x: number, y: number) {
    this.send({ type: 'envEdit', op, x, y });
  }
  sensoryConfig(cfg: Record<string, unknown>) { this.send({ type: 'sensoryConfig', cfg }); }
  motorConfig(cfg: Record<string, number>) { this.send({ type: 'motorConfig', cfg }); }
  bodyConfig(cfg: Record<string, number>) { this.send({ type: 'bodyConfig', cfg }); }
  inspectNeuron(index: number) { this.send({ type: 'inspectNeuron', index }); }
  runExperiment(id: string, config: EngineConfig, durationSec: number, sampleHz = 2) {
    this.send({ type: 'runExperiment', id, config, durationSec, sampleHz });
  }
  runEvolution(p: { id: string; config: EngineConfig; population: number; generations: number; mutationRate: number; mutationScale: number; elitism: number; durationSec: number }) {
    this.send({ type: 'runEvolution', ...p });
  }
  cancel() { this.send({ type: 'cancelExperiment' }); }

  private request<T>(make: (id: string) => void, timeoutMs = 20000): Promise<T> {
    const id = 'r' + Math.random().toString(36).slice(2);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The simulation worker did not respond in time.'));
      }, timeoutMs);
      this.pending.set(id, (v) => { clearTimeout(timer); resolve(v as T); });
      make(id);
    });
  }

  /** Environment mutation used by the assistant and the world editor. */
  envZone(
    op: 'add' | 'removeKind' | 'clear',
    args: { kind?: string; x?: number; y?: number; r?: number; params?: Record<string, number | boolean | string> } = {},
  ): Promise<{ ok: boolean; message: string; env: unknown }> {
    return this.request((requestId) => this.send({ type: 'envZone', op, ...args, requestId }));
  }
  envQuery(): Promise<{ ok: boolean; message: string; env: unknown }> {
    return this.request((requestId) => this.send({ type: 'envQuery', requestId }));
  }
  /** Spawn / remove / retarget the scripted creatures sharing the arena. */
  creature(
    op: 'add' | 'removeKind' | 'clear' | 'setBehavior',
    args: { kind?: string; x?: number; y?: number; params?: Record<string, number | string | boolean> } = {},
  ): Promise<{ ok: boolean; message: string; env: unknown }> {
    return this.request((requestId) => this.send({ type: 'creature', op, ...args, requestId }));
  }
  /** Set live organism state (position, heading, energy, alive). */
  setBodyState(
    patch: Partial<Pick<BodyState, 'x' | 'y' | 'theta' | 'energy' | 'alive'>>,
  ): Promise<{ ok: boolean; message: string; env: unknown }> {
    return this.request((requestId) => this.send({ type: 'bodyState', patch, requestId }));
  }
  /** Replace the whole simulation — arena, organism and clock — with a world's saved copy. */
  envRestore(
    state: EnvState, body: BodyState | null, simTimeSec: number,
  ): Promise<{ ok: boolean; message: string; env: unknown }> {
    return this.request((requestId) =>
      this.send({ type: 'envRestore', state, body, simTimeSec, requestId }));
  }
  /** `compact` packs to float16 inside the worker before it ever reaches this thread. */
  exportWeights(compact = false): Promise<{ weights: Float32Array | Uint16Array; encoding: 'f32' | 'f16' }> {
    return this.request((requestId) => this.send({ type: 'exportWeights', compact, requestId }), 60000);
  }
  loadWeights(weights: Float32Array, asBaseline = false): Promise<{ ok: boolean; message: string }> {
    return this.request(
      (requestId) => this.send({ type: 'importWeights', weights, asBaseline, requestId }, [weights.buffer]),
      60000,
    );
  }

  onError(l: (m: string) => void) { this.errorListeners.add(l); return () => { this.errorListeners.delete(l); }; }
  onSnapshot(l: SnapshotListener) { this.snapshotListeners.add(l); return () => { this.snapshotListeners.delete(l); }; }
  onEvents(l: EventListener) { this.eventListeners.add(l); return () => { this.eventListeners.delete(l); }; }
  onNeuronDetail(l: (d: NeuronDetail) => void) { this.detailListeners.add(l); return () => { this.detailListeners.delete(l); }; }
  onExperiment(l: (m: Extract<FromWorker, { type: 'experimentProgress' | 'experimentDone' }>) => void) {
    this.expListeners.add(l); return () => { this.expListeners.delete(l); };
  }
  onEvolution(l: (m: Extract<FromWorker, { type: 'evolutionProgress' | 'evolutionDone' }>) => void) {
    this.evoListeners.add(l); return () => { this.evoListeners.delete(l); };
  }
}

export const simClient = new SimClient();
export type { RunSummary, SeriesPoint, NeuronDetail };
