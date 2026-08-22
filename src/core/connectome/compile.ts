import type { Connectome, CompiledConnectome } from '../types';
import type { IOBinding } from '../sim/io';
import { SENSOR_CHANNELS, MOTOR_CHANNELS } from '../sim/io';
import { RNG, hashSeed } from '../sim/rng';

export interface CompileOptions {
  /** keep only neurons whose region is in this set (empty = all) */
  regions?: string[];
  types?: string[];
  neurotransmitters?: string[];
  /** hard cap on neurons; a deterministic subset is taken when exceeded */
  maxNeurons?: number;
  seed?: number;
  /** how sensors/motors are attached when the dataset declares none */
  ioStrategy?: 'declared' | 'auto-region' | 'auto-random';
  /** number of neurons attached per sensor / motor channel in auto modes */
  ioFanout?: number;
}

export interface CompileResult {
  compiled: CompiledConnectome;
  binding: IOBinding;
  droppedNeurons: number;
  droppedConnections: number;
}

/**
 * Turn the editable object graph into typed arrays with CSR adjacency.
 * Runs off the UI thread (worker or import step) for large datasets.
 */
export function compileConnectome(c: Connectome, opts: CompileOptions = {}): CompileResult {
  const seed = opts.seed ?? hashSeed(c.id);
  const rng = new RNG(seed);
  const regionSet = opts.regions && opts.regions.length ? new Set(opts.regions) : null;
  const typeSet = opts.types && opts.types.length ? new Set(opts.types) : null;
  const ntSet = opts.neurotransmitters && opts.neurotransmitters.length
    ? new Set(opts.neurotransmitters) : null;

  let kept = c.neurons.filter(
    (n) => (!regionSet || regionSet.has(n.region)) && (!typeSet || typeSet.has(n.type)),
  );
  const droppedByFilter = c.neurons.length - kept.length;

  if (opts.maxNeurons && kept.length > opts.maxNeurons) {
    // deterministic reservoir-free subset: keep every k-th plus all IO neurons
    const io = kept.filter((n) => (n.metadata as any)?.io);
    const rest = kept.filter((n) => !(n.metadata as any)?.io);
    const need = Math.max(0, opts.maxNeurons - io.length);
    const step = rest.length / Math.max(1, need);
    const sub: typeof rest = [];
    for (let i = 0; sub.length < need && i < rest.length; i += 1) {
      if (Math.floor(i / step) > sub.length - 1) sub.push(rest[i]);
    }
    kept = io.concat(sub);
  }

  const n = kept.length;
  const index = new Map<string, number>();
  kept.forEach((nn, i) => index.set(nn.id, i));

  const typeNames: string[] = [];
  const regionNames: string[] = [];
  const typeIdx = new Map<string, number>();
  const regionIdx = new Map<string, number>();
  const typeOf = new Uint16Array(n);
  const regionOf = new Uint16Array(n);
  const posX = new Float32Array(n);
  const posY = new Float32Array(n);
  const posZ = new Float32Array(n);
  const ids: string[] = new Array(n);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const nn of kept) {
    const [x, y, z] = nn.position;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const nx = (v: number) => (maxX > minX ? (v - minX) / (maxX - minX) : 0.5);
  const ny = (v: number) => (maxY > minY ? (v - minY) / (maxY - minY) : 0.5);
  const nz = (v: number) => (maxZ > minZ ? (v - minZ) / (maxZ - minZ) : 0.5);

  kept.forEach((nn, i) => {
    ids[i] = nn.id;
    if (!typeIdx.has(nn.type)) { typeIdx.set(nn.type, typeNames.length); typeNames.push(nn.type); }
    if (!regionIdx.has(nn.region)) { regionIdx.set(nn.region, regionNames.length); regionNames.push(nn.region); }
    typeOf[i] = typeIdx.get(nn.type)!;
    regionOf[i] = regionIdx.get(nn.region)!;
    posX[i] = nx(nn.position[0]);
    posY[i] = ny(nn.position[1]);
    posZ[i] = nz(nn.position[2]);
  });

  // edges retained only when both endpoints survived
  const src: number[] = [];
  const dst: number[] = [];
  const w: number[] = [];
  const d: number[] = [];
  for (const e of c.connections) {
    if (ntSet && !ntSet.has(e.neurotransmitter ?? 'unknown')) continue;
    const a = index.get(e.source);
    const b = index.get(e.target);
    if (a === undefined || b === undefined) continue;
    const sign = e.sign ?? 1;
    src.push(a); dst.push(b);
    w.push(Math.abs(e.weight) * (sign === -1 ? -1 : 1));
    d.push(Math.max(1, Math.min(255, Math.round(e.delay ?? 1))));
  }
  const m = src.length;

  // CSR build (counting sort by source)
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
    colIdx[p] = dst[i];
    weight[p] = w[i];
    delay[p] = d[i];
    edgeSource[p] = src[i];
  }

  const compiled: CompiledConnectome = {
    id: c.id, name: c.name, n, m, ids, typeOf, regionOf, typeNames, regionNames,
    posX, posY, posZ, rowStart, colIdx, weight, delay, edgeSource,
    provenance: c.provenance,
  };

  const binding = buildBinding(c, kept, index, opts, rng);
  return {
    compiled,
    binding,
    droppedNeurons: droppedByFilter + (c.neurons.length - droppedByFilter - n),
    droppedConnections: c.connections.length - m,
  };
}

function buildBinding(
  c: Connectome,
  kept: Connectome['neurons'],
  index: Map<string, number>,
  opts: CompileOptions,
  rng: RNG,
): IOBinding {
  const declaredS = new Map<string, number[]>();
  const declaredM = new Map<string, number[]>();
  for (const nn of kept) {
    const io = (nn.metadata as any)?.io as { kind: string; channel: string } | undefined;
    if (!io) continue;
    const map = io.kind === 'sensor' ? declaredS : declaredM;
    const arr = map.get(io.channel) ?? [];
    arr.push(index.get(nn.id)!);
    map.set(io.channel, arr);
  }
  const hasDeclared = declaredS.size > 0 && declaredM.size > 0;
  const strategy = opts.ioStrategy ?? (hasDeclared ? 'declared' : 'auto-region');

  if (strategy === 'declared' && hasDeclared) {
    return {
      strategy: 'declared',
      scaffold: c.provenance.kind !== 'MEASURED',
      note: 'Sensor/motor sites declared by the dataset generator.',
      sensors: SENSOR_CHANNELS.map((s) => ({ key: s.key, neurons: Uint32Array.from(declaredS.get(s.key) ?? []) })),
      motors: MOTOR_CHANNELS.map((s) => ({ key: s.key, neurons: Uint32Array.from(declaredM.get(s.key) ?? []) })),
    };
  }

  // No declared IO (the normal case for a measured connectome): attach an
  // explicit, arbitrary scaffold. This is not biology and is labelled as such.
  const fan = opts.ioFanout ?? 8;
  const pool: number[] = kept.map((_, i) => i);
  // auto-region: prefer neurons whose region name hints at sensory/motor areas
  const score = (i: number) => {
    const r = (kept[i].region || '').toUpperCase();
    return /OPTIC|LO|ME|AME|ANTENN|AL|SAD|GNG/.test(r) ? 2 : 1;
  };
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (strategy === 'auto-region') shuffled.sort((a, b) => score(b) - score(a));

  let cursor = 0;
  const take = (k: number) => {
    const out: number[] = [];
    for (let i = 0; i < k && cursor < shuffled.length; i++) out.push(shuffled[cursor++]);
    return Uint32Array.from(out);
  };
  const sensors = SENSOR_CHANNELS.map((s) => ({ key: s.key, neurons: take(fan) }));
  // motors read from the tail of the pool so they are distinct from sensors
  cursor = Math.max(cursor, shuffled.length - MOTOR_CHANNELS.length * fan);
  const motors = MOTOR_CHANNELS.map((s) => ({ key: s.key, neurons: take(fan) }));

  return {
    strategy,
    scaffold: true,
    note:
      'SCAFFOLD: this connectome declares no sensory or motor sites, so channels were ' +
      'attached to an arbitrary (seeded) neuron subset. These bindings are an experimental ' +
      'choice made by this software, not a biological fact.',
    sensors,
    motors,
  };
}
