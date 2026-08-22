import React from 'react';
import { Panel, Slider, Toggle, Callout, Stat, fmt, KindTag } from '../components/Primitives';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';
import { NEURON_MODELS } from '../../core/sim/neuronModels';
import { PLASTICITY_RULES } from '../../core/sim/plasticity';
import { SYNAPSE_MODELS } from '../../core/sim/synapseModels';
import { SENSOR_CHANNELS, MOTOR_CHANNELS } from '../../core/sim/io';
import { WorldCanvas } from '../components/WorldCanvas';
import { useSnapshot } from '../components/useSnapshot';
import { ConditionPresetsPanel } from '../components/ConditionPresets';

export function OrganismPage() {
  const cfg = useApp((s) => s.config);
  const patch = useApp((s) => s.patchConfig);
  const meta = useApp((s) => s.activeMeta);
  const stats = useApp((s) => s.activeStats);
  const binding = useApp((s) => s.activeBinding);
  const snap = useSnapshot(150);

  const neuronSpec = NEURON_MODELS.find((m) => m.id === cfg.neuronModel) ?? NEURON_MODELS[0];
  const plasticitySpec = PLASTICITY_RULES.find((p) => p.id === cfg.plasticity) ?? PLASTICITY_RULES[0];

  return (
    <div className="h-full p-2 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 min-h-0 scroll-y">
      {/* ---- structural vs simulation ---- */}
      <div className="space-y-2 min-w-0">
        <Panel title="Structural connectome">
          <div className="p-2 space-y-2">
            {meta ? (
              <>
                <div className="flex items-center gap-2">
                  <KindTag kind={meta.provenance.kind} />
                  <span className="text-xs text-ink truncate">{meta.name}</span>
                </div>
                <div className="grid grid-cols-2 gap-px bg-line/40">
                  <Stat label="Neurons instantiated" value={fmt.n(stats?.n ?? 0)} />
                  <Stat label="Connections" value={fmt.n(stats?.m ?? 0)} />
                  <Stat label="Cell types" value={fmt.n(Object.keys(meta.stats.neuronTypes).length)} />
                  <Stat label="Regions" value={fmt.n(Object.keys(meta.stats.regions).length)} />
                </div>
                <Callout tone="warn" title="A connectome is not an executable brain">
                  The dataset supplies structure only: which cells exist and which are connected.
                  Dynamics, delays, transmitter effects, plasticity and embodiment are all supplied
                  by the model configuration on this page, and every one of them is an assumption.
                </Callout>
              </>
            ) : (
              <div className="text-2xs text-ink-faint">No connectome active.</div>
            )}
          </div>
        </Panel>

        <Panel title="Simulation model">
          <div className="p-2 space-y-3">
            <div>
              <div className="label mb-1">Neuron model</div>
              <select
                className="select"
                value={cfg.neuronModel}
                onChange={(e) => {
                  const id = e.target.value;
                  const spec = NEURON_MODELS.find((m) => m.id === id)!;
                  const params: Record<string, number> = {};
                  for (const p of spec.params) params[p.key] = p.default;
                  patch({ neuronModel: id, neuronParams: params });
                  simClient.rebuild({ neuronModel: id, neuronParams: params });
                }}
              >
                {NEURON_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <p className="text-3xs text-ink-faint mt-1 leading-relaxed">{neuronSpec.description}</p>
            </div>
            <div className="space-y-1">
              {neuronSpec.params.map((p) => (
                <Slider
                  key={p.key}
                  label={p.label}
                  min={p.min} max={p.max} step={p.step}
                  value={cfg.neuronParams[p.key] ?? p.default}
                  format={(v) => `${v}${p.unit ? ' ' + p.unit : ''}`}
                  onChange={(v) => {
                    const params = { ...cfg.neuronParams, [p.key]: v };
                    patch({ neuronParams: params });
                    simClient.neuronParams({ [p.key]: v });
                  }}
                />
              ))}
            </div>
            <div>
              <div className="label mb-1">Synaptic transmission</div>
              <select
                className="select"
                value={cfg.synapseModel}
                onChange={(e) => {
                  const id = e.target.value as keyof typeof SYNAPSE_MODELS;
                  patch({ synapseModel: id });
                  simClient.config({ synapseModel: id });
                }}
              >
                {Object.values(SYNAPSE_MODELS).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <p className="text-3xs text-ink-faint mt-1">{SYNAPSE_MODELS[cfg.synapseModel].description}</p>
              <Slider
                label="Synaptic gain" min={0.1} max={4} step={0.05} value={cfg.synapseScale}
                onChange={(v) => { patch({ synapseScale: v }); simClient.config({ synapseScale: v }); }}
              />
            </div>
            <div className="border-t border-line pt-2 mt-2">
              <Toggle
                label="Homeostatic input scaling"
                checked={cfg.normalizeInput}
                onChange={(v) => { patch({ normalizeInput: v }); simClient.rebuild({ normalizeInput: v }); }}
                hint="Rescales each neuron's input weights to a common total drive"
              />
              <Callout tone="model">
                MODEL ASSUMPTION. Fan-in in a real connectome spans orders of magnitude and synapse
                counts are not conductances, so a fixed threshold would leave most cells silent and a
                few saturated. Scaling preserves the relative weighting of each neuron's inputs — the
                measured structure — and removes the arbitrary overall scale. Switch it off to see the
                raw scaling.
              </Callout>
              <Slider label="Total excitatory drive per neuron" min={4} max={120} step={2} value={cfg.driveTarget}
                disabled={!cfg.normalizeInput}
                onChange={(v) => { patch({ driveTarget: v }); simClient.rebuild({ driveTarget: v }); }} />
              <Slider label="Inhibition / excitation balance" min={0} max={3} step={0.05} value={cfg.inhibitionBalance}
                disabled={!cfg.normalizeInput}
                onChange={(v) => { patch({ inhibitionBalance: v }); simClient.rebuild({ inhibitionBalance: v }); }} />
            </div>
            <Slider
              label="Integration step" min={0.25} max={4} step={0.25} value={cfg.dtMs}
              format={(v) => v + ' ms'}
              hint="Rebuilds the engine"
              onChange={(v) => { patch({ dtMs: v }); simClient.rebuild({ dtMs: v }); }}
            />
          </div>
        </Panel>
      </div>

      {/* ---- plasticity ---- */}
      <div className="space-y-2 min-w-0">
        <Panel title="Plasticity">
          <div className="p-2 space-y-3">
            <div className="grid grid-cols-1 gap-1">
              {PLASTICITY_RULES.map((r) => (
                <button
                  key={r.id}
                  className={`btn btn-sm justify-start ${cfg.plasticity === r.id ? 'btn-primary' : ''}`}
                  onClick={() => {
                    const params: Record<string, number> = {};
                    for (const p of r.params) params[p.key] = p.default;
                    patch({ plasticity: r.id, plasticityParams: params });
                    simClient.plasticityRule(r.id);
                  }}
                >
                  {r.name}
                </button>
              ))}
            </div>
            <p className="text-3xs text-ink-dim leading-relaxed">{plasticitySpec.description}</p>
            <Callout tone="model" title="Model caveat">{plasticitySpec.caveat}</Callout>
            <div className="space-y-1">
              {plasticitySpec.params.map((p) => (
                <Slider
                  key={p.key} label={p.label} min={p.min} max={p.max} step={p.step}
                  value={cfg.plasticityParams[p.key] ?? p.default}
                  format={(v) => (Math.abs(v) < 0.001 && v !== 0 ? v.toExponential(1) : String(v))}
                  onChange={(v) => {
                    const params = { ...cfg.plasticityParams, [p.key]: v };
                    patch({ plasticityParams: params });
                    simClient.plasticityParams({ [p.key]: v });
                  }}
                />
              ))}
            </div>
            <Toggle
              label="Allow inhibitory synapses to change"
              checked={cfg.plasticInhibitory}
              onChange={(v) => { patch({ plasticInhibitory: v }); simClient.plasticInhibitory(v); }}
              hint="By default only excitatory synapses are plastic"
            />
            <div className="grid grid-cols-2 gap-px bg-line/40">
              <Stat label="Σ|Δw|" value={(snap?.telemetry.weightDeltaTotal ?? 0).toFixed(2)} tone="warn" />
              <Stat label="Changed" value={fmt.pct(snap?.telemetry.weightChangedFrac ?? 0, 2)} />
              <Stat label="Mean |w|" value={(snap?.telemetry.weightMeanAbs ?? 0).toFixed(3)} />
              <Stat label="Plastic edges" value={fmt.n(snap?.telemetry.plasticEdges ?? 0)} />
            </div>
          </div>
        </Panel>

        <Panel title="Reward signal">
          <div className="p-2 space-y-1">
            <Slider label="Reward per food item" min={0} max={3} step={0.1} value={cfg.rewardOnFood}
              onChange={(v) => { patch({ rewardOnFood: v }); simClient.config({ rewardOnFood: v }); }} />
            <Slider label="Penalty weight in hazard" min={0} max={3} step={0.1} value={cfg.rewardOnHazard}
              onChange={(v) => { patch({ rewardOnHazard: v }); simClient.config({ rewardOnHazard: v }); }} />
            <Slider label="Reward trace decay" min={50} max={2000} step={50} value={cfg.rewardTauMs}
              format={(v) => v + ' ms'}
              onChange={(v) => { patch({ rewardTauMs: v }); simClient.config({ rewardTauMs: v }); }} />
            <Callout tone="model">
              The reward is a scalar computed by the environment and broadcast globally. It stands in
              for neuromodulatory signalling; it is not a model of dopaminergic circuitry, and no fly
              receives a reward number.
            </Callout>
          </div>
        </Panel>

        <ConditionPresetsPanel />
      </div>

      {/* ---- body / senses ---- */}
      <div className="space-y-2 min-w-0">
        <Panel title="Body" right={<span className="text-3xs text-ink-faint">planar differential drive</span>}>
          <div className="p-2 space-y-1">
            <Callout tone="warn" title="Not fly locomotion">
              The body is a planar point mass with a heading. Six-legged walking, wing aerodynamics,
              halteres and body mechanics are not modelled.
            </Callout>
            <Slider label="Max speed" min={2} max={40} step={1} value={cfg.body.maxSpeed} format={(v) => v + ' wu/s'}
              onChange={(v) => { patch({ body: { ...cfg.body, maxSpeed: v } }); simClient.bodyConfig({ maxSpeed: v }); }} />
            <Slider label="Max turn rate" min={0.5} max={8} step={0.1} value={cfg.body.maxTurnRate} format={(v) => v + ' rad/s'}
              onChange={(v) => { patch({ body: { ...cfg.body, maxTurnRate: v } }); simClient.bodyConfig({ maxTurnRate: v }); }} />
            <Slider label="Metabolic rate" min={0} max={6} step={0.1} value={cfg.body.metabolicRate} format={(v) => v + ' e/s'}
              onChange={(v) => { patch({ body: { ...cfg.body, metabolicRate: v } }); simClient.bodyConfig({ metabolicRate: v }); }} />
            <Slider label="Movement cost" min={0} max={0.6} step={0.01} value={cfg.body.movementCost}
              onChange={(v) => { patch({ body: { ...cfg.body, movementCost: v } }); simClient.bodyConfig({ movementCost: v }); }} />
            <Slider label="Hazard cost" min={0} max={30} step={0.5} value={cfg.body.hazardCost} format={(v) => v + ' e/s'}
              onChange={(v) => { patch({ body: { ...cfg.body, hazardCost: v } }); simClient.bodyConfig({ hazardCost: v }); }} />
          </div>
        </Panel>

        <Panel title="Sensory encoding">
          <div className="p-2 space-y-1">
            <div className="label mb-1">Encoding scheme</div>
            <select
              className="select"
              value={cfg.sensory.encoding}
              onChange={(e) => {
                const encoding = e.target.value as 'poisson' | 'current';
                patch({ sensory: { ...cfg.sensory, encoding } });
                simClient.sensoryConfig({ encoding });
              }}
            >
              <option value="poisson">Poisson rate code (stochastic)</option>
              <option value="current">Graded current injection</option>
            </select>
            <Slider label="Field of view" min={60} max={340} step={5} value={cfg.sensory.fovDeg} format={(v) => v + '°'}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, fovDeg: v } }); simClient.sensoryConfig({ fovDeg: v }); }} />
            <Slider label="Vision range" min={10} max={100} step={1} value={cfg.sensory.visionRange} format={(v) => v + ' wu'}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, visionRange: v } }); simClient.sensoryConfig({ visionRange: v }); }} />
            <Slider label="Max input rate" min={20} max={400} step={10} value={cfg.sensory.maxRateHz} format={(v) => v + ' Hz'}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, maxRateHz: v } }); simClient.sensoryConfig({ maxRateHz: v }); }} />
            <Slider label="Input strength" min={0.1} max={4} step={0.1} value={cfg.sensory.inputStrength}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, inputStrength: v } }); simClient.sensoryConfig({ inputStrength: v }); }} />
            <Slider label="Chemoreceptor gain" min={0} max={2} step={0.05} value={cfg.sensory.chemGain}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, chemGain: v } }); simClient.sensoryConfig({ chemGain: v }); }} />
            <Slider label="Sensor noise" min={0} max={0.3} step={0.005} value={cfg.sensory.noise}
              onChange={(v) => { patch({ sensory: { ...cfg.sensory, noise: v } }); simClient.sensoryConfig({ noise: v }); }} />
          </div>
        </Panel>

        <Panel title="Motor decoding">
          <div className="p-2 space-y-1">
            <Slider label="Rate window" min={20} max={600} step={10} value={cfg.motor.tauMs} format={(v) => v + ' ms'}
              onChange={(v) => { patch({ motor: { ...cfg.motor, tauMs: v } }); simClient.motorConfig({ tauMs: v }); }} />
            <Slider label="Rate → drive gain" min={0.001} max={0.2} step={0.001} value={cfg.motor.gain}
              format={(v) => v.toFixed(3)}
              onChange={(v) => { patch({ motor: { ...cfg.motor, gain: v } }); simClient.motorConfig({ gain: v }); }} />
            <Slider label="Turn gain" min={0.1} max={6} step={0.1} value={cfg.motor.turnGain}
              onChange={(v) => { patch({ motor: { ...cfg.motor, turnGain: v } }); simClient.motorConfig({ turnGain: v }); }} />
            <Slider label="Tonic forward drive (scaffold)" min={0} max={0.6} step={0.01} value={cfg.motor.baseline}
              hint="SCAFFOLD: adds drive that does not come from the network. Set to 0 for a pure neural readout."
              onChange={(v) => { patch({ motor: { ...cfg.motor, baseline: v } }); simClient.motorConfig({ baseline: v }); }} />
            {cfg.motor.baseline > 0 && (
              <Callout tone="warn">
                Tonic drive is active: part of the organism's forward motion is not produced by the
                network. Reported behaviour is partly scaffolded.
              </Callout>
            )}
          </div>
        </Panel>

        <Panel title="Channel bindings">
          <div className="p-2 space-y-2">
            {binding && (
              <Callout tone={binding.scaffold ? 'warn' : 'info'} title={`Strategy: ${binding.strategy}`}>
                {binding.note}
              </Callout>
            )}
            <div className="grid grid-cols-2 gap-2 text-3xs font-mono">
              <div>
                <div className="label mb-1">Sensors</div>
                {SENSOR_CHANNELS.map((s) => {
                  const b = binding?.sensors.find((x) => x.key === s.key);
                  return (
                    <div key={s.key} className="flex justify-between text-ink-dim">
                      <span className="truncate">{s.key}</span>
                      <span className="text-ink-faint">{b?.neurons.length ?? 0} n</span>
                    </div>
                  );
                })}
              </div>
              <div>
                <div className="label mb-1">Motors</div>
                {MOTOR_CHANNELS.map((s) => {
                  const b = binding?.motors.find((x) => x.key === s.key);
                  return (
                    <div key={s.key} className="flex justify-between text-ink-dim">
                      <span className="truncate">{s.key}</span>
                      <span className="text-ink-faint">{b?.neurons.length ?? 0} n</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Panel>

        <Panel title="Preview" bodyClass="h-56">
          <WorldCanvas interactive={false} />
        </Panel>
      </div>
    </div>
  );
}
