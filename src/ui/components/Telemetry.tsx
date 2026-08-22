import React from 'react';
import { useSnapshot, useSimEvents } from './useSnapshot';
import { Stat, fmt, Panel, Callout, KindTag } from './Primitives';
import { LiveChart, ActivityHeatmap, BarMeters } from './Charts';
import { SENSOR_CHANNELS, MOTOR_CHANNELS } from '../../core/sim/io';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';

export function TelemetryPanel({ simple = false }: { simple?: boolean }) {
  const snap = useSnapshot(100);
  const meta = useApp((s) => s.activeMeta);
  const t = snap?.telemetry;
  const stats = useApp((s) => s.activeStats);
  const [showAll, setShowAll] = React.useState(!simple);
  React.useEffect(() => { setShowAll(!simple); }, [simple]);

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="grid grid-cols-2 gap-px bg-line/40 border-b border-line shrink-0">
        <Stat label="Sim time" value={t ? fmt.time(t.simTimeSec) : '—'} />
        <Stat label="Behaviour" value={t ? t.behavior : '—'} tone="warn"
          hint="Descriptive label computed from body state; the organism has no behaviour-state machine" />
        <Stat label="Energy" value={snap ? snap.body.energy.toFixed(1) : '—'}
          tone={snap && snap.body.energy < 25 ? 'bad' : 'good'} />
        <Stat label="Food eaten" value={snap ? fmt.n(snap.body.foodEaten) : '—'} tone="good" />
        {showAll && (
        <>
        <Stat label="Steps" value={t ? fmt.n(t.steps) : '—'} />
        <Stat label="Neurons" value={stats ? fmt.n(stats.n) : '—'} />
        <Stat label="Connections" value={stats ? fmt.n(stats.m) : '—'} />
        <Stat label="Active fraction" value={t ? fmt.pct(t.activeFraction) : '—'} tone="accent"
          hint="Fraction of neurons whose activity trace is above 0.35" />
        <Stat label="Spike rate" value={t ? t.spikeRateHz.toFixed(2) : '—'} unit="Hz/neuron" tone="accent" />
        <Stat label="Mean potential" value={t ? t.meanPotential.toFixed(1) : '—'} unit="mV*"
          hint="Model units — not a calibrated membrane voltage" />
        <Stat label="Fitness" value={t ? t.fitness.toFixed(1) : '—'} tone="accent"
          hint="Composite score defined in engine.fitness(); a modelling choice, not a biological quantity" />
        <Stat label="Reward" value={t ? t.reward.toFixed(3) : '—'}
          tone={t && t.reward < 0 ? 'bad' : 'good'} hint="Scalar neuromodulatory signal driving reward-modulated plasticity" />
        <Stat label="Plastic synapses" value={t ? fmt.n(t.plasticEdges) : '—'} />
        <Stat label="Weights changed" value={t ? fmt.pct(t.weightChangedFrac, 2) : '—'} tone="warn" />
        <Stat
          label="Productivity"
          value={t ? (t.productivity >= 0 ? '+' : '') + t.productivity.toFixed(1) : '—'}
          tone={t && t.productivity < 0 ? 'bad' : 'good'}
          hint="Net energy economy: cumulative energy gained from food minus energy spent on metabolism, movement and hazard damage. A real bioenergetic ledger — starts at 0 and goes negative before the first successful forage."
        />
        <Stat
          label="Starvation"
          value={t ? t.starvation.toFixed(2) : '—'}
          tone={t && t.starvation > 0.6 ? 'bad' : t && t.starvation > 0.2 ? 'warn' : 'good'}
          hint="Energy deficit (0-1) scaled by time since the last successful feed, capped at 2x. Derived from energy and time-since-fed, both already tracked — not a hunger signal the network receives."
        />
        <Stat
          label="Erraticness"
          value={t ? t.erraticness.toFixed(3) : '—'}
          tone={t && t.erraticness > 0.5 ? 'bad' : 'default'}
          hint="Informally 'craziness': rolling volatility and reversal-rate of the motor turn command. A motor-signal coherence metric computed from actual motor output — not a psychological or clinical state."
        />
        <Stat
          label="Arena explored"
          value={t ? fmt.pct(t.explorationCoverage, 0) : '—'}
          hint="Fraction of a coarse 20x20 grid over the arena the organism has physically visited so far."
        />
        </>
        )}
      </div>
      {simple && (
        <button
          className="shrink-0 text-3xs text-ink-faint hover:text-ink-dim py-1.5 border-b border-line"
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? '— less' : '+ more'}
        </button>
      )}

      {showAll && (
      <div className="scroll-y flex-1 min-h-0">
        <Section title="Spike rate (Hz/neuron)">
          <LiveChart specs={[{ key: 'spikeRate', label: 'rate', color: '#e2600d' }]} />
        </Section>
        <Section title="Energy & fitness">
          <LiveChart specs={[
            { key: 'energy', label: 'energy', color: '#c07a12' },
            { key: 'fitness', label: 'fitness', color: '#f0a02a' },
          ]} />
        </Section>
        <Section title="Productivity — net energy economy (can go negative)">
          <LiveChart specs={[{ key: 'productivity', label: 'productivity', color: '#b8641f' }]} />
          <div className="px-2.5 pb-1.5 text-3xs text-ink-faint">
            gained (food energy) minus spent (metabolism + movement + hazard damage) — a running ledger, not a biological measurement
          </div>
        </Section>
        <Section title="Starvation &amp; erraticness">
          <LiveChart specs={[
            { key: 'starvation', label: 'starvation', color: '#c8391b' },
            { key: 'erraticness', label: 'erraticness', color: '#f0a02a' },
          ]} />
          <div className="px-2.5 pb-1.5 text-3xs text-ink-faint">
            starvation: energy deficit x time since fed · erraticness: turn-command volatility and reversal rate — both derived, not measured
          </div>
        </Section>
        <Section title="Cumulative synaptic change (Σ|Δw|)">
          <LiveChart specs={[{ key: 'weightDelta', label: 'Σ|Δw|', color: '#b8641f' }]} />
        </Section>
        <Section title="Population activity heatmap">
          <ActivityHeatmap />
          <div className="px-2.5 pb-1.5 text-3xs text-ink-faint">
            x: neuron index bins · y: time (newest at top)
          </div>
        </Section>
        <Section title="Sensory channels (encoded input)">
          <div className="px-2.5 pb-2">
            <BarMeters
              values={Array.from(snap?.sensory ?? new Float32Array(SENSOR_CHANNELS.length))}
              labels={SENSOR_CHANNELS.map((s) => s.key)}
              max={1.2}
              colors={SENSOR_CHANNELS.map((s) =>
                s.group === 'vision' ? '#e2600d' : s.group === 'chemo' ? '#c07a12'
                  : s.group === 'proprio' ? '#93a1b1' : '#c8391b')}
            />
          </div>
        </Section>
        <Section title="Motor decoding (population rates → command)">
          <div className="px-2.5 pb-2 space-y-2">
            <BarMeters
              values={Array.from(snap?.motor.drives ?? new Float32Array(3))}
              labels={MOTOR_CHANNELS.map((m) => m.key)}
              max={1}
              colors={['#e2600d', '#e2600d', '#f0a02a']}
            />
            <div className="grid grid-cols-3 gap-px bg-line/40">
              <Stat label="forward" value={(snap?.motor.cmd.forward ?? 0).toFixed(3)} />
              <Stat label="turn" value={(snap?.motor.cmd.turn ?? 0).toFixed(3)} />
              <Stat label="brake" value={(snap?.motor.cmd.brake ?? 0).toFixed(3)} />
            </div>
          </div>
        </Section>
        {meta && (
          <div className="p-2.5 border-t border-line">
            <Callout tone={meta.provenance.kind === 'MEASURED' ? 'info' : 'warn'}>
              <span className="flex items-center gap-1.5 mb-1">
                <KindTag kind={meta.provenance.kind} />
                <span className="text-ink">{meta.provenance.label}</span>
              </span>
              Everything above is a SIMULATION RESULT produced by the selected model, not a measurement.
            </Callout>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line">
      <div className="px-2.5 pt-2 pb-1 label">{title}</div>
      {children}
    </div>
  );
}

export function EventStream() {
  const events = useSimEvents();
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [events.length]);
  const colors: Record<string, string> = {
    feed: 'text-accent-good',
    behavior: 'text-ink-dim',
    death: 'text-accent-bad',
    world: 'text-accent-warm',
    error: 'text-accent-bad',
    info: 'text-accent',
  };
  return (
    <div ref={ref} className="h-full scroll-y font-mono text-2xs px-2.5 py-1.5 space-y-0.5">
      {events.length === 0 && <div className="text-ink-faint">No events yet.</div>}
      {events.map((e, i) => (
        <div key={i} className="flex gap-2">
          <span className="text-ink-faint tabular-nums shrink-0 w-14">{e.t.toFixed(2)}s</span>
          <span className={`shrink-0 w-16 uppercase ${colors[e.kind] ?? 'text-ink-dim'}`}>{e.kind}</span>
          <span className="text-ink-dim">{e.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Live top-changed synapses, streamed from the worker snapshot. */
export function WeightPanel() {
  const snap = useSnapshot(250);
  const rows = snap?.weightSample ?? [];
  return (
    <div className="h-full scroll-y">
      <table className="w-full text-2xs font-mono">
        <thead className="sticky top-0 bg-bg-panel">
          <tr className="text-ink-faint text-left">
            <th className="font-normal px-2 py-1">edge</th>
            <th className="font-normal px-2 py-1 text-right">w₀</th>
            <th className="font-normal px-2 py-1 text-right">w</th>
            <th className="font-normal px-2 py-1 text-right">Δ%</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={4} className="px-2 py-3 text-ink-faint">
              No synaptic change recorded yet. Enable a plasticity rule and run.
            </td></tr>
          )}
          {rows.map((r) => {
            const pct = r.w0 !== 0 ? ((r.w - r.w0) / Math.abs(r.w0)) * 100 : 0;
            return (
              <tr key={r.edge} className="border-t border-line/60">
                <td className="px-2 py-0.5 text-ink-faint">#{r.edge}</td>
                <td className="px-2 py-0.5 text-right text-ink-dim">{r.w0.toFixed(3)}</td>
                <td className="px-2 py-0.5 text-right text-ink">{r.w.toFixed(3)}</td>
                <td className={`px-2 py-0.5 text-right ${pct >= 0 ? 'text-accent-good' : 'text-accent-bad'}`}>
                  {pct >= 0 ? '+' : ''}{pct.toFixed(1)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ConnectionStatus() {
  const online = useApp((s) => s.online);
  const meta = useApp((s) => s.activeMeta);
  return (
    <div className="flex items-center gap-2 text-2xs font-mono">
      <span className={`inline-flex items-center gap-1 ${online ? 'text-accent-good' : 'text-accent-warm'}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-accent-good' : 'bg-accent-warm'}`} />
        {online ? 'ONLINE' : 'OFFLINE'}
      </span>
      {meta && <span className="text-ink-faint">local dataset available</span>}
      {simClient.lastError && <span className="text-accent-bad">worker: {simClient.lastError}</span>}
    </div>
  );
}
