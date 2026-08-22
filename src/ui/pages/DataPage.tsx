import React, { useState } from 'react';
import { Panel, Callout, Stat, fmt, Empty, KindTag, ProvenanceBadge } from '../components/Primitives';
import { useApp, type ExperimentRun } from '../../state/store';
import { simClient } from '../../state/simClient';
import type { SeriesPoint } from '../../worker/protocol';

function download(name: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function seriesToCSV(series: SeriesPoint[]): string {
  const keys: (keyof SeriesPoint)[] = ['t', 'fitness', 'productivity', 'starvation', 'erraticness', 'explorationCoverage', 'energy', 'spikeRate', 'reward', 'weightDelta', 'activeFraction', 'food'];
  return [keys.join(','), ...series.map((p) => keys.map((k) => p[k]).join(','))].join('\n');
}

export function DataPage() {
  const experiments = useApp((s) => s.experiments);
  const meta = useApp((s) => s.activeMeta);
  const config = useApp((s) => s.config);
  const [report, setReport] = useState<ExperimentRun | null>(null);

  const exportLive = (kind: 'csv' | 'json') => {
    const series = simClient.series;
    if (kind === 'csv') download(`bio-live-${Date.now()}.csv`, seriesToCSV(series), 'text/csv');
    else download(`bio-live-${Date.now()}.json`, JSON.stringify({
      exportedAt: new Date().toISOString(),
      provenance: { kind: 'SIMULATED', note: 'Output of the BIO sandbox simulation, not measured data.' },
      dataset: meta ? { id: meta.id, name: meta.name, provenance: meta.provenance } : null,
      config,
      series,
      events: simClient.events,
    }, null, 2), 'application/json');
  };

  return (
    <div className="h-full scroll-y p-2 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
      <div className="space-y-2">
        <Panel title="Live session data">
          <div className="p-2.5 space-y-2">
            <div className="grid grid-cols-3 gap-px bg-line/40">
              <Stat label="Series points" value={fmt.n(simClient.series.length)} />
              <Stat label="Events" value={fmt.n(simClient.events.length)} />
              <Stat label="Sim time" value={simClient.latest ? fmt.time(simClient.latest.telemetry.simTimeSec) : '—'} />
            </div>
            <div className="flex gap-1.5">
              <button className="btn flex-1 justify-center" onClick={() => exportLive('csv')}>EXPORT CSV</button>
              <button className="btn flex-1 justify-center" onClick={() => exportLive('json')}>EXPORT JSON</button>
            </div>
            <Callout tone="model">
              Every export is tagged <span className="font-mono">SIMULATED</span> and carries the dataset
              provenance and the full model configuration used to produce it, so a downstream reader can
              tell what was measured and what was assumed.
            </Callout>
          </div>
        </Panel>

        <Panel title="Active dataset">
          <div className="p-2.5">
            {meta ? <ProvenanceBadge p={meta.provenance} /> : <div className="text-2xs text-ink-faint">No dataset active.</div>}
          </div>
        </Panel>

        <Panel title="Model configuration in force">
          <div className="p-2.5">
            <pre className="text-3xs font-mono text-ink-dim whitespace-pre-wrap break-all max-h-72 scroll-y">
              {JSON.stringify(config, null, 2)}
            </pre>
          </div>
        </Panel>
      </div>

      <div className="space-y-2">
        <Panel title="Experiment runs">
          <div className="p-2 space-y-1.5">
            {experiments.length === 0 && <div className="text-2xs text-ink-faint p-2">No experiment runs recorded.</div>}
            {experiments.map((e) => (
              <div key={e.id} className="border border-line rounded-sm p-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-ink truncate">{e.name}</div>
                    <div className="text-3xs font-mono text-ink-faint">
                      {fmt.date(e.createdAt)} · {e.status} · {fmt.n(e.series.length)} samples
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button className="btn btn-sm" onClick={() => setReport(e)}>REPORT</button>
                    <button className="btn btn-sm" disabled={!e.series.length}
                      onClick={() => download(`${e.name.replace(/\W+/g, '_')}.csv`, seriesToCSV(e.series), 'text/csv')}>CSV</button>
                    <button className="btn btn-sm"
                      onClick={() => download(`${e.name.replace(/\W+/g, '_')}.json`, JSON.stringify({
                        provenance: { kind: 'SIMULATED', note: 'BIO sandbox experiment output.' },
                        experiment: { name: e.name, description: e.description, createdAt: e.createdAt, durationSec: e.durationSec },
                        dataset: { id: e.connectomeId, label: e.connectomeLabel },
                        config: e.config, summary: e.summary, series: e.series,
                      }, null, 2), 'application/json')}>JSON</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        {report && <ReportView run={report} onClose={() => setReport(null)} />}
      </div>
    </div>
  );
}

function ReportView({ run, onClose }: { run: ExperimentRun; onClose: () => void }) {
  const s = run.summary;
  return (
    <Panel title={`Report — ${run.name}`} right={<button className="btn btn-sm" onClick={onClose}>CLOSE</button>}>
      <div className="p-2.5 space-y-3 max-h-[70vh] scroll-y">
        <div>
          <div className="text-xs text-ink">{run.description}</div>
          <div className="text-3xs font-mono text-ink-faint mt-1">
            {fmt.date(run.createdAt)} · duration {run.durationSec}s · seed {run.config.seed}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <KindTag kind="SIMULATED" />
          <span className="text-2xs text-ink-dim">Simulation result — dataset: {run.connectomeLabel}</span>
        </div>
        {s ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-line/40">
            <Stat label="Fitness" value={s.fitness.toFixed(2)} tone="accent" />
            <Stat label="Food consumed" value={fmt.n(s.food)} tone="good" />
            <Stat label="Distance" value={s.distance.toFixed(1)} unit="wu" />
            <Stat label="Collisions" value={fmt.n(s.collisions)} />
            <Stat label="Hazard time" value={s.hazardTime.toFixed(1)} unit="s" tone="bad" />
            <Stat label="Final energy" value={s.finalEnergy.toFixed(1)} />
            <Stat label="Mean spike rate" value={s.meanSpikeRate.toFixed(3)} unit="Hz" />
            <Stat label="Σ|Δw|" value={s.weightDeltaTotal.toFixed(2)} tone="warn" />
            <Stat label="Productivity" value={(s.finalProductivity >= 0 ? '+' : '') + s.finalProductivity.toFixed(1)} tone={s.finalProductivity < 0 ? 'bad' : 'good'} />
            <Stat label="Final starvation" value={s.finalStarvation.toFixed(2)} tone={s.finalStarvation > 0.6 ? 'bad' : 'default'} />
            <Stat label="Mean erraticness" value={s.meanErraticness.toFixed(3)} />
            <Stat label="Arena explored" value={fmt.pct(s.finalExplorationCoverage, 0)} />
            <Stat label="Weights changed" value={fmt.pct(s.weightChangedFrac, 2)} />
            <Stat label="Learning index" value={s.learningIndex.toFixed(4)} />
            <Stat label="Survived" value={s.survived ? 'yes' : 'no'} tone={s.survived ? 'good' : 'bad'} />
            <Stat label="Simulated" value={fmt.time(s.duration)} />
          </div>
        ) : (
          <div className="text-2xs text-ink-faint">Run has not completed.</div>
        )}
        <div>
          <div className="label mb-1">Model configuration</div>
          <pre className="text-3xs font-mono text-ink-dim whitespace-pre-wrap break-all max-h-64 scroll-y border border-line rounded-sm p-2">
            {JSON.stringify(run.config, null, 2)}
          </pre>
        </div>
        <Callout tone="warn" title="Reading this report">
          Every number above is produced by the model configuration printed here. Fitness and the
          learning index are definitions chosen by this software. Reproduce with the same seed and
          configuration; repeat across seeds before treating any difference as real.
        </Callout>
      </div>
    </Panel>
  );
}
