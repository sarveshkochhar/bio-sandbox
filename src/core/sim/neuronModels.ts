import { RNG } from './rng';

/**
 * Neuron dynamics are pluggable. Every model operates on flat typed arrays for
 * the whole population; no per-neuron objects exist anywhere in the engine.
 *
 * All parameters below are MODEL quantities. They are not fitted to Drosophila
 * electrophysiology and must not be read as measurements.
 */

export interface NeuronModelParams {
  [key: string]: number;
}

export interface NeuronModelSpec {
  id: string;
  name: string;
  description: string;
  /** parameter descriptors for generic UI rendering */
  params: { key: string; label: string; min: number; max: number; step: number; default: number; unit?: string }[];
  create(n: number, params: NeuronModelParams, rng: RNG): NeuronModel;
}

export interface NeuronModel {
  readonly n: number;
  /** membrane potential, exposed for visualisation (model units) */
  readonly v: Float32Array;
  /** 1 where the neuron emitted a spike in the last step */
  readonly spike: Uint8Array;
  /** normalised 0..1 excitability readout for display */
  readonly display: Float32Array;
  reset(rng: RNG): void;
  /** advance one step; `input` is synaptic + injected current, consumed */
  step(dtMs: number, input: Float32Array): void;
  setParams(p: NeuronModelParams): void;
  params: NeuronModelParams;
}

class LIF implements NeuronModel {
  readonly n: number;
  readonly v: Float32Array;
  readonly spike: Uint8Array;
  readonly display: Float32Array;
  private refrac: Int16Array;
  private thresh: Float32Array;
  private rng: RNG;
  params: NeuronModelParams;

  constructor(n: number, params: NeuronModelParams, rng: RNG) {
    this.n = n;
    this.v = new Float32Array(n);
    this.spike = new Uint8Array(n);
    this.display = new Float32Array(n);
    this.refrac = new Int16Array(n);
    this.thresh = new Float32Array(n);
    this.params = { ...params };
    this.rng = rng;
    this.reset(rng);
  }
  reset(rng: RNG) {
    this.rng = rng;
    const { vRest = -65, threshold = -50, thresholdJitter = 1.5 } = this.params;
    for (let i = 0; i < this.n; i++) {
      this.v[i] = vRest + rng.normal(0, 1.5);
      this.thresh[i] = threshold + rng.normal(0, thresholdJitter);
      this.refrac[i] = 0;
      this.spike[i] = 0;
      this.display[i] = 0;
    }
  }
  setParams(p: NeuronModelParams) { this.params = { ...this.params, ...p }; }
  step(dtMs: number, input: Float32Array) {
    const { vRest = -65, vReset = -70, tau = 20, rIn = 4, refractoryMs = 2, noise = 0.4 } = this.params;
    const decay = Math.exp(-dtMs / Math.max(0.5, tau));
    const refSteps = Math.round(refractoryMs / dtMs);
    const { v, spike, display, refrac, thresh, n } = this;
    for (let i = 0; i < n; i++) {
      spike[i] = 0;
      if (refrac[i] > 0) {
        refrac[i]--;
        v[i] = vReset;
      } else {
        // leak toward rest, then apply arriving charge as an instantaneous
        // voltage step (current-based LIF with delta synapses)
        v[i] = vRest + (v[i] - vRest) * decay;
        v[i] += rIn * input[i];
        if (noise) v[i] += (this.rng.next() - 0.5) * noise;
        // floor on hyperpolarisation: a lumped stand-in for the inhibitory
        // reversal potential (MODEL ASSUMPTION; no conductance is modelled)
        const floor = vRest - (this.params.hyperFloor ?? 60);
        if (v[i] < floor) v[i] = floor;
        if (v[i] >= thresh[i]) {
          v[i] = vReset;
          spike[i] = 1;
          refrac[i] = refSteps;
        }
      }
      // 0..1 readout: distance from rest towards threshold, spikes saturate
      const d = (v[i] - vRest) / Math.max(1e-3, thresh[i] - vRest);
      display[i] = spike[i] ? 1 : Math.max(0, Math.min(0.92, d));
      input[i] = 0;
    }
  }
}

class Izhikevich implements NeuronModel {
  readonly n: number;
  readonly v: Float32Array;
  readonly spike: Uint8Array;
  readonly display: Float32Array;
  private u: Float32Array;
  private a: Float32Array;
  private b: Float32Array;
  private c: Float32Array;
  private d: Float32Array;
  private rng: RNG;
  params: NeuronModelParams;

  constructor(n: number, params: NeuronModelParams, rng: RNG) {
    this.n = n;
    this.v = new Float32Array(n);
    this.u = new Float32Array(n);
    this.spike = new Uint8Array(n);
    this.display = new Float32Array(n);
    this.a = new Float32Array(n);
    this.b = new Float32Array(n);
    this.c = new Float32Array(n);
    this.d = new Float32Array(n);
    this.params = { ...params };
    this.rng = rng;
    this.reset(rng);
  }
  reset(rng: RNG) {
    this.rng = rng;
    const { a = 0.02, b = 0.2, c = -65, d = 8, heterogeneity = 0.15 } = this.params;
    for (let i = 0; i < this.n; i++) {
      const r = rng.next() * heterogeneity;
      this.a[i] = a + 0.06 * r;
      this.b[i] = b;
      this.c[i] = c + 15 * r * r;
      this.d[i] = d - 6 * r * r;
      this.v[i] = c;
      this.u[i] = b * c;
      this.spike[i] = 0;
    }
  }
  setParams(p: NeuronModelParams) { this.params = { ...this.params, ...p }; }
  step(dtMs: number, input: Float32Array) {
    const { gain = 12, noise = 0.5 } = this.params;
    const { v, u, a, b, c, d, spike, display, n } = this;
    const sub = Math.max(1, Math.round(dtMs / 0.5));
    const h = dtMs / sub;
    for (let i = 0; i < n; i++) {
      const I = input[i] * gain + (noise ? (this.rng.next() - 0.5) * noise : 0);
      spike[i] = 0;
      for (let s = 0; s < sub; s++) {
        v[i] += h * (0.04 * v[i] * v[i] + 5 * v[i] + 140 - u[i] + I);
        u[i] += h * a[i] * (b[i] * v[i] - u[i]);
        if (v[i] >= 30) {
          v[i] = c[i];
          u[i] += d[i];
          spike[i] = 1;
          break;
        }
      }
      display[i] = spike[i] ? 1 : Math.max(0, Math.min(0.92, (v[i] + 75) / 45));
      input[i] = 0;
    }
  }
}

export const NEURON_MODELS: NeuronModelSpec[] = [
  {
    id: 'lif',
    name: 'Leaky integrate-and-fire',
    description:
      'Single-compartment LIF. Coarse abstraction: no channel kinetics, no dendrites, ' +
      'no adaptation. Parameters are model choices, not measured fly values.',
    params: [
      { key: 'tau', label: 'Membrane time constant', min: 2, max: 60, step: 1, default: 20, unit: 'ms' },
      { key: 'threshold', label: 'Spike threshold', min: -60, max: -35, step: 0.5, default: -50, unit: 'mV*' },
      { key: 'vRest', label: 'Resting potential', min: -80, max: -55, step: 1, default: -65, unit: 'mV*' },
      { key: 'vReset', label: 'Reset potential', min: -85, max: -55, step: 1, default: -70, unit: 'mV*' },
      { key: 'rIn', label: 'EPSP scale (input resistance)', min: 0.5, max: 20, step: 0.25, default: 4 },
      { key: 'refractoryMs', label: 'Refractory period', min: 0, max: 10, step: 0.5, default: 2, unit: 'ms' },
      { key: 'noise', label: 'Membrane noise', min: 0, max: 4, step: 0.1, default: 0.4, unit: 'mV*' },
      { key: 'hyperFloor', label: 'Hyperpolarisation floor below rest', min: 5, max: 90, step: 1, default: 60, unit: 'mV*' },
    ],
    create: (n, p, rng) => new LIF(n, p, rng),
  },
  {
    id: 'izhikevich',
    name: 'Izhikevich (2003)',
    description:
      'Two-variable spiking model reproducing several qualitative firing regimes at low cost. ' +
      'Still a phenomenological abstraction; parameters here are generic, not fly-specific.',
    params: [
      { key: 'a', label: 'Recovery rate a', min: 0.01, max: 0.12, step: 0.005, default: 0.02 },
      { key: 'b', label: 'Sensitivity b', min: 0.1, max: 0.3, step: 0.01, default: 0.2 },
      { key: 'c', label: 'Reset c', min: -75, max: -45, step: 1, default: -65 },
      { key: 'd', label: 'Recovery increment d', min: 0.5, max: 10, step: 0.5, default: 8 },
      { key: 'gain', label: 'Input gain', min: 1, max: 40, step: 0.5, default: 12 },
      { key: 'heterogeneity', label: 'Population heterogeneity', min: 0, max: 1, step: 0.05, default: 0.15 },
      { key: 'noise', label: 'Input noise', min: 0, max: 4, step: 0.1, default: 0.5 },
    ],
    create: (n, p, rng) => new Izhikevich(n, p, rng),
  },
];

export function neuronModelDefaults(id: string): NeuronModelParams {
  const spec = NEURON_MODELS.find((m) => m.id === id) ?? NEURON_MODELS[0];
  const out: NeuronModelParams = {};
  for (const p of spec.params) out[p.key] = p.default;
  return out;
}
