import React, { useEffect, useMemo, useRef, useState } from 'react';
import { simClient } from '../../state/simClient';
import { getActiveCompiled, useApp } from '../../state/store';
import { SENSOR_CHANNELS } from '../../core/sim/io';
import { fmt, Callout, KindTag } from './Primitives';

/**
 * Brain atlas: the imported neuron structure, region by region, with what each
 * region is doing right now and which sensory channel its activity tracks.
 *
 * The "tracks" column is a Pearson correlation between a region's firing rate
 * and a sensory channel over a rolling window. It is CO-OCCURRENCE, not a
 * causal claim, and it is computed from simulation output.
 */

const WINDOW = 120; // samples (~6 s at the 50 ms snapshot rate)

interface RegionRow {
  index: number;
  name: string;
  neurons: number;
  rateHz: number;
  share: number;
  tracks: string;
  r: number;
}

export function BrainAtlas({ onClose }: { onClose?: () => void }) {
  const cc = getActiveCompiled();
  const meta = useApp((s) => s.activeMeta);
  const setFilterRegion = useApp((s) => s.setBrainFilterRegion);
  const filterRegion = useApp((s) => s.brainFilterRegion);
  const setView = useApp((s) => s.setView);
  const [rows, setRows] = useState<RegionRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const hist = useRef<{ rates: Float32Array[]; sens: Float32Array[] }>({ rates: [], sens: [] });

  useEffect(() => {
    hist.current = { rates: [], sens: [] };
    if (!cc) return;
    let last = 0;
    return simClient.onSnapshot((s) => {
      const nR = s.regionSpikes.length;
      const rates = new Float32Array(nR);
      for (let i = 0; i < nR; i++) {
        const n = s.regionCounts[i] || 0;
        rates[i] = n ? s.regionSpikes[i] / n / 0.05 : 0;
      }
      const h = hist.current;
      h.rates.push(rates);
      h.sens.push(Float32Array.from(s.sensory));
      if (h.rates.length > WINDOW) { h.rates.shift(); h.sens.shift(); }

      const now = performance.now();
      if (now - last < 400) return;
      last = now;

      let total = 0;
      for (let i = 0; i < nR; i++) total += s.regionSpikes[i];
      const out: RegionRow[] = [];
      for (let i = 0; i < nR; i++) {
        const { key, r } = bestSensor(h.rates, h.sens, i);
        out.push({
          index: i,
          name: cc.regionNames[i] ?? `region_${i}`,
          neurons: s.regionCounts[i] || 0,
          rateHz: rates[i],
          share: total > 0 ? s.regionSpikes[i] / total : 0,
          tracks: key,
          r,
        });
      }
      out.sort((a, b) => b.rateHz - a.rateHz);
      setRows(out);
    });
  }, [cc]);

  const typesInRegion = useMemo(() => {
    if (!cc || !selected) return [];
    const ri = cc.regionNames.indexOf(selected);
    if (ri < 0) return [];
    const counts = new Map<string, number>();
    for (let i = 0; i < cc.n; i++) {
      if (cc.regionOf[i] !== ri) continue;
      const t = cc.typeNames[cc.typeOf[i]];
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts, ([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 40);
  }, [cc, selected]);

  if (!cc) return <div className="p-3 text-2xs text-ink-faint">No connectome instantiated.</div>;

  const maxRate = Math.max(0.001, ...rows.map((r) => r.rateHz));

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="panel-head shrink-0">
        <span>Brain atlas — {cc.name}</span>
        <span className="flex items-center gap-1.5">
          {meta && <KindTag kind={meta.provenance.kind} />}
          {onClose && <button className="btn btn-sm" onClick={onClose}>✕</button>}
        </span>
      </div>

      <div className="px-2.5 py-1.5 border-b border-line text-3xs font-mono text-ink-faint flex gap-3 flex-wrap shrink-0">
        <span>{fmt.n(cc.n)} neurons</span>
        <span>{fmt.n(cc.m)} connections</span>
        <span>{fmt.n(cc.regionNames.length)} regions</span>
        <span>{fmt.n(cc.typeNames.length)} cell types</span>
      </div>

      <div className="flex-1 min-h-0 scroll-y">
        <table className="w-full text-2xs font-mono">
          <thead className="sticky top-0 bg-bg-panel z-10">
            <tr className="text-ink-faint text-left border-b border-line">
              <th className="font-normal px-2 py-1">region</th>
              <th className="font-normal px-1 py-1 text-right">neurons</th>
              <th className="font-normal px-1 py-1 text-right">rate</th>
              <th className="font-normal px-2 py-1">activity</th>
              <th className="font-normal px-2 py-1">tracks channel</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-2 py-3 text-ink-faint">Press RUN to see activity.</td></tr>
            )}
            {rows.map((r) => (
              <tr
                key={r.index}
                className={`border-b border-line/50 cursor-pointer hover:bg-bg-raised ${
                  selected === r.name ? 'bg-accent/10' : ''
                }`}
                onClick={() => setSelected(selected === r.name ? null : r.name)}
              >
                <td className="px-2 py-0.5 text-ink truncate max-w-[130px]">{r.name}</td>
                <td className="px-1 py-0.5 text-right text-ink-faint">{fmt.n(r.neurons)}</td>
                <td className="px-1 py-0.5 text-right text-accent">{r.rateHz.toFixed(1)}</td>
                <td className="px-2 py-0.5">
                  <div className="h-1.5 bg-bg-input rounded-sm overflow-hidden w-full min-w-[50px]">
                    <div className="h-full bg-accent" style={{ width: `${(r.rateHz / maxRate) * 100}%` }} />
                  </div>
                </td>
                <td className="px-2 py-0.5">
                  {r.tracks ? (
                    <span className={Math.abs(r.r) > 0.4 ? 'text-accent-good' : 'text-ink-faint'}>
                      {r.tracks} <span className="text-ink-faint">r={r.r.toFixed(2)}</span>
                    </span>
                  ) : (
                    <span className="text-ink-faint">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {selected && (
          <div className="border-t border-line p-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="label">{selected} — cell types</span>
              <span className="flex gap-1">
                <button
                  className={`btn btn-sm ${filterRegion === selected ? 'btn-primary' : ''}`}
                  onClick={() => setFilterRegion(filterRegion === selected ? '' : selected)}
                >
                  {filterRegion === selected ? 'SHOWING' : 'ISOLATE IN VIEW'}
                </button>
                <button className="btn btn-sm" onClick={() => setView('brain')}>OPEN BRAIN</button>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 text-3xs font-mono max-h-48 scroll-y">
              {typesInRegion.map((t) => (
                <div key={t.name} className="flex justify-between gap-2 text-ink-dim">
                  <span className="truncate">{t.name}</span>
                  <span className="text-ink-faint shrink-0">{fmt.n(t.count)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-line p-2 shrink-0">
        <Callout tone="model">
          Rates are simulation output for the currently selected neuron and synapse model. The
          &quot;tracks&quot; column is a rolling correlation between a region&apos;s rate and a sensory channel
          over the last {WINDOW} samples — co-occurrence, not a causal or anatomical claim.
          {meta?.provenance.kind === 'MEASURED' &&
            ' Region names and neuron membership come from the imported dataset; the dynamics do not.'}
        </Callout>
      </div>
    </div>
  );
}

function bestSensor(
  rates: Float32Array[], sens: Float32Array[], regionIndex: number,
): { key: string; r: number } {
  const n = rates.length;
  if (n < 20) return { key: '', r: 0 };
  let meanR = 0;
  for (let i = 0; i < n; i++) meanR += rates[i][regionIndex];
  meanR /= n;
  let varR = 0;
  for (let i = 0; i < n; i++) { const d = rates[i][regionIndex] - meanR; varR += d * d; }
  if (varR < 1e-9) return { key: '', r: 0 };

  let bestKey = '';
  let bestAbs = 0;
  let bestR = 0;
  for (let c = 0; c < SENSOR_CHANNELS.length; c++) {
    let meanS = 0;
    for (let i = 0; i < n; i++) meanS += sens[i][c];
    meanS /= n;
    let cov = 0;
    let varS = 0;
    for (let i = 0; i < n; i++) {
      const ds = sens[i][c] - meanS;
      cov += (rates[i][regionIndex] - meanR) * ds;
      varS += ds * ds;
    }
    if (varS < 1e-9) continue;
    const r = cov / Math.sqrt(varR * varS);
    if (Math.abs(r) > bestAbs) { bestAbs = Math.abs(r); bestR = r; bestKey = SENSOR_CHANNELS[c].key; }
  }
  return bestAbs > 0.2 ? { key: bestKey, r: bestR } : { key: '', r: 0 };
}
