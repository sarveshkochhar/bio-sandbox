import React, { useEffect, useMemo, useState } from 'react';
import { Panel, Callout, Empty, Stat, fmt } from '../components/Primitives';
import { BrainCanvas } from '../components/BrainCanvas';
import { getActiveCompiled, useApp } from '../../state/store';
import { simClient } from '../../state/simClient';
import type { NeuronDetail } from '../../worker/protocol';
import { Transport } from '../components/Transport';
import { useSnapshot } from '../components/useSnapshot';

export function BrainPage() {
  const cc = getActiveCompiled();
  const mode = useApp((s) => s.brainMode);
  const setMode = useApp((s) => s.setBrainMode);
  const filterType = useApp((s) => s.brainFilterType);
  const setFilterType = useApp((s) => s.setBrainFilterType);
  const search = useApp((s) => s.brainSearch);
  const setSearch = useApp((s) => s.setBrainSearch);
  const selected = useApp((s) => s.selectedNeuron);
  const selectNeuron = useApp((s) => s.selectNeuron);
  const [detail, setDetail] = useState<NeuronDetail | null>(null);
  const snap = useSnapshot(150);

  useEffect(() => simClient.onNeuronDetail(setDetail), []);
  useEffect(() => {
    if (selected === null) { setDetail(null); return; }
    const iv = setInterval(() => simClient.inspectNeuron(selected), 600);
    return () => clearInterval(iv);
  }, [selected]);

  const types = useMemo(() => {
    if (!cc) return [] as { name: string; count: number }[];
    const counts = new Map<string, number>();
    for (let i = 0; i < cc.n; i++) {
      const t = cc.typeNames[cc.typeOf[i]];
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  }, [cc]);

  if (!cc) return <Empty>No connectome instantiated. Open BIO DATA and activate a substrate.</Empty>;

  return (
    <div className="h-full p-2 grid grid-cols-1 xl:grid-cols-[220px_minmax(0,1fr)_330px] gap-2 min-h-0">
      <Panel title="Filters">
        <div className="p-2 space-y-3 scroll-y h-full">
          <div>
            <div className="label mb-1">Visual mode</div>
            <div className="grid grid-cols-1 gap-1">
              {(['activity', 'connectivity', 'plasticity'] as const).map((m) => (
                <button key={m} className={`btn btn-sm justify-start ${mode === m ? 'btn-primary' : ''}`} onClick={() => setMode(m)}>
                  {m}
                </button>
              ))}
            </div>
            <div className="text-3xs text-ink-faint mt-1.5 leading-relaxed">
              {mode === 'activity' && 'Node brightness = activity trace; edge alpha follows presynaptic drive.'}
              {mode === 'connectivity' && 'Node brightness = out-degree; edges coloured by sign (green excitatory, red inhibitory).'}
              {mode === 'plasticity' && 'Edges coloured by initial sign. Live per-synapse change is listed in the inspector and the LAB synaptic-change table.'}
            </div>
          </div>
          <div>
            <div className="label mb-1">Search neuron</div>
            <input className="input" placeholder="id or cell type" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div>
            <div className="label mb-1">Filter by cell type</div>
            <select className="select" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
              <option value="">All types ({fmt.n(cc.n)})</option>
              {types.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count})</option>)}
            </select>
          </div>
          <div>
            <div className="label mb-1">Regions</div>
            <div className="space-y-0.5 text-2xs font-mono text-ink-dim max-h-52 scroll-y">
              {cc.regionNames.map((r) => <div key={r} className="truncate">{r}</div>)}
            </div>
          </div>
          <Callout tone="model">
            Layout positions come from the dataset where present, otherwise they are generated for
            display. Distance on screen is not anatomical distance unless the source provided
            coordinates.
          </Callout>
        </div>
      </Panel>

      <Panel
        title="Network"
        right={<Transport compact />}
        bodyClass="relative"
      >
        <BrainCanvas />
      </Panel>

      <Panel title="Neuron inspector">
        {selected === null || !detail ? (
          <Empty>Click a neuron in the network view to inspect it.</Empty>
        ) : (
          <div className="scroll-y h-full">
            <div className="grid grid-cols-2 gap-px bg-line/40 border-b border-line">
              <Stat label="Index" value={detail.index} />
              <Stat label="Activity" value={((snap?.activity[detail.index] ?? 0) / 255).toFixed(2)} tone="accent" />
              <Stat label="In-degree" value={fmt.n(detail.inDegree)} />
              <Stat label="Out-degree" value={fmt.n(detail.outDegree)} />
              <Stat label="Vm" value={detail.v.toFixed(1)} unit="mV*" />
              <Stat label="Plastic inputs" value={fmt.n(detail.plasticIn)} tone="warn" />
            </div>
            <dl className="grid grid-cols-[76px_1fr] gap-x-2 gap-y-1 p-2 text-2xs font-mono border-b border-line">
              <dt className="text-ink-faint">ID</dt><dd className="text-ink break-all">{detail.id}</dd>
              <dt className="text-ink-faint">Type</dt><dd className="text-ink-dim">{detail.type}</dd>
              <dt className="text-ink-faint">Region</dt><dd className="text-ink-dim">{detail.region}</dd>
            </dl>
            <EdgeTable title={`Incoming (${detail.inDegree})`} rows={detail.incoming.map((r) => ({ id: r.fromId, idx: r.from, w0: r.w0, w: r.w }))} onGo={selectNeuron} />
            <EdgeTable title={`Outgoing (${detail.outDegree})`} rows={detail.outgoing.map((r) => ({ id: r.toId, idx: r.to, w0: r.w0, w: r.w }))} onGo={selectNeuron} />
            <div className="p-2">
              <button className="btn btn-sm w-full justify-center" onClick={() => selectNeuron(null)}>CLEAR SELECTION</button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function EdgeTable({
  title, rows, onGo,
}: { title: string; rows: { id: string; idx: number; w0: number; w: number }[]; onGo: (i: number) => void }) {
  return (
    <div className="border-b border-line">
      <div className="px-2 pt-2 pb-1 label">{title}{rows.length >= 60 && <span className="text-ink-faint"> · first 60</span>}</div>
      <table className="w-full text-2xs font-mono">
        <tbody>
          {rows.length === 0 && <tr><td className="px-2 py-1 text-ink-faint">none</td></tr>}
          {rows.map((r, i) => {
            const pct = r.w0 !== 0 ? ((r.w - r.w0) / Math.abs(r.w0)) * 100 : 0;
            return (
              <tr key={i} className="border-t border-line/50 hover:bg-bg-raised cursor-pointer" onClick={() => onGo(r.idx)}>
                <td className="px-2 py-0.5 text-ink-dim truncate max-w-[120px]">{r.id}</td>
                <td className="px-1 py-0.5 text-right text-ink-faint">{r.w0.toFixed(2)}</td>
                <td className="px-1 py-0.5 text-right text-ink">{r.w.toFixed(2)}</td>
                <td className={`px-2 py-0.5 text-right ${Math.abs(pct) < 0.05 ? 'text-ink-faint' : pct > 0 ? 'text-accent-good' : 'text-accent-bad'}`}>
                  {pct >= 0 ? '+' : ''}{pct.toFixed(1)}%
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
