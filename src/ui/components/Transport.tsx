import React from 'react';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';
import { useSnapshot } from './useSnapshot';
import { fmt } from './Primitives';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

export function Transport({ compact }: { compact?: boolean }) {
  const running = useApp((s) => s.running);
  const setRunning = useApp((s) => s.setRunning);
  const speed = useApp((s) => s.speed);
  const setSpeed = useApp((s) => s.setSpeed);
  const ready = !!useApp((s) => s.activeMeta);
  const dtMs = useApp((s) => s.config.dtMs);
  const snap = useSnapshot(120);

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <button
        className={`btn ${running ? '' : 'btn-primary'} w-[74px] justify-center`}
        disabled={!ready}
        onClick={() => setRunning(!running)}
      >
        {running ? '❚❚ PAUSE' : '▶ RUN'}
      </button>
      <button className="btn" disabled={!ready || running} onClick={() => simClient.stepOnce(1)} title="Advance one integration step">
        STEP 1
      </button>
      <button className="btn" disabled={!ready || running} onClick={() => simClient.stepOnce(100)} title="Advance 100 steps">
        +100
      </button>
      <button
        className="btn"
        disabled={!ready}
        onClick={() => { setRunning(false); simClient.reset(false); }}
        title="Reset body and world, keep learned synaptic weights"
      >
        RESET WORLD
      </button>
      <button
        className="btn btn-danger"
        disabled={!ready}
        onClick={() => { setRunning(false); simClient.reset(true); }}
        title="Reset everything including synaptic weights"
      >
        RESET ALL
      </button>
      <div className="flex items-center gap-1 ml-1">
        <span className="label">speed</span>
        <select className="select w-[72px] h-7" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => <option key={s} value={s}>{s}x</option>)}
        </select>
      </div>
      {!compact && (
        <div className="flex items-center gap-3 ml-2 text-2xs font-mono text-ink-dim">
          <span title="Simulated time">t={snap ? fmt.time(snap.telemetry.simTimeSec) : '—'}</span>
          <span title="Integration steps executed per real second">{fmt.n(simClient.stepsPerSec)} steps/s</span>
          <span title="Ratio of simulated time to wall-clock time achieved">
            {((simClient.stepsPerSec * dtMs) / 1000).toFixed(2)}x realtime
          </span>
        </div>
      )}
    </div>
  );
}
