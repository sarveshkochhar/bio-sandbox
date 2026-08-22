import React, { useEffect, useState } from 'react';
import { Panel, Callout, Stat, fmt, Slider, Empty, Toggle } from '../components/Primitives';
import { useApp, type ExperimentRun } from '../../state/store';
import { simClient } from '../../state/simClient';
import { PLASTICITY_RULES, plasticityDefaults } from '../../core/sim/plasticity';
import { NEURON_MODELS } from '../../core/sim/neuronModels';
import { StaticChart } from '../components/Charts';
import type { SeriesPoint } from '../../worker/protocol';

const COLORS = ['#e2600d', '#f0a02a', '#c07a12', '#b8641f'];

export function ExperimentsPage() {
  const experiments = useApp((s) => s.experiments);
  const addExperiment = useApp((s) => s.addExperiment);
  const updateExperiment = useApp((s) => s.updateExperiment);
  const removeExperiment = useApp((s) => s.removeExperiment);
  const compareIds = useApp((s) => s.compareIds);
  const toggleCompare = useApp((s) => s.toggleCompare);
  const baseConfig = useApp((s) => s.config);
  const meta = useApp((s) => s.activeMeta);
  const setRunning = useApp((s) => s.setRunning);

  const [name, setName] = useState('Control');
  const [description, setDescription] = useState('Baseline condition');
  const [duration, setDuration] = useState(120);
  const [seed, setSeed] = useState(1);
  const [plasticity, setPlasticity] = useState(baseConfig.plasticity);
  const [neuronModel, setNeuronModel] = useState(baseConfig.neuronModel);
  const [plasticityScale, setPlasticityScale] = useState(1);
  const [difficulty, setDifficulty] = useState(baseConfig.env.difficulty);
  const [useCurrentConfig, setUseCurrentConfig] = useState(true);

  useEffect(() => {
    return simClient.onError(() => {
      for (const e of useApp.getState().experiments) {
        if (e.status === 'running') updateExperiment(e.id, { status: 'cancelled' });
      }
    });
  }, [updateExperiment]);

  useEffect(() => {
    return simClient.onExperiment((m) => {
      if (m.type === 'experimentProgress') {
        updateExperiment(m.id, { progress: m.progress, status: 'running' });
      } else {
        updateExperiment(m.id, { progress: 1, status: 'done', summary: m.summary, series: m.series });
      }
    });
  }, [updateExperiment]);

  const launch = () => {
    if (!meta) return;
    setRunning(false);
    const params = plasticityDefaults(plasticity);
    for (const k of Object.keys(params)) {
      if (k.startsWith('a') || k === 'learningRate' || k === 'rewardSensitivity') params[k] *= plasticityScale;
    }
    const config = {
      ...(useCurrentConfig ? baseConfig : { ...baseConfig, neuronParams: { ...baseConfig.neuronParams } }),
      seed,
      neuronModel,
      plasticity,
      plasticityParams: params,
      env: { ...baseConfig.env, difficulty, seed },
    };
    const id = 'exp-' + Date.now().toString(36);
    const run: ExperimentRun = {
      id, name, description, createdAt: Date.now(), config, durationSec: duration,
      connectomeId: meta.id, connectomeLabel: meta.provenance.label,
      status: 'running', progress: 0, summary: null, series: [],
    };
    addExperiment(run);
    simClient.runExperiment(id, config, duration, 2);
  };

  const comparisons = experiments.filter((e) => compareIds.includes(e.id) && e.series.length);

  return (
    <div className="h-full scroll-y p-2 grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-2">
      <div className="space-y-2">
        <Panel title="New experiment">
          <div className="p-2.5 space-y-2">
            <label className="block">
              <span className="label block mb-1">Name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block">
              <span className="label block mb-1">Description</span>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <div>
              <span className="label block mb-1">Plasticity condition</span>
              <select className="select" value={plasticity} onChange={(e) => setPlasticity(e.target.value)}>
                {PLASTICITY_RULES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div>
              <span className="label block mb-1">Neuron model</span>
              <select className="select" value={neuronModel} onChange={(e) => setNeuronModel(e.target.value)}>
                {NEURON_MODELS.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <Slider label="Plasticity strength multiplier" min={0} max={8} step={0.25} value={plasticityScale}
              format={(v) => v + 'x'} onChange={setPlasticityScale} />
            <Slider label="Environment difficulty" min={0} max={1} step={0.05} value={difficulty} onChange={setDifficulty} />
            <Slider label="Simulated duration" min={10} max={900} step={10} value={duration}
              format={(v) => v + ' s'} onChange={setDuration} />
            <Slider label="Random seed" min={1} max={999} step={1} value={seed} onChange={setSeed} />
            <Toggle label="Inherit current LAB configuration" checked={useCurrentConfig} onChange={setUseCurrentConfig} />
            <button className="btn btn-primary w-full justify-center" disabled={!meta} onClick={launch}>
              RUN EXPERIMENT
            </button>
            {!meta && <div className="text-2xs text-ink-faint">Activate a connectome first.</div>}
            <Callout tone="info">
              Experiments run headless in the worker at maximum speed on a private engine instance —
              the live LAB simulation is left untouched. Same seed + same configuration reproduces
              the same trajectory.
            </Callout>
          </div>
        </Panel>

        <EvolutionPanel />
      </div>

      <div className="space-y-2 min-w-0">
        <Panel title="Runs" right={<span className="text-3xs text-ink-faint">select up to 4 to compare</span>}>
          <div className="p-2 space-y-1.5">
            {experiments.length === 0 && <div className="text-2xs text-ink-faint p-2">No experiments yet.</div>}
            {experiments.map((e) => (
              <div key={e.id} className={`border rounded-sm p-2 ${compareIds.includes(e.id) ? 'border-accent/60 bg-accent/5' : 'border-line'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-ink truncate">{e.name}</div>
                    <div className="text-3xs text-ink-faint truncate">{e.description}</div>
                    <div className="text-3xs font-mono text-ink-faint mt-1">
                      {e.config.plasticity} · {e.config.neuronModel} · seed {e.config.seed} · {e.durationSec}s ·{' '}
                      {e.connectomeLabel}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button className="btn btn-sm" onClick={() => toggleCompare(e.id)}>
                      {compareIds.includes(e.id) ? 'UNPIN' : 'COMPARE'}
                    </button>
                    {e.status === 'running' && (
                      <button className="btn btn-sm btn-danger" onClick={() => { simClient.cancel(); updateExperiment(e.id, { status: 'cancelled' }); }}>
                        CANCEL
                      </button>
                    )}
                    <button className="btn btn-sm" onClick={() => removeExperiment(e.id)}>✕</button>
                  </div>
                </div>
                {e.status === 'running' && (
                  <div className="h-1 bg-bg-input rounded-sm overflow-hidden mt-2">
                    <div className="h-full bg-accent transition-[width]" style={{ width: `${e.progress * 100}%` }} />
                  </div>
                )}
                {e.summary && <SummaryGrid s={e.summary} />}
              </div>
            ))}
          </div>
        </Panel>

        {comparisons.length > 0 && (
          <Panel title={`Comparison — ${comparisons.map((c) => c.name).join(' vs ')}`}>
            <div className="p-2 space-y-3">
              {([
                ['fitness', 'Fitness'],
                ['productivity', 'Productivity (net energy economy)'],
                ['starvation', 'Starvation'],
                ['erraticness', 'Erraticness'],
                ['food', 'Cumulative food consumed'],
                ['spikeRate', 'Spike rate (Hz/neuron)'],
                ['weightDelta', 'Cumulative synaptic change'],
                ['energy', 'Energy'],
              ] as [keyof SeriesPoint, string][]).map(([k, label]) => (
                <div key={String(k)}>
                  <div className="label mb-1">{label}</div>
                  <StaticChart
                    runs={comparisons.map((c) => c.series)}
                    labels={comparisons.map((c) => c.name)}
                    specKey={k}
                    colors={COLORS}
                  />
                </div>
              ))}
              <table className="w-full text-2xs font-mono">
                <thead>
                  <tr className="text-ink-faint text-left">
                    <th className="font-normal py-1">metric</th>
                    {comparisons.map((c, i) => (
                      <th key={c.id} className="font-normal py-1 text-right" style={{ color: COLORS[i % COLORS.length] }}>{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['fitness', (s: NonNullable<ExperimentRun['summary']>) => s.fitness.toFixed(2)],
                    ['productivity', (s) => (s.finalProductivity >= 0 ? '+' : '') + s.finalProductivity.toFixed(1)],
                    ['starvation', (s) => s.finalStarvation.toFixed(2)],
                    ['erraticness', (s) => s.meanErraticness.toFixed(3)],
                    ['arena explored', (s) => fmt.pct(s.finalExplorationCoverage, 0)],
                    ['food', (s) => fmt.n(s.food)],
                    ['learning index', (s) => s.learningIndex.toFixed(4)],
                    ['mean spike rate', (s) => s.meanSpikeRate.toFixed(3)],
                    ['Σ|Δw|', (s) => s.weightDeltaTotal.toFixed(2)],
                    ['weights changed', (s) => fmt.pct(s.weightChangedFrac, 2)],
                    ['distance', (s) => s.distance.toFixed(1)],
                    ['collisions', (s) => fmt.n(s.collisions)],
                    ['hazard time', (s) => s.hazardTime.toFixed(1) + 's'],
                    ['survived', (s) => (s.survived ? 'yes' : 'no')],
                  ] as [string, (s: NonNullable<ExperimentRun['summary']>) => string][]).map(([label, f]) => (
                    <tr key={label} className="border-t border-line/60">
                      <td className="py-0.5 text-ink-faint">{label}</td>
                      {comparisons.map((c) => (
                        <td key={c.id} className="py-0.5 text-right text-ink-dim">{c.summary ? f(c.summary) : '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Callout tone="warn" title="Interpretation">
                These are single runs of a stochastic simulation. A difference between two conditions
                here is not a result until it survives repetition across seeds. The learning index is
                simply the change in feeding rate between the second and first half of a run.
              </Callout>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function SummaryGrid({ s }: { s: NonNullable<ExperimentRun['summary']> }) {
  return (
    <div className="grid grid-cols-6 gap-px bg-line/40 mt-2">
      <Stat label="Fitness" value={s.fitness.toFixed(1)} tone="accent" />
      <Stat label="Productivity" value={(s.finalProductivity >= 0 ? '+' : '') + s.finalProductivity.toFixed(1)}
        tone={s.finalProductivity < 0 ? 'bad' : 'good'} />
      <Stat label="Starvation" value={s.finalStarvation.toFixed(2)} tone={s.finalStarvation > 0.6 ? 'bad' : 'default'} />
      <Stat label="Food" value={fmt.n(s.food)} tone="good" />
      <Stat label="Learning idx" value={s.learningIndex.toFixed(3)} tone="warn" />
      <Stat label="Σ|Δw|" value={s.weightDeltaTotal.toFixed(1)} />
    </div>
  );
}

function EvolutionPanel() {
  const evolution = useApp((s) => s.evolution);
  const setEvolution = useApp((s) => s.setEvolution);
  const config = useApp((s) => s.config);
  const meta = useApp((s) => s.activeMeta);
  const [population, setPopulation] = useState(8);
  const [generations, setGenerations] = useState(5);
  const [mutationRate, setMutationRate] = useState(0.05);
  const [mutationScale, setMutationScale] = useState(0.3);
  const [elitism, setElitism] = useState(0.25);
  const [duration, setDuration] = useState(30);

  useEffect(() => {
    return simClient.onEvolution((m) => {
      if (m.type === 'evolutionProgress') {
        setEvolution({
          ...(useApp.getState().evolution ?? {
            id: m.id, name: 'Evolution', createdAt: Date.now(), population, generations,
            mutationRate, mutationScale, elitism, durationSec: duration, status: 'running', history: [],
          }),
          status: 'running',
          history: [...(useApp.getState().evolution?.history ?? []), { generation: m.generation, best: m.best, mean: m.mean, worst: m.worst }],
        });
      } else {
        const cur = useApp.getState().evolution;
        if (cur) setEvolution({ ...cur, status: 'done', history: m.history });
      }
    });
  }, [setEvolution, population, generations, mutationRate, mutationScale, elitism, duration]);

  const start = () => {
    if (!meta) return;
    const id = 'evo-' + Date.now().toString(36);
    setEvolution({
      id, name: 'Evolution', createdAt: Date.now(), population, generations,
      mutationRate, mutationScale, elitism, durationSec: duration, status: 'running', history: [],
    });
    simClient.runEvolution({ id, config, population, generations, mutationRate, mutationScale, elitism, durationSec: duration });
  };

  const evalCount = population * generations;
  const estSec = (evalCount * duration) / 40;

  return (
    <Panel title="Evolution">
      <div className="p-2.5 space-y-2">
        <Callout tone="model" title="Scope of this implementation">
          The genome is the synaptic weight vector; variation is Gaussian perturbation of weights and
          selection is truncation on the fitness score. Neurogenesis, pruning, morphology and gene
          regulation are not implemented — the interfaces exist so they can be added, and this panel
          does not pretend otherwise.
        </Callout>
        <Slider label="Population size" min={2} max={24} step={1} value={population} onChange={setPopulation} />
        <Slider label="Generations" min={1} max={30} step={1} value={generations} onChange={setGenerations} />
        <Slider label="Mutation rate" min={0} max={0.5} step={0.01} value={mutationRate} onChange={setMutationRate} />
        <Slider label="Mutation scale" min={0.05} max={1} step={0.05} value={mutationScale} onChange={setMutationScale} />
        <Slider label="Selection pressure (elite fraction)" min={0.1} max={0.8} step={0.05} value={elitism}
          format={(v) => fmt.pct(v, 0)} onChange={setElitism} />
        <Slider label="Evaluation duration" min={5} max={120} step={5} value={duration} format={(v) => v + ' s'} onChange={setDuration} />
        <div className="text-3xs text-ink-faint">
          {evalCount} evaluations × {duration}s simulated ≈ {estSec < 60 ? `${estSec.toFixed(0)}s` : `${(estSec / 60).toFixed(1)} min`} of compute (rough).
        </div>
        <div className="flex gap-1.5">
          <button className="btn btn-primary flex-1 justify-center" disabled={!meta || evolution?.status === 'running'} onClick={start}>
            RUN EVOLUTION
          </button>
          {evolution?.status === 'running' && (
            <button className="btn btn-danger" onClick={() => { simClient.cancel(); setEvolution({ ...evolution, status: 'cancelled' }); }}>
              CANCEL
            </button>
          )}
        </div>
        {evolution && (
          <div className="space-y-1">
            <div className="text-2xs text-ink-dim">
              {evolution.status} · generation {evolution.history.length}/{evolution.generations}
            </div>
            <table className="w-full text-2xs font-mono">
              <thead><tr className="text-ink-faint text-left">
                <th className="font-normal">gen</th><th className="font-normal text-right">best</th>
                <th className="font-normal text-right">mean</th><th className="font-normal text-right">worst</th>
              </tr></thead>
              <tbody>
                {evolution.history.map((h) => (
                  <tr key={h.generation} className="border-t border-line/60">
                    <td className="text-ink-faint">{h.generation}</td>
                    <td className="text-right text-accent-good">{h.best.toFixed(2)}</td>
                    <td className="text-right text-ink-dim">{h.mean.toFixed(2)}</td>
                    <td className="text-right text-ink-faint">{h.worst.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Panel>
  );
}
