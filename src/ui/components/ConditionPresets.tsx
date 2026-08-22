import React, { useState } from 'react';
import { Panel, Callout, KindTag } from './Primitives';
import { CONDITION_PRESETS } from '../../core/sim/conditionPresets';
import { useApp } from '../../state/store';

/**
 * Optional neuromodulatory-state presets. See core/sim/conditionPresets.ts
 * for the full rationale — in short: these retune existing model knobs
 * (E/I balance, reward sensitivity, plasticity decay, sensory gain/noise,
 * arousal-linked motor/metabolic terms) in the direction a specific published
 * hypothesis about a human condition names. They are not diagnoses and this
 * is not a claim that a fly can have any of these conditions.
 *
 * Presets STACK: toggling more than one composes them in a fixed order from a
 * frozen "pristine" snapshot (the preset-managed fields as they were right
 * after this connectome was activated, before any preset ever touched them),
 * so the result depends only on which conditions are selected, not the order
 * you clicked, and never drifts from repeated toggling. Only the fields in
 * PRESET_MANAGED_KEYS are ever written — neuron model, plasticity rule choice,
 * the connectome and the world are never touched by this panel.
 */
export function ConditionPresetsPanel() {
  const active = useApp((s) => s.activeMeta);
  // Single source of truth: the store holds which conditions are stacked and
  // the frozen pre-preset baseline they fold from. This panel and the LAB
  // brain panel are two views of the same state — previously each kept its own
  // copy, so toggling here left the other showing "none selected" while the
  // model had in fact been changed.
  const ids = useApp((s) => s.conditionIds);
  const applyConditions = useApp((s) => s.applyConditions);
  const activeIds = new Set(ids);
  const [openId, setOpenId] = useState<string | null>(null);

  const toggle = (id: string) => {
    applyConditions(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  };

  const clearAll = () => applyConditions([]);

  return (
    <Panel
      title="Neuromodulatory state presets (optional, stackable)"
      right={activeIds.size > 0 ? <KindTag kind="MODEL">{activeIds.size} active</KindTag> : undefined}
    >
      <div className="p-2.5 space-y-2">
        <Callout tone="warn" title="Read this before using these">
          A fly connectome has no clinical psychiatric or genetic state. Each toggle below only
          changes existing model numbers — excitation/inhibition balance, reward sensitivity,
          plasticity decay, sensory gain and noise, arousal-linked motor and metabolic terms — in the
          direction a specific published hypothesis about the named human condition points to. None of
          this gives the organism a mood, an experience, or a diagnosis, and none of it is evidence
          about the condition itself. Selections stack: turning on more than one folds them together
          from a frozen baseline in a fixed order, so the result depends only on what's selected, not
          the order you clicked, and never drifts. CLEAR restores every touched value exactly.
        </Callout>

        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs text-ink-faint">
            {activeIds.size === 0 ? 'baseline — nothing selected' : `${activeIds.size} condition(s) stacked`}
          </span>
          <button className="btn btn-sm" disabled={!active || activeIds.size === 0} onClick={clearAll}>
            Clear
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {CONDITION_PRESETS.filter((p) => p.id !== 'baseline').map((p) => (
            <button
              key={p.id}
              className={`btn btn-sm justify-start ${activeIds.has(p.id) ? 'btn-primary' : ''}`}
              disabled={!active}
              onClick={() => toggle(p.id)}
              title={p.oneLiner}
            >
              {activeIds.has(p.id) ? '✓ ' : ''}{p.name}
            </button>
          ))}
        </div>
        {!active && <div className="text-2xs text-ink-faint">Activate a connectome first.</div>}

        <div className="space-y-1">
          {CONDITION_PRESETS.filter((p) => p.id !== 'baseline').map((p) => (
            <div key={p.id} className="border border-line rounded-sm">
              <button
                className="w-full text-left px-2 py-1.5 flex items-center justify-between gap-2 hover:bg-bg-raised"
                onClick={() => setOpenId(openId === p.id ? null : p.id)}
              >
                <span className="text-xs text-ink flex items-center gap-2">
                  {activeIds.has(p.id) && <KindTag kind="MODEL">active</KindTag>}
                  {p.name}
                </span>
                <span className="text-2xs text-ink-faint">{openId === p.id ? '▲' : '▼'}</span>
              </button>
              {openId === p.id && (
                <div className="px-2.5 pb-2.5 space-y-1.5 text-2xs text-ink-dim leading-relaxed">
                  <div><span className="label">Mechanism changed: </span>{p.mechanism}</div>
                  <div><span className="label">Hypothesis referenced: </span>{p.hypothesis}</div>
                  <Callout tone="model">{p.caveat}</Callout>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
