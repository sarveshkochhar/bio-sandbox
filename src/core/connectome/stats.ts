import type { Neuron, Connection, ConnectomeStats } from '../types';

export function computeStats(neurons: Neuron[], conns: Connection[]): ConnectomeStats {
  const neuronTypes: Record<string, number> = {};
  const regions: Record<string, number> = {};
  const neurotransmitters: Record<string, number> = {};
  let hasMorphology = false;
  let hasAnnotations = false;
  for (const n of neurons) {
    neuronTypes[n.type] = (neuronTypes[n.type] || 0) + 1;
    regions[n.region] = (regions[n.region] || 0) + 1;
    if (n.morphology) hasMorphology = true;
    if (n.metadata && Object.keys(n.metadata).length) hasAnnotations = true;
  }
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sc = 0;
  let anySc = false;
  for (const c of conns) {
    const w = c.weight;
    if (w < min) min = w;
    if (w > max) max = w;
    sum += w;
    const nt = c.neurotransmitter ?? 'unknown';
    neurotransmitters[nt] = (neurotransmitters[nt] || 0) + 1;
    if (typeof c.synapse_count === 'number') {
      sc += c.synapse_count;
      anySc = true;
    }
  }
  return {
    neurons: neurons.length,
    connections: conns.length,
    neuronTypes,
    regions,
    neurotransmitters,
    weight: {
      min: conns.length ? min : 0,
      max: conns.length ? max : 0,
      mean: conns.length ? sum / conns.length : 0,
    },
    synapseCountTotal: anySc ? sc : undefined,
    hasMorphology,
    hasAnnotations,
  };
}
