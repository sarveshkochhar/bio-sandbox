import React from 'react';
import { Panel, Slider, Toggle, Callout, Stat, fmt } from '../components/Primitives';
import { WorldCanvas } from '../components/WorldCanvas';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';
import { Transport } from '../components/Transport';
import { useSnapshot } from '../components/useSnapshot';
import { DEFAULT_ENV } from '../../core/sim/environment';
import { WorldsPanel } from '../components/WorldsPanel';

const TOOLS = [
  { id: 'none', label: 'inspect' },
  { id: 'food', label: 'add food' },
  { id: 'obstacle', label: 'add obstacle' },
  { id: 'light', label: 'add light' },
  { id: 'hazard', label: 'add hazard' },
  { id: 'remove', label: 'remove object' },
] as const;

export function WorldPage() {
  const cfg = useApp((s) => s.config);
  const patch = useApp((s) => s.patchConfig);
  const tool = useApp((s) => s.worldTool);
  const setTool = useApp((s) => s.setWorldTool);
  const snap = useSnapshot(200);

  const setEnv = (p: Partial<typeof cfg.env>, regenerate = false) => {
    const env = { ...cfg.env, ...p };
    patch({ env });
    simClient.envConfig(p as Record<string, unknown>, regenerate);
  };

  return (
    <div className="h-full p-2 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-2 min-h-0">
      <Panel
        title="Environment"
        right={
          <span className="flex items-center gap-1">
            {TOOLS.map((t) => (
              <button key={t.id} className={`btn btn-sm ${tool === t.id ? 'btn-primary' : ''}`} onClick={() => setTool(t.id)}>
                {t.label}
              </button>
            ))}
          </span>
        }
        bodyClass="relative"
      >
        <WorldCanvas />
        <div className="absolute bottom-2 left-2 text-3xs font-mono text-ink-faint">
          {tool === 'none' ? 'select a tool, then click the arena to edit' : 'click the arena to place / remove'}
        </div>
      </Panel>

      <div className="space-y-2 scroll-y min-h-0">
        <Panel title="Worlds">
          <div className="h-[300px]"><WorldsPanel /></div>
        </Panel>

        <Panel title="Transport">
          <div className="p-2"><Transport compact /></div>
        </Panel>

        <Panel title="World state">
          <div className="grid grid-cols-2 gap-px bg-line/40">
            <Stat label="Food available" value={snap?.env ? fmt.n(snap.env.food.filter((f) => f.alive).length) : '—'} tone="good" />
            <Stat label="Obstacles" value={snap?.env ? fmt.n(snap.env.obstacles.length) : '—'} />
            <Stat label="Light sources" value={snap?.env ? fmt.n(snap.env.lights.length) : '—'} tone="warn" />
            <Stat label="Hazard zones" value={snap?.env ? fmt.n(snap.env.hazards.length) : '—'} tone="bad" />
            <Stat label="Drift field" value={snap?.env ? `${snap.env.wind[0].toFixed(1)}, ${snap.env.wind[1].toFixed(1)}` : '—'} />
            <Stat label="Organism energy" value={snap ? snap.body.energy.toFixed(1) : '—'} />
          </div>
        </Panel>

        <Panel title="Configuration">
          <div className="p-2 space-y-1">
            <Slider label="Difficulty" min={0} max={1} step={0.05} value={cfg.env.difficulty}
              hint="Scales obstacle and hazard size and reduces food value"
              onChange={(v) => setEnv({ difficulty: v })} />
            <Slider label="Food count (on regenerate)" min={0} max={60} step={1} value={cfg.env.foodCount}
              onChange={(v) => setEnv({ foodCount: v })} />
            <Slider label="Food energy value" min={2} max={60} step={1} value={cfg.env.foodValue}
              onChange={(v) => setEnv({ foodValue: v })} />
            <Toggle label="Food respawns after consumption" checked={cfg.env.foodRespawn}
              onChange={(v) => setEnv({ foodRespawn: v })} />
            <Slider label="Obstacle count (on regenerate)" min={0} max={30} step={1} value={cfg.env.obstacleCount}
              onChange={(v) => setEnv({ obstacleCount: v })} />
            <Slider label="Light sources (on regenerate)" min={0} max={8} step={1} value={cfg.env.lightCount}
              onChange={(v) => setEnv({ lightCount: v })} />
            <Slider label="Ambient light" min={0} max={1} step={0.02} value={cfg.env.ambientLight}
              onChange={(v) => setEnv({ ambientLight: v })} />
            <Slider label="Hazard zones (on regenerate)" min={0} max={10} step={1} value={cfg.env.hazardCount}
              onChange={(v) => setEnv({ hazardCount: v })} />
            <Slider label="Hazard severity" min={0} max={1} step={0.05} value={cfg.env.hazardSeverity}
              onChange={(v) => setEnv({ hazardSeverity: v })} />
            <Slider label="Environmental disturbance" min={0} max={8} step={0.1} value={cfg.env.disturbance}
              hint="A drift field applied to the body — an external stressor"
              onChange={(v) => setEnv({ disturbance: v })} />
            <Slider label="World seed" min={1} max={999} step={1} value={cfg.env.seed}
              onChange={(v) => setEnv({ seed: v })} />
            <div className="flex gap-1.5 pt-2">
              <button className="btn flex-1 justify-center" onClick={() => setEnv({}, true)}>Regenerate world</button>
              <button
                className="btn flex-1 justify-center"
                onClick={() => { patch({ env: { ...DEFAULT_ENV } }); simClient.envConfig({ ...DEFAULT_ENV } as unknown as Record<string, unknown>, true); }}
              >
                Defaults
              </button>
            </div>
            <button className="btn btn-danger w-full justify-center mt-1" onClick={() => simClient.reset(false)}>
              Reset organism position
            </button>
          </div>
        </Panel>

        <Panel title="Scientific note">
          <div className="p-2">
            <Callout tone="model">
              The arena is a testbed, not an ecology. Light falls off with a simple inverse-square-like
              rule, the chemical field is a static sum over food items, and the drift field is uniform.
              These are computational conveniences chosen to create structure the organism can exploit.
            </Callout>
          </div>
        </Panel>
      </div>
    </div>
  );
}
