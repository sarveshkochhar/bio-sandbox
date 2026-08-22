import React, { useEffect, useMemo, useRef, useState } from 'react';
import { simClient } from '../../state/simClient';
import { getActiveCompiled, useApp } from '../../state/store';
import type { CompiledConnectome } from '../../core/types';

/**
 * Canvas network view with level-of-detail.
 *
 * Nodes are never DOM elements. Below the point-splat threshold each neuron is
 * a filled arc; above it, neurons are splatted into an ImageData buffer so the
 * cost stays linear in pixels rather than in draw calls. Edges are drawn from a
 * deterministic sample and only when the zoom level makes them legible.
 */

const MAX_EDGES_DRAWN = 24000;
const SPLAT_THRESHOLD = 12000;

interface Cam { x: number; y: number; k: number }

function buildGrid(cc: CompiledConnectome, cells = 64) {
  const grid: number[][] = Array.from({ length: cells * cells }, () => []);
  for (let i = 0; i < cc.n; i++) {
    const cx = Math.min(cells - 1, Math.max(0, Math.floor(cc.posX[i] * cells)));
    const cy = Math.min(cells - 1, Math.max(0, Math.floor(cc.posY[i] * cells)));
    grid[cy * cells + cx].push(i);
  }
  return { grid, cells };
}

export function BrainCanvas({ height }: { height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cc = getActiveCompiled();
  const mode = useApp((s) => s.brainMode);
  const filterType = useApp((s) => s.brainFilterType);
  const filterRegion = useApp((s) => s.brainFilterRegion);
  const search = useApp((s) => s.brainSearch);
  const selected = useApp((s) => s.selectedNeuron);
  const selectNeuron = useApp((s) => s.selectNeuron);
  const [cam, setCam] = useState<Cam>({ x: 0.5, y: 0.5, k: 1 });
  const camRef = useRef(cam);
  camRef.current = cam;
  const [hover, setHover] = useState<number | null>(null);
  const hoverRef = useRef<number | null>(null);
  hoverRef.current = hover;

  const index = useMemo(() => (cc ? buildGrid(cc) : null), [cc]);

  const edgeSample = useMemo(() => {
    if (!cc) return new Uint32Array(0);
    if (cc.m <= MAX_EDGES_DRAWN) return null; // draw all
    const stride = Math.ceil(cc.m / MAX_EDGES_DRAWN);
    const out = new Uint32Array(Math.floor(cc.m / stride));
    for (let i = 0; i < out.length; i++) out[i] = i * stride;
    return out;
  }, [cc]);

  const typeMask = useMemo(() => {
    if (!cc || (!filterType && !filterRegion)) return null;
    const ti = filterType ? cc.typeNames.indexOf(filterType) : -1;
    const ri = filterRegion ? cc.regionNames.indexOf(filterRegion) : -1;
    if (filterType && ti < 0 && filterRegion && ri < 0) return null;
    const mask = new Uint8Array(cc.n);
    for (let i = 0; i < cc.n; i++) {
      const okT = ti < 0 || cc.typeOf[i] === ti;
      const okR = ri < 0 || cc.regionOf[i] === ri;
      mask[i] = okT && okR ? 1 : 0;
    }
    return mask;
  }, [cc, filterType, filterRegion]);

  const searchMask = useMemo(() => {
    if (!cc || !search.trim()) return null;
    const q = search.trim().toLowerCase();
    const mask = new Uint8Array(cc.n);
    let hits = 0;
    for (let i = 0; i < cc.n; i++) {
      if (cc.ids[i].toLowerCase().includes(q) || cc.typeNames[cc.typeOf[i]].toLowerCase().includes(q)) {
        mask[i] = 1; hits++;
      }
    }
    return hits ? mask : null;
  }, [cc, search]);

  // neighbourhood of the selected neuron (for pathway highlighting)
  const selNeighbours = useMemo(() => {
    if (!cc || selected === null) return null;
    const set = new Set<number>([selected]);
    for (let e = cc.rowStart[selected]; e < cc.rowStart[selected + 1]; e++) set.add(cc.colIdx[e]);
    return set;
  }, [cc, selected]);

  useEffect(() => {
    const cvs = ref.current;
    if (!cvs || !cc) return;
    let raf = 0;
    const splat = cc.n > SPLAT_THRESHOLD;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const rect = cvs.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      if (cvs.width !== w * dpr || cvs.height !== h * dpr) { cvs.width = w * dpr; cvs.height = h * dpr; }
      // splat mode does getImageData/putImageData every frame at whole-brain
      // scale; willReadFrequently keeps the browser from re-optimising for GPU
      // compositing on every read and silences the perf warning.
      const ctx = cvs.getContext('2d', splat ? { willReadFrequently: true } : undefined);
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0a0d11';
      ctx.fillRect(0, 0, w, h);

      const c = camRef.current;
      const base = Math.min(w, h) * 0.94;
      const scale = base * c.k;
      const px = (i: number) => w / 2 + (cc.posX[i] - c.x) * scale;
      const py = (i: number) => h / 2 + (cc.posY[i] - c.y) * scale;

      const snap = simClient.latest;
      const act = snap?.activity;
      const nodeR = Math.max(0.7, Math.min(4.5, (scale / Math.sqrt(cc.n)) * 0.42));

      // ---- edges ----
      const showEdges = cc.m < 200000 || c.k > 2.5;
      if (showEdges) {
        const list = edgeSample;
        const count = list ? list.length : cc.m;
        ctx.lineWidth = Math.min(1.2, 0.35 + c.k * 0.12);
        for (let idx = 0; idx < count; idx++) {
          const e = list ? list[idx] : idx;
          const a = cc.edgeSource[e];
          const b = cc.colIdx[e];
          if (typeMask && !typeMask[a] && !typeMask[b]) continue;
          const x1 = px(a); const y1 = py(a); const x2 = px(b); const y2 = py(b);
          if ((x1 < 0 && x2 < 0) || (x1 > w && x2 > w) || (y1 < 0 && y2 < 0) || (y1 > h && y2 > h)) continue;
          const highlighted = selNeighbours && (a === selected || b === selected);
          let alpha = highlighted ? 0.85 : 0.10;
          let col: string;
          if (mode === 'plasticity') {
            const w0 = cc.weight[e];
            const cur = snap ? w0 : w0; // live weights are summarised, see WeightPanel
            void cur;
            col = w0 >= 0 ? '74,158,218' : '217,97,74';
          } else if (mode === 'connectivity') {
            col = cc.weight[e] >= 0 ? '92,185,139' : '217,97,74';
            alpha = highlighted ? 0.9 : 0.14;
          } else {
            const drive = act ? act[a] / 255 : 0;
            col = cc.weight[e] >= 0 ? '74,158,218' : '217,97,74';
            alpha = highlighted ? 0.9 : 0.05 + drive * 0.5;
          }
          if (alpha < 0.03) continue;
          ctx.strokeStyle = `rgba(${col},${alpha})`;
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
      }

      // ---- nodes ----
      if (splat) {
        const img = ctx.getImageData(0, 0, w * dpr, h * dpr);
        const data = img.data;
        for (let i = 0; i < cc.n; i++) {
          if (typeMask && !typeMask[i]) continue;
          const x = Math.round(px(i) * dpr);
          const y = Math.round(py(i) * dpr);
          if (x < 0 || y < 0 || x >= w * dpr || y >= h * dpr) continue;
          const a = act ? act[i] / 255 : 0.2;
          const o = (y * w * dpr + x) * 4;
          data[o] = Math.min(255, data[o] + 60 + a * 190);
          data[o + 1] = Math.min(255, data[o + 1] + 80 + a * 120);
          data[o + 2] = Math.min(255, data[o + 2] + 110 + a * 60);
          data[o + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
      } else {
        for (let i = 0; i < cc.n; i++) {
          if (typeMask && !typeMask[i]) continue;
          const x = px(i);
          const y = py(i);
          if (x < -4 || y < -4 || x > w + 4 || y > h + 4) continue;
          const a = act ? act[i] / 255 : 0;
          let fill: string;
          if (mode === 'connectivity') {
            const deg = cc.rowStart[i + 1] - cc.rowStart[i];
            const t = Math.min(1, deg / 40);
            fill = `rgba(${Math.round(93 + t * 60)},${Math.round(107 + t * 90)},${Math.round(123 + t * 95)},0.95)`;
          } else if (mode === 'plasticity') {
            fill = `rgba(154,127,209,${0.25 + a * 0.75})`;
          } else {
            fill = a > 0.02
              ? `rgba(${Math.round(74 + a * 180)},${Math.round(158 + a * 80)},${Math.round(218 - a * 20)},${0.25 + a * 0.75})`
              : 'rgba(70,84,100,0.5)';
          }
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.arc(x, y, nodeR * (1 + a * 0.9), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // search highlight
      if (searchMask) {
        ctx.strokeStyle = 'rgba(217,155,74,0.9)';
        ctx.lineWidth = 1;
        for (let i = 0; i < cc.n; i++) {
          if (!searchMask[i]) continue;
          const x = px(i); const y = py(i);
          if (x < 0 || y < 0 || x > w || y > h) continue;
          ctx.beginPath(); ctx.arc(x, y, nodeR + 3, 0, Math.PI * 2); ctx.stroke();
        }
      }
      // selection + hover
      const ring = (i: number, col: string, r: number) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(px(i), py(i), r, 0, Math.PI * 2); ctx.stroke();
      };
      if (hoverRef.current !== null && hoverRef.current < cc.n) ring(hoverRef.current, 'rgba(223,230,238,0.6)', nodeR + 4);
      if (selected !== null && selected < cc.n) {
        ring(selected, '#d99b4a', nodeR + 6);
        ctx.fillStyle = '#d99b4a';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(cc.ids[selected], px(selected) + nodeR + 9, py(selected) + 3);
      }

      ctx.fillStyle = '#3f4a58';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(
        `${cc.n.toLocaleString()} neurons · ${cc.m.toLocaleString()} connections · zoom ${c.k.toFixed(2)}x` +
        (splat ? ' · point-splat LOD' : '') + (edgeSample ? ` · edges sampled 1:${Math.ceil(cc.m / edgeSample.length)}` : ''),
        8, h - 7,
      );
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [cc, mode, typeMask, searchMask, selected, selNeighbours, edgeSample]);

  const pick = (clientX: number, clientY: number): number | null => {
    const cvs = ref.current;
    if (!cvs || !cc || !index) return null;
    const rect = cvs.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const c = camRef.current;
    const scale = Math.min(w, h) * 0.94 * c.k;
    const wx = (clientX - rect.left - w / 2) / scale + c.x;
    const wy = (clientY - rect.top - h / 2) / scale + c.y;
    const { grid, cells } = index;
    const cx = Math.floor(wx * cells);
    const cy = Math.floor(wy * cells);
    let best: number | null = null;
    let bestD = (12 / scale) ** 2;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = cx + dx;
        const gy = cy + dy;
        if (gx < 0 || gy < 0 || gx >= cells || gy >= cells) continue;
        for (const i of grid[gy * cells + gx]) {
          const d = (cc.posX[i] - wx) ** 2 + (cc.posY[i] - wy) ** 2;
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
    return best;
  };

  const dragRef = useRef<{ x: number; y: number; cam: Cam } | null>(null);

  // dev-only handle for debugging the picker from the console
  useEffect(() => {
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__bioBrain = { cc, index, pick, cam: camRef };
    }
  });

  return (
    <div className="relative w-full h-full" style={height ? { height } : undefined}>
      <canvas
        ref={ref}
        className="w-full h-full block cursor-crosshair touch-none"
        onWheel={(e) => {
          const f = Math.exp(-e.deltaY * 0.0015);
          setCam((c) => ({ ...c, k: Math.max(0.4, Math.min(60, c.k * f)) }));
        }}
        onMouseDown={(e) => { dragRef.current = { x: e.clientX, y: e.clientY, cam: camRef.current }; }}
        onMouseUp={() => { dragRef.current = null; }}
        onMouseLeave={() => { dragRef.current = null; setHover(null); }}
        onMouseMove={(e) => {
          const d = dragRef.current;
          if (d) {
            const rect = e.currentTarget.getBoundingClientRect();
            const scale = Math.min(rect.width, rect.height) * 0.94 * d.cam.k;
            setCam({ ...d.cam, x: d.cam.x - (e.clientX - d.x) / scale, y: d.cam.y - (e.clientY - d.y) / scale });
          } else {
            setHover(pick(e.clientX, e.clientY));
          }
        }}
        onClick={(e) => {
          if (dragRef.current) return;
          const i = pick(e.clientX, e.clientY);
          selectNeuron(i);
        }}
      />
      <div className="absolute top-2 right-2 flex flex-col gap-1">
        <button className="btn btn-sm w-7 justify-center" title="Zoom in"
          onClick={() => setCam((c) => ({ ...c, k: Math.min(60, c.k * 1.4) }))}>+</button>
        <button className="btn btn-sm w-7 justify-center" title="Zoom out"
          onClick={() => setCam((c) => ({ ...c, k: Math.max(0.4, c.k / 1.4) }))}>−</button>
        <button className="btn btn-sm w-7 justify-center" title="Reset view"
          onClick={() => setCam({ x: 0.5, y: 0.5, k: 1 })}>⤾</button>
      </div>
      {hover !== null && cc && (
        <div className="absolute bottom-6 left-2 panel px-2 py-1 text-2xs font-mono text-ink-dim pointer-events-none">
          {cc.ids[hover]} · {cc.typeNames[cc.typeOf[hover]]} · {cc.regionNames[cc.regionOf[hover]]}
        </div>
      )}
    </div>
  );
}
