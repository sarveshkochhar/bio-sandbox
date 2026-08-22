/**
 * Synaptic transmission models. All operate on the delay ring buffer: the slot
 * for the current step holds the charge scheduled by earlier spikes.
 *
 * MODEL note: even the "conductance" variant here is a lumped current
 * approximation. Vesicle dynamics, receptor kinetics, short-term plasticity and
 * dendritic filtering are not modelled.
 */

export type SynapseModelId = 'instant' | 'exponential';

export interface SynapseModel {
  id: SynapseModelId;
  name: string;
  description: string;
  deliver(input: Float32Array, ring: Float32Array, base: number, n: number, scale: number): void;
}

const state = new WeakMap<Float32Array, Float32Array>();

export const SYNAPSE_MODELS: Record<SynapseModelId, SynapseModel> = {
  instant: {
    id: 'instant',
    name: 'Instantaneous current',
    description: 'Each arriving spike injects its weight as current in a single step.',
    deliver(input, ring, base, n, scale) {
      for (let i = 0; i < n; i++) {
        input[i] += ring[base + i] * scale;
        ring[base + i] = 0;
      }
    },
  },
  exponential: {
    id: 'exponential',
    name: 'Exponential decay (tau = 5 ms)',
    description:
      'Arriving spikes add to a per-neuron synaptic current that decays exponentially, ' +
      'giving temporal summation across steps.',
    deliver(input, ring, base, n, scale) {
      let s = state.get(ring);
      if (!s || s.length !== n) { s = new Float32Array(n); state.set(ring, s); }
      const d = 0.82; // ~5 ms at 1 ms steps
      for (let i = 0; i < n; i++) {
        s[i] = s[i] * d + ring[base + i];
        ring[base + i] = 0;
        input[i] += s[i] * scale;
      }
    },
  },
};
