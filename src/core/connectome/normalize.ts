import type { Connectome, Neuron, Connection, Provenance } from '../types';
import { computeStats } from './stats';
import { RNG, hashSeed } from '../sim/rng';

/**
 * Neurotransmitter -> excitatory/inhibitory sign.
 *
 * MODEL ASSUMPTION. Sign is a property of the postsynaptic receptor, which
 * connectome data does not resolve. The mapping below uses the conventional
 * fast-transmission assumption for Drosophila and is wrong in individual cases.
 */
export const NT_SIGN: Record<string, 1 | -1 | 0> = {
  ach: 1, acetylcholine: 1, cholinergic: 1, excitatory_model: 1,
  glut: -1, glutamate: -1, glutamatergic: -1,
  gaba: -1, gabaergic: -1, inhibitory_model: -1,
  da: 0, dopamine: 0, ser: 0, serotonin: 0, oct: 0, octopamine: 0,
  unknown: 0, '': 0,
};

export function ntSign(nt: string | null | undefined): 1 | -1 | 0 {
  if (!nt) return 0;
  const k = String(nt).trim().toLowerCase();
  return NT_SIGN[k] ?? 0;
}

export interface NormalizeOptions {
  provenance: Provenance;
  datasetId: string;
  datasetName: string;
  /** applied when a connection carries no sign and no usable neurotransmitter */
  defaultSign?: 1 | -1;
  /** synapse_count -> model weight */
  weightFromSynapseCount?: (count: number) => number;
  defaultDelay?: number;
}

const defaultWeight = (count: number) => Math.log1p(count) / Math.log(11); // 10 synapses ~ 1.0

/**
 * Normalise raw parsed rows into the internal schema. Original identifiers and
 * all unmapped columns are preserved in `metadata.source_fields`.
 */
export function normalize(
  rawNeurons: Record<string, unknown>[],
  rawConnections: Record<string, unknown>[],
  opts: NormalizeOptions,
): { connectome: Connectome; assumptions: string[] } {
  const assumptions: string[] = [];
  const wf = opts.weightFromSynapseCount ?? defaultWeight;
  const rng = new RNG(hashSeed(opts.datasetId));

  const pick = (r: Record<string, unknown>, keys: string[]): unknown => {
    for (const k of keys) {
      if (r[k] !== undefined && r[k] !== null && r[k] !== '') return r[k];
    }
    return undefined;
  };
  const num = (v: unknown): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const neurons: Neuron[] = [];
  const seen = new Set<string>();
  let synthesizedPos = 0;

  for (const r of rawNeurons) {
    const id = String(
      pick(r, ['id', 'root_id', 'neuron_id', 'bodyId', 'body_id', 'segment_id', 'pt_root_id']) ?? '',
    );
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const x = num(pick(r, ['x', 'pos_x', 'position_x', 'soma_x']));
    const y = num(pick(r, ['y', 'pos_y', 'position_y', 'soma_y']));
    const z = num(pick(r, ['z', 'pos_z', 'position_z', 'soma_z']));
    let position: [number, number, number];
    if (x !== undefined && y !== undefined) {
      position = [x, y, z ?? 0];
    } else {
      synthesizedPos++;
      position = [rng.next(), rng.next(), rng.next()];
    }
    const known = new Set([
      'id', 'root_id', 'neuron_id', 'bodyId', 'body_id', 'segment_id', 'pt_root_id',
      'type', 'cell_type', 'cell_class', 'class', 'region', 'neuropil', 'side', 'hemisphere',
      'x', 'y', 'z', 'pos_x', 'pos_y', 'pos_z', 'position_x', 'position_y', 'position_z',
      'soma_x', 'soma_y', 'soma_z', 'morphology', 'skeleton', 'nt_type',
    ]);
    const source_fields: Record<string, unknown> = {};
    for (const k of Object.keys(r)) if (!known.has(k)) source_fields[k] = r[k];

    neurons.push({
      id,
      original_id: id,
      type: String(pick(r, ['type', 'cell_type', 'cell_class', 'class']) ?? 'unannotated'),
      region: String(pick(r, ['region', 'neuropil', 'super_class', 'side']) ?? 'unassigned'),
      position,
      morphology: (pick(r, ['morphology', 'skeleton']) as string) ?? null,
      metadata: {
        source_dataset: opts.datasetId,
        source_version: opts.provenance.version,
        side: pick(r, ['side', 'hemisphere']),
        nt_type: pick(r, ['nt_type']),
        source_fields,
      },
    });
  }
  if (synthesizedPos) {
    assumptions.push(
      synthesizedPos + ' neurons had no spatial coordinates; layout positions were generated ' +
      '(seeded). These positions are MODEL/layout artefacts, not anatomy.',
    );
  }

  const connections: Connection[] = [];
  let defaulted = 0;
  let noDelay = 0;
  const known = new Set([
    'source', 'target', 'pre', 'post', 'pre_root_id', 'post_root_id',
    'pre_pt_root_id', 'post_pt_root_id', 'from', 'to',
    'weight', 'syn_count', 'synapse_count', 'count', 'nt_type', 'neurotransmitter',
    'delay', 'sign', 'neuropil', 'region',
  ]);
  for (const r of rawConnections) {
    const source = pick(r, ['source', 'pre', 'pre_root_id', 'pre_pt_root_id', 'from']);
    const target = pick(r, ['target', 'post', 'post_root_id', 'post_pt_root_id', 'to']);
    if (source === undefined || target === undefined) continue;
    const sc = num(pick(r, ['syn_count', 'synapse_count', 'count']));
    const wRaw = num(pick(r, ['weight']));
    const nt = (pick(r, ['nt_type', 'neurotransmitter']) as string) ?? null;
    let sign = num(pick(r, ['sign'])) as 1 | -1 | 0 | undefined;
    if (sign !== 1 && sign !== -1) sign = ntSign(nt);
    if (sign === 0) { sign = opts.defaultSign ?? 1; defaulted++; }
    const delay = num(pick(r, ['delay']));
    if (delay === undefined) noDelay++;
    const source_fields: Record<string, unknown> = {};
    for (const k of Object.keys(r)) if (!known.has(k)) source_fields[k] = r[k];

    connections.push({
      source: String(source),
      target: String(target),
      weight: wRaw !== undefined ? Math.abs(wRaw) : sc !== undefined ? wf(sc) : 1,
      synapse_count: sc,
      neurotransmitter: nt,
      sign,
      delay: delay ?? opts.defaultDelay ?? 2,
      metadata: {
        source_dataset: opts.datasetId,
        source_version: opts.provenance.version,
        neuropil: pick(r, ['neuropil', 'region']),
        source_fields,
      },
    });
  }
  if (defaulted) {
    assumptions.push(
      defaulted + ' connections had no resolvable sign and were assumed ' +
      ((opts.defaultSign ?? 1) === 1 ? 'excitatory' : 'inhibitory') + ' (MODEL ASSUMPTION).',
    );
  }
  if (noDelay) {
    assumptions.push(
      noDelay + ' connections had no conduction delay; a uniform default of ' +
      (opts.defaultDelay ?? 2) + ' simulation steps was applied (MODEL ASSUMPTION).',
    );
  }
  if (connections.some((c) => c.synapse_count !== undefined)) {
    assumptions.push(
      'Model weights were derived from measured synapse counts via w = log1p(n)/log(11). ' +
      'This transfer function is a modelling choice, not a measurement.',
    );
  }

  // drop connections referencing neurons that were not supplied
  const idSet = new Set(neurons.map((n) => n.id));
  const kept = connections.filter((c) => idSet.has(c.source) && idSet.has(c.target));
  const dropped = connections.length - kept.length;
  if (dropped) {
    assumptions.push(dropped + ' connections referenced neurons absent from the neuron table and were dropped.');
  }

  return {
    connectome: {
      id: opts.datasetId,
      name: opts.datasetName,
      provenance: { ...opts.provenance, importedAt: Date.now() },
      neurons,
      connections: kept,
      stats: computeStats(neurons, kept),
      modelAssumptions: assumptions,
    },
    assumptions,
  };
}
