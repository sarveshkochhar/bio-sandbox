import type { Connectome, Neuron, Connection } from '../types';
import { RNG } from '../sim/rng';
import { RETINA_BINS, SENSOR_CHANNELS } from '../sim/io';
import { computeStats } from './stats';

/**
 * SYNTHETIC demonstration connectome.
 *
 * This is NOT biological data. It is a procedurally generated network whose
 * coarse layout (sensory layers -> associative layer -> premotor -> motor) is
 * loosely inspired by textbook descriptions of insect nervous systems. No
 * neuron, connection, weight or neurotransmitter here was measured from an
 * animal, and nothing derived from it is a statement about Drosophila.
 */

interface Layer {
  name: string;
  region: string;
  type: string;
  count: number;
  sign: 1 | -1 | 0;
}

export interface SyntheticOptions {
  seed?: number;
  scale?: number;
  density?: number;
}

export function buildSyntheticConnectome(opts: SyntheticOptions = {}): Connectome {
  const seed = opts.seed ?? 20250822;
  const scale = opts.scale ?? 1;
  const density = opts.density ?? 1;
  const rng = new RNG(seed);
  const s = (n: number) => Math.max(1, Math.round(n * scale));

  const layers: Layer[] = [
    { name: 'RET', region: 'OPTIC_INPUT', type: 'photoreceptor_like', count: s(RETINA_BINS * 6), sign: 1 },
    { name: 'LOB', region: 'OPTIC_LOBE', type: 'visual_interneuron', count: s(120), sign: 1 },
    { name: 'LOBI', region: 'OPTIC_LOBE', type: 'visual_inhibitory', count: s(40), sign: -1 },
    { name: 'ORN', region: 'ANTENNAL_INPUT', type: 'chemoreceptor_like', count: s(24), sign: 1 },
    { name: 'PN', region: 'ANTENNAL_LOBE', type: 'projection_neuron', count: s(60), sign: 1 },
    { name: 'LN', region: 'ANTENNAL_LOBE', type: 'local_inhibitory', count: s(20), sign: -1 },
    { name: 'PROP', region: 'PROPRIO_INPUT', type: 'proprioceptor_like', count: s(18), sign: 1 },
    { name: 'NOCI', region: 'NOCI_INPUT', type: 'nociceptor_like', count: s(8), sign: 1 },
    { name: 'KC', region: 'ASSOCIATIVE', type: 'sparse_coding_cell', count: s(400), sign: 1 },
    { name: 'APL', region: 'ASSOCIATIVE', type: 'global_inhibitory', count: s(6), sign: -1 },
    { name: 'OUT', region: 'ASSOCIATIVE', type: 'output_neuron', count: s(24), sign: 1 },
    { name: 'RING', region: 'STEERING', type: 'ring_like', count: s(64), sign: 1 },
    { name: 'RINGI', region: 'STEERING', type: 'ring_inhibitory', count: s(32), sign: -1 },
    { name: 'PRE', region: 'PREMOTOR', type: 'premotor', count: s(48), sign: 1 },
    { name: 'PREI', region: 'PREMOTOR', type: 'premotor_inhibitory', count: s(24), sign: -1 },
    { name: 'MN', region: 'MOTOR', type: 'motor_neuron', count: s(12), sign: 1 },
  ];

  /**
   * Anatomical layout.
   *
   * Neurons are placed in the arrangement of the insect brain neuropils their
   * regions are named after — paired optic lobes flanking a central brain,
   * antennal lobes below them, mushroom-body calyces dorsally, a central-complex
   * ring on the midline, and a descending premotor/motor stalk. This is a
   * SCHEMATIC of that organisation, not measured coordinates: it makes the
   * network's actual structure legible instead of drawing it as a stack of
   * feed-forward rows. It changes only where neurons are drawn — the wiring
   * below is generated from the layer graph and is unaffected.
   */
  type Shape =
    | { kind: 'blob'; cx: number; cy: number; rx: number; ry: number; bilateral?: boolean }
    | { kind: 'ring'; cx: number; cy: number; r: number; thickness: number }
    | { kind: 'arc'; cx: number; cy: number; rx: number; ry: number; a0: number; a1: number; bilateral?: boolean };

  const LAYOUT: Record<string, Shape> = {
    // paired optic lobes: photoreceptor sheet on the outer rim, neuropil inside
    RET:  { kind: 'arc',  cx: 0.145, cy: 0.42, rx: 0.125, ry: 0.20, a0: 0.55, a1: 1.45, bilateral: true },
    LOB:  { kind: 'blob', cx: 0.175, cy: 0.42, rx: 0.075, ry: 0.145, bilateral: true },
    LOBI: { kind: 'blob', cx: 0.185, cy: 0.42, rx: 0.055, ry: 0.115, bilateral: true },
    // antennal lobes: small paired glomerular spheres, ventral-medial
    ORN:  { kind: 'blob', cx: 0.375, cy: 0.72, rx: 0.030, ry: 0.030, bilateral: true },
    PN:   { kind: 'blob', cx: 0.395, cy: 0.655, rx: 0.045, ry: 0.042, bilateral: true },
    LN:   { kind: 'blob', cx: 0.395, cy: 0.655, rx: 0.026, ry: 0.024, bilateral: true },
    // mushroom-body calyces: paired dorsal clusters
    KC:   { kind: 'blob', cx: 0.335, cy: 0.205, rx: 0.105, ry: 0.085, bilateral: true },
    APL:  { kind: 'blob', cx: 0.335, cy: 0.215, rx: 0.070, ry: 0.055, bilateral: true },
    // mushroom-body output tract, converging toward the midline
    OUT:  { kind: 'blob', cx: 0.405, cy: 0.355, rx: 0.055, ry: 0.035, bilateral: true },
    // central complex: a ring on the midline
    RING: { kind: 'ring', cx: 0.5, cy: 0.46, r: 0.082, thickness: 0.028 },
    RINGI:{ kind: 'ring', cx: 0.5, cy: 0.46, r: 0.048, thickness: 0.026 },
    // other sensory inflow, entering ventrally
    PROP: { kind: 'blob', cx: 0.5, cy: 0.80, rx: 0.075, ry: 0.022 },
    NOCI: { kind: 'blob', cx: 0.5, cy: 0.865, rx: 0.045, ry: 0.018 },
    // descending premotor stalk and motor output toward the nerve cord
    PRE:  { kind: 'blob', cx: 0.5, cy: 0.63, rx: 0.085, ry: 0.035 },
    PREI: { kind: 'blob', cx: 0.5, cy: 0.685, rx: 0.060, ry: 0.026 },
    MN:   { kind: 'blob', cx: 0.5, cy: 0.945, rx: 0.038, ry: 0.020 },
  };

  /** Sample one point inside a shape. `side` mirrors bilateral shapes about x=0.5. */
  const sample = (sh: Shape, side: 1 | -1): [number, number] => {
    const mirror = (x: number) => (side === 1 ? x : 1 - x);
    if (sh.kind === 'ring') {
      const a = rng.range(0, Math.PI * 2);
      const rr = sh.r + rng.normal(0, sh.thickness * 0.5);
      return [sh.cx + Math.cos(a) * rr, sh.cy + Math.sin(a) * rr * 0.78];
    }
    if (sh.kind === 'arc') {
      const a = rng.range(sh.a0 * Math.PI, sh.a1 * Math.PI);
      const j = rng.normal(0, 0.012);
      return [mirror(sh.cx + Math.cos(a) * (sh.rx + j)), sh.cy + Math.sin(a) * (sh.ry + j)];
    }
    // uniform inside an ellipse
    const t = rng.range(0, Math.PI * 2);
    const u = Math.sqrt(rng.range(0, 1));
    const x = sh.cx + Math.cos(t) * sh.rx * u;
    const y = sh.cy + Math.sin(t) * sh.ry * u;
    return [sh.bilateral ? mirror(x) : x, y];
  };

  const neurons: Neuron[] = [];
  const idx: Record<string, number[]> = {};

  for (const L of layers) {
    idx[L.name] = [];
    const sh = LAYOUT[L.name];
    const paired = sh.kind !== 'ring' && sh.bilateral === true;
    for (let i = 0; i < L.count; i++) {
      const id = L.name + '_' + i;
      idx[L.name].push(neurons.length);
      // alternate hemispheres so paired neuropils fill evenly
      const side: 1 | -1 = paired && i % 2 === 1 ? -1 : 1;
      const [x, y] = sample(sh, side);
      neurons.push({
        id,
        original_id: id,
        type: L.type,
        region: L.region,
        position: [
          Math.min(0.995, Math.max(0.005, x)),
          Math.min(0.995, Math.max(0.005, y)),
          rng.range(0, 1),
        ],
        morphology: null,
        metadata: { layer: L.name, sign: L.sign, synthetic: true, hemisphere: side === 1 ? 'L' : 'R' },
      });
    }
  }

  // Declared sensory / motor bindings. Only a synthetic dataset can declare
  // these: a measured connectome carries no such labels.
  const perBin = Math.max(1, Math.floor(idx.RET.length / RETINA_BINS));
  for (const c of SENSOR_CHANNELS) {
    let targets: number[] = [];
    if (c.group === 'vision') {
      const b = Number(c.key.slice(3));
      targets = idx.RET.slice(b * perBin, (b + 1) * perBin);
    } else if (c.key === 'chemL') targets = idx.ORN.filter((_, i) => i % 2 === 0);
    else if (c.key === 'chemR') targets = idx.ORN.filter((_, i) => i % 2 === 1);
    else if (c.key === 'propV') targets = idx.PROP.slice(0, 6);
    else if (c.key === 'propW') targets = idx.PROP.slice(6, 12);
    else if (c.key === 'propE') targets = idx.PROP.slice(12);
    else if (c.key === 'noci') targets = idx.NOCI;
    for (const t of targets) {
      (neurons[t].metadata as Record<string, unknown>).io = { kind: 'sensor', channel: c.key };
    }
  }
  const nMN = idx.MN.length;
  idx.MN.forEach((n, i) => {
    const key = i < Math.floor(nMN * 0.45) ? 'mL' : i < Math.floor(nMN * 0.9) ? 'mR' : 'stop';
    (neurons[n].metadata as Record<string, unknown>).io = { kind: 'motor', channel: key };
  });

  const conns: Connection[] = [];
  const connect = (
    from: number[], to: number[], p: number, wMu: number, wSd: number,
    sign: 1 | -1, nt: string, topo?: (a: number, b: number) => number,
  ) => {
    for (let a = 0; a < from.length; a++) {
      for (let b = 0; b < to.length; b++) {
        const bias = topo ? topo(a / Math.max(1, from.length - 1), b / Math.max(1, to.length - 1)) : 1;
        if (rng.next() > p * density * bias) continue;
        conns.push({
          source: neurons[from[a]].id,
          target: neurons[to[b]].id,
          weight: Math.max(0.02, rng.normal(wMu, wSd)),
          sign,
          neurotransmitter: nt,
          delay: Math.round(rng.range(1, 4)),
          metadata: { synthetic: true },
        });
      }
    }
  };
  const near = (a: number, b: number) => Math.exp(-((a - b) * (a - b)) / 0.02);

  connect(idx.RET, idx.LOB, 0.35, 0.9, 0.25, 1, 'excitatory_model', near);
  connect(idx.RET, idx.LOBI, 0.25, 0.7, 0.2, 1, 'excitatory_model', near);
  connect(idx.LOBI, idx.LOB, 0.25, 0.8, 0.25, -1, 'inhibitory_model', near);
  connect(idx.ORN, idx.PN, 0.5, 1.0, 0.3, 1, 'excitatory_model');
  connect(idx.ORN, idx.LN, 0.4, 0.6, 0.2, 1, 'excitatory_model');
  connect(idx.LN, idx.PN, 0.4, 0.5, 0.2, -1, 'inhibitory_model');

  connect(idx.LOB, idx.KC, 0.05, 0.55, 0.2, 1, 'excitatory_model');
  connect(idx.PN, idx.KC, 0.06, 0.65, 0.2, 1, 'excitatory_model');
  connect(idx.PROP, idx.KC, 0.05, 0.4, 0.15, 1, 'excitatory_model');
  connect(idx.NOCI, idx.KC, 0.08, 0.6, 0.2, 1, 'excitatory_model');
  connect(idx.KC, idx.APL, 0.08, 0.25, 0.1, 1, 'excitatory_model');
  connect(idx.APL, idx.KC, 0.9, 0.12, 0.04, -1, 'inhibitory_model');
  connect(idx.KC, idx.OUT, 0.12, 0.30, 0.12, 1, 'excitatory_model');

  connect(idx.LOB, idx.RING, 0.10, 0.5, 0.2, 1, 'excitatory_model', near);
  connect(idx.OUT, idx.RING, 0.25, 0.5, 0.2, 1, 'excitatory_model');
  connect(idx.RING, idx.RINGI, 0.2, 0.4, 0.15, 1, 'excitatory_model');
  connect(idx.RINGI, idx.RING, 0.2, 0.4, 0.15, -1, 'inhibitory_model');
  connect(idx.RING, idx.PRE, 0.18, 0.6, 0.2, 1, 'excitatory_model', near);
  connect(idx.OUT, idx.PRE, 0.20, 0.55, 0.2, 1, 'excitatory_model');
  connect(idx.NOCI, idx.PRE, 0.20, 0.7, 0.2, 1, 'excitatory_model');
  connect(idx.PRE, idx.PREI, 0.20, 0.4, 0.15, 1, 'excitatory_model');
  connect(idx.PREI, idx.PRE, 0.15, 0.4, 0.15, -1, 'inhibitory_model');
  // Lateralised descending pathway: the left half of the premotor population
  // drives the left motor pool and the right half the right pool. This is a
  // declared architectural choice of the synthetic dataset, not a behavioural
  // rule — it gives the steering circuit a route to differential drive, but
  // says nothing about which direction the organism should turn.
  const preL = idx.PRE.slice(0, Math.floor(idx.PRE.length / 2));
  const preR = idx.PRE.slice(Math.floor(idx.PRE.length / 2));
  const mnL = idx.MN.slice(0, Math.floor(nMN * 0.45));
  const mnR = idx.MN.slice(Math.floor(nMN * 0.45), Math.floor(nMN * 0.9));
  const mnStop = idx.MN.slice(Math.floor(nMN * 0.9));
  connect(preL, mnL, 0.55, 0.9, 0.25, 1, 'excitatory_model');
  connect(preR, mnR, 0.55, 0.9, 0.25, 1, 'excitatory_model');
  connect(preL, mnR, 0.10, 0.5, 0.2, 1, 'excitatory_model');
  connect(preR, mnL, 0.10, 0.5, 0.2, 1, 'excitatory_model');
  connect(idx.NOCI, mnStop, 0.5, 0.8, 0.2, 1, 'excitatory_model');
  connect(idx.PREI, idx.MN, 0.12, 0.5, 0.2, -1, 'inhibitory_model');
  connect(idx.PROP, idx.PRE, 0.15, 0.5, 0.2, 1, 'excitatory_model');

  return {
    id: 'synthetic-' + seed + '-' + scale,
    name: 'Synthetic Demo Organism',
    provenance: {
      kind: 'SYNTHETIC',
      label: 'Synthetic demonstration connectome',
      species: 'none (procedurally generated)',
      coverage: 'not derived from any animal',
      version: 'gen-1 seed ' + seed + ' scale ' + scale,
      sourceName: 'BIO sandbox generator',
      citation: 'Not applicable. Synthetic data; must not be cited as biological data.',
      license: 'Generated locally; no dataset licence applies.',
      importedAt: Date.now(),
      notes:
        'Layer names reference insect neuroanatomy for readability only. Weights, ' +
        'delays and neurotransmitter labels are MODEL assumptions with no measured basis.',
    },
    neurons,
    connections: conns,
    stats: computeStats(neurons, conns),
    modelAssumptions: [
      'All connection weights are generated, not measured.',
      'Conduction delays are drawn from an arbitrary 1-4 step distribution.',
      'Excitatory/inhibitory assignment follows the generated layer, not neurotransmitter data.',
      'Sensor and motor bindings are declared by the generator; a measured connectome has no such labels.',
      'Neuron positions are a schematic of insect neuropil organisation (paired optic and antennal ' +
        'lobes, mushroom-body calyces, a central-complex ring, a descending motor stalk), not measured ' +
        'anatomical coordinates. They affect only how the network is drawn.',
    ],
  };
}
