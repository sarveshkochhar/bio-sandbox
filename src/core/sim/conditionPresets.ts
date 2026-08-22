import type { EngineConfig } from './engine';

/**
 * Optional "neuromodulatory state" presets — NOT diagnoses, NOT simulations of
 * a human condition.
 *
 * A fly connectome has no clinical psychiatric or genetic state, and this
 * software makes no claim otherwise. What follows are bundles of adjustments
 * to the model's own mechanistic knobs (excitation/inhibition balance, reward
 * sensitivity, plasticity decay, sensory gain and noise, arousal-linked motor
 * and metabolic parameters), each chosen because it is the specific
 * mechanism a published hypothesis about the human condition points to —
 * e.g. the excitation/inhibition-imbalance hypothesis of autism, or reduced
 * reward sensitivity in the monoamine hypothesis of depression. Applying a
 * preset changes those numbers; it does not give the organism a mental state,
 * an experience, or a diagnosis. Every value here is a MODEL ASSUMPTION and
 * every preset is fully reversible with RESET TO BASELINE.
 *
 * These exist to let you explore how sensitive this circuit-and-behaviour
 * model is to the same knobs those hypotheses invoke — a question about the
 * model, not a statement about the conditions themselves.
 */

export interface ConditionPreset {
  id: string;
  name: string;
  oneLiner: string;
  mechanism: string;
  hypothesis: string;
  caveat: string;
  patch: (base: EngineConfig) => Partial<EngineConfig>;
}

export const CONDITION_PRESETS: ConditionPreset[] = [
  {
    id: 'baseline',
    name: 'Baseline (no preset)',
    oneLiner: 'The default model configuration.',
    mechanism: 'No adjustment.',
    hypothesis: 'n/a',
    caveat: 'Restores every value this panel can touch to its default.',
    patch: (base) => ({
      inhibitionBalance: 1.2,
      driveTarget: base.driveTarget,
      rewardOnFood: 1,
      rewardOnHazard: 1,
      rewardTauMs: 250,
      sensory: { ...base.sensory, noise: 0.03, visionGain: 1.0, chemGain: 0.5, nociGain: 1.0 },
      motor: { ...base.motor, gain: base.motor.gain, baseline: 0, deadzone: 0.01 },
      body: { ...base.body, metabolicRate: 0.6 },
      plasticityParams: { ...base.plasticityParams, rewardSensitivity: 0.06, weightDecay: 0.00002 },
    }),
  },
  {
    id: 'depression',
    name: 'Depression (analog)',
    oneLiner: 'Blunted reward sensitivity and reduced overall drive.',
    mechanism:
      'Reward-modulated plasticity is scaled down (weaker weight change per rewarding event) and ' +
      'the reward signal itself is discounted; overall excitatory drive is lowered.',
    hypothesis:
      'Loosely motivated by the monoamine hypothesis of depression (reduced dopaminergic/serotonergic ' +
      'signalling blunting reward-driven learning and motivation).',
    caveat:
      'A fly has no mood. This changes two numbers — reward gain and a drive scalar — that a specific ' +
      'human hypothesis happens to implicate. It is not evidence about depression and not a depressed fly.',
    patch: (base) => ({
      rewardOnFood: 0.4,
      rewardOnHazard: 1.1,
      driveTarget: Math.max(4, base.driveTarget * 0.75),
      plasticityParams: { ...base.plasticityParams, rewardSensitivity: 0.02, weightDecay: 0.00004 },
      motor: { ...base.motor, gain: base.motor.gain * 0.8 },
    }),
  },
  {
    id: 'adhd',
    name: 'ADHD (analog)',
    oneLiner: 'Noisier sensory input, higher motor impulsivity, weaker consolidation.',
    mechanism:
      'Sensory noise and gain are raised (more distractor drive), the motor deadzone is lowered and ' +
      'tonic drive raised (readier to act on weak signals), and synaptic consolidation decays faster.',
    hypothesis:
      'Loosely motivated by dopaminergic-dysregulation and arousal-based hypotheses of ADHD ' +
      '(impaired signal-to-noise filtering and weaker reinforcement consolidation).',
    caveat:
      'This is a parameter bundle on a spiking-network model of a fly, not an attention or ' +
      'hyperactivity assessment. No behavioural claim about ADHD follows from what this network does.',
    patch: (base) => ({
      sensory: { ...base.sensory, noise: 0.09, visionGain: 1.25, chemGain: 0.7 },
      motor: { ...base.motor, deadzone: 0.002, baseline: 0.06 },
      plasticityParams: { ...base.plasticityParams, weightDecay: 0.00006, rewardSensitivity: 0.08 },
    }),
  },
  {
    id: 'autism',
    name: 'Autism (analog)',
    oneLiner: 'Shifted excitation/inhibition balance and heightened sensory gain.',
    mechanism:
      'Inhibitory synaptic weight is scaled down relative to excitatory (raising the E/I ratio) and ' +
      'sensory gain is raised while noise filtering is reduced — the network responds more to less input.',
    hypothesis:
      'Loosely motivated by the excitation/inhibition-imbalance hypothesis of autism and reports of ' +
      'sensory hyper-reactivity.',
    caveat:
      'Autism is a human neurodevelopmental and experiential category; nothing about a fly circuit ' +
      'parameter sweep speaks to it. This only tests the specific mechanistic knob the hypothesis names.',
    patch: (base) => ({
      inhibitionBalance: 0.7,
      sensory: { ...base.sensory, visionGain: 1.4, chemGain: 0.85, noise: 0.015 },
      plasticityParams: { ...base.plasticityParams, weightDecay: 0.00001 },
    }),
  },
  {
    id: 'downsyndrome',
    name: 'Down syndrome (analog)',
    oneLiner: 'Over-inhibition and reduced plasticity gain.',
    mechanism:
      'Inhibitory weight is scaled up relative to excitatory (over-inhibition) and reward-modulated ' +
      'learning rate is reduced, alongside lower overall drive.',
    hypothesis:
      'Loosely motivated by trisomic mouse-model findings of excess GABAergic inhibition and impaired ' +
      'long-term potentiation (e.g. Ts65Dn studies) — a rodent genetic model, not a fly one.',
    caveat:
      'Down syndrome is a human chromosomal condition; Drosophila does not have trisomy 21 and this ' +
      'preset is not a model of the condition. It only reuses the inhibition/plasticity direction a ' +
      'specific mouse-model literature reports.',
    patch: (base) => ({
      inhibitionBalance: 1.9,
      driveTarget: Math.max(4, base.driveTarget * 0.85),
      plasticityParams: { ...base.plasticityParams, rewardSensitivity: 0.03, aPlus: (base.plasticityParams.aPlus ?? 0.02) * 0.6 },
    }),
  },
  {
    id: 'stress',
    name: 'Acute stress (analog)',
    oneLiner: 'Heightened arousal: faster reactivity, costlier metabolism, shorter reward horizon.',
    mechanism:
      'Motor gain and sensory noise are raised (jumpier, more reactive), metabolic cost is raised ' +
      '(arousal is metabolically expensive), and the reward trace decays faster (short-horizon valuation).',
    hypothesis:
      'Loosely motivated by octopaminergic arousal signalling in insects, treated as a rough functional ' +
      'analog of noradrenergic stress-arousal systems in vertebrates.',
    caveat:
      'The organism has no stress experience. This raises reactivity- and cost-related numbers that an ' +
      'arousal-system hypothesis implicates, nothing more.',
    patch: (base) => ({
      sensory: { ...base.sensory, noise: 0.07, nociGain: 1.4 },
      motor: { ...base.motor, gain: base.motor.gain * 1.3, turnGain: base.motor.turnGain * 1.2 },
      body: { ...base.body, metabolicRate: base.body.metabolicRate * 1.6 },
      rewardTauMs: 120,
    }),
  },
  {
    id: 'anxiety',
    name: 'Anxiety (analog)',
    oneLiner: 'Heightened threat sensitivity and avoidance weighting.',
    mechanism:
      'Nociceptive gain and the reward penalty for hazard exposure are both raised, and sensory noise ' +
      'is raised (more false-alarm-prone).',
    hypothesis:
      'Loosely motivated by threat-sensitivity and avoidance-learning hypotheses of anxiety.',
    caveat:
      'This is a bundle of gain and reward-weighting changes, not an anxious fly. There is no evidence ' +
      'this network state corresponds to anything resembling anxious affect.',
    patch: (base) => ({
      sensory: { ...base.sensory, nociGain: 1.6, noise: 0.05 },
      rewardOnHazard: 1.8,
    }),
  },
];

export function getConditionPreset(id: string): ConditionPreset | undefined {
  return CONDITION_PRESETS.find((p) => p.id === id);
}

/** The only top-level EngineConfig fields any preset is allowed to touch. */
export const PRESET_MANAGED_KEYS = [
  'inhibitionBalance', 'driveTarget', 'rewardOnFood', 'rewardOnHazard', 'rewardTauMs',
  'sensory', 'motor', 'body', 'plasticityParams',
] as const satisfies readonly (keyof EngineConfig)[];

/** Pull out just the preset-managed fields, e.g. to snapshot a "pristine" baseline. */
export function extractPresetFields(cfg: EngineConfig): Partial<EngineConfig> {
  const out: Partial<EngineConfig> = {};
  for (const k of PRESET_MANAGED_KEYS) (out as Record<string, unknown>)[k] = cfg[k];
  return out;
}

/**
 * Compose several presets into one config.
 *
 * Several presets scale a field relative to whatever "base" they're given
 * (e.g. depression's `motor.gain * 0.8`), so stacking must fold them in a
 * fixed order starting from a clean baseline — never by applying a new
 * preset's patch on top of whatever the engine currently holds, which would
 * double-apply already-active presets and make the result depend on click
 * order rather than which conditions are selected. This function is the only
 * place that does the folding, so the UI only has to track which ids are on.
 *
 * `base` should be the config BEFORE any preset was ever applied (i.e. the
 * neuron model / plasticity rule / connectome-independent identity fields the
 * presets don't touch) — the numeric knobs presets do touch are reset to the
 * baseline preset's values as the fold's starting point regardless of what
 * `base` currently holds for them.
 */
export function composeConditionPresets(base: EngineConfig, activeIds: Iterable<string>): EngineConfig {
  const active = new Set(activeIds);
  const baselinePreset = CONDITION_PRESETS.find((p) => p.id === 'baseline')!;
  let merged: EngineConfig = { ...base, ...(baselinePreset.patch(base) as EngineConfig) };
  for (const preset of CONDITION_PRESETS) {
    if (preset.id === 'baseline' || !active.has(preset.id)) continue;
    merged = { ...merged, ...(preset.patch(merged) as EngineConfig) };
  }
  return merged;
}
