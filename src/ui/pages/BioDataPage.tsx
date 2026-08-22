import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Panel, Callout, KindTag, ProvenanceBadge, Stat, fmt, Empty, Slider } from '../components/Primitives';
import { DATASET_SOURCES, type DatasetSource } from '../../core/connectome/sources';
import { Download, type DownloadProgress } from '../../core/connectome/download';
import { blobStore, storageEstimate, connectomeStore, type StoredConnectomeMeta } from '../../core/connectome/store';
import { useApp } from '../../state/store';
import { importFiles } from '../../core/connectome/importFiles';
import type { ImportRequest, ImportResponse } from '../../worker/import.worker';

export function BioDataPage() {
  const library = useApp((s) => s.library);
  const refreshLibrary = useApp((s) => s.refreshLibrary);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [inspect, setInspect] = useState<StoredConnectomeMeta | null>(null);

  useEffect(() => {
    void refreshLibrary();
    void storageEstimate().then(setStorage);
  }, [refreshLibrary]);

  return (
    <div className="h-full scroll-y p-2 space-y-2">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
        <div className="space-y-2">
          <Panel title="Connectome library — available datasets">
            <div className="p-2 space-y-2">
              {DATASET_SOURCES.map((s) => <SourceCard key={s.id} source={s} />)}
            </div>
          </Panel>
          <ManualImport />
        </div>

        <div className="space-y-2">
          <Panel
            title="My connectomes"
            right={
              <span className="text-3xs text-ink-faint">
                {storage ? `${fmt.bytes(storage.usage)} / ${fmt.bytes(storage.quota)} used` : ''}
              </span>
            }
          >
            <div className="p-2 space-y-2">
              {library.length === 0 && <div className="text-2xs text-ink-faint">Nothing imported yet.</div>}
              {library.map((m) => <LibraryCard key={m.id} meta={m} onInspect={() => setInspect(m)} />)}
            </div>
          </Panel>
          {inspect && <DatasetInspector meta={inspect} onClose={() => setInspect(null)} />}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ source */

function SourceCard({ source }: { source: DatasetSource }) {
  const [open, setOpen] = useState(false);
  const bootSynthetic = useApp((s) => s.bootSynthetic);
  const [scale, setScale] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<PreparedManifest | null | 'checking'>(null);
  const importCompiled = useApp((s) => s.importCompiled);
  const refreshLibrary = useApp((s) => s.refreshLibrary);
  const setView = useApp((s) => s.setView);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!source.preparedManifest) return;
    setPrepared('checking');
    fetch(source.preparedManifest)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setPrepared(j))
      .catch(() => setPrepared(null));
  }, [source.preparedManifest]);

  const importPrepared = async () => {
    if (!source.preparedManifest || !prepared || prepared === 'checking') return;
    setError(null);
    setBusy('starting import worker');
    const base = source.preparedManifest.replace(/manifest\.json$/, '');
    const worker = new Worker(new URL('../../worker/import.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = async (ev: MessageEvent<ImportResponse>) => {
      const m = ev.data;
      if (m.type === 'progress') {
        setBusy(`${m.phase}: ${m.detail}`);
      } else if (m.type === 'error') {
        setBusy(null);
        setError(m.message);
        worker.terminate();
      } else {
        try {
          setBusy('storing locally');
          const meta = await importCompiled({
            compiled: m.compiled,
            stats: m.stats,
            validation: m.validation,
            modelAssumptions: m.modelAssumptions,
            sourceId: source.id,
          });
          setNote(
            `Imported ${fmt.n(m.stats.neurons)} neurons and ${fmt.n(m.stats.connections)} connections. ` +
            'Open it from MY CONNECTOMES, or use INSPECT to load a subnetwork.',
          );
          setBusy(null);
          await refreshLibrary();
          void meta;
        } catch (e) {
          setBusy(null);
          setError(e instanceof Error ? e.message : String(e));
        }
        worker.terminate();
      }
    };
    const req: ImportRequest = {
      type: 'import',
      datasetId: `${source.id}:min${prepared.filters.minSynapseCount}`,
      name: `${source.name} v${source.provenance.version ?? ''}`.trim(),
      provenance: {
        ...source.provenance,
        ...(prepared.provenance as object),
        importedAt: Date.now(),
        sourceFiles: (prepared.sourceFiles ?? []).map((f) => `${f.name} (sha256 ${f.sha256.slice(0, 16)}…)`),
      },
      neuronsUrl: base + prepared.files.neurons.path,
      connectionsUrl: base + prepared.files.connections.path,
      minSynapseCount: prepared.filters.minSynapseCount,
      regionFilter: prepared.filters.superClass,
      extraAssumptions: [
        ...(prepared.modelAssumptions ?? []),
        `Prepared locally by scripts/prepare_flywire.py with a minimum synapse count of ${prepared.filters.minSynapseCount}` +
          (prepared.filters.superClass ? ` and super_class = ${prepared.filters.superClass}` : '') +
          '. Connections below that threshold are absent from this copy (DERIVED subset).',
      ],
    };
    worker.postMessage(req);
  };

  return (
    <div className="border border-line rounded-sm bg-bg-raised/40">
      <div className="flex items-start justify-between gap-3 p-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-ink">{source.name}</span>
            <KindTag kind={source.provenance.kind} />
            {source.status === 'in-progress' && <span className="tag border-ink-faint/40 text-ink-faint">manual route only</span>}
            {source.corsVerified && <span className="tag border-accent-good/40 text-accent-good">browser-downloadable</span>}
          </div>
          <div className="text-2xs text-ink-dim mt-0.5">{source.subtitle}</div>
          <div className="flex gap-3 mt-1.5 text-2xs font-mono text-ink-faint flex-wrap">
            {source.provenance.species && <span>{source.provenance.species}</span>}
            {source.provenance.sex && <span>{source.provenance.sex}</span>}
            {source.provenance.version && <span>v{source.provenance.version}</span>}
            {source.neuronCount !== undefined && <span className="text-ink-dim">{fmt.n(source.neuronCount)} neurons</span>}
            {source.connectionCount !== undefined && <span className="text-ink-dim">~{fmt.n(source.connectionCount)} connections</span>}
            {source.provenance.license && <span>{source.provenance.license}</span>}
          </div>
        </div>
        <button className="btn btn-sm shrink-0" onClick={() => setOpen(!open)}>{open ? 'HIDE' : 'DETAILS'}</button>
      </div>

      {source.id === 'synthetic-demo' && (
        <div className="px-2.5 pb-2.5 space-y-2 border-t border-line pt-2">
          <Slider label="Network scale" min={0.25} max={6} step={0.25} value={scale}
            format={(v) => `${v}x (~${fmt.n(Math.round(872 * v))} neurons)`} onChange={setScale} />
          <button
            className="btn btn-primary w-full justify-center"
            disabled={!!busy}
            onClick={async () => { setBusy('Generating'); await bootSynthetic(scale); setBusy(null); setView('lab'); }}
          >
            {busy ?? 'GENERATE & ACTIVATE'}
          </button>
          <Callout tone="warn">
            Synthetic data. Layer names borrow insect anatomy vocabulary for readability; nothing here
            was measured from an animal and no result obtained from it is a claim about Drosophila.
          </Callout>
        </div>
      )}

      {source.id !== 'synthetic-demo' && (
        <div className="px-2.5 pb-2.5 space-y-2 border-t border-line pt-2">
          {prepared && prepared !== 'checking' && (
            <div className="border border-accent-good/40 bg-accent-good/5 rounded-sm p-2 space-y-1.5">
              <div className="text-2xs text-accent-good">
                Locally prepared copy detected ({fmt.n(prepared.counts.neurons)} neurons,{' '}
                {fmt.n(prepared.counts.connections)} connections, min synapse count{' '}
                {prepared.filters.minSynapseCount}).
              </div>
              <button className="btn btn-primary w-full justify-center" disabled={!!busy} onClick={importPrepared}>
                {busy ?? 'IMPORT INTO SANDBOX'}
              </button>
            </div>
          )}
          {source.files.filter((f) => f.url).map((f) => (
            <FileRow key={f.key} sourceId={source.id} file={f} />
          ))}
          {source.access === 'manual-download' && (
            <Callout tone="warn" title="Manual route">
              {source.termsSummary}{' '}
              <a className="text-accent hover:underline" href={source.landingUrl} target="_blank" rel="noreferrer noopener">
                Open official site
              </a>
              . Then import the files with the manual importer below.
            </Callout>
          )}
          {note && <div className="text-2xs text-accent-good">{note}</div>}
          {error && <Callout tone="warn" title="Import failed">{error}</Callout>}
        </div>
      )}

      {open && (
        <div className="border-t border-line p-2.5 space-y-2">
          <ProvenanceBadge p={source.provenance} />
          <Callout tone="info" title="Counts">{source.countsNote}</Callout>
          <Callout tone="warn" title="Terms &amp; attribution">{source.termsSummary}</Callout>
          {source.files.map((f) => (
            <div key={f.key} className="text-2xs text-ink-faint">
              <span className="text-ink-dim">{f.label}</span>
              {f.approxBytes ? ` · ${fmt.bytes(f.approxBytes)}` : ''} · {f.format}
              {!f.parseable && <span className="text-accent-warm"> · not parseable in-browser</span>}
              {f.note && <div className="pl-2 border-l border-line mt-0.5">{f.note}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FileRow({ sourceId, file }: { sourceId: string; file: DatasetSource['files'][number] }) {
  const key = `${sourceId}:${file.key}`;
  const dlRef = useRef<Download | null>(null);
  const [p, setP] = useState<DownloadProgress | null>(null);
  const [cached, setCached] = useState<boolean>(false);

  useEffect(() => { void blobStore.get(key).then((b) => setCached(!!b)); }, [key]);

  const start = () => {
    if (!file.url) return;
    if (!dlRef.current) {
      dlRef.current = new Download(key, file.url);
      dlRef.current.on(setP);
    }
    void dlRef.current.start();
  };

  const pct = p?.total ? (p.received / p.total) * 100 : null;

  return (
    <div className="border border-line rounded-sm p-2 space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-2xs text-ink-dim truncate">{file.label}</div>
          <div className="text-3xs font-mono text-ink-faint">
            {file.format} · {file.approxBytes ? fmt.bytes(file.approxBytes) : 'size unknown'}
            {cached && <span className="text-accent-good"> · stored locally</span>}
          </div>
        </div>
        <div className="flex gap-1 shrink-0">
          {(!p || p.state === 'idle' || p.state === 'paused' || p.state === 'error' || p.state === 'cancelled') && (
            <button className="btn btn-sm" onClick={start}>
              {p && p.received > 0 ? 'RESUME' : 'DOWNLOAD'}
            </button>
          )}
          {p?.state === 'downloading' && (
            <>
              <button className="btn btn-sm" onClick={() => dlRef.current?.pause()}>PAUSE</button>
              <button className="btn btn-sm btn-danger" onClick={() => dlRef.current?.cancel()}>CANCEL</button>
            </>
          )}
          {file.url && (
            <a className="btn btn-sm" href={file.url} target="_blank" rel="noreferrer noopener">OPEN SOURCE</a>
          )}
        </div>
      </div>
      {p && p.state !== 'idle' && (
        <>
          <div className="h-1 bg-bg-input rounded-sm overflow-hidden">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${pct ?? 4}%` }} />
          </div>
          <div className="flex justify-between text-3xs font-mono text-ink-faint">
            <span>{p.state}{p.resumable ? ' · resumable' : ''}</span>
            <span>
              {fmt.bytes(p.received)}{p.total ? ` / ${fmt.bytes(p.total)}` : ''}
              {p.bytesPerSec > 0 && ` · ${fmt.bytes(p.bytesPerSec)}/s`}
            </span>
          </div>
          {p.sha256 && <div className="text-3xs font-mono text-accent-good break-all">sha256 {p.sha256.slice(0, 32)}…</div>}
          {p.error && <Callout tone="warn" title="Download problem">{p.error}</Callout>}
          {p.state === 'done' && !file.parseable && (
            <Callout tone="warn" title="Downloaded, but not importable in the browser">
              {file.note ?? 'This format cannot be parsed in a browser tab.'}
            </Callout>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- prepared io */

interface PreparedManifest {
  datasetId: string;
  name: string;
  provenance: Record<string, unknown>;
  counts: { neurons: number; connections: number; rawConnectionRows?: number };
  filters: { minSynapseCount: number; superClass: string | null };
  files: { neurons: { path: string }; connections: { path: string } };
  modelAssumptions?: string[];
  sourceFiles?: { name: string; sha256: string; bytes: number; origin: string }[];
  preparedAt?: string;
}

/* ------------------------------------------------------------------ manual */

function ManualImport() {
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [sourceId, setSourceId] = useState('flywire-banc');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StoredConnectomeMeta | null>(null);
  const importConnectome = useApp((s) => s.importConnectome);
  const activateStored = useApp((s) => s.activateStored);
  const setView = useApp((s) => s.setView);

  const run = async () => {
    setError(null);
    setResult(null);
    try {
      const c = await importFiles({
        sourceId,
        datasetName: name || files[0]?.name || 'Imported connectome',
        version,
        files,
        onProgress: (m) => setStatus(m),
      });
      setStatus('Compiling');
      const meta = await importConnectome(c, sourceId, { maxNeurons: 60000 });
      setResult(meta);
      setStatus(null);
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Panel title="Import connectome files">
      <div className="p-2.5 space-y-2">
        <Callout tone="info">
          Accepts CSV / TSV / JSON (optionally .gz). A neuron table and a connection table may be
          supplied as separate files or one JSON bundle. Recognised identifier columns include
          <span className="font-mono"> id, root_id, bodyId</span> and
          <span className="font-mono"> source/target, pre/post, pre_pt_root_id/post_pt_root_id</span>.
          Unmapped columns are preserved in each object&apos;s metadata rather than discarded.
        </Callout>
        <input
          type="file" multiple accept=".csv,.tsv,.json,.gz"
          className="input h-auto py-1.5 file:mr-2 file:bg-bg-raised file:border-0 file:text-ink-dim file:text-2xs file:rounded-sm file:px-2 file:py-1"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
        {files.length > 0 && (
          <div className="text-3xs font-mono text-ink-faint space-y-0.5">
            {files.map((f) => <div key={f.name}>{f.name} — {fmt.bytes(f.size)}</div>)}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <label className="block">
            <span className="label block mb-1">Dataset name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. FlyWire BANC" />
          </label>
          <label className="block">
            <span className="label block mb-1">Version</span>
            <input className="input" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="as released" />
          </label>
          <label className="block">
            <span className="label block mb-1">Provenance template</span>
            <select className="select" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {DATASET_SOURCES.filter((s) => s.id !== 'synthetic-demo').map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn btn-primary w-full justify-center" disabled={!files.length || !!status} onClick={run}>
          {status ?? 'VALIDATE & IMPORT'}
        </button>
        {error && <Callout tone="warn" title="Import failed">{error}</Callout>}
        {result && (
          <div className="border border-accent-good/40 bg-accent-good/5 rounded-sm p-2 space-y-1.5">
            <div className="text-2xs text-accent-good">
              Imported {fmt.n(result.stats.neurons)} neurons, {fmt.n(result.stats.connections)} connections.
              Validation: {result.validation.ok ? 'passed' : 'errors present'}.
            </div>
            <button className="btn btn-sm" onClick={async () => { await activateStored(result.id); setView('lab'); }}>
              ACTIVATE IN SANDBOX
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ----------------------------------------------------------------- library */

function LibraryCard({ meta, onInspect }: { meta: StoredConnectomeMeta; onInspect: () => void }) {
  const activateStored = useApp((s) => s.activateStored);
  const deleteStored = useApp((s) => s.deleteStored);
  const active = useApp((s) => s.activeMeta?.id === meta.id);
  const setView = useApp((s) => s.setView);
  const [busy, setBusy] = useState(false);

  return (
    <div className={`border rounded-sm p-2.5 space-y-2 ${active ? 'border-accent/60 bg-accent/5' : 'border-line'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <KindTag kind={meta.provenance.kind} />
            <span className="text-xs text-ink truncate">{meta.name}</span>
            {active && <span className="tag border-accent/50 text-accent">active</span>}
          </div>
          <div className="text-3xs font-mono text-ink-faint mt-1">
            {fmt.n(meta.stats.neurons)} neurons · {fmt.n(meta.stats.connections)} connections ·{' '}
            {fmt.bytes(meta.approxBytes)} · imported {fmt.date(meta.importedAt)}
          </div>
          <div className="text-3xs font-mono mt-0.5">
            {meta.validation.ok
              ? <span className="text-accent-good">validation passed</span>
              : <span className="text-accent-bad">validation errors</span>}
            {meta.validation.issues.length > 0 && (
              <span className="text-ink-faint"> · {meta.validation.issues.length} notes</span>
            )}
          </div>
        </div>
      </div>
      <div className="flex gap-1.5 flex-wrap">
        <button
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try { await activateStored(meta.id); setView('lab'); } finally { setBusy(false); }
          }}
        >
          {busy ? 'LOADING…' : 'OPEN'}
        </button>
        <button className="btn btn-sm" onClick={onInspect}>INSPECT</button>
        <button className="btn btn-sm btn-danger" onClick={() => void deleteStored(meta.id)}>DELETE LOCAL COPY</button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- inspector */

function DatasetInspector({ meta, onClose }: { meta: StoredConnectomeMeta; onClose: () => void }) {
  const activateStored = useApp((s) => s.activateStored);
  const setView = useApp((s) => s.setView);
  const [regions, setRegions] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [maxNeurons, setMaxNeurons] = useState(8000);
  const [busy, setBusy] = useState(false);

  const regionList = useMemo(
    () => Object.entries(meta.stats.regions).sort((a, b) => b[1] - a[1]),
    [meta],
  );
  const typeList = useMemo(
    () => Object.entries(meta.stats.neuronTypes).sort((a, b) => b[1] - a[1]).slice(0, 400),
    [meta],
  );
  const ntList = useMemo(
    () => Object.entries(meta.stats.neurotransmitters).sort((a, b) => b[1] - a[1]),
    [meta],
  );

  const selectedCount = useMemo(() => {
    if (!regions.length && !types.length) return meta.stats.neurons;
    let c = 0;
    if (regions.length) for (const r of regions) c += meta.stats.regions[r] ?? 0;
    if (types.length) {
      const t = types.reduce((s, k) => s + (meta.stats.neuronTypes[k] ?? 0), 0);
      c = regions.length ? Math.min(c, t) : t;
    }
    return c;
  }, [regions, types, meta]);

  return (
    <Panel
      title={`Dataset inspector — ${meta.name}`}
      right={<button className="btn btn-sm" onClick={onClose}>CLOSE</button>}
    >
      <div className="p-2.5 space-y-3 max-h-[70vh] scroll-y">
        <ProvenanceBadge p={meta.provenance} />

        <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-line/40">
          <Stat label="Total neurons" value={fmt.n(meta.stats.neurons)} />
          <Stat label="Total connections" value={fmt.n(meta.stats.connections)} />
          <Stat label="Cell types" value={fmt.n(Object.keys(meta.stats.neuronTypes).length)} />
          <Stat label="Regions" value={fmt.n(Object.keys(meta.stats.regions).length)} />
          <Stat label="Synapses (measured)" value={meta.stats.synapseCountTotal !== undefined ? fmt.n(meta.stats.synapseCountTotal) : 'not supplied'} />
          <Stat label="Model weight range" value={`${meta.stats.weight.min.toFixed(2)} – ${meta.stats.weight.max.toFixed(2)}`} />
          <Stat label="Morphology" value={meta.stats.hasMorphology ? 'available' : 'not in this copy'} />
          <Stat label="Annotations" value={meta.stats.hasAnnotations ? 'preserved' : 'none'} />
        </div>

        {meta.modelAssumptions.length > 0 && (
          <Callout tone="model" title="Model assumptions introduced at import">
            <ul className="list-disc pl-4 space-y-0.5">
              {meta.modelAssumptions.map((a, i) => <li key={i}>{a}</li>)}
            </ul>
          </Callout>
        )}

        {meta.validation.issues.length > 0 && (
          <div className="space-y-1">
            <div className="label">Validation report ({fmt.n(meta.validation.checked)} objects checked)</div>
            {meta.validation.issues.map((i, k) => (
              <div key={k} className="text-2xs font-mono flex gap-2">
                <span className={
                  i.level === 'error' ? 'text-accent-bad' : i.level === 'warning' ? 'text-accent-warm' : 'text-ink-faint'
                }>{i.level}</span>
                <span className="text-ink-dim">{i.message}{i.count ? ` (${fmt.n(i.count)})` : ''}</span>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <FacetList title="Region" items={regionList} selected={regions} onToggle={(k) =>
            setRegions((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))} />
          <FacetList title="Cell type" items={typeList} selected={types} onToggle={(k) =>
            setTypes((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))} />
          <FacetList title="Neurotransmitter (predicted)" items={ntList} selected={[]} onToggle={() => {}} readOnly />
        </div>

        <div className="space-y-2 border-t border-line pt-2">
          <Slider
            label="Neuron budget for the simulation"
            min={500} max={60000} step={500} value={maxNeurons}
            format={(v) => fmt.n(v)}
            hint="A deterministic subset is taken when the selection exceeds this budget"
            onChange={setMaxNeurons}
          />
          <div className="text-2xs text-ink-dim">
            Selection: {fmt.n(selectedCount)} neurons before the budget is applied
            {selectedCount > maxNeurons && <span className="text-accent-warm"> — will be subsampled to {fmt.n(maxNeurons)}</span>}
          </div>
          <button
            className="btn btn-primary w-full justify-center"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await activateStored(meta.id, {
                  regions: regions.length ? regions : undefined,
                  types: types.length ? types : undefined,
                  maxNeurons,
                });
                setView('lab');
              } finally { setBusy(false); }
            }}
          >
            {busy ? 'LOADING…' : 'LOAD SELECTED SUBNETWORK'}
          </button>
          <Callout tone="warn">
            A subnetwork is DERIVED data: connections to neurons outside the selection are removed,
            which changes the dynamics. Results from a subnetwork are not results about the whole brain.
          </Callout>
        </div>
      </div>
    </Panel>
  );
}

function FacetList({
  title, items, selected, onToggle, readOnly,
}: {
  title: string; items: [string, number][]; selected: string[];
  onToggle: (k: string) => void; readOnly?: boolean;
}) {
  const [q, setQ] = useState('');
  const filtered = q ? items.filter(([k]) => k.toLowerCase().includes(q.toLowerCase())) : items;
  return (
    <div className="border border-line rounded-sm flex flex-col min-h-0">
      <div className="px-2 py-1 border-b border-line flex items-center justify-between">
        <span className="label">{title}</span>
        <span className="text-3xs text-ink-faint">{items.length}</span>
      </div>
      <input className="input rounded-none border-0 border-b border-line h-6" placeholder="filter…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="scroll-y max-h-48">
        {filtered.map(([k, n]) => (
          <button
            key={k}
            disabled={readOnly}
            className={`w-full text-left px-2 py-0.5 text-2xs font-mono flex justify-between gap-2 hover:bg-bg-raised ${
              selected.includes(k) ? 'text-accent bg-accent/10' : 'text-ink-dim'
            } disabled:hover:bg-transparent disabled:cursor-default`}
            onClick={() => onToggle(k)}
          >
            <span className="truncate">{k || '(blank)'}</span>
            <span className="text-ink-faint shrink-0">{fmt.n(n)}</span>
          </button>
        ))}
        {filtered.length === 0 && <div className="px-2 py-2 text-3xs text-ink-faint">no matches</div>}
      </div>
    </div>
  );
}
