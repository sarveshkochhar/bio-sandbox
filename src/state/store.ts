import { create } from 'zustand';
import type { CompiledConnectome, Connectome, ValidationReport } from '../core/types';
import type { IOBinding } from '../core/sim/io';
import { defaultEngineConfig, type EngineConfig } from '../core/sim/engine';
import { buildSyntheticConnectome } from '../core/connectome/synthetic';
import { compileConnectome, type CompileOptions } from '../core/connectome/compile';
import { validateConnectome } from '../core/connectome/validate';
import { connectomeStore, estimateBytes, type StoredConnectomeMeta } from '../core/connectome/store';
import { simClient, type SeriesPoint, type RunSummary } from './simClient';
import { DATASET_SOURCES } from '../core/connectome/sources';
import { recorder, SessionRecorder } from '../core/data/session';
import {
  worldStore, makeMainWorld, forkWorld, cloneState, MAIN_WORLD_ID,
  type WorldDoc, type SimState,
} from '../core/sim/worlds';
import type { EnvState } from '../core/sim/environment';
import type { BodyState } from '../core/sim/body';
import {
  CONDITION_PRESETS, composeConditionPresets, extractPresetFields,
} from '../core/sim/conditionPresets';

export type ViewId = 'lab' | 'organism' | 'brain' | 'world' | 'biodata' | 'experiments' | 'data' | 'settings';

export interface ExperimentRun {
  id: string;
  name: string;
  createdAt: number;
  config: EngineConfig;
  durationSec: number;
  connectomeId: string;
  connectomeLabel: string;
  status: 'queued' | 'running' | 'done' | 'cancelled';
  progress: number;
  summary: RunSummary | null;
  series: SeriesPoint[];
  description: string;
}

export interface EvolutionRun {
  id: string;
  name: string;
  createdAt: number;
  population: number;
  generations: number;
  mutationRate: number;
  mutationScale: number;
  elitism: number;
  durationSec: number;
  status: 'running' | 'done' | 'cancelled';
  history: { generation: number; best: number; mean: number; worst: number }[];
}

interface AppState {
  view: ViewId;
  setView: (v: ViewId) => void;

  /** Hides advanced telemetry/panels and secondary nav behind explicit expanders. */
  simpleMode: boolean;
  setSimpleMode: (v: boolean) => void;

  /** UI chrome theme. The arena and brain viewports keep their own palette. */
  theme: 'light' | 'dark';
  setTheme: (t: 'light' | 'dark') => void;

  firstRunDone: boolean;
  completeFirstRun: () => void;

  online: boolean;
  setOnline: (v: boolean) => void;

  booting: boolean;
  bootError: string | null;

  // active substrate
  activeMeta: StoredConnectomeMeta | null;
  activeBinding: IOBinding | null;
  activeStats: { n: number; m: number } | null;

  library: StoredConnectomeMeta[];
  refreshLibrary: () => Promise<void>;

  config: EngineConfig;
  patchConfig: (p: Partial<EngineConfig>) => void;

  running: boolean;
  setRunning: (r: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;

  selectedNeuron: number | null;
  selectNeuron: (i: number | null) => void;

  brainMode: 'activity' | 'connectivity' | 'plasticity';
  setBrainMode: (m: 'activity' | 'connectivity' | 'plasticity') => void;
  brainFilterType: string;
  setBrainFilterType: (t: string) => void;
  brainSearch: string;
  setBrainSearch: (s: string) => void;
  brainFilterRegion: string;
  setBrainFilterRegion: (r: string) => void;

  worldTool: 'none' | 'food' | 'obstacle' | 'light' | 'hazard' | 'remove';
  setWorldTool: (t: AppState['worldTool']) => void;

  /** ids of the condition presets currently stacked onto the model */
  conditionIds: string[];
  setConditionIds: (ids: string[]) => void;
  /** compose the given presets from the pristine baseline and apply them */
  applyConditions: (ids: string[]) => void;
  /** master switch for synaptic plasticity */
  setLearningEnabled: (on: boolean) => void;

  experiments: ExperimentRun[];
  addExperiment: (e: ExperimentRun) => void;
  updateExperiment: (id: string, patch: Partial<ExperimentRun>) => void;
  removeExperiment: (id: string) => void;
  compareIds: string[];
  toggleCompare: (id: string) => void;

  evolution: EvolutionRun | null;
  setEvolution: (e: EvolutionRun | null) => void;

  /** restore saved synaptic weights when a connectome is activated */
  resumeSynapticState: boolean;
  setResumeSynapticState: (v: boolean) => void;
  /** append activation records to the data folder while running */
  recordActivations: boolean;
  setRecordActivations: (v: boolean) => void;

  /** world documents — each holds its own copy of the environment */
  worlds: WorldDoc[];
  activeWorldId: string;
  /** the world the assistant may write to, or null when it may not write at all */
  aiWritableWorld: () => WorldDoc | null;
  createWorld: (name?: string, forkFromId?: string) => Promise<WorldDoc>;
  switchWorld: (id: string) => Promise<void>;
  renameWorld: (id: string, name: string) => void;
  deleteWorld: (id: string) => Promise<void>;
  /** capture the live arena into the active world document */
  syncActiveWorld: () => Promise<void>;
  /** discard every change since the world was created (undoes the AI's edits) */
  revertWorld: (id: string) => Promise<void>;
  recordAiEdit: (tool: string, summary: string) => void;

  bootSynthetic: (scale?: number, seed?: number) => Promise<void>;
  activateStored: (id: string, opts?: CompileOptions) => Promise<void>;
  importConnectome: (c: Connectome, sourceId: string, opts?: CompileOptions) => Promise<StoredConnectomeMeta>;
  importCompiled: (rec: {
    compiled: CompiledConnectome;
    stats: import('../core/types').ConnectomeStats;
    validation: ValidationReport;
    modelAssumptions: string[];
    sourceId: string;
  }) => Promise<StoredConnectomeMeta>;
  deleteStored: (id: string) => Promise<void>;
  lastValidation: ValidationReport | null;
}

let activeCompiled: CompiledConnectome | null = null;
export const getActiveCompiled = () => activeCompiled;

/** Preset-managed config as it was when the substrate was activated, before any
 *  condition preset touched it. Condition stacks always fold from here. */
let conditionBaseline: EngineConfig | null = null;

/** Light is the default; dark is opt-in via a data attribute on <html>. */
function applyTheme(t: 'light' | 'dark'): 'light' | 'dark' {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  return t;
}

export const useApp = create<AppState>((set, get) => ({
  view: 'lab',
  setView: (v) => set({ view: v }),

  simpleMode: localStorage.getItem('bio.simpleMode') !== '0',
  setSimpleMode: (v) => { localStorage.setItem('bio.simpleMode', v ? '1' : '0'); set({ simpleMode: v }); },

  theme: applyTheme((localStorage.getItem('bio.theme') as 'light' | 'dark') ?? 'light'),
  setTheme: (t) => {
    localStorage.setItem('bio.theme', t);
    applyTheme(t);
    set({ theme: t });
  },

  firstRunDone: localStorage.getItem('bio.firstRunDone') === '1',
  completeFirstRun: () => {
    localStorage.setItem('bio.firstRunDone', '1');
    set({ firstRunDone: true });
  },

  online: navigator.onLine,
  setOnline: (v) => set({ online: v }),

  booting: true,
  bootError: null,

  activeMeta: null,
  activeBinding: null,
  activeStats: null,
  library: [],
  lastValidation: null,

  refreshLibrary: async () => {
    try {
      set({ library: await connectomeStore.list() });
    } catch {
      set({ library: [] });
    }
  },

  config: defaultEngineConfig(),
  patchConfig: (p) => set((s) => ({ config: { ...s.config, ...p } })),

  running: false,
  setRunning: (r) => {
    if (r) simClient.play(); else simClient.pause();
    set({ running: r });
  },
  speed: 1,
  setSpeed: (s) => { simClient.setSpeed(s); set({ speed: s }); },

  selectedNeuron: null,
  selectNeuron: (i) => {
    set({ selectedNeuron: i });
    if (i !== null) simClient.inspectNeuron(i);
  },

  brainMode: 'activity',
  setBrainMode: (m) => set({ brainMode: m }),
  brainFilterType: '',
  setBrainFilterType: (t) => set({ brainFilterType: t }),
  brainSearch: '',
  setBrainSearch: (s) => set({ brainSearch: s }),
  brainFilterRegion: '',
  setBrainFilterRegion: (r) => set({ brainFilterRegion: r }),

  worldTool: 'none',
  setWorldTool: (t) => set({ worldTool: t }),

  conditionIds: [],
  setConditionIds: (ids) => set({ conditionIds: ids }),

  applyConditions: (ids) => {
    // Fold from the frozen pre-preset baseline, never from the live config, so
    // the result depends only on which presets are selected — not click order.
    const base = conditionBaseline ?? get().config;
    const folded = composeConditionPresets(base, ids);
    const p = extractPresetFields(folded);
    set((s) => ({ config: { ...s.config, ...p }, conditionIds: ids }));
    simClient.rebuild(p);
    const names = CONDITION_PRESETS.filter((cp) => ids.includes(cp.id)).map((cp) => cp.name);
    simClient.pushEvent({
      t: simClient.latest?.telemetry.simTimeSec ?? 0,
      kind: 'info',
      text: names.length
        ? `Applied condition stack (analog, not a diagnosis): ${names.join(' + ')}.`
        : 'Model configuration reset to baseline.',
    });
  },
  setLearningEnabled: (on) => {
    set((s) => ({ config: { ...s.config, plasticityEnabled: on } }));
    simClient.config({ plasticityEnabled: on });
    simClient.pushEvent({
      t: simClient.latest?.telemetry.simTimeSec ?? 0,
      kind: 'info',
      text: on
        ? 'Learning switched ON — synapses change under the selected plasticity rule.'
        : 'Learning switched OFF — weights frozen at their current values.',
    });
  },

  experiments: [],
  addExperiment: (e) => set((s) => ({ experiments: [e, ...s.experiments] })),
  updateExperiment: (id, patch) =>
    set((s) => ({ experiments: s.experiments.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
  removeExperiment: (id) =>
    set((s) => ({ experiments: s.experiments.filter((e) => e.id !== id), compareIds: s.compareIds.filter((c) => c !== id) })),
  compareIds: [],
  toggleCompare: (id) =>
    set((s) => ({
      compareIds: s.compareIds.includes(id) ? s.compareIds.filter((c) => c !== id) : [...s.compareIds, id].slice(-4),
    })),

  evolution: null,
  setEvolution: (e) => set({ evolution: e }),

  resumeSynapticState: localStorage.getItem('bio.resume') !== '0',
  setResumeSynapticState: (v) => { localStorage.setItem('bio.resume', v ? '1' : '0'); set({ resumeSynapticState: v }); },
  recordActivations: localStorage.getItem('bio.record') !== '0',
  setRecordActivations: (v) => {
    localStorage.setItem('bio.record', v ? '1' : '0');
    set({ recordActivations: v });
    if (!v) void recorder.stop();
  },

  worlds: (() => {
    const loaded = worldStore.load();
    return loaded.length ? loaded : [makeMainWorld()];
  })(),
  activeWorldId: (() => {
    const loaded = worldStore.load();
    const id = worldStore.loadActiveId();
    return loaded.some((w) => w.id === id) || id === MAIN_WORLD_ID ? id : MAIN_WORLD_ID;
  })(),

  aiWritableWorld: () => {
    const s = get();
    const w = s.worlds.find((x) => x.id === s.activeWorldId);
    if (!w || w.readOnlyForAI) return null;
    return w;
  },

  createWorld: async (name, forkFromId) => {
    const s = get();
    // Capture the live arena first so the fork copies what is actually running.
    await s.syncActiveWorld();
    const st = get();
    const source = st.worlds.find((w) => w.id === (forkFromId ?? st.activeWorldId)) ?? st.worlds[0];
    const n = st.worlds.filter((w) => w.id !== MAIN_WORLD_ID).length + 1;
    const doc = forkWorld(source, name?.trim() || `World ${n}`);
    const worlds = [...st.worlds, doc];
    worldStore.save(worlds);
    set({ worlds });
    await get().switchWorld(doc.id);
    simClient.pushEvent({
      t: 0, kind: 'world',
      text: `Created world "${doc.name}" as a copy of "${source.name}". The assistant writes here only.`,
    });
    return doc;
  },

  switchWorld: async (id) => {
    const s = get();
    if (id === s.activeWorldId) return;
    // Save the world we are leaving, then load the one selected.
    await s.syncActiveWorld();
    const st = get();
    const doc = st.worlds.find((w) => w.id === id);
    if (!doc) return;
    worldStore.saveActiveId(id);
    set({ activeWorldId: id, config: { ...st.config, env: { ...doc.state.env.cfg } } });
    const copy = cloneState(doc.state);
    await simClient.envRestore(copy.env, copy.body, copy.simTimeSec);
    simClient.pushEvent({
      t: 0, kind: 'world',
      text: `Loaded world "${doc.name}"${doc.readOnlyForAI ? ' (protected — the assistant cannot write to it)' : ''}.`,
    });
  },

  renameWorld: (id, name) => {
    const worlds = get().worlds.map((w) =>
      w.id === id ? { ...w, name: name.trim() || w.name, updatedAt: Date.now() } : w);
    worldStore.save(worlds);
    set({ worlds });
  },

  deleteWorld: async (id) => {
    if (id === MAIN_WORLD_ID) return;
    const st = get();
    const worlds = st.worlds.filter((w) => w.id !== id);
    worldStore.save(worlds);
    set({ worlds });
    if (st.activeWorldId === id) await get().switchWorld(MAIN_WORLD_ID);
  },

  syncActiveWorld: async () => {
    const st = get();
    const id = st.activeWorldId;
    if (!st.worlds.some((w) => w.id === id)) return;
    try {
      const r = await simClient.envQuery();
      const e = r.env as (EnvState & {
        bodyState?: BodyState; simTime?: number;
      }) | null;
      if (!e || !e.cfg) return;
      const state: SimState = {
        env: {
          cfg: { ...e.cfg },
          food: (e.food ?? []).map((f) => ({ ...f })),
          obstacles: (e.obstacles ?? []).map((o) => ({ ...o })),
          lights: (e.lights ?? []).map((o) => ({ ...o })),
          hazards: (e.hazards ?? []).map((o) => ({ ...o })),
          zones: (e.zones ?? []).map((z) => ({ ...z })),
          creatures: (e.creatures ?? []).map((c) => ({ ...c })),
        },
        body: e.bodyState ? { ...e.bodyState, visited: [...e.bodyState.visited] } : null,
        simTimeSec: e.simTime ?? 0,
      };
      const worlds = get().worlds.map((w) =>
        w.id === id ? { ...w, state, updatedAt: Date.now() } : w);
      worldStore.save(worlds);
      set({ worlds });
    } catch {
      /* the engine may not be running yet; the document keeps its last copy */
    }
  },

  revertWorld: async (id) => {
    const st = get();
    const doc = st.worlds.find((w) => w.id === id);
    if (!doc) return;
    const n = doc.aiEdits.length;
    const worlds = st.worlds.map((w) =>
      w.id === id
        ? { ...w, state: cloneState(w.baseline), aiEdits: [], updatedAt: Date.now() }
        : w);
    worldStore.save(worlds);
    set({ worlds });
    if (st.activeWorldId === id) {
      set({ config: { ...st.config, env: { ...doc.baseline.env.cfg } } });
      const base = cloneState(doc.baseline);
      await simClient.envRestore(base.env, base.body, base.simTimeSec);
    }
    simClient.pushEvent({
      t: 0, kind: 'world',
      text: `Reverted "${doc.name}" to its original state, discarding ${n} assistant edit(s).`,
    });
  },

  recordAiEdit: (tool, summary) => {
    const st = get();
    const id = st.activeWorldId;
    const worlds = st.worlds.map((w) =>
      w.id === id
        ? { ...w, aiEdits: [...w.aiEdits, { at: Date.now(), tool, summary }], updatedAt: Date.now() }
        : w);
    worldStore.save(worlds);
    set({ worlds });
  },

  bootSynthetic: async (scale = 1, seed = 20250822) => {
    set({ booting: true, bootError: null });
    try {
      const c = buildSyntheticConnectome({ seed, scale });
      const meta = await get().importConnectome(c, 'synthetic-demo');
      await get().activateStored(meta.id);
    } catch (err) {
      set({ bootError: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ booting: false });
    }
  },

  importConnectome: async (c, sourceId, opts) => {
    const validation = validateConnectome(c);
    const { compiled, binding } = compileConnectome(c, opts);
    const meta: StoredConnectomeMeta = {
      id: c.id,
      name: c.name,
      sourceId,
      provenance: c.provenance,
      stats: c.stats,
      modelAssumptions: c.modelAssumptions,
      validation,
      importedAt: Date.now(),
      approxBytes: estimateBytes(compiled),
    };
    await connectomeStore.put({ ...meta, compiled });
    await get().refreshLibrary();
    set({ lastValidation: validation });
    return meta;
  },

  importCompiled: async ({ compiled, stats, validation, modelAssumptions, sourceId }) => {
    const meta: StoredConnectomeMeta = {
      id: compiled.id,
      name: compiled.name,
      sourceId,
      provenance: compiled.provenance,
      stats,
      modelAssumptions,
      validation,
      importedAt: Date.now(),
      approxBytes: estimateBytes(compiled),
    };
    await connectomeStore.put({ ...meta, compiled });
    await get().refreshLibrary();
    set({ lastValidation: validation });
    return meta;
  },

  activateStored: async (id, opts) => {
    const rec = await connectomeStore.get(id);
    if (!rec) throw new Error('Connectome not found in local store: ' + id);
    let compiled = rec.compiled;
    let binding: IOBinding;
    if (opts) {
      // re-derive a subnetwork from the stored compiled form
      const sub = subsetCompiled(compiled, opts);
      compiled = sub.compiled;
      binding = sub.binding;
    } else {
      binding = deriveBinding(compiled);
    }
    activeCompiled = compiled;
    let cfg = get().config;

    // The default homeostatic drive is tuned for the small synthetic network.
    // A measured connectome is far more recurrent and saturates at that
    // setting, so lower it — and say so, rather than adjusting silently.
    if (compiled.provenance.kind === 'MEASURED' && cfg.driveTarget > 15) {
      cfg = { ...cfg, driveTarget: 12 };
      set({ config: cfg });
      simClient.pushEvent({
        t: 0, kind: 'info',
        text: 'Lowered total excitatory drive per neuron to 12 for this measured connectome ' +
          '(the default of 40 is tuned for the synthetic demo and saturates here). Adjust it in ORGANISM.',
      });
    }
    // freeze the pre-preset baseline for this substrate and drop any stacked
    // conditions — carrying them silently onto a new connectome would be a leak
    conditionBaseline = cfg;
    set({ conditionIds: [] });

    await simClient.init(compiled, binding, cfg);

    // continuity: restore the synaptic state saved by an earlier session
    if (get().resumeSynapticState) {
      try {
        const saved = await SessionRecorder.peekSynapticState(compiled.id);
        if (saved) {
          const r = await SessionRecorder.restoreSynapticState(compiled.id);
          simClient.pushEvent({ t: 0, kind: r.ok ? 'info' : 'error', text: r.message });
        }
      } catch (err) {
        simClient.pushEvent({
          t: 0, kind: 'error',
          text: 'Could not restore saved synaptic state: ' + (err instanceof Error ? err.message : String(err)),
        });
      }
    }
    if (get().recordActivations) {
      void recorder.start({
        connectomeId: compiled.id,
        connectomeName: compiled.name,
        provenanceKind: compiled.provenance.kind,
        provenanceLabel: compiled.provenance.label,
        regionNames: compiled.regionNames,
      });
    }

    set({
      activeMeta: rec,
      activeBinding: binding,
      activeStats: { n: compiled.n, m: compiled.m },
      lastValidation: rec.validation,
      running: false,
      selectedNeuron: null,
    });

    // Load the selected world document into the fresh engine. A world that has
    // never been populated (first run) adopts whatever the engine generated, so
    // MAIN starts as an honest copy of the real default environment.
    const st2 = get();
    const doc = st2.worlds.find((w) => w.id === st2.activeWorldId);
    if (doc) {
      const e = doc.state.env;
      const populated = e.food.length || e.obstacles.length
        || e.lights.length || e.hazards.length || e.zones.length;
      if (populated) {
        const copy = cloneState(doc.state);
        await simClient.envRestore(copy.env, copy.body, copy.simTimeSec);
      } else {
        await get().syncActiveWorld();
        const fresh = get().worlds.find((w) => w.id === st2.activeWorldId);
        if (fresh) {
          const worlds = get().worlds.map((w) =>
            w.id === fresh.id ? { ...w, baseline: cloneState(fresh.state) } : w);
          worldStore.save(worlds);
          set({ worlds });
        }
      }
    }
  },

  deleteStored: async (id) => {
    await connectomeStore.delete(id);
    await get().refreshLibrary();
    if (get().activeMeta?.id === id) set({ activeMeta: null, activeStats: null });
  },
}));

/** Re-derive IO bindings from a compiled connectome (declared labels are lost
 *  at compile time, so this recomputes them from the layout deterministically). */
function deriveBinding(cc: CompiledConnectome): IOBinding {
  const stored = bindingCache.get(cc);
  if (stored) return stored;
  const b = rebuildBinding(cc);
  bindingCache.set(cc, b);
  return b;
}

const bindingCache = new WeakMap<CompiledConnectome, IOBinding>();
export function cacheBinding(cc: CompiledConnectome, b: IOBinding) { bindingCache.set(cc, b); }

import { SENSOR_CHANNELS, MOTOR_CHANNELS } from '../core/sim/io';
import { RNG, hashSeed } from '../core/sim/rng';

function rebuildBinding(cc: CompiledConnectome): IOBinding {
  // Prefer the synthetic dataset's own layer naming when it is present.
  const isSynthetic = cc.provenance.kind === 'SYNTHETIC';
  const byRegion = (re: RegExp) => {
    const out: number[] = [];
    for (let i = 0; i < cc.n; i++) if (re.test(cc.regionNames[cc.regionOf[i]])) out.push(i);
    return out;
  };
  if (isSynthetic) {
    const ret = byRegion(/OPTIC_INPUT/);
    const orn = byRegion(/ANTENNAL_INPUT/);
    const prop = byRegion(/PROPRIO_INPUT/);
    const noci = byRegion(/NOCI_INPUT/);
    const mn = byRegion(/^MOTOR$/);
    const bins = SENSOR_CHANNELS.filter((s) => s.group === 'vision').length;
    const per = Math.max(1, Math.floor(ret.length / bins));
    const sensors = SENSOR_CHANNELS.map((s) => {
      if (s.group === 'vision') {
        const b = Number(s.key.slice(3));
        return { key: s.key, neurons: Uint32Array.from(ret.slice(b * per, (b + 1) * per)) };
      }
      if (s.key === 'chemL') return { key: s.key, neurons: Uint32Array.from(orn.filter((_, i) => i % 2 === 0)) };
      if (s.key === 'chemR') return { key: s.key, neurons: Uint32Array.from(orn.filter((_, i) => i % 2 === 1)) };
      if (s.key === 'propV') return { key: s.key, neurons: Uint32Array.from(prop.slice(0, 6)) };
      if (s.key === 'propW') return { key: s.key, neurons: Uint32Array.from(prop.slice(6, 12)) };
      if (s.key === 'propE') return { key: s.key, neurons: Uint32Array.from(prop.slice(12)) };
      return { key: s.key, neurons: Uint32Array.from(noci) };
    });
    const cut1 = Math.floor(mn.length * 0.45);
    const cut2 = Math.floor(mn.length * 0.9);
    const motors = [
      { key: 'mL', neurons: Uint32Array.from(mn.slice(0, cut1)) },
      { key: 'mR', neurons: Uint32Array.from(mn.slice(cut1, cut2)) },
      { key: 'stop', neurons: Uint32Array.from(mn.slice(cut2)) },
    ];
    return {
      strategy: 'declared',
      scaffold: true,
      note:
        'Sensor/motor sites come from the synthetic generator. They are a design choice of the ' +
        'demo dataset, not a biological mapping.',
      sensors,
      motors,
    };
  }
  const rng = new RNG(hashSeed(cc.id));
  const order = Array.from({ length: cc.n }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const fan = Math.max(4, Math.min(64, Math.floor(cc.n / 400)));
  let cur = 0;
  const take = (k: number) => Uint32Array.from(order.slice(cur, (cur += k)));
  const sensors = SENSOR_CHANNELS.map((s) => ({ key: s.key, neurons: take(fan) }));
  const motors = MOTOR_CHANNELS.map((s) => ({ key: s.key, neurons: take(fan) }));
  return {
    strategy: 'auto-random',
    scaffold: true,
    note:
      'SCAFFOLD: this dataset declares no sensory or motor sites. Channels were attached to a ' +
      'seeded arbitrary neuron subset so the network can be embodied at all. These bindings are ' +
      'an experimental choice made by this software and are not biological.',
    sensors,
    motors,
  };
}

/** Filtered subnetwork extracted from an already-compiled connectome. */
export function subsetCompiled(cc: CompiledConnectome, opts: CompileOptions): { compiled: CompiledConnectome; binding: IOBinding } {
  const regionSet = opts.regions?.length ? new Set(opts.regions) : null;
  const typeSet = opts.types?.length ? new Set(opts.types) : null;
  const keep: number[] = [];
  for (let i = 0; i < cc.n; i++) {
    if (regionSet && !regionSet.has(cc.regionNames[cc.regionOf[i]])) continue;
    if (typeSet && !typeSet.has(cc.typeNames[cc.typeOf[i]])) continue;
    keep.push(i);
  }
  const max = opts.maxNeurons ?? Infinity;
  let sel = keep;
  if (keep.length > max) {
    const step = keep.length / max;
    sel = [];
    for (let i = 0; sel.length < max; i += step) sel.push(keep[Math.floor(i)]);
  }
  const remap = new Int32Array(cc.n).fill(-1);
  sel.forEach((old, i) => { remap[old] = i; });
  const n = sel.length;

  const src: number[] = [];
  const dst: number[] = [];
  const w: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n; i++) {
    const old = sel[i];
    for (let e = cc.rowStart[old]; e < cc.rowStart[old + 1]; e++) {
      const t = remap[cc.colIdx[e]];
      if (t < 0) continue;
      src.push(i); dst.push(t); w.push(cc.weight[e]); d.push(cc.delay[e]);
    }
  }
  const m = src.length;
  const rowStart = new Uint32Array(n + 1);
  for (let i = 0; i < m; i++) rowStart[src[i] + 1]++;
  for (let i = 0; i < n; i++) rowStart[i + 1] += rowStart[i];
  const cursor = Uint32Array.from(rowStart.subarray(0, n));
  const colIdx = new Uint32Array(m);
  const weight = new Float32Array(m);
  const delay = new Uint16Array(m);
  const edgeSource = new Uint32Array(m);
  for (let i = 0; i < m; i++) {
    const p = cursor[src[i]]++;
    colIdx[p] = dst[i]; weight[p] = w[i]; delay[p] = d[i]; edgeSource[p] = src[i];
  }
  const compiled: CompiledConnectome = {
    id: cc.id + '#sub' + n,
    name: cc.name + ' (subnetwork)',
    n, m,
    ids: sel.map((i) => cc.ids[i]),
    typeOf: Uint16Array.from(sel.map((i) => cc.typeOf[i])),
    regionOf: Uint16Array.from(sel.map((i) => cc.regionOf[i])),
    typeNames: cc.typeNames,
    regionNames: cc.regionNames,
    posX: Float32Array.from(sel.map((i) => cc.posX[i])),
    posY: Float32Array.from(sel.map((i) => cc.posY[i])),
    posZ: Float32Array.from(sel.map((i) => cc.posZ[i])),
    rowStart, colIdx, weight, delay, edgeSource,
    provenance: { ...cc.provenance, notes: (cc.provenance.notes ?? '') + ' Subnetwork extracted locally (DERIVED).' },
  };
  return { compiled, binding: rebuildBinding(compiled) };
}

export { DATASET_SOURCES };
