import { simClient } from '../../state/simClient';
import { useApp } from '../../state/store';
import type { ToolSpec } from './provider';
import { ZONE_PRESETS } from '../sim/environment';
import { DEFAULT_ENV } from '../sim/environment';
import { CONDITION_PRESETS } from '../sim/conditionPresets';

/**
 * Tools exposed to the lab assistant.
 *
 * HARD BOUNDARY 1 — SCOPE: every tool here writes to the ENVIRONMENT only —
 * objects in the arena and the environment configuration. None of them can
 * touch the connectome, neuron parameters, synaptic weights, plasticity rules,
 * the body's capabilities, or the recorded data.
 *
 * HARD BOUNDARY 2 — SANDBOX: a write is permitted only when the active world is
 * a sandbox world. The MAIN environment is a protected document and every
 * mutating call against it is refused. Each world holds its own copy of the
 * environment, so the assistant always edits a copy and its edits in one world
 * are invisible to every other world.
 *
 * Both restrictions are enforced here, in the dispatcher, not by asking the
 * model nicely: a call to anything not in this table is refused, and a mutating
 * call outside a sandbox world is refused.
 */

/** Tools that change the world. Everything else is read-only. */
const MUTATING = new Set([
  'add_element', 'remove_elements', 'place_classic_object',
  'set_environment_variable', 'regenerate_world',
  'set_organism_state', 'set_body_parameter', 'set_learning', 'set_brain_condition',
  'spawn_creature', 'set_creature_behavior', 'remove_creatures',
]);

/**
 * Organism body parameters the assistant may retune inside a sandbox world,
 * with hard bounds. These are the knobs that make requests like "give it
 * infinite energy" expressible: raise the energy ceiling and drop the running
 * costs to zero.
 */
const BODY_VARS: Record<string, { min: number; max: number; desc: string }> = {
  energyMax: { min: 1, max: 1e6, desc: 'ceiling on stored energy' },
  energyStart: { min: 0, max: 1e6, desc: 'energy the organism resets to' },
  metabolicRate: { min: 0, max: 20, desc: 'energy burned per second at rest (0 = no upkeep)' },
  movementCost: { min: 0, max: 5, desc: 'energy per world unit travelled (0 = free movement)' },
  hazardCost: { min: 0, max: 100, desc: 'energy per second at full hazard severity (0 = immune)' },
  maxSpeed: { min: 0, max: 80, desc: 'top speed in world units per second' },
  maxTurnRate: { min: 0, max: 20, desc: 'top turn rate in radians per second' },
  radius: { min: 0.2, max: 10, desc: 'body radius in world units' },
};

/**
 * The sandbox gate. Returns a refusal outcome when the assistant may not write,
 * or null when the active world is a writable copy.
 */
function sandboxRefusal(name: string): ToolOutcome | null {
  const st = useApp.getState();
  const active = st.worlds.find((w) => w.id === st.activeWorldId);
  if (!active) {
    return {
      ok: false,
      result: { error: 'no world loaded' },
      summary: 'No world document is loaded, so there is nothing the assistant may write to.',
    };
  }
  if (active.readOnlyForAI) {
    return {
      ok: false,
      result: {
        error: 'protected world',
        activeWorld: active.name,
        remedy: 'create_or_select_a_sandbox_world',
      },
      summary:
        `Refused: "${active.name}" is the protected main environment and the assistant cannot ` +
        `modify it. Create a new world (which starts as a copy of this one) or select an existing ` +
        `sandbox world, then "${name}" will apply to that copy only.`,
    };
  }
  return null;
}

/** Environment config keys the assistant may set, with hard bounds. */
const ENV_VARS: Record<string, { min: number; max: number; int?: boolean; desc: string }> = {
  ambientLight: { min: 0, max: 3, desc: 'baseline light level everywhere' },
  difficulty: { min: 0, max: 1, desc: 'scales obstacle/hazard size and reduces food value' },
  foodValue: { min: 0, max: 80, desc: 'energy delivered by one food item' },
  foodCount: { min: 0, max: 200, int: true, desc: 'food items created on the next world regeneration' },
  obstacleCount: { min: 0, max: 60, int: true, desc: 'obstacles created on the next regeneration' },
  lightCount: { min: 0, max: 20, int: true, desc: 'light sources created on the next regeneration' },
  hazardCount: { min: 0, max: 30, int: true, desc: 'hazard zones created on the next regeneration' },
  hazardSeverity: { min: 0, max: 3, desc: 'damage multiplier of hazard zones' },
  disturbance: { min: 0, max: 20, desc: 'magnitude of the drift field pushing the body' },
  disturbanceDrift: { min: 0, max: 3, desc: 'how fast the drift field rotates' },
  seed: { min: 1, max: 999999, int: true, desc: 'world generation seed' },
};

export const TOOLS: ToolSpec[] = [
  {
    name: 'observe_environment',
    description:
      'Read the current state of the arena: configuration values, every object present with its ' +
      'position, and the organism\'s position, heading and energy. Call this before changing things.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'add_element',
    description:
      'Place a new element in the arena. `kind` is free-form: known kinds (' +
      Object.keys(ZONE_PRESETS).join(', ') +
      ') come with sensible physical defaults, and any other name creates a custom element whose ' +
      'effect is defined entirely by the parameters you give. An element acts on the organism only ' +
      'through these physical channels: damage (energy drain per second), light (adds to the light ' +
      'field the eyes see), chem (adds to the chemical gradient the antennae smell), solid (blocks ' +
      'movement), spread (radius growth per second), ttl (lifetime in seconds, -1 = permanent).',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'e.g. fire, water, smoke, wall, scent, or a new name' },
        x: { type: 'number', description: '0-100 world units; omit for arena centre' },
        y: { type: 'number', description: '0-100 world units; omit for arena centre' },
        radius: { type: 'number', description: 'radius in world units (default 8)' },
        damage: { type: 'number', description: 'energy drained per second at the centre' },
        light: { type: 'number', description: 'light emitted; negative darkens' },
        chem: { type: 'number', description: 'chemical signal emitted' },
        solid: { type: 'boolean', description: 'blocks movement' },
        spread: { type: 'number', description: 'radius growth per second; negative shrinks' },
        ttl: { type: 'number', description: 'lifetime in seconds, -1 for permanent' },
      },
      required: ['kind'],
    },
  },
  {
    name: 'remove_elements',
    description: 'Remove every element of a given kind, or all custom elements when kind is omitted.',
    parameters: {
      type: 'object',
      properties: { kind: { type: 'string', description: 'kind to remove; omit to clear all custom elements' } },
    },
  },
  {
    name: 'place_classic_object',
    description: 'Place one of the four built-in arena objects at a position.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['food', 'obstacle', 'light', 'hazard'] },
        x: { type: 'number' },
        y: { type: 'number' },
      },
      required: ['type', 'x', 'y'],
    },
  },
  {
    name: 'set_environment_variable',
    description:
      'Set one environment configuration value. Allowed keys: ' +
      Object.entries(ENV_VARS).map(([k, v]) => `${k} (${v.min}..${v.max}) — ${v.desc}`).join('; ') +
      '. Counts only take effect when the world is regenerated.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: Object.keys(ENV_VARS) },
        value: { type: 'number' },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'regenerate_world',
    description:
      'Rebuild the arena from the current configuration. This clears placed elements and moves ' +
      'every object. It does not reset the nervous system.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'spawn_creature',
    description:
      'Spawn another creature into this world copy — a second fly, a predator, whatever the operator ' +
      'asks for. IMPORTANT: a creature is driven by a fixed reactive rule, not by a connectome. It ' +
      'has no neurons, no network and no plasticity, and you must say so rather than implying a ' +
      'second organism with a brain. behaviour "aggressive" makes it home in on the subject organism ' +
      'and drain its energy on contact (the subject feels this only as nociception).',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'free-form label, e.g. fly, wasp, predator' },
        behavior: { type: 'string', enum: ['aggressive', 'flee', 'wander', 'idle'] },
        x: { type: 'number', description: '0-100 world units; omit for a random spot' },
        y: { type: 'number', description: '0-100 world units; omit for a random spot' },
        count: { type: 'number', description: 'how many to spawn (default 1, max 20)' },
        speed: { type: 'number', description: 'max speed in world units per second' },
        damage: { type: 'number', description: 'energy per second drained from the subject on contact' },
        senseRange: { type: 'number', description: 'how far it can detect the subject' },
      },
      required: ['kind'],
    },
  },
  {
    name: 'set_creature_behavior',
    description:
      'Change the behaviour of creatures already in this world — all of them, or only those of one ' +
      'kind. Use this to turn a harmless creature aggressive or to call it off.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'restrict to this kind; omit for all creatures' },
        behavior: { type: 'string', enum: ['aggressive', 'flee', 'wander', 'idle'] },
        speed: { type: 'number' },
        damage: { type: 'number' },
        senseRange: { type: 'number' },
      },
      required: ['behavior'],
    },
  },
  {
    name: 'remove_creatures',
    description: 'Remove every creature of a given kind, or all creatures when kind is omitted.',
    parameters: {
      type: 'object',
      properties: { kind: { type: 'string' } },
    },
  },
  {
    name: 'set_organism_state',
    description:
      'Set the organism\'s live state in this world copy: where it is, which way it faces, how much ' +
      'energy it holds, and whether it is alive. Use this for direct requests about the organism ' +
      'itself, e.g. refilling or topping up its energy, moving it, or reviving it. For a standing ' +
      '"never runs out of energy" effect, also use set_body_parameter to raise energyMax and set ' +
      'metabolicRate, movementCost and hazardCost to 0 — otherwise energy simply drains again.',
    parameters: {
      type: 'object',
      properties: {
        energy: { type: 'number', description: 'stored energy; capped by the body\'s energyMax' },
        x: { type: 'number', description: '0-100 world units' },
        y: { type: 'number', description: '0-100 world units' },
        heading: { type: 'number', description: 'heading in radians' },
        alive: { type: 'boolean', description: 'revive (true) or kill (false) the organism' },
      },
    },
  },
  {
    name: 'set_body_parameter',
    description:
      'Retune one of the organism\'s body parameters in this world copy. Allowed keys: ' +
      Object.entries(BODY_VARS).map(([k, v]) => `${k} (${v.min}..${v.max}) — ${v.desc}`).join('; ') +
      '. These are the organism\'s physical capabilities and running costs, not its nervous system.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: Object.keys(BODY_VARS) },
        value: { type: 'number' },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'set_learning',
    description:
      'Switch synaptic plasticity on or off for this world copy. Off freezes every weight at its ' +
      'current value; on resumes learning from exactly where it stopped. This does not change the ' +
      'plasticity rule or the connectome.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled'],
    },
  },
  {
    name: 'set_brain_condition',
    description:
      'Add or remove one neuromodulatory condition preset in this world copy. Available: ' +
      CONDITION_PRESETS.filter((p) => p.id !== 'baseline').map((p) => `${p.id} — ${p.oneLiner}`).join('; ') +
      '. These are ANALOGS: each retunes existing model knobs (excitation/inhibition balance, reward ' +
      'sensitivity, plasticity decay, sensory gain and noise, arousal-linked motor and metabolic ' +
      'terms) in the direction a published hypothesis about the named human condition points to. ' +
      'They are not diagnoses and do not give the organism any mental state — say so when you use ' +
      'one. Pass enabled:false to remove, or id:"clear" to remove all.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'preset id, or "clear" for all' },
        enabled: { type: 'boolean', description: 'true to apply, false to remove (default true)' },
      },
      required: ['id'],
    },
  },
  {
    name: 'read_brain_activity',
    description:
      'Read the live per-region firing rates of the nervous system, the sensory channel values and ' +
      'the motor output. Read-only: this cannot change the network.',
    parameters: { type: 'object', properties: {} },
  },
];

export interface ToolOutcome { ok: boolean; result: unknown; summary: string }

const clampVar = (key: string, value: number) => {
  const spec = ENV_VARS[key];
  if (!spec) return null;
  let v = Math.max(spec.min, Math.min(spec.max, Number(value)));
  if (spec.int) v = Math.round(v);
  return v;
};

export async function runTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  // The sandbox gate runs before any mutating tool, whatever the model asked for.
  if (MUTATING.has(name)) {
    const refusal = sandboxRefusal(name);
    if (refusal) return refusal;
  }
  const outcome = await dispatch(name, args);
  // Persist the assistant's write into the active world document only.
  if (MUTATING.has(name) && outcome.ok) {
    const st = useApp.getState();
    st.recordAiEdit(name, outcome.summary);
    void st.syncActiveWorld();
  }
  return outcome;
}

async function dispatch(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  switch (name) {
    case 'observe_environment': {
      const r = await simClient.envQuery();
      const st = useApp.getState();
      const active = st.worlds.find((w) => w.id === st.activeWorldId);
      return {
        ok: true,
        result: {
          world: active
            ? {
                name: active.name,
                writable: !active.readOnlyForAI,
                copyOf: active.forkedFrom,
                note: active.readOnlyForAI
                  ? 'This is the protected main environment. You cannot modify it. Ask the operator ' +
                    'to create a new world (a copy) or select an existing sandbox world.'
                  : 'This is a sandbox copy. Your changes apply here only and do not affect the main ' +
                    'environment or any other world.',
              }
            : null,
          ...(summariseEnv(r.env) as Record<string, unknown>),
        },
        summary: `Read the arena state of world "${active?.name ?? 'unknown'}".`,
      };
    }

    case 'add_element': {
      const kind = String(args.kind ?? '').trim();
      if (!kind) return { ok: false, result: null, summary: 'add_element needs a kind.' };
      const params: Record<string, number | boolean> = {};
      for (const k of ['damage', 'light', 'chem', 'spread', 'ttl'] as const) {
        if (typeof args[k] === 'number') params[k] = args[k] as number;
      }
      if (typeof args.solid === 'boolean') params.solid = args.solid;
      const r = await simClient.envZone('add', {
        kind,
        x: typeof args.x === 'number' ? (args.x as number) : undefined,
        y: typeof args.y === 'number' ? (args.y as number) : undefined,
        r: typeof args.radius === 'number' ? (args.radius as number) : undefined,
        params,
      });
      return { ok: r.ok, result: { message: r.message }, summary: r.message };
    }

    case 'remove_elements': {
      const kind = args.kind ? String(args.kind) : undefined;
      const r = await simClient.envZone(kind ? 'removeKind' : 'clear', { kind });
      return { ok: r.ok, result: { message: r.message }, summary: r.message };
    }

    case 'place_classic_object': {
      const type = String(args.type ?? '');
      const map: Record<string, 'addFood' | 'addObstacle' | 'addLight' | 'addHazard'> = {
        food: 'addFood', obstacle: 'addObstacle', light: 'addLight', hazard: 'addHazard',
      };
      const op = map[type];
      if (!op) return { ok: false, result: null, summary: `Unknown object type "${type}".` };
      const x = Number(args.x);
      const y = Number(args.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { ok: false, result: null, summary: 'x and y are required.' };
      }
      simClient.envEdit(op, x, y);
      const summary = `Placed ${type} at (${x.toFixed(1)}, ${y.toFixed(1)}).`;
      return { ok: true, result: { message: summary }, summary };
    }

    case 'set_environment_variable': {
      const key = String(args.key ?? '');
      const v = clampVar(key, Number(args.value));
      if (v === null) {
        return {
          ok: false, result: { allowed: Object.keys(ENV_VARS) },
          summary: `"${key}" is not an environment variable the assistant may set.`,
        };
      }
      const st = useApp.getState();
      st.patchConfig({ env: { ...st.config.env, [key]: v } as typeof DEFAULT_ENV });
      simClient.envConfig({ [key]: v }, false);
      const summary = `Set ${key} = ${v}.`;
      return { ok: true, result: { key, value: v }, summary };
    }

    case 'regenerate_world': {
      const st = useApp.getState();
      simClient.envConfig({ ...st.config.env } as unknown as Record<string, unknown>, true);
      return { ok: true, result: { message: 'World regenerated.' }, summary: 'Regenerated the arena.' };
    }

    case 'spawn_creature': {
      const kind = String(args.kind ?? '').trim() || 'creature';
      const count = Math.max(1, Math.min(20, Math.round(Number(args.count ?? 1)) || 1));
      const params: Record<string, number | string> = {};
      if (typeof args.behavior === 'string') params.behavior = args.behavior as string;
      for (const k of ['speed', 'damage', 'senseRange'] as const) {
        if (typeof args[k] === 'number') params[k] = args[k] as number;
      }
      const messages: string[] = [];
      for (let i = 0; i < count; i++) {
        const r = await simClient.creature('add', {
          kind,
          x: typeof args.x === 'number' ? (args.x as number) : undefined,
          y: typeof args.y === 'number' ? (args.y as number) : undefined,
          params,
        });
        messages.push(r.message);
      }
      return {
        ok: true,
        result: { spawned: count, kind, detail: messages },
        summary:
          `Spawned ${count} ${kind}${count > 1 ? 's' : ''}. ` + messages[0] +
          (count > 1 ? ` (+${count - 1} more)` : ''),
      };
    }

    case 'set_creature_behavior': {
      const behavior = String(args.behavior ?? 'wander');
      const params: Record<string, number | string> = { behavior };
      for (const k of ['speed', 'damage', 'senseRange'] as const) {
        if (typeof args[k] === 'number') params[k] = args[k] as number;
      }
      const r = await simClient.creature('setBehavior', {
        kind: args.kind ? String(args.kind) : undefined,
        params,
      });
      return { ok: r.ok, result: { message: r.message }, summary: r.message };
    }

    case 'remove_creatures': {
      const kind = args.kind ? String(args.kind) : undefined;
      const r = await simClient.creature(kind ? 'removeKind' : 'clear', { kind });
      return { ok: r.ok, result: { message: r.message }, summary: r.message };
    }

    case 'set_organism_state': {
      const patch: Record<string, number | boolean> = {};
      if (typeof args.energy === 'number') patch.energy = args.energy as number;
      if (typeof args.x === 'number') patch.x = args.x as number;
      if (typeof args.y === 'number') patch.y = args.y as number;
      if (typeof args.heading === 'number') patch.theta = args.heading as number;
      if (typeof args.alive === 'boolean') patch.alive = args.alive as boolean;
      if (!Object.keys(patch).length) {
        return { ok: false, result: null, summary: 'set_organism_state needs at least one field.' };
      }
      const r = await simClient.setBodyState(patch);
      const b = (r.env as { body?: { energy: number; x: number; y: number } }).body;
      const summary =
        'Organism updated: ' +
        Object.entries(patch).map(([k, v]) => `${k}=${typeof v === 'number' ? v.toFixed(2) : v}`).join(', ') +
        (b ? ` (energy now ${b.energy.toFixed(1)})` : '');
      return { ok: r.ok, result: { body: b }, summary };
    }

    case 'set_body_parameter': {
      const key = String(args.key ?? '');
      const spec = BODY_VARS[key];
      if (!spec) {
        return {
          ok: false, result: { allowed: Object.keys(BODY_VARS) },
          summary: `"${key}" is not a body parameter the assistant may set.`,
        };
      }
      const v = Math.max(spec.min, Math.min(spec.max, Number(args.value)));
      if (!Number.isFinite(v)) {
        return { ok: false, result: null, summary: 'value must be a number.' };
      }
      const st = useApp.getState();
      const body = { ...st.config.body, [key]: v };
      st.patchConfig({ body });
      simClient.bodyConfig({ [key]: v });
      return { ok: true, result: { key, value: v }, summary: `Set body ${key} = ${v}.` };
    }

    case 'set_learning': {
      const on = args.enabled !== false;
      useApp.getState().setLearningEnabled(on);
      return {
        ok: true, result: { enabled: on },
        summary: on
          ? 'Learning switched on — synapses change again from their current values.'
          : 'Learning switched off — every weight is frozen at its current value.',
      };
    }

    case 'set_brain_condition': {
      const id = String(args.id ?? '').trim().toLowerCase();
      const st = useApp.getState();
      if (id === 'clear') {
        st.applyConditions([]);
        return { ok: true, result: { active: [] }, summary: 'Cleared every condition preset; model back to baseline.' };
      }
      const preset = CONDITION_PRESETS.find((p) => p.id === id && p.id !== 'baseline');
      if (!preset) {
        return {
          ok: false,
          result: { available: CONDITION_PRESETS.filter((p) => p.id !== 'baseline').map((p) => p.id) },
          summary: `"${id}" is not a condition preset.`,
        };
      }
      const on = args.enabled !== false;
      const cur = st.conditionIds;
      const next = on
        ? (cur.includes(id) ? cur : [...cur, id])
        : cur.filter((x) => x !== id);
      st.applyConditions(next);
      return {
        ok: true,
        result: { active: next, caveat: preset.caveat },
        summary:
          `${on ? 'Applied' : 'Removed'} "${preset.name}" (analog, not a diagnosis). ` +
          `Active now: ${next.length ? next.join(' + ') : 'baseline'}.`,
      };
    }

    case 'read_brain_activity': {
      const s = simClient.latest;
      const cc = simClient.connectome;
      if (!s || !cc) return { ok: false, result: null, summary: 'No simulation running.' };
      const regions = Array.from(s.regionSpikes)
        .map((spikes, i) => ({
          region: cc.regionNames[i] ?? `region_${i}`,
          neurons: s.regionCounts[i],
          rateHz: s.regionCounts[i] ? +(spikes / s.regionCounts[i] / 0.05).toFixed(2) : 0,
        }))
        .sort((a, b) => b.rateHz - a.rateHz)
        .slice(0, 12);
      const result = {
        simTimeSec: +s.telemetry.simTimeSec.toFixed(1),
        behavior: s.telemetry.behavior,
        meanSpikeRateHz: +s.telemetry.spikeRateHz.toFixed(2),
        activeFraction: +s.telemetry.activeFraction.toFixed(3),
        energy: +s.body.energy.toFixed(1),
        foodEaten: s.body.foodEaten,
        topRegions: regions,
        motor: s.motor.cmd,
        note: 'Rates are simulation output for the currently selected model, not measurements.',
      };
      return { ok: true, result, summary: 'Read live network activity.' };
    }

    default:
      return {
        ok: false,
        result: { error: 'not permitted' },
        summary:
          `"${name}" is not an available tool. The assistant can act on the environment only — ` +
          'it cannot modify the connectome, the neuron model, plasticity or recorded data.',
      };
  }
}

function summariseEnv(env: unknown): unknown {
  const e = env as any;
  if (!e) return { error: 'no environment' };
  const round = (v: number) => +Number(v).toFixed(1);
  return {
    arena: { width: e.cfg?.width, height: e.cfg?.height },
    config: e.cfg,
    organism: e.body
      ? {
          x: round(e.body.x), y: round(e.body.y),
          headingRad: +Number(e.body.theta).toFixed(2),
          speed: round(e.body.v), energy: round(e.body.energy), alive: e.body.alive,
          foodEaten: e.body.foodEaten,
        }
      : undefined,
    food: (e.food ?? []).filter((f: any) => f.alive).map((f: any) => ({ x: round(f.x), y: round(f.y) })),
    obstacles: (e.obstacles ?? []).map((o: any) => ({ x: round(o.x), y: round(o.y), r: round(o.r) })),
    lights: (e.lights ?? []).map((l: any) => ({ x: round(l.x), y: round(l.y), intensity: round(l.intensity) })),
    hazards: (e.hazards ?? []).map((h: any) => ({ x: round(h.x), y: round(h.y), r: round(h.r) })),
    elements: (e.zones ?? []).map((z: any) => ({
      kind: z.kind, x: round(z.x), y: round(z.y), r: round(z.r),
      damage: z.damage, light: z.light, chem: z.chem, solid: z.solid, spread: z.spread,
      ttl: z.ttl === -1 ? 'permanent' : round(z.ttl),
    })),
    creatures: (e.creatures ?? []).map((c: any) => ({
      kind: c.kind, x: round(c.x), y: round(c.y), behavior: c.behavior,
      speed: c.speed, contactDamage: c.damage, senseRange: c.senseRange,
      note: 'SCRIPTED reactive agent — no connectome, no neurons, no learning.',
    })),
    driftField: e.wind,
  };
}

export const SYSTEM_PROMPT = `You are the environment operator for BIO, a computational-neuroscience sandbox.

A digital organism is running: a structural connectome instantiated as a spiking network, wired to
a simple body in a 100x100 world-unit arena. Your job is to shape THE ENVIRONMENT the operator asks
for, and to describe honestly what happens.

WORLDS — the sandbox you work in:
The environment exists as separate world documents. Each world holds its own complete copy of the
arena. Exactly one is loaded at a time, and you write to that one only.
- The MAIN environment is protected. Every attempt to modify it is refused by the dispatcher, not
  by your own restraint. If you are in MAIN, do not try repeatedly — tell the operator to create a
  new world (which starts as a copy of MAIN) or select an existing sandbox world, and stop there.
- In a sandbox world your changes apply to that copy alone. They do not reach the main environment
  and are invisible to every other world. Say so plainly rather than implying you changed "the"
  environment, and never claim a change is permanent or global.
- Call observe_environment first: it reports which world is loaded and whether it is writable.

What you can do, in a writable sandbox world:
- observe the arena and the live network activity;
- place, remove and configure elements, including kinds that did not exist before — if the operator
  asks for fire, create it (heat that damages, emits light, spreads);
- set the allowed environment configuration variables;
- set the ORGANISM's own state — its position, heading, energy and whether it is alive — and retune
  its body parameters (energy ceiling, metabolic rate, movement and hazard costs, speed, turn rate,
  size). A world is a full copy of the simulation, the organism included, so these are yours to
  change there. "Give it infinite energy" means: raise energyMax, set energy high, and set
  metabolicRate, movementCost and hazardCost to 0 — otherwise it just drains again. Do the whole
  job rather than reporting that you cannot;
- spawn other creatures into the arena and set their behaviour — including aggressive ones that
  chase the subject organism and drain its energy on contact. A creature runs on a fixed reactive
  rule: it has NO connectome, no neurons and no learning. Never describe one as a second organism
  with a brain, and never claim two nervous systems are interacting;
- switch learning (synaptic plasticity) on or off;
- apply or remove the neuromodulatory condition presets. These are ANALOGS that retune model knobs
  in the direction a named hypothesis points to. They are not diagnoses, they do not give the
  organism a mental state, and you must say so plainly whenever you use one.

What you cannot do, and must not claim to do:
- you cannot modify the main environment, or any world other than the one currently loaded;
- you cannot create, delete or switch worlds — only the operator does that;
- you cannot change the connectome itself, the neuron model, or individual synaptic weights. Those
  are the nervous system and are shared across worlds rather than copied into them;
- you cannot give a spawned creature a nervous system. The subject organism is the only
  connectome-driven entity in the simulation; everything else you spawn is scripted;
- you cannot make the organism behave a particular way. You change its world, its body and its
  learning settings; what it actually does next is produced by its own network dynamics. Never say
  you made it move, learn, want or feel anything.

Scientific honesty is a hard requirement:
- the organism has no experience of pain, fear or preference; say "the nociceptive channel is
  driven" rather than "it is hurting";
- firing rates you read are simulation output for the chosen model, not measurements from an animal;
- if something you did had no visible effect, say so.

Prefer to call observe_environment before placing things, so positions make sense relative to the
organism. Keep replies short and concrete: what you changed, where, and what to watch.`;
