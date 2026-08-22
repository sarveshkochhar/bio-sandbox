import React, { useEffect, useRef } from 'react';
import { simClient } from '../../state/simClient';
import { useApp } from '../../state/store';

/**
 * 2D arena renderer. Draws from the latest worker snapshot on an animation
 * frame; it holds no simulation state of its own.
 */
function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function WorldCanvas({ showSensors = true, interactive = true }: { showSensors?: boolean; interactive?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const worldTool = useApp((s) => s.worldTool);
  const toolRef = useRef(worldTool);
  toolRef.current = worldTool;

  useEffect(() => {
    const cvs = ref.current;
    if (!cvs) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const snap = simClient.latest;
      const rect = cvs.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      if (cvs.width !== w * dpr || cvs.height !== h * dpr) { cvs.width = w * dpr; cvs.height = h * dpr; }
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0a0d11';
      ctx.fillRect(0, 0, w, h);
      if (!snap || !snap.env) {
        ctx.fillStyle = '#5d6b7b';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('no simulation attached', 12, 20);
        return;
      }
      const env = snap.env;
      const W = env.cfg.width;
      const H = env.cfg.height;
      const s = Math.min(w / W, h / H) * 0.94;
      const ox = (w - W * s) / 2;
      const oy = (h - H * s) / 2;
      const X = (x: number) => ox + x * s;
      const Y = (y: number) => oy + y * s;

      // arena
      ctx.strokeStyle = '#232c37';
      ctx.lineWidth = 1;
      ctx.strokeRect(X(0) + 0.5, Y(0) + 0.5, W * s, H * s);
      ctx.strokeStyle = '#151c24';
      for (let i = 1; i < 10; i++) {
        ctx.beginPath();
        ctx.moveTo(X((W * i) / 10), Y(0)); ctx.lineTo(X((W * i) / 10), Y(H));
        ctx.moveTo(X(0), Y((H * i) / 10)); ctx.lineTo(X(W), Y((H * i) / 10));
        ctx.stroke();
      }

      // light fields
      for (const L of env.lights) {
        const r = 34 * s * L.intensity;
        const g = ctx.createRadialGradient(X(L.x), Y(L.y), 0, X(L.x), Y(L.y), r);
        g.addColorStop(0, 'rgba(217,155,74,0.22)');
        g.addColorStop(1, 'rgba(217,155,74,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(X(L.x), Y(L.y), r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(217,155,74,0.7)';
        ctx.beginPath(); ctx.arc(X(L.x), Y(L.y), 3, 0, Math.PI * 2); ctx.stroke();
      }
      // hazards
      for (const z of env.hazards) {
        ctx.fillStyle = 'rgba(217,97,74,0.10)';
        ctx.strokeStyle = 'rgba(217,97,74,0.45)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(X(z.x), Y(z.y), z.r * s, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
      }
      // runtime elements (fire, water, walls, anything the assistant creates)
      for (const z of (env.zones ?? [])) {
        const col = z.color ?? '#9a7fd1';
        const R = Math.max(2, z.r * s);
        if (z.light > 0) {
          const g = ctx.createRadialGradient(X(z.x), Y(z.y), 0, X(z.x), Y(z.y), R * 1.6);
          g.addColorStop(0, hexA(col, 0.35));
          g.addColorStop(1, hexA(col, 0));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(X(z.x), Y(z.y), R * 1.6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = hexA(col, z.solid ? 0.5 : 0.16);
        ctx.strokeStyle = hexA(col, 0.8);
        ctx.lineWidth = 1;
        if (!z.solid && z.damage > 0) ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(X(z.x), Y(z.y), R, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
        if (R > 9) {
          ctx.fillStyle = hexA(col, 0.95);
          ctx.font = '9px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(z.kind, X(z.x), Y(z.y) + 3);
          ctx.textAlign = 'left';
        }
      }
      // obstacles
      for (const o of env.obstacles) {
        ctx.fillStyle = '#1b222b';
        ctx.strokeStyle = '#39434f';
        ctx.beginPath(); ctx.arc(X(o.x), Y(o.y), o.r * s, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
      // food
      for (const f of env.food) {
        if (!f.alive) continue;
        ctx.fillStyle = '#5cb98b';
        ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), Math.max(2, f.r * s), 0, Math.PI * 2); ctx.fill();
      }

      // body
      const b = snap.body;
      const bx = X(b.x);
      const by = Y(b.y);
      const rad = Math.max(4, b.radius * s);
      if (showSensors) {
        // field of view wedge
        const fov = (240 * Math.PI) / 180;
        ctx.fillStyle = 'rgba(74,158,218,0.05)';
        ctx.strokeStyle = 'rgba(74,158,218,0.18)';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.arc(bx, by, 46 * s, b.theta - fov / 2, b.theta + fov / 2);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        // retina bins
        const bins = snap.binKind.length;
        for (let i = 0; i < bins; i++) {
          const a = b.theta - fov / 2 + (fov * (i + 0.5)) / bins;
          const v = snap.sensory[i];
          if (v < 0.02) continue;
          const kind = snap.binKind[i];
          const col = kind === 1 ? '#5cb98b' : kind === 2 ? '#93a1b1' : kind === 3 ? '#d9614a' : '#d99b4a';
          ctx.strokeStyle = col;
          ctx.globalAlpha = Math.min(1, 0.25 + v);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(bx + Math.cos(a) * rad, by + Math.sin(a) * rad);
          ctx.lineTo(bx + Math.cos(a) * (rad + 10 + v * 22 * s), by + Math.sin(a) * (rad + 10 + v * 22 * s));
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      // other creatures — drawn smaller and duller than the subject organism,
      // with an attack line while one is closing on it
      for (const c of env.creatures ?? []) {
        if (!c.alive) continue;
        const cx = X(c.x);
        const cy = Y(c.y);
        const cr = Math.max(2.5, c.r * s);
        if (c.behavior === 'aggressive') {
          const d = Math.hypot(c.x - b.x, c.y - b.y);
          if (d < c.senseRange) {
            ctx.strokeStyle = `rgba(217,97,74,${0.10 + 0.35 * (1 - d / c.senseRange)})`;
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(bx, by); ctx.stroke();
          }
        }
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(c.theta);
        ctx.fillStyle = c.color ?? '#93a1b1';
        ctx.beginPath();
        ctx.moveTo(cr * 1.5, 0);
        ctx.lineTo(-cr, cr * 0.8);
        ctx.lineTo(-cr * 0.5, 0);
        ctx.lineTo(-cr, -cr * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(b.theta);
      ctx.fillStyle = b.alive ? '#dfe6ee' : '#5d6b7b';
      ctx.beginPath();
      ctx.moveTo(rad * 1.6, 0);
      ctx.lineTo(-rad, rad * 0.85);
      ctx.lineTo(-rad * 0.55, 0);
      ctx.lineTo(-rad, -rad * 0.85);
      ctx.closePath();
      ctx.fill();
      // wings scale with forward drive (visual readout of motor output only)
      const dr = snap.motor.cmd.forward;
      ctx.strokeStyle = `rgba(74,158,218,${0.3 + dr * 0.6})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-rad * 0.2, rad * 0.4); ctx.lineTo(-rad * 1.5, rad * (1 + dr));
      ctx.moveTo(-rad * 0.2, -rad * 0.4); ctx.lineTo(-rad * 1.5, -rad * (1 + dr));
      ctx.stroke();
      ctx.restore();

      if (b.hazard > 0.02) {
        ctx.strokeStyle = `rgba(217,97,74,${Math.min(1, b.hazard)})`;
        ctx.beginPath(); ctx.arc(bx, by, rad + 4, 0, Math.PI * 2); ctx.stroke();
      }
      if (!b.alive) {
        ctx.fillStyle = 'rgba(217,97,74,0.85)';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('ENERGY EXHAUSTED — RESET TO CONTINUE', 10, 18);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [showSensors]);

  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const tool = toolRef.current;
    if (tool === 'none') return;
    const snap = simClient.latest;
    if (!snap?.env) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const W = snap.env.cfg.width;
    const H = snap.env.cfg.height;
    const s = Math.min(rect.width / W, rect.height / H) * 0.94;
    const ox = (rect.width - W * s) / 2;
    const oy = (rect.height - H * s) / 2;
    const x = (e.clientX - rect.left - ox) / s;
    const y = (e.clientY - rect.top - oy) / s;
    if (x < 0 || y < 0 || x > W || y > H) return;
    const op = tool === 'food' ? 'addFood' : tool === 'obstacle' ? 'addObstacle'
      : tool === 'light' ? 'addLight' : tool === 'hazard' ? 'addHazard' : 'remove';
    simClient.envEdit(op, x, y);
    simClient.pushEvent({
      t: snap.telemetry.simTimeSec,
      kind: 'world',
      text: `${op} at (${x.toFixed(1)}, ${y.toFixed(1)}) [operator edit]`,
    });
  };

  return (
    <canvas
      ref={ref}
      onClick={onClick}
      className={`w-full h-full block ${interactive && worldTool !== 'none' ? 'cursor-crosshair' : ''}`}
    />
  );
}
