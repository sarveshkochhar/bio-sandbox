import { DEFAULT_ENV, type EnvState, type EnvConfig } from './environment';
import type { BodyState } from './body';

/**
 * Worlds — the sandbox boundary for the lab assistant.
 *
 * A world is a *document*: a complete, self-contained copy of the running
 * simulation — the arena configuration, every built-in object, every custom
 * zone, the organism itself (position, heading, energy, what it has eaten and
 * where it has been) and the simulation clock. Exactly one world is loaded into
 * the engine at a time; switching worlds swaps all of it.
 *
 * NOT copied per world: the connectome and its synaptic weights. Those are the
 * organism's nervous system, they are shared across worlds, they can reach
 * millions of edges (far past what a world document can hold), and the
 * assistant is forbidden from touching them in the first place. They have their
 * own continuity store — see core/data/session.
 *
 * MAIN is the real simulation and is `readOnlyForAI`. Every other world is a
 * sandbox forked from another world's contents. The assistant may write to the
 * active world only, and only when that world is a sandbox — enforced in the
 * tool dispatcher, not by prompting. So the assistant edits a copy, never the
 * original, and edits made in one world are invisible to every other world.
 */

/** Everything a world carries: the arena, the organism, and the clock. */
export interface SimState {
  env: EnvState;
  /** null until the world has been loaded once and the organism captured */
  body: BodyState | null;
  simTimeSec: number;
}

export const MAIN_WORLD_ID = 'main';

export interface WorldDoc {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** id of the world this one was copied from; null for MAIN */
  forkedFrom: string | null;
  /** MAIN: the assistant is refused write access to this document */
  readOnlyForAI: boolean;
  /** the simulation at creation — what REVERT restores */
  baseline: SimState;
  /** the simulation now */
  state: SimState;
  /** every assistant write applied to this world, newest last */
  aiEdits: { at: number; tool: string; summary: string }[];
}

/** An empty arena state for a given config; objects are generated on load. */
export function emptyEnvState(cfg: EnvConfig = DEFAULT_ENV): EnvState {
  return { cfg: { ...cfg }, food: [], obstacles: [], lights: [], hazards: [], zones: [], creatures: [] };
}

export function emptyState(cfg: EnvConfig = DEFAULT_ENV): SimState {
  return { env: emptyEnvState(cfg), body: null, simTimeSec: 0 };
}

export function cloneEnvState(s: EnvState): EnvState {
  return {
    cfg: { ...s.cfg },
    food: s.food.map((f) => ({ ...f })),
    obstacles: s.obstacles.map((o) => ({ ...o })),
    lights: s.lights.map((o) => ({ ...o })),
    hazards: s.hazards.map((o) => ({ ...o })),
    zones: s.zones.map((z) => ({ ...z })),
    creatures: (s.creatures ?? []).map((c) => ({ ...c })),
  };
}

export function cloneState(s: SimState): SimState {
  return {
    env: cloneEnvState(s.env),
    body: s.body ? { ...s.body, visited: [...s.body.visited] } : null,
    simTimeSec: s.simTimeSec,
  };
}

export function makeMainWorld(state: SimState = emptyState()): WorldDoc {
  const now = Date.now();
  return {
    id: MAIN_WORLD_ID,
    name: 'Main environment',
    createdAt: now,
    updatedAt: now,
    forkedFrom: null,
    readOnlyForAI: true,
    baseline: cloneState(state),
    state: cloneState(state),
    aiEdits: [],
  };
}

/** Fork a world: the new document starts as a full copy of the source's contents. */
export function forkWorld(source: WorldDoc, name: string): WorldDoc {
  const now = Date.now();
  return {
    id: `w_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: now,
    updatedAt: now,
    forkedFrom: source.id,
    readOnlyForAI: false,
    baseline: cloneState(source.state),
    state: cloneState(source.state),
    aiEdits: [],
  };
}

// v2: a world carries the whole simulation (arena + organism + clock), not just
// the arena. v1 documents have an incompatible shape and are discarded.
const KEY = 'bio.worlds.v2';
const ACTIVE_KEY = 'bio.worlds.active';

export const worldStore = {
  load(): WorldDoc[] {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const list = JSON.parse(raw) as WorldDoc[];
      if (!Array.isArray(list)) return [];
      // Drop anything that does not match the current shape rather than letting
      // a half-read document reach the engine.
      return list.filter((w) => w && w.id && w.state?.env?.cfg && w.baseline?.env?.cfg);
    } catch {
      return [];
    }
  },
  save(worlds: WorldDoc[]) {
    try {
      localStorage.setItem(KEY, JSON.stringify(worlds));
    } catch {
      /* quota — worlds stay in memory for this session */
    }
  },
  loadActiveId(): string {
    return localStorage.getItem(ACTIVE_KEY) ?? MAIN_WORLD_ID;
  },
  saveActiveId(id: string) {
    try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* ignore */ }
  },
};
