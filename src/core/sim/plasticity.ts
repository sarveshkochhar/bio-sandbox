/**
 * Plasticity rules. Each rule owns its own state and mutates the shared weight
 * array in place. All rules are MODEL abstractions: they are simplified forms
 * of experimentally described phenomena, not fitted to any preparation.
 */

export interface PlasticityParams {
  [key: string]: number;
}

export interface PlasticityContext {
  n: number;
  m: number;
  weight: Float32Array;       // signed weights, mutated in place
  initialWeight: Float32Array;
  edgeSource: Uint32Array;
  colIdx: Uint32Array;        // edge -> target
  rowStart: Uint32Array;      // outgoing CSR
  inRowStart: Uint32Array;    // incoming CSR (edge indices)
  inEdgeIdx: Uint32Array;
  spike: Uint8Array;
  dtMs: number;
  reward: number;             // scalar neuromodulatory signal this step
  plastic: Uint8Array;        // 1 where the edge is allowed to change
  /** indices of edges where plastic[e]===1, precomputed once so rules that
   *  must scan "every plastic edge" never have to touch the fixed edges. */
  plasticEdgeIndices: Uint32Array;
}

export interface PlasticityRule {
  readonly id: string;
  reset(ctx: PlasticityContext): void;
  step(ctx: PlasticityContext): number; // returns sum |Δw| applied this step
  setParams(p: PlasticityParams): void;
  params: PlasticityParams;
  /** per-edge eligibility trace where the rule maintains one (else null) */
  eligibility: Float32Array | null;
}

export interface PlasticitySpec {
  id: string;
  name: string;
  description: string;
  caveat: string;
  params: { key: string; label: string; min: number; max: number; step: number; default: number }[];
  create(params: PlasticityParams, ctx: PlasticityContext): PlasticityRule;
}

const clampToBounds = (w: number, init: number, min: number, max: number) => {
  const sign = init < 0 ? -1 : 1;
  const mag = Math.min(max, Math.max(min, Math.abs(w)));
  return sign * mag;
};

class NoPlasticity implements PlasticityRule {
  id = 'none';
  params: PlasticityParams = {};
  eligibility = null;
  reset() {}
  step() { return 0; }
  setParams() {}
}

class Hebbian implements PlasticityRule {
  id = 'hebbian';
  params: PlasticityParams;
  eligibility = null;
  private preTrace: Float32Array;
  private postTrace: Float32Array;
  constructor(params: PlasticityParams, ctx: PlasticityContext) {
    this.params = { ...params };
    this.preTrace = new Float32Array(ctx.n);
    this.postTrace = new Float32Array(ctx.n);
  }
  setParams(p: PlasticityParams) { this.params = { ...this.params, ...p }; }
  reset() { this.preTrace.fill(0); this.postTrace.fill(0); }
  step(ctx: PlasticityContext): number {
    const { learningRate = 0.002, tau = 20, decay = 0.0002, wMin = 0.01, wMax = 3 } = this.params;
    const d = Math.exp(-ctx.dtMs / Math.max(1, tau));
    const { spike, n, weight, initialWeight, plastic, inRowStart, inEdgeIdx, edgeSource } = ctx;
    const pre = this.preTrace;
    const post = this.postTrace;
    for (let i = 0; i < n; i++) {
      pre[i] *= d;
      post[i] *= d;
      if (spike[i]) { pre[i] += 1; post[i] += 1; }
    }
    let delta = 0;
    for (let j = 0; j < n; j++) {
      if (!spike[j]) continue;
      const a = inRowStart[j];
      const b = inRowStart[j + 1];
      for (let k = a; k < b; k++) {
        const e = inEdgeIdx[k];
        if (!plastic[e]) continue;
        const i = edgeSource[e];
        const dw = learningRate * pre[i] - decay * Math.abs(weight[e]);
        const sgn = initialWeight[e] < 0 ? -1 : 1;
        const nw = clampToBounds(weight[e] + sgn * dw, initialWeight[e], wMin, wMax);
        delta += Math.abs(nw - weight[e]);
        weight[e] = nw;
      }
    }
    return delta;
  }
}

class STDP implements PlasticityRule {
  id = 'stdp';
  params: PlasticityParams;
  eligibility = null;
  private preTrace: Float32Array;
  private postTrace: Float32Array;
  constructor(params: PlasticityParams, ctx: PlasticityContext) {
    this.params = { ...params };
    this.preTrace = new Float32Array(ctx.n);
    this.postTrace = new Float32Array(ctx.n);
  }
  setParams(p: PlasticityParams) { this.params = { ...this.params, ...p }; }
  reset() { this.preTrace.fill(0); this.postTrace.fill(0); }
  step(ctx: PlasticityContext): number {
    const {
      aPlus = 0.006, aMinus = 0.0066, tauPlus = 17, tauMinus = 34,
      wMin = 0.01, wMax = 3,
    } = this.params;
    const dp = Math.exp(-ctx.dtMs / Math.max(1, tauPlus));
    const dm = Math.exp(-ctx.dtMs / Math.max(1, tauMinus));
    const { spike, n, weight, initialWeight, plastic, inRowStart, inEdgeIdx, rowStart, colIdx } = ctx;
    const pre = this.preTrace;
    const post = this.postTrace;
    for (let i = 0; i < n; i++) { pre[i] *= dp; post[i] *= dm; }
    let delta = 0;
    // post spike -> potentiate incoming edges by pre trace (pre before post)
    for (let j = 0; j < n; j++) {
      if (!spike[j]) continue;
      for (let k = inRowStart[j]; k < inRowStart[j + 1]; k++) {
        const e = inEdgeIdx[k];
        if (!plastic[e]) continue;
        const i = ctx.edgeSource[e];
        const sgn = initialWeight[e] < 0 ? -1 : 1;
        const nw = clampToBounds(weight[e] + sgn * aPlus * pre[i], initialWeight[e], wMin, wMax);
        delta += Math.abs(nw - weight[e]);
        weight[e] = nw;
      }
    }
    // pre spike -> depress outgoing edges by post trace (post before pre)
    for (let i = 0; i < n; i++) {
      if (!spike[i]) continue;
      for (let e = rowStart[i]; e < rowStart[i + 1]; e++) {
        if (!plastic[e]) continue;
        const j = colIdx[e];
        const sgn = initialWeight[e] < 0 ? -1 : 1;
        const nw = clampToBounds(weight[e] - sgn * aMinus * post[j], initialWeight[e], wMin, wMax);
        delta += Math.abs(nw - weight[e]);
        weight[e] = nw;
      }
    }
    for (let i = 0; i < n; i++) if (spike[i]) { pre[i] += 1; post[i] += 1; }
    return delta;
  }
}

class RewardModulated implements PlasticityRule {
  id = 'reward-stdp';
  params: PlasticityParams;
  eligibility: Float32Array;
  private preTrace: Float32Array;
  private postTrace: Float32Array;
  /** step index at which eligibility[e] was last brought current (lazy decay) */
  private lastTouch: Int32Array;
  private stepCounter = 0;

  constructor(params: PlasticityParams, ctx: PlasticityContext) {
    this.params = { ...params };
    this.eligibility = new Float32Array(ctx.m);
    this.preTrace = new Float32Array(ctx.n);
    this.postTrace = new Float32Array(ctx.n);
    this.lastTouch = new Int32Array(ctx.m);
  }
  setParams(p: PlasticityParams) { this.params = { ...this.params, ...p }; }
  reset() {
    this.eligibility.fill(0);
    this.preTrace.fill(0);
    this.postTrace.fill(0);
    this.lastTouch.fill(0);
    this.stepCounter = 0;
  }

  /**
   * Weight-update cadence, in steps.
   *
   * The reward/homeostatic pass below must visit every plastic synapse, which
   * is the one operation in this engine that is O(edges) rather than
   * O(spikes): at whole-connectome scale (millions of edges) doing that every
   * 1 ms integration step made it the dominant cost, well past the point of
   * being a biologically meaningful update rate. Eligibility traces are kept
   * EXACT regardless of this cadence via lazy per-edge decay (see touch()):
   * only the *rate* at which reward is allowed to act on that eligibility is
   * coarsened, from every step to every ~15 ms of simulated time. That is the
   * same kind of discretisation choice as the engine's own 1 ms step, just one
   * level up, and it is scaled so total drift and decay over any interval
   * match the per-step version to first order.
   */
  private batchSteps(dtMs: number): number {
    return Math.max(1, Math.round(15 / Math.max(0.05, dtMs)));
  }

  step(ctx: PlasticityContext): number {
    const {
      aPlus = 0.02, aMinus = 0.021, tauPlus = 17, tauMinus = 34,
      tauEligibility = 900, rewardSensitivity = 0.06, weightDecay = 0.00002,
      wMin = 0.01, wMax = 3,
    } = this.params;
    const dp = Math.exp(-ctx.dtMs / Math.max(1, tauPlus));
    const dm = Math.exp(-ctx.dtMs / Math.max(1, tauMinus));
    const de = Math.exp(-ctx.dtMs / Math.max(1, tauEligibility));
    const { spike, n, weight, initialWeight, plastic, inRowStart, inEdgeIdx, rowStart, colIdx, edgeSource, plasticEdgeIndices } = ctx;
    const pre = this.preTrace;
    const post = this.postTrace;
    const el = this.eligibility;
    const touched = this.lastTouch;
    const step = ++this.stepCounter;
    const batch = this.batchSteps(ctx.dtMs);
    // the common case in the batch pass below is "untouched since the last
    // batch tick", i.e. dt === batch exactly — precompute that one factor so
    // the O(plasticEdges) loop does a multiply per edge, not a Math.pow call.
    const deBatch = Math.pow(de, batch);

    // bring an edge's eligibility current before reading or writing it —
    // exact, since exponential decay composes: de^a * de^b === de^(a+b)
    const touch = (e: number) => {
      const dt = step - touched[e];
      if (dt <= 0) return;
      el[e] *= dt === batch ? deBatch : Math.pow(de, dt);
      touched[e] = step;
    };

    for (let i = 0; i < n; i++) { pre[i] *= dp; post[i] *= dm; }
    for (let j = 0; j < n; j++) {
      if (!spike[j]) continue;
      for (let k = inRowStart[j]; k < inRowStart[j + 1]; k++) {
        const e = inEdgeIdx[k];
        if (!plastic[e]) continue;
        touch(e);
        el[e] += aPlus * pre[edgeSource[e]];
      }
    }
    for (let i = 0; i < n; i++) {
      if (!spike[i]) continue;
      for (let e = rowStart[i]; e < rowStart[i + 1]; e++) {
        if (!plastic[e]) continue;
        touch(e);
        el[e] -= aMinus * post[colIdx[e]];
      }
    }
    for (let i = 0; i < n; i++) if (spike[i]) { pre[i] += 1; post[i] += 1; }

    if (step % batch !== 0) return 0;

    // reward and homeostatic decay act only every `batch` steps; both terms
    // are scaled by `batch` so their effect over any interval matches the
    // per-step formulation to first order (see batchSteps() doc above).
    const r = ctx.reward;
    const rewardTerm = rewardSensitivity * r * batch;
    const decayTerm = weightDecay * batch;
    let delta = 0;
    for (let idx = 0; idx < plasticEdgeIndices.length; idx++) {
      const e = plasticEdgeIndices[idx];
      touch(e);
      const sgn = initialWeight[e] < 0 ? -1 : 1;
      let dw = rewardTerm * el[e];
      if (decayTerm) dw -= decayTerm * (Math.abs(weight[e]) - Math.abs(initialWeight[e]));
      if (dw === 0) continue;
      const nw = clampToBounds(weight[e] + sgn * dw, initialWeight[e], wMin, wMax);
      delta += Math.abs(nw - weight[e]);
      weight[e] = nw;
    }
    return delta;
  }
}

export const PLASTICITY_RULES: PlasticitySpec[] = [
  {
    id: 'none',
    name: 'None (static synapses)',
    description: 'Weights are frozen. Use as the control condition.',
    caveat: 'A real nervous system is never static; this is a deliberate experimental control.',
    params: [],
    create: () => new NoPlasticity(),
  },
  {
    id: 'hebbian',
    name: 'Hebbian (correlation + decay)',
    description:
      'Potentiates a synapse when the presynaptic trace is active at a postsynaptic spike, ' +
      'with a multiplicative decay term for stability.',
    caveat:
      'Highly simplified. Real Hebbian plasticity depends on postsynaptic calcium, receptor ' +
      'subtypes and neuromodulatory state, none of which are modelled here.',
    params: [
      { key: 'learningRate', label: 'Learning rate', min: 0, max: 0.02, step: 0.0005, default: 0.002 },
      { key: 'tau', label: 'Trace time constant (ms)', min: 5, max: 120, step: 1, default: 20 },
      { key: 'decay', label: 'Weight decay', min: 0, max: 0.002, step: 0.00005, default: 0.0002 },
      { key: 'wMin', label: 'Min |weight|', min: 0, max: 1, step: 0.01, default: 0.01 },
      { key: 'wMax', label: 'Max |weight|', min: 0.5, max: 8, step: 0.1, default: 3 },
    ],
    create: (p, ctx) => new Hebbian(p, ctx),
  },
  {
    id: 'stdp',
    name: 'Spike-timing-dependent plasticity',
    description:
      'Pair-based STDP: potentiation when the presynaptic spike precedes the postsynaptic ' +
      'spike, depression for the reverse order, with exponential time windows.',
    caveat:
      'Pair-based STDP is a first-order description. Triplet effects, frequency dependence, ' +
      'dendritic location and neuromodulation are omitted.',
    params: [
      { key: 'aPlus', label: 'A+ (potentiation)', min: 0, max: 0.05, step: 0.001, default: 0.006 },
      { key: 'aMinus', label: 'A- (depression)', min: 0, max: 0.05, step: 0.001, default: 0.0066 },
      { key: 'tauPlus', label: 'tau+ window (ms)', min: 2, max: 80, step: 1, default: 17 },
      { key: 'tauMinus', label: 'tau- window (ms)', min: 2, max: 120, step: 1, default: 34 },
      { key: 'wMin', label: 'Min |weight|', min: 0, max: 1, step: 0.01, default: 0.01 },
      { key: 'wMax', label: 'Max |weight|', min: 0.5, max: 8, step: 0.1, default: 3 },
    ],
    create: (p, ctx) => new STDP(p, ctx),
  },
  {
    id: 'reward-stdp',
    name: 'Reward-modulated STDP (eligibility traces)',
    description:
      'STDP writes a per-synapse eligibility trace; weight change occurs only when a global ' +
      'reward signal arrives, in the spirit of dopaminergic three-factor rules.',
    caveat:
      'The reward signal here is a scalar computed by the environment. It is a stand-in for ' +
      'neuromodulatory systems, not a model of dopaminergic circuitry.',
    params: [
      { key: 'aPlus', label: 'A+ (eligibility)', min: 0, max: 0.1, step: 0.002, default: 0.02 },
      { key: 'aMinus', label: 'A- (eligibility)', min: 0, max: 0.1, step: 0.002, default: 0.021 },
      { key: 'tauPlus', label: 'tau+ window (ms)', min: 2, max: 80, step: 1, default: 17 },
      { key: 'tauMinus', label: 'tau- window (ms)', min: 2, max: 120, step: 1, default: 34 },
      { key: 'tauEligibility', label: 'Eligibility decay (ms)', min: 50, max: 4000, step: 50, default: 900 },
      { key: 'rewardSensitivity', label: 'Reward sensitivity', min: 0, max: 0.5, step: 0.005, default: 0.06 },
      { key: 'weightDecay', label: 'Homeostatic decay', min: 0, max: 0.0005, step: 0.00001, default: 0.00002 },
      { key: 'wMin', label: 'Min |weight|', min: 0, max: 1, step: 0.01, default: 0.01 },
      { key: 'wMax', label: 'Max |weight|', min: 0.5, max: 8, step: 0.1, default: 3 },
    ],
    create: (p, ctx) => new RewardModulated(p, ctx),
  },
];

export function plasticityDefaults(id: string): PlasticityParams {
  const spec = PLASTICITY_RULES.find((r) => r.id === id) ?? PLASTICITY_RULES[0];
  const out: PlasticityParams = {};
  for (const p of spec.params) out[p.key] = p.default;
  return out;
}
