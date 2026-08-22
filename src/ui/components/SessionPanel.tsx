import React, { useEffect, useState } from 'react';
import { Panel, Callout, Toggle, Stat, fmt } from './Primitives';
import {
  recorder, SessionRecorder, storageSummary, purgeAllRecordings, type SynapticStateMeta,
} from '../../core/data/session';
import { dataFolderAvailable } from '../../core/data/dataStore';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';

/** Session continuity: what is being recorded, and where it is being written. */
export function SessionPanel() {
  const meta = useApp((s) => s.activeMeta);
  const resume = useApp((s) => s.resumeSynapticState);
  const setResume = useApp((s) => s.setResumeSynapticState);
  const record = useApp((s) => s.recordActivations);
  const setRecord = useApp((s) => s.setRecordActivations);
  const [, force] = useState(0);
  const [summary, setSummary] = useState<{ bytes: number; count: number; largest: { file: string; bytes: number }[] }>(
    { bytes: 0, count: 0, largest: [] },
  );
  const [saved, setSaved] = useState<SynapticStateMeta | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [onDisk, setOnDisk] = useState<boolean | null>(null);
  const [purging, setPurging] = useState(false);

  const refresh = async () => {
    setOnDisk(await dataFolderAvailable());
    setSummary(await storageSummary());
    if (meta) setSaved(await SessionRecorder.peekSynapticState(meta.id));
  };

  useEffect(() => { void refresh(); }, [meta?.id]);
  useEffect(() => recorder.onChange(() => force((v) => v + 1)), []);

  return (
    <Panel title="Session &amp; recording">
      <div className="p-2.5 space-y-2">
        <div className="grid grid-cols-2 gap-px bg-line/40">
          <Stat
            label="Storage"
            value={onDisk === null ? '—' : onDisk ? 'data/ folder' : 'browser storage'}
            tone={onDisk ? 'good' : 'warn'}
            hint={onDisk ? 'The dev-server data endpoint is unavailable; records go to IndexedDB.' : undefined}
          />
          <Stat label="Recording" value={recorder.recording ? 'active' : 'stopped'} tone={recorder.recording ? 'good' : 'default'} />
          <Stat label="Records written" value={fmt.n(recorder.written)} />
          <Stat
            label="Last synaptic save"
            value={recorder.lastSaveWall ? new Date(recorder.lastSaveWall).toLocaleTimeString() : '—'}
            hint={recorder.lastSaveMessage}
          />
          <Stat label="Total on disk" value={fmt.bytes(summary.bytes)} tone={summary.bytes > 50_000_000 ? 'warn' : 'default'} />
          <Stat label="Files" value={fmt.n(summary.count)} />
        </div>

        <div className="flex gap-1.5">
          <button
            className="btn flex-1 justify-center"
            disabled={purging || summary.count === 0}
            onClick={async () => {
              setPurging(true);
              const n = await purgeAllRecordings();
              setStatus(`Deleted ${n} recording file(s)/folder(s). Saved synaptic state was kept.`);
              await refresh();
              setPurging(false);
            }}
          >
            {purging ? 'clearing…' : 'clear recordings'}
          </button>
        </div>
        <div className="text-3xs text-ink-faint leading-relaxed">
          Sessions and activation logs auto-compress (gzip; synaptic weights also pack to float16
          first) and older sessions are pruned automatically, newest 20 kept. This button clears
          everything now; it never touches saved synaptic weights.
        </div>

        <Toggle
          label="Record activation history while running"
          checked={record}
          onChange={(v) => {
            setRecord(v);
            if (v && meta) {
              void recorder.start({
                connectomeId: meta.id,
                connectomeName: meta.name,
                provenanceKind: meta.provenance.kind,
                provenanceLabel: meta.provenance.label,
                regionNames: simClient.connectome?.regionNames ?? [],
              });
            }
          }}
          hint="One record per simulated second: per-region firing, sensory channels, motor output, world contents"
        />
        <Toggle
          label="Resume saved synaptic state when a connectome is opened"
          checked={resume}
          onChange={setResume}
          hint="Continues learning from where the last session left off"
        />

        <div className="flex gap-1.5">
          <button
            className="btn flex-1 justify-center"
            onClick={async () => { setStatus('saving…'); setStatus(await recorder.saveSynapticState()); void refresh(); }}
          >
            SAVE SYNAPTIC STATE
          </button>
          <button
            className="btn flex-1 justify-center"
            disabled={!meta}
            onClick={async () => {
              if (!meta) return;
              setStatus('restoring…');
              const r = await SessionRecorder.restoreSynapticState(meta.id);
              setStatus(r.message);
            }}
          >
            RESTORE
          </button>
          <button className="btn" onClick={() => { void recorder.flush(); void refresh(); }}>FLUSH LOG</button>
        </div>
        {status && <div className="text-2xs text-ink-dim break-words">{status}</div>}

        {saved && (
          <Callout tone="info" title="Saved state for this connectome">
            {fmt.n(saved.connections)} weights, saved {new Date(saved.savedWall).toLocaleString()} after{' '}
            {saved.simTimeSec.toFixed(0)}s of simulated time (Σ|Δw| {saved.cumulativeWeightDelta.toFixed(1)}).
          </Callout>
        )}

        <div>
          <div className="label mb-1">Largest files</div>
          <div className="space-y-0.5">
            {summary.largest.length === 0 && <div className="text-2xs text-ink-faint">Nothing written yet.</div>}
            {summary.largest.map((f) => (
              <div key={f.file} className="flex items-center justify-between gap-2 text-3xs font-mono">
                <span className="truncate text-ink-dim">{f.file}</span>
                <span className="text-ink-faint shrink-0">{fmt.bytes(f.bytes)}</span>
              </div>
            ))}
            {summary.count > summary.largest.length && (
              <div className="text-3xs text-ink-faint">+ {summary.count - summary.largest.length} more file(s)</div>
            )}
          </div>
        </div>

        <Callout tone="model">
          Records are SIMULATED output. A region/channel pairing in the log is co-occurrence within
          one sample window, not a causal or anatomical claim.
        </Callout>
      </div>
    </Panel>
  );
}
