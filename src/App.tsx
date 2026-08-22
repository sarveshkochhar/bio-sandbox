import React, { useEffect, useState } from 'react';
import { useApp, type ViewId } from './state/store';
import { LabPage } from './ui/pages/LabPage';
import { BrainPage } from './ui/pages/BrainPage';
import { OrganismPage } from './ui/pages/OrganismPage';
import { WorldPage } from './ui/pages/WorldPage';
import { BioDataPage } from './ui/pages/BioDataPage';
import { ExperimentsPage } from './ui/pages/ExperimentsPage';
import { DataPage } from './ui/pages/DataPage';
import { SettingsPage } from './ui/pages/SettingsPage';
import { ConnectionStatus } from './ui/components/Telemetry';
import { Callout, KindTag, fmt } from './ui/components/Primitives';
import { DATASET_SOURCES } from './core/connectome/sources';

let bootedOnce = false;

const NAV: { id: ViewId; label: string }[] = [
  { id: 'lab', label: 'Lab' },
  { id: 'organism', label: 'Organism' },
  { id: 'brain', label: 'Brain' },
  { id: 'world', label: 'Worlds' },
  { id: 'biodata', label: 'Data library' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'data', label: 'Recordings' },
  { id: 'settings', label: 'Settings' },
];

// Shown as top-level tabs in simple mode; the rest fold under "MORE".
const SIMPLE_NAV_IDS: ViewId[] = ['lab', 'biodata', 'settings'];

export default function App() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const booting = useApp((s) => s.booting);
  const bootError = useApp((s) => s.bootError);
  const firstRunDone = useApp((s) => s.firstRunDone);
  const activeMeta = useApp((s) => s.activeMeta);
  const stats = useApp((s) => s.activeStats);
  const setOnline = useApp((s) => s.setOnline);
  const refreshLibrary = useApp((s) => s.refreshLibrary);
  const bootSynthetic = useApp((s) => s.bootSynthetic);
  const simpleMode = useApp((s) => s.simpleMode);
  const setSimpleMode = useApp((s) => s.setSimpleMode);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const [showFirstRun, setShowFirstRun] = useState(!firstRunDone);
  const [moreOpen, setMoreOpen] = useState(false);

  const visibleNav = simpleMode ? NAV.filter((n) => SIMPLE_NAV_IDS.includes(n.id)) : NAV;
  const moreNav = NAV.filter((n) => !SIMPLE_NAV_IDS.includes(n.id));
  const moreActive = simpleMode && moreNav.some((n) => n.id === view);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    void refreshLibrary();
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [setOnline, refreshLibrary]);

  // Always boot the synthetic demo so the app is usable immediately; the
  // first-run dialog sits on top and offers the real datasets. Guarded so
  // StrictMode's double effect invocation does not start two sessions.
  useEffect(() => {
    if (bootedOnce) return;
    bootedOnce = true;
    void bootSynthetic();
  }, [bootSynthetic]);

  return (
    <div className="h-full flex flex-col bg-bg">
      <header className="h-11 border-b border-line flex items-center gap-4 px-3 shrink-0">
        <div className="flex items-baseline gap-2 shrink-0">
          <span className="text-sm font-semibold text-accent">BIO</span>
          <span className="text-2xs text-ink-faint hidden md:inline">Biological Intelligence Sandbox</span>
        </div>
        <nav className="flex items-center gap-px overflow-x-auto relative">
          {visibleNav.map((n) => (
            <button
              key={n.id}
              onClick={() => setView(n.id)}
              className={`px-2.5 h-7 text-xs rounded-md transition-colors whitespace-nowrap ${
                view === n.id ? 'bg-accent/10 text-accent' : 'text-ink-dim hover:text-ink'
              }`}
            >
              {n.label}
            </button>
          ))}
          {simpleMode && (
            <div className="relative">
              <button
                onClick={() => setMoreOpen((v) => !v)}
                className={`px-2.5 h-7 text-xs rounded-md transition-colors whitespace-nowrap ${
                  moreActive ? 'bg-accent/10 text-accent' : 'text-ink-dim hover:text-ink'
                }`}
              >
                More
              </button>
              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMoreOpen(false)} />
                  <div className="absolute left-0 top-8 z-50 panel py-1 min-w-[140px]">
                    {moreNav.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => { setView(n.id); setMoreOpen(false); }}
                        className={`block w-full text-left px-3 py-1.5 text-xs whitespace-nowrap ${
                          view === n.id ? 'text-accent bg-accent/10' : 'text-ink-dim hover:text-ink'
                        }`}
                      >
                        {n.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          <button
            className="btn btn-sm"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? '☀' : '☾'}
          </button>
          <button
            className="btn btn-sm"
            title={simpleMode ? 'Showing a reduced set of controls. Click to show everything.' : 'Showing everything. Click to reduce to essentials.'}
            onClick={() => setSimpleMode(!simpleMode)}
          >
            {simpleMode ? 'Simple' : 'Advanced'}
          </button>
          {activeMeta && (
            <span className="hidden lg:flex items-center gap-1.5 text-2xs">
              <KindTag kind={activeMeta.provenance.kind} />
              <span className="text-ink-dim max-w-[280px] truncate">{activeMeta.provenance.label}</span>
              {stats && <span className="text-ink-faint font-mono">{fmt.n(stats.n)}n / {fmt.n(stats.m)}e</span>}
            </span>
          )}
          <ConnectionStatus />
        </div>
      </header>

      <main className="flex-1 min-h-0">
        {bootError && (
          <div className="p-4">
            <Callout tone="warn" title="Startup failed">{bootError}</Callout>
          </div>
        )}
        {view === 'lab' && <LabPage />}
        {view === 'organism' && <OrganismPage />}
        {view === 'brain' && <BrainPage />}
        {view === 'world' && <WorldPage />}
        {view === 'biodata' && <BioDataPage />}
        {view === 'experiments' && <ExperimentsPage />}
        {view === 'data' && <DataPage />}
        {view === 'settings' && <SettingsPage />}
      </main>

      {showFirstRun && (
        <FirstRun
          booting={booting}
          onClose={() => { useApp.getState().completeFirstRun(); setShowFirstRun(false); }}
        />
      )}
    </div>
  );
}

function FirstRun({ booting, onClose }: { booting: boolean; onClose: () => void }) {
  const setView = useApp((s) => s.setView);
  const fly = DATASET_SOURCES.find((s) => s.id === 'flywire-fafb-783')!;
  const banc = DATASET_SOURCES.find((s) => s.id === 'flywire-banc')!;

  return (
    <div className="fixed inset-0 z-50 bg-bg/90 backdrop-blur-sm grid place-items-center p-4">
      <div className="panel w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="panel-head h-9">
          <span>Choose your biological substrate</span>
          <button className="btn btn-sm" onClick={onClose}>Skip</button>
        </div>
        <div className="p-4 space-y-3 scroll-y">
          <p className="text-2xs text-ink-dim leading-relaxed">
            BIO instantiates a structural connectome as a spiking network, gives it a body and a
            world, and lets you switch on plasticity to see what behaviour follows. It does not
            simulate a fly: it simulates the model you configure, on the data you choose, and it
            labels which is which throughout.
          </p>

          <Option
            title="Synthetic demo"
            tag="SYNTHETIC"
            tone="warn"
            body="A procedurally generated ~870-neuron network with declared sensory and motor sites. Runs instantly, deterministic under a seed, and is the right place to learn the controls. Not biological data."
            action={booting ? 'PREPARING…' : 'START HERE'}
            disabled={booting}
            onClick={onClose}
          />

          <Option
            title="FlyWire FAFB — adult female Drosophila whole brain"
            tag="MEASURED"
            tone="good"
            body={
              `${fmt.n(fly.neuronCount ?? 0)} proofread neurons, v783, CC BY 4.0. Neuron annotations download ` +
              'directly in the browser from the authors’ repository; the ~850 MB connectivity table is an ' +
              'Arrow file on Zenodo and is converted to a compact CSV by the bundled prepare script before ' +
              'import. Nothing is bundled with this application.'
            }
            action="OPEN CONNECTOME LIBRARY"
            onClick={() => { setView('biodata'); onClose(); }}
          />

          <Option
            title="FlyWire BANC — brain and nerve cord"
            tag="MEASURED"
            tone="default"
            body={banc.countsNote + ' Obtain the files from the official channel, then import them manually.'}
            action="OPEN IMPORTER"
            onClick={() => { setView('biodata'); onClose(); }}
          />

          <Callout tone="info" title="Attribution">
            Real datasets carry their licence and citation into every view and every export. If you
            publish anything derived from them, cite the original studies as listed under SETTINGS.
          </Callout>
        </div>
      </div>
    </div>
  );
}

function Option({
  title, tag, body, action, onClick, disabled, tone,
}: {
  title: string; tag: 'SYNTHETIC' | 'MEASURED'; body: string; action: string;
  onClick: () => void; disabled?: boolean; tone: 'good' | 'warn' | 'default';
}) {
  return (
    <div className="border border-line rounded-sm p-3 flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 mb-1">
          <KindTag kind={tag} />
          <span className="text-xs text-ink">{title}</span>
        </div>
        <p className="text-2xs text-ink-dim leading-relaxed">{body}</p>
      </div>
      <button
        className={`btn shrink-0 ${tone === 'good' ? 'btn-primary' : ''}`}
        onClick={onClick}
        disabled={disabled}
      >
        {action}
      </button>
    </div>
  );
}
