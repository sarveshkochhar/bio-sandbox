import React, { useState } from 'react';
import { Panel, Callout, KindTag, fmt, Stat } from '../components/Primitives';
import { WorldCanvas } from '../components/WorldCanvas';
import { BrainCanvas } from '../components/BrainCanvas';
import { TelemetryPanel, EventStream, WeightPanel } from '../components/Telemetry';
import { Transport } from '../components/Transport';
import { LiveChart } from '../components/Charts';
import { useApp } from '../../state/store';
import { useSnapshot } from '../components/useSnapshot';
import { ChatPanel } from '../components/ChatPanel';
import { BrainAtlas } from '../components/BrainAtlas';
import { BrainControls } from '../components/BrainControls';

const TOOLS: { id: ReturnType<typeof useApp.getState>['worldTool']; label: string }[] = [
  { id: 'none', label: 'inspect' },
  { id: 'food', label: 'food' },
  { id: 'obstacle', label: 'obstacle' },
  { id: 'light', label: 'light' },
  { id: 'hazard', label: 'hazard' },
  { id: 'remove', label: 'remove' },
];

export function LabPage() {
  const [bottomTab, setBottomTab] = useState<'events' | 'weights' | 'signals'>('events');
  const simpleMode = useApp((s) => s.simpleMode);
  const [side, setSide] = useState<'none' | 'chat' | 'atlas' | 'brain'>(simpleMode ? 'none' : 'chat');
  const [showAdvanced, setShowAdvanced] = useState(!simpleMode);
  React.useEffect(() => { setShowAdvanced(!simpleMode); }, [simpleMode]);
  const meta = useApp((s) => s.activeMeta);
  const binding = useApp((s) => s.activeBinding);
  const worldTool = useApp((s) => s.worldTool);
  const setWorldTool = useApp((s) => s.setWorldTool);
  const setView = useApp((s) => s.setView);
  const snap = useSnapshot(200);

  return (
    <div className="h-full flex flex-col gap-2 p-2 min-h-0">
      <div className="flex items-center justify-between gap-3 flex-wrap shrink-0">
        <Transport />
        <div className="flex items-center gap-2 text-2xs">
          {meta && (
            <span className="flex items-center gap-1.5">
              <KindTag kind={meta.provenance.kind} />
              <span className="text-ink-dim">{meta.provenance.label}</span>
            </span>
          )}
          <button className={`btn btn-sm ${side === 'brain' ? 'btn-primary' : ''}`}
            onClick={() => setSide(side === 'brain' ? 'none' : 'brain')}>Brain</button>
          <button className={`btn btn-sm ${side === 'chat' ? 'btn-primary' : ''}`}
            onClick={() => setSide(side === 'chat' ? 'none' : 'chat')}>Assistant</button>
          {!simpleMode && (
            <button className={`btn btn-sm ${side === 'atlas' ? 'btn-primary' : ''}`}
              onClick={() => setSide(side === 'atlas' ? 'none' : 'atlas')}>Brain atlas</button>
          )}
          <button className="btn btn-sm" onClick={() => setView('biodata')}>Change substrate</button>
        </div>
      </div>

      <div
        className="grid grid-cols-1 gap-2 flex-1 min-h-0"
        style={{
          gridTemplateColumns: side === 'none'
            ? 'minmax(0,1fr) minmax(0,1.25fr) 320px'
            : 'minmax(0,0.85fr) minmax(0,1.1fr) 300px 340px',
        }}
      >
        {!simpleMode && (
          <Panel
            title="Neural viewport"
            right={<button className="btn btn-sm" onClick={() => setView('brain')}>Expand</button>}
            bodyClass="relative"
          >
            <BrainCanvas />
          </Panel>
        )}

        <Panel
          title="Organism + environment"
          right={
            <span className="flex items-center gap-1">
              {TOOLS.map((t) => (
                <button
                  key={t.id}
                  className={`btn btn-sm ${worldTool === t.id ? 'btn-primary' : ''}`}
                  onClick={() => setWorldTool(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </span>
          }
          bodyClass="relative"
        >
          <WorldCanvas />
          {!simpleMode && (
            <div className="absolute left-2 bottom-2 flex gap-2 text-3xs font-mono text-ink-faint">
              <span><span className="text-accent-good">■</span> food</span>
              <span><span className="text-ink-dim">■</span> obstacle</span>
              <span><span className="text-accent-warm">■</span> light</span>
              <span><span className="text-accent-bad">■</span> hazard</span>
            </div>
          )}
        </Panel>

        <Panel title="Live biological telemetry" className="min-w-0">
          <TelemetryPanel simple={simpleMode} />
        </Panel>

        {side !== 'none' && (
          <div className="panel flex flex-col min-h-0 min-w-0">
            {side === 'chat' && <ChatPanel onClose={() => setSide('none')} />}
            {side === 'atlas' && <BrainAtlas onClose={() => setSide('none')} />}
            {side === 'brain' && (
              <>
                <div className="panel-head shrink-0">
                  <span>Brain</span>
                  <button className="btn btn-sm" onClick={() => setSide('none')}>✕</button>
                </div>
                <BrainControls compact={simpleMode} />
              </>
            )}
          </div>
        )}
      </div>

      {simpleMode && !showAdvanced && (
        <button
          className="shrink-0 self-start text-3xs text-ink-faint hover:text-ink-dim"
          title="Event stream, synaptic change and model status"
          onClick={() => setShowAdvanced(true)}
        >
          + more
        </button>
      )}

      {showAdvanced && (
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-2 h-[190px] shrink-0">
        <Panel
          title={
            <span className="flex items-center gap-2">
              {(['events', 'weights', 'signals'] as const).map((t) => (
                <button
                  key={t}
                  className={`${bottomTab === t ? 'text-ink' : 'text-ink-faint hover:text-ink-dim'}`}
                  onClick={() => setBottomTab(t)}
                >
                  {t === 'events' ? 'event stream' : t === 'weights' ? 'synaptic change' : 'signals'}
                </button>
              ))}
            </span>
          }
          right={simpleMode ? <button className="btn btn-sm" onClick={() => setShowAdvanced(false)}>Hide</button> : undefined}
        >
          {bottomTab === 'events' && <EventStream />}
          {bottomTab === 'weights' && <WeightPanel />}
          {bottomTab === 'signals' && (
            <div className="p-2 grid grid-cols-1 md:grid-cols-3 gap-2 h-full">
              <div>
                <div className="label mb-1">Reward (EMA)</div>
                <LiveChart specs={[{ key: 'reward', label: 'reward', color: '#c07a12' }]} height={110} />
              </div>
              <div>
                <div className="label mb-1">Active fraction</div>
                <LiveChart specs={[{ key: 'activeFraction', label: 'active', color: '#e2600d' }]} height={110} />
              </div>
              <div>
                <div className="label mb-1">Cumulative food</div>
                <LiveChart specs={[{ key: 'food', label: 'food', color: '#f0a02a' }]} height={110} />
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Model status">
          <div className="p-2 space-y-2 h-full scroll-y">
            <div className="grid grid-cols-2 gap-px bg-line/40">
              <Stat label="Distance" value={snap ? snap.body.distance.toFixed(1) : '—'} unit="wu" />
              <Stat label="Collisions" value={snap ? fmt.n(snap.body.collisions) : '—'} />
              <Stat label="Hazard exposure" value={snap ? snap.body.hazardTime.toFixed(1) : '—'} unit="s" />
              <Stat label="Speed" value={snap ? snap.body.v.toFixed(2) : '—'} unit="wu/s" />
            </div>
            {snap && snap.telemetry.spikeRateHz > 80 && (
              <Callout tone="warn" title="Network is saturating">
                Mean firing is {snap.telemetry.spikeRateHz.toFixed(0)} Hz per neuron, far above any
                plausible biological range. The homeostatic drive target in ORGANISM is set for a
                smaller network — lower &quot;total excitatory drive per neuron&quot; until rates settle in a
                sane range, or raise the inhibition balance.
              </Callout>
            )}
            {binding?.scaffold && (
              <Callout tone="warn" title="Scaffolding in use">
                {binding.note}
              </Callout>
            )}
            <Callout tone="model" title="What this is">
              A structural connectome plus an explicitly chosen neuron model, synapse model,
              plasticity rule, sensory encoder, motor decoder, body and world. Behaviour here is a
              simulation result of those choices — it is not evidence about a real animal.
            </Callout>
          </div>
        </Panel>
      </div>
      )}
    </div>
  );
}
