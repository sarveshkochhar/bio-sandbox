import React, { useState } from 'react';
import { CONDITION_PRESETS } from '../../core/sim/conditionPresets';
import { PLASTICITY_RULES } from '../../core/sim/plasticity';
import { useApp } from '../../state/store';

/**
 * Direct brain controls: the condition presets as one-click buttons, plus a
 * master learning switch.
 *
 * The presets are the same stackable, fully reversible bundles described in
 * core/sim/conditionPresets.ts — analogs that retune existing model knobs in
 * the direction a named hypothesis points to, NOT diagnoses and not claims
 * about a fly having any human condition. The expandable note under each
 * button carries that caveat with it.
 */
export function BrainControls({ compact = false }: { compact?: boolean }) {
  const cfg = useApp((s) => s.config);
  const active = useApp((s) => s.activeMeta);
  const conditionIds = useApp((s) => s.conditionIds);
  const applyConditions = useApp((s) => s.applyConditions);
  const [openId, setOpenId] = useState<string | null>(null);

  const toggle = (id: string) => {
    applyConditions(
      conditionIds.includes(id) ? conditionIds.filter((x) => x !== id) : [...conditionIds, id],
    );
  };

  const presets = CONDITION_PRESETS.filter((p) => p.id !== 'baseline');
  const rule = PLASTICITY_RULES.find((r) => r.id === cfg.plasticity);

  return (
    <div className="flex flex-col min-h-0 h-full">
      <LearningSwitch />

      <div className="scroll-y flex-1 min-h-0">
        <div className="px-2.5 pt-2 pb-1 flex items-center justify-between">
          <span className="label">Brain conditions</span>
          {conditionIds.length > 0 && (
            <button
              className="text-3xs font-mono text-ink-faint hover:text-ink-dim"
              onClick={() => applyConditions([])}
            >
              clear
            </button>
          )}
        </div>

        <div className="px-2 pb-2 grid grid-cols-2 gap-1">
          {presets.map((p) => {
            const on = conditionIds.includes(p.id);
            return (
              <button
                key={p.id}
                className={`btn btn-sm justify-start ${on ? 'btn-primary' : ''}`}
                disabled={!active}
                title={p.oneLiner}
                onClick={() => toggle(p.id)}
              >
                {on ? '✓ ' : ''}{p.name.replace(' (analog)', '')}
              </button>
            );
          })}
        </div>

        <div className="px-2.5 pb-2 text-3xs text-ink-faint leading-relaxed">
          Analogs, not diagnoses: each retunes existing model knobs (E/I balance, reward sensitivity,
          plasticity decay, sensory gain, arousal terms) in the direction a named hypothesis points
          to. Stackable and fully reversible.
        </div>

        {!compact && (
          <div className="border-t border-line">
            {presets.map((p) => (
              <div key={p.id} className="border-b border-line/60">
                <button
                  className="w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-bg-raised"
                  onClick={() => setOpenId(openId === p.id ? null : p.id)}
                >
                  <span className="text-2xs text-ink-dim">{p.name}</span>
                  <span className="text-3xs text-ink-faint">{openId === p.id ? '−' : '+'}</span>
                </button>
                {openId === p.id && (
                  <div className="px-2.5 pb-2 space-y-1 text-3xs text-ink-dim leading-relaxed">
                    <div><span className="text-ink-faint">Mechanism: </span>{p.mechanism}</div>
                    <div><span className="text-ink-faint">Hypothesis: </span>{p.hypothesis}</div>
                    <div className="text-accent-warm">{p.caveat}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="px-2.5 py-2 border-t border-line text-3xs text-ink-faint font-mono">
          rule · {rule?.name ?? cfg.plasticity}
        </div>
      </div>
    </div>
  );
}

/** Master learning switch: freezes or resumes synaptic change. */
export function LearningSwitch() {
  const cfg = useApp((s) => s.config);
  const setLearning = useApp((s) => s.setLearningEnabled);
  const on = cfg.plasticityEnabled !== false;

  return (
    <button
      className={`flex items-center gap-2 px-2.5 py-2 border-b border-line shrink-0 text-left
        hover:bg-bg-raised transition-colors`}
      onClick={() => setLearning(!on)}
      title={
        on
          ? 'Learning is on: synapses change under the selected plasticity rule.'
          : 'Learning is off: weights are frozen at their current values. Turning it back on resumes from here.'
      }
    >
      <span
        className={`w-7 h-4 rounded-full shrink-0 relative transition-colors ${
          on ? 'bg-accent/60' : 'bg-line'
        }`}
      >
        <span
          className={`absolute top-0.5 w-3 h-3 rounded-full bg-ink transition-all ${
            on ? 'left-3.5' : 'left-0.5'
          }`}
        />
      </span>
      <span className="min-w-0">
        <span className={`block text-2xs ${on ? 'text-ink' : 'text-ink-dim'}`}>
          Learning &amp; plasticity {on ? 'on' : 'off'}
        </span>
        <span className="block text-3xs text-ink-faint">
          {on ? 'synapses are changing' : 'weights frozen — resumes where it stopped'}
        </span>
      </span>
    </button>
  );
}
