import React, { useEffect, useRef } from 'react';
import { simClient } from '../../state/simClient';
import type { SeriesPoint } from '../../worker/protocol';

const GRID = '#f0ede8';
const AXIS = '#ddd8d0';

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const cvs = ref.current;
    if (!cvs) return;
    let raf = 0;
    const render = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = cvs.getBoundingClientRect();
      const w = Math.max(1, Math.floor(r.width));
      const h = Math.max(1, Math.floor(r.height));
      if (cvs.width !== w * dpr || cvs.height !== h * dpr) {
        cvs.width = w * dpr;
        cvs.height = h * dpr;
      }
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawRef.current(ctx, w, h);
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cvs);
    const loop = () => { render(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

export interface SeriesSpec {
  key: keyof SeriesPoint;
  label: string;
  color: string;
  /** normalise each series independently */
  autoScale?: boolean;
  min?: number;
  max?: number;
}

function drawSeries(
  ctx: CanvasRenderingContext2D, w: number, h: number,
  points: SeriesPoint[], specs: SeriesSpec[], window_?: number,
) {
  const pad = { l: 34, r: 6, t: 6, b: 14 };
  const iw = Math.max(1, w - pad.l - pad.r);
  const ih = Math.max(1, h - pad.t - pad.b);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + (ih * i) / 4 + 0.5;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + iw, y); ctx.stroke();
  }
  ctx.strokeStyle = AXIS;
  ctx.beginPath();
  ctx.moveTo(pad.l + 0.5, pad.t); ctx.lineTo(pad.l + 0.5, pad.t + ih); ctx.stroke();

  const data = window_ ? points.slice(-window_) : points;
  if (data.length < 2) {
    ctx.fillStyle = '#a29d95';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText('awaiting data', pad.l + 6, pad.t + ih / 2);
    return;
  }
  const t0 = data[0].t;
  const t1 = data[data.length - 1].t || t0 + 1;
  const xs = (t: number) => pad.l + (iw * (t - t0)) / Math.max(1e-6, t1 - t0);

  specs.forEach((s, si) => {
    let mn = s.min ?? Infinity;
    let mx = s.max ?? -Infinity;
    if (s.min === undefined || s.max === undefined) {
      for (const p of data) {
        const v = p[s.key] as number;
        if (s.min === undefined && v < mn) mn = v;
        if (s.max === undefined && v > mx) mx = v;
      }
    }
    if (!Number.isFinite(mn)) mn = 0;
    if (!Number.isFinite(mx)) mx = 1;
    if (mx - mn < 1e-9) { mx = mn + 1; }
    const ys = (v: number) => pad.t + ih - (ih * (v - mn)) / (mx - mn);

    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    data.forEach((p, i) => {
      const x = xs(p.t);
      const y = ys(p[s.key] as number);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (si === 0) {
      ctx.fillStyle = '#a29d95';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(fmtTick(mx), 2, pad.t + 7);
      ctx.fillText(fmtTick(mn), 2, pad.t + ih);
      ctx.fillText(`t ${t0.toFixed(0)}s`, pad.l + 2, h - 3);
      ctx.textAlign = 'right';
      ctx.fillText(`${t1.toFixed(0)}s`, w - pad.r, h - 3);
      ctx.textAlign = 'left';
    }
  });
}

const fmtTick = (v: number) =>
  Math.abs(v) >= 1000 ? v.toExponential(1) : Math.abs(v) < 0.01 && v !== 0 ? v.toExponential(1) : v.toFixed(2);

export function LiveChart({ specs, height = 78, window_ }: { specs: SeriesSpec[]; height?: number; window_?: number }) {
  const ref = useCanvas((ctx, w, h) => drawSeries(ctx, w, h, simClient.series, specs, window_), [specs, window_]);
  return (
    <div className="relative" style={{ height }}>
      <canvas ref={ref} className="w-full h-full block" />
      <div className="absolute top-1 right-2 flex gap-2">
        {specs.map((s) => (
          <span key={String(s.key)} className="text-3xs font-mono" style={{ color: s.color }}>
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function StaticChart({
  runs, specKey, colors, height = 150, labels,
}: {
  runs: SeriesPoint[][]; specKey: keyof SeriesPoint; colors: string[]; height?: number; labels: string[];
}) {
  const ref = useCanvas((ctx, w, h) => {
    const pad = { l: 40, r: 8, t: 8, b: 16 };
    const iw = Math.max(1, w - pad.l - pad.r);
    const ih = Math.max(1, h - pad.t - pad.b);
    ctx.strokeStyle = GRID;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (ih * i) / 4 + 0.5;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + iw, y); ctx.stroke();
    }
    let mn = Infinity;
    let mx = -Infinity;
    let tmax = 0;
    for (const r of runs) for (const p of r) {
      const v = p[specKey] as number;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
      if (p.t > tmax) tmax = p.t;
    }
    if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
    if (mx - mn < 1e-9) mx = mn + 1;
    runs.forEach((r, i) => {
      if (r.length < 2) return;
      ctx.strokeStyle = colors[i % colors.length];
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      r.forEach((p, k) => {
        const x = pad.l + (iw * p.t) / Math.max(1e-6, tmax);
        const y = pad.t + ih - (ih * ((p[specKey] as number) - mn)) / (mx - mn);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });
    ctx.fillStyle = '#a29d95';
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillText(fmtTick(mx), 2, pad.t + 7);
    ctx.fillText(fmtTick(mn), 2, pad.t + ih);
    ctx.fillText('0s', pad.l, h - 4);
    ctx.textAlign = 'right';
    ctx.fillText(tmax.toFixed(0) + 's', w - pad.r, h - 4);
    ctx.textAlign = 'left';
  }, [runs, specKey, colors]);
  return (
    <div className="relative" style={{ height }}>
      <canvas ref={ref} className="w-full h-full block" />
      <div className="absolute top-1 right-2 flex gap-2 flex-wrap justify-end">
        {labels.map((l, i) => (
          <span key={l + i} className="text-3xs font-mono" style={{ color: colors[i % colors.length] }}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/** Population activity heatmap: neurons binned along x, time along y. */
export function ActivityHeatmap({ height = 90, bins = 96 }: { height?: number; bins?: number }) {
  const historyRef = useRef<Float32Array[]>([]);
  useEffect(() => {
    return simClient.onSnapshot((s) => {
      const a = s.activity;
      const row = new Float32Array(bins);
      const per = Math.max(1, Math.floor(a.length / bins));
      for (let b = 0; b < bins; b++) {
        let sum = 0;
        const start = b * per;
        const end = Math.min(a.length, start + per);
        for (let i = start; i < end; i++) sum += a[i];
        row[b] = end > start ? sum / (end - start) / 255 : 0;
      }
      const h = historyRef.current;
      h.push(row);
      if (h.length > 220) h.shift();
    });
  }, [bins]);

  const ref = useCanvas((ctx, w, h) => {
    const hist = historyRef.current;
    if (!hist.length) {
      ctx.fillStyle = '#a29d95';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText('no activity yet — press RUN', 8, h / 2);
      return;
    }
    const rows = hist.length;
    const cw = w / bins;
    const rh = h / Math.max(1, rows);
    for (let r = 0; r < rows; r++) {
      const row = hist[rows - 1 - r];
      const y = r * rh;
      for (let b = 0; b < bins; b++) {
        const v = row[b];
        if (v <= 0.01) continue;
        const c = Math.min(1, v * 1.6);
        ctx.fillStyle = `rgba(${Math.round(74 + c * 140)}, ${Math.round(158 + c * 60)}, ${Math.round(218)}, ${0.15 + c * 0.85})`;
        ctx.fillRect(b * cw, y, Math.ceil(cw), Math.ceil(rh));
      }
    }
  }, [bins]);
  return <canvas ref={ref} className="w-full block" style={{ height }} />;
}

/** Simple bar readout for a fixed-length vector (sensors, motor drives). */
export function BarMeters({
  values, labels, colors, max = 1, height = 8,
}: { values: number[]; labels: string[]; colors?: string[]; max?: number; height?: number }) {
  return (
    <div className="space-y-1">
      {values.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="text-3xs font-mono text-ink-faint w-16 shrink-0 truncate">{labels[i]}</span>
          <div className="flex-1 bg-bg-input rounded-sm overflow-hidden" style={{ height }}>
            <div
              className="h-full transition-[width] duration-75"
              style={{
                width: `${Math.max(0, Math.min(1, v / max)) * 100}%`,
                background: colors?.[i] ?? '#e2600d',
              }}
            />
          </div>
          <span className="text-3xs font-mono text-ink-dim w-9 text-right shrink-0">{v.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}

export { useCanvas };
export default React;
