import React, { useEffect, useState } from 'react';
import { Panel, Callout, Stat, fmt, Slider, Toggle } from '../components/Primitives';
import { useApp } from '../../state/store';
import { simClient } from '../../state/simClient';
import { blobStore, storageEstimate, connectomeStore } from '../../core/connectome/store';
import { DATASET_SOURCES } from '../../core/connectome/sources';
import { AssistantSettings } from '../components/AssistantSettings';
import { SessionPanel } from '../components/SessionPanel';

export function SettingsPage() {
  const config = useApp((s) => s.config);
  const patch = useApp((s) => s.patchConfig);
  const online = useApp((s) => s.online);
  const library = useApp((s) => s.library);
  const refreshLibrary = useApp((s) => s.refreshLibrary);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [blobs, setBlobs] = useState<{ key: string; name: string; savedAt: number }[]>([]);

  const refresh = () => {
    void storageEstimate().then(setStorage);
    void blobStore.list().then(setBlobs);
    void refreshLibrary();
  };
  useEffect(refresh, [refreshLibrary]);

  return (
    <div className="h-full scroll-y p-2 grid grid-cols-1 xl:grid-cols-2 gap-2">
      <div className="space-y-2">
        <Panel title="Simulation">
          <div className="p-2.5 space-y-1">
            <Slider label="Master seed" min={1} max={9999} step={1} value={config.seed}
              hint="Rebuilds the engine deterministically"
              onChange={(v) => { patch({ seed: v }); simClient.rebuild({ seed: v }); }} />
            <Slider label="Integration step" min={0.25} max={4} step={0.25} value={config.dtMs}
              format={(v) => v + ' ms'} onChange={(v) => { patch({ dtMs: v }); simClient.rebuild({ dtMs: v }); }} />
            <Callout tone="model">
              A smaller step is more faithful to the differential equations and proportionally slower.
              Delays are expressed in steps, so changing the step changes the effective delay in
              milliseconds — a real, and deliberate, modelling consequence.
            </Callout>
          </div>
        </Panel>

        <SessionPanel />

        <Panel title="Connectivity status">
          <div className="p-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-px bg-line/40">
              <Stat label="Network" value={online ? 'ONLINE' : 'OFFLINE'} tone={online ? 'good' : 'warn'} />
              <Stat label="Local datasets" value={fmt.n(library.length)} tone={library.length ? 'good' : 'default'} />
            </div>
            <Callout tone={library.length ? 'info' : 'warn'}>
              {library.length
                ? 'Local biological dataset available. Once a connectome is imported it lives in IndexedDB and the sandbox runs fully offline.'
                : 'No dataset imported yet. Import one to enable offline use.'}
            </Callout>
          </div>
        </Panel>

        <Panel title="Storage management">
          <div className="p-2.5 space-y-2">
            {storage && (
              <>
                <div className="h-1.5 bg-bg-input rounded-sm overflow-hidden">
                  <div className="h-full bg-accent" style={{ width: `${Math.min(100, (storage.usage / Math.max(1, storage.quota)) * 100)}%` }} />
                </div>
                <div className="text-2xs font-mono text-ink-faint">
                  {fmt.bytes(storage.usage)} of {fmt.bytes(storage.quota)} browser quota
                </div>
              </>
            )}
            <div className="label mt-2">Imported connectomes</div>
            {library.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-2 text-2xs font-mono">
                <span className="truncate text-ink-dim">{m.name}</span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="text-ink-faint">{fmt.bytes(m.approxBytes)}</span>
                  <button className="btn btn-sm btn-danger" onClick={async () => { await connectomeStore.delete(m.id); refresh(); }}>DELETE</button>
                </span>
              </div>
            ))}
            <div className="label mt-2">Downloaded raw files</div>
            {blobs.length === 0 && <div className="text-2xs text-ink-faint">none</div>}
            {blobs.map((b) => (
              <div key={b.key} className="flex items-center justify-between gap-2 text-2xs font-mono">
                <span className="truncate text-ink-dim">{b.key}</span>
                <button className="btn btn-sm btn-danger" onClick={async () => { await blobStore.delete(b.key); refresh(); }}>DELETE</button>
              </div>
            ))}
            <button className="btn w-full justify-center mt-2" onClick={refresh}>REFRESH</button>
          </div>
        </Panel>
      </div>

      <div className="space-y-2">
        <AssistantSettings />

        <Panel title="Scientific integrity policy">
          <div className="p-2.5 space-y-2 text-2xs text-ink-dim leading-relaxed">
            <p>This application distinguishes four things and labels every object with which it is:</p>
            <ul className="list-disc pl-4 space-y-1">
              <li><span className="text-accent-good font-mono">MEASURED</span> — data recorded from an animal by the cited study.</li>
              <li><span className="text-accent font-mono">DERIVED</span> — computed from measured data here (subsetting, thresholding, aggregation).</li>
              <li><span className="text-accent-vio font-mono">MODEL</span> — a value chosen by a modeller: neuron parameters, delays, transmitter sign, plasticity constants.</li>
              <li><span className="text-accent-warm font-mono">SYNTHETIC</span> — procedurally generated; not biology.</li>
              <li><span className="text-ink-dim font-mono">SIMULATED</span> — output of this software.</li>
            </ul>
            <p>
              A connectome is a wiring diagram. It does not contain neuron dynamics, synaptic
              strengths in physiological units, neuromodulatory state, or a body. Everything this
              sandbox adds on top is an assumption, and the interface names those assumptions
              wherever they are made.
            </p>
            <p>
              The application therefore never claims to simulate a fly. It simulates a specific model,
              built on a specific structural dataset, and reports what that model did.
            </p>
          </div>
        </Panel>

        <Panel title="Data sources &amp; attribution">
          <div className="p-2.5 space-y-2">
            {DATASET_SOURCES.filter((s) => s.provenance.citation && s.id !== 'synthetic-demo').map((s) => (
              <div key={s.id} className="border border-line rounded-sm p-2 space-y-1">
                <div className="text-xs text-ink">{s.name}</div>
                <div className="text-3xs text-ink-faint">{s.provenance.license}</div>
                <div className="text-3xs text-ink-dim leading-relaxed">{s.provenance.citation}</div>
                {s.provenance.sourceUrl && (
                  <a className="text-3xs text-accent hover:underline break-all" href={s.provenance.sourceUrl} target="_blank" rel="noreferrer noopener">
                    {s.provenance.sourceUrl}
                  </a>
                )}
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Roadmap — not implemented">
          <div className="p-2.5">
            <Callout tone="warn" title="Interfaces exist; behaviour does not">
              The following are deliberately absent rather than faked: detailed synaptic kinetics,
              neuromodulator diffusion, development and neurogenesis, neuron death, structural
              pruning, multi-organism environments, 3D bodies and worlds, morphologically detailed
              (multi-compartment) neurons, and any mammalian dataset. The module boundaries
              (NeuronModel, SynapseModel, PlasticityModel, SensorySystem, MotorSystem, Body,
              Environment) are where each would attach.
            </Callout>
          </div>
        </Panel>

        <Panel title="Reset">
          <div className="p-2.5 space-y-2">
            <button
              className="btn btn-danger w-full justify-center"
              onClick={() => { localStorage.removeItem('bio.firstRunDone'); location.reload(); }}
            >
              SHOW FIRST-RUN SUBSTRATE CHOICE AGAIN
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
