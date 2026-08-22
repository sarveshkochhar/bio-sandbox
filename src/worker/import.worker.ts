/// <reference lib="webworker" />
import type { CompiledConnectome, ConnectomeStats, Provenance, ValidationReport, ValidationIssue } from '../core/types';
import { ntSign } from '../core/connectome/normalize';

/**
 * Streaming connectome import.
 *
 * A whole-brain table is millions of rows. Nothing here ever materialises a row
 * object or a JS array of records: the CSV is consumed as a stream of lines and
 * written straight into growable typed arrays, then converted to CSR. This is
 * what keeps a 139k-neuron / 2.7M-connection dataset inside a browser tab.
 */

export interface ImportRequest {
  type: 'import';
  datasetId: string;
  name: string;
  provenance: Provenance;
  neuronsUrl: string;
  connectionsUrl: string;
  minSynapseCount: number;
  regionFilter: string | null;
  extraAssumptions: string[];
}

export type ImportResponse =
  | { type: 'progress'; phase: string; detail: string; frac: number }
  | {
      type: 'done';
      compiled: CompiledConnectome;
      stats: ConnectomeStats;
      validation: ValidationReport;
      modelAssumptions: string[];
    }
  | { type: 'error'; message: string };

const post = (m: ImportResponse, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(m, transfer ?? []);

/** Growable typed-array buffer. */
class Grow<T extends Int32Array | Float32Array | Uint32Array> {
  arr: T;
  len = 0;
  constructor(private make: (n: number) => T, initial = 1 << 16) {
    this.arr = make(initial);
  }
  push(v: number) {
    if (this.len === this.arr.length) {
      const next = this.make(this.arr.length * 2);
      next.set(this.arr);
      this.arr = next;
    }
    this.arr[this.len++] = v;
  }
}

async function* lines(url: string, onBytes: (n: number) => void): AsyncGenerator<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  // A .gz URL is not necessarily still compressed by the time it reaches us:
  // dev servers and CDNs often send Content-Encoding: gzip, in which case the
  // browser has already decoded it. Sniff the gzip magic bytes instead of
  // trusting the file extension, otherwise we would decompress twice.
  let stream: ReadableStream<Uint8Array> = res.body!;
  const reader0 = stream.getReader();
  const first = await reader0.read();
  const head = first.value ?? new Uint8Array(0);
  const isGzip = head.length > 1 && head[0] === 0x1f && head[1] === 0x8b;
  let source = new ReadableStream<Uint8Array>({
    start(controller) {
      if (head.length) controller.enqueue(head);
      if (first.done) { controller.close(); return; }
      const pump = (): Promise<void> =>
        reader0.read().then(({ done, value }) => {
          if (done) { controller.close(); return; }
          controller.enqueue(value!);
          return pump();
        });
      void pump();
    },
  });
  if (isGzip) {
    if (!('DecompressionStream' in globalThis)) {
      throw new Error('This file is gzip-compressed and this browser has no DecompressionStream.');
    }
    source = source.pipeThrough(new (globalThis as any).DecompressionStream('gzip'));
  }
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let carry = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onBytes(value!.byteLength);
    carry += decoder.decode(value!, { stream: true });
    let nl = carry.indexOf('\n');
    while (nl >= 0) {
      const line = carry.slice(0, nl);
      carry = carry.slice(nl + 1);
      if (line) yield line.endsWith('\r') ? line.slice(0, -1) : line;
      nl = carry.indexOf('\n');
    }
  }
  if (carry.trim()) yield carry.trim();
}

/**
 * RFC4180-aware splitter. The fast path is a plain scan; a line containing a
 * quote falls back to the careful parser. Cell-type and annotation columns do
 * contain commas, so a naive split silently shifts every later column.
 */
function splitSimple(line: string, out: string[]): number {
  if (line.indexOf('"') < 0) {
    let n = 0;
    let start = 0;
    for (let i = 0; i <= line.length; i++) {
      if (i === line.length || line.charCodeAt(i) === 44) {
        out[n++] = line.slice(start, i);
        start = i + 1;
      }
    }
    return n;
  }
  let n = 0;
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out[n++] = cur; cur = ''; }
    else cur += ch;
  }
  out[n++] = cur;
  return n;
}

/** model weight from a measured synapse count — see normalize.ts */
const weightOf = (count: number) => Math.log1p(count) / Math.log(11);

async function runImport(req: ImportRequest) {
  const t0 = performance.now();
  const issues: ValidationIssue[] = [];

  // ---------------------------------------------------------------- neurons
  post({ type: 'progress', phase: 'neurons', detail: 'downloading neuron table', frac: 0 });
  const ids: string[] = [];
  const index = new Map<string, number>();
  const typeNames: string[] = [];
  const regionNames: string[] = [];
  const typeIdx = new Map<string, number>();
  const regionIdx = new Map<string, number>();
  const typeOfG = new Grow<Uint32Array>((n) => new Uint32Array(n));
  const regionOfG = new Grow<Uint32Array>((n) => new Uint32Array(n));
  const xg = new Grow<Float32Array>((n) => new Float32Array(n));
  const yg = new Grow<Float32Array>((n) => new Float32Array(n));
  const zg = new Grow<Float32Array>((n) => new Float32Array(n));
  const ntOf: string[] = [];
  const neuronTypes: Record<string, number> = {};
  const regions: Record<string, number> = {};

  let header: string[] | null = null;
  let col: Record<string, number> = {};
  const cells: string[] = [];
  let bytes = 0;
  let noPos = 0;

  for await (const line of lines(req.neuronsUrl, (n) => { bytes += n; })) {
    const n = splitSimple(line, cells);
    if (!header) {
      header = cells.slice(0, n);
      col = {};
      header.forEach((h, i) => { col[h.trim()] = i; });
      continue;
    }
    const id = cells[col.id ?? 0];
    if (!id) continue;
    const region = cells[col.region ?? -1] || 'unassigned';
    if (req.regionFilter && region !== req.regionFilter) continue;
    if (index.has(id)) continue;
    const type = cells[col.type ?? -1] || 'unannotated';

    index.set(id, ids.length);
    ids.push(id);
    if (!typeIdx.has(type)) { typeIdx.set(type, typeNames.length); typeNames.push(type); }
    if (!regionIdx.has(region)) { regionIdx.set(region, regionNames.length); regionNames.push(region); }
    typeOfG.push(typeIdx.get(type)!);
    regionOfG.push(regionIdx.get(region)!);
    const x = Number(cells[col.x ?? -1]);
    const y = Number(cells[col.y ?? -1]);
    const z = Number(cells[col.z ?? -1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) noPos++;
    xg.push(Number.isFinite(x) ? x : NaN);
    yg.push(Number.isFinite(y) ? y : NaN);
    zg.push(Number.isFinite(z) ? z : 0);
    ntOf.push(cells[col.nt_type ?? -1] || '');
    if (ids.length % 20000 === 0) {
      post({ type: 'progress', phase: 'neurons', detail: `${ids.length.toLocaleString()} neurons`, frac: 0.15 });
    }
  }
  const n = ids.length;
  if (!n) throw new Error('The neuron table produced no rows.');
  for (let i = 0; i < n; i++) {
    const t = typeNames[typeOfG.arr[i]];
    const r = regionNames[regionOfG.arr[i]];
    neuronTypes[t] = (neuronTypes[t] || 0) + 1;
    regions[r] = (regions[r] || 0) + 1;
  }
  if (noPos) {
    issues.push({
      level: 'warning', code: 'missing-position', count: noPos,
      message: 'Neurons without usable coordinates; a deterministic layout position was assigned (MODEL).',
    });
  }

  // normalise positions into 0..1 for layout
  const posX = new Float32Array(n);
  const posY = new Float32Array(n);
  const posZ = new Float32Array(n);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = xg.arr[i]; const y = yg.arr[i]; const z = zg.arr[i];
    if (Number.isFinite(x)) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
    if (Number.isFinite(y)) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (Number.isFinite(z)) { if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  }
  const sx = maxX > minX ? 1 / (maxX - minX) : 0;
  const sy = maxY > minY ? 1 / (maxY - minY) : 0;
  const sz = maxZ > minZ ? 1 / (maxZ - minZ) : 0;
  let h = 2166136261 >>> 0;
  const hashUnit = (s: string) => {
    h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 8) & 0xffff) / 0xffff;
  };
  for (let i = 0; i < n; i++) {
    const x = xg.arr[i]; const y = yg.arr[i]; const z = zg.arr[i];
    posX[i] = Number.isFinite(x) ? (x - minX) * sx : hashUnit(ids[i] + 'x');
    posY[i] = Number.isFinite(y) ? (y - minY) * sy : hashUnit(ids[i] + 'y');
    posZ[i] = Number.isFinite(z) ? (z - minZ) * sz : 0.5;
  }

  // ------------------------------------------------------------ connections
  post({ type: 'progress', phase: 'connections', detail: 'downloading connection table', frac: 0.2 });
  const srcG = new Grow<Uint32Array>((k) => new Uint32Array(k));
  const dstG = new Grow<Uint32Array>((k) => new Uint32Array(k));
  const wG = new Grow<Float32Array>((k) => new Float32Array(k));
  const neurotransmitters: Record<string, number> = {};
  let dangling = 0;
  let belowThreshold = 0;
  let synTotal = 0;
  let unsigned = 0;
  let wMin = Infinity, wMax = -Infinity, wSum = 0;

  header = null;
  let rows = 0;
  for await (const line of lines(req.connectionsUrl, (b) => { bytes += b; })) {
    const cnt = splitSimple(line, cells);
    if (!header) {
      header = cells.slice(0, cnt);
      col = {};
      header.forEach((hh, i) => { col[hh.trim()] = i; });
      continue;
    }
    rows++;
    const a = index.get(cells[col.source ?? 0]);
    const b = index.get(cells[col.target ?? 1]);
    if (a === undefined || b === undefined) { dangling++; continue; }
    const sc = Number(cells[col.syn_count ?? 2]);
    if (Number.isFinite(sc) && sc < req.minSynapseCount) { belowThreshold++; continue; }
    let nt = cells[col.nt_type ?? -1] || '';
    if (!nt) nt = ntOf[a] || '';
    let sign = ntSign(nt);
    if (sign === 0) { sign = 1; unsigned++; }
    const w = (Number.isFinite(sc) ? weightOf(sc) : 1) * sign;
    srcG.push(a);
    dstG.push(b);
    wG.push(w);
    if (Number.isFinite(sc)) synTotal += sc;
    const aw = Math.abs(w);
    if (aw < wMin) wMin = aw;
    if (aw > wMax) wMax = aw;
    wSum += aw;
    const key = nt || 'unknown';
    neurotransmitters[key] = (neurotransmitters[key] || 0) + 1;
    if (srcG.len % 200000 === 0) {
      post({
        type: 'progress', phase: 'connections',
        detail: `${srcG.len.toLocaleString()} connections`, frac: 0.2 + Math.min(0.55, srcG.len / 4e6),
      });
    }
  }
  const m = srcG.len;
  if (!m) throw new Error('No connections survived import. Check the identifier columns and threshold.');
  if (dangling) {
    issues.push({
      level: 'warning', code: 'dangling-edges', count: dangling,
      message: 'Connections referencing neurons absent from the neuron table were dropped.',
    });
  }
  if (belowThreshold) {
    issues.push({
      level: 'info', code: 'below-threshold', count: belowThreshold,
      message: `Connections below the ${req.minSynapseCount}-synapse threshold were dropped (DERIVED subset).`,
    });
  }
  if (unsigned) {
    issues.push({
      level: 'warning', code: 'unsigned', count: unsigned,
      message: 'Connections whose transmitter does not determine a sign were assumed excitatory (MODEL ASSUMPTION).',
    });
  }

  // ------------------------------------------------------------------- CSR
  post({ type: 'progress', phase: 'compile', detail: 'building CSR adjacency', frac: 0.8 });
  const rowStart = new Uint32Array(n + 1);
  for (let i = 0; i < m; i++) rowStart[srcG.arr[i] + 1]++;
  for (let i = 0; i < n; i++) rowStart[i + 1] += rowStart[i];
  const cursor = Uint32Array.from(rowStart.subarray(0, n));
  const colIdx = new Uint32Array(m);
  const weight = new Float32Array(m);
  const delay = new Uint16Array(m);
  const edgeSource = new Uint32Array(m);
  for (let i = 0; i < m; i++) {
    const p = cursor[srcG.arr[i]]++;
    colIdx[p] = dstG.arr[i];
    weight[p] = wG.arr[i];
    // conduction delay is not present in connectome data; assign a uniform
    // default here and let the engine's model own the real choice
    delay[p] = 2;
    edgeSource[p] = srcG.arr[i];
  }

  if (typeNames.length > 65535 || regionNames.length > 65535) {
    throw new Error('This dataset has more than 65,535 distinct cell types or regions, which the ' +
      'compact 16-bit label encoding cannot represent. Filter the import.');
  }
  const compiled: CompiledConnectome = {
    id: req.datasetId,
    name: req.name,
    n, m, ids,
    typeOf: Uint16Array.from(typeOfG.arr.subarray(0, n)),
    regionOf: Uint16Array.from(regionOfG.arr.subarray(0, n)),
    typeNames, regionNames,
    posX, posY, posZ,
    rowStart, colIdx, weight, delay, edgeSource,
    provenance: req.provenance,
  };

  const stats: ConnectomeStats = {
    neurons: n,
    connections: m,
    neuronTypes, regions, neurotransmitters,
    weight: { min: wMin === Infinity ? 0 : wMin, max: wMax === -Infinity ? 0 : wMax, mean: wSum / m },
    synapseCountTotal: synTotal || undefined,
    hasMorphology: false,
    hasAnnotations: true,
  };

  const modelAssumptions = [
    'Model weights are derived from measured synapse counts via w = log1p(n)/log(11); this transfer function is a modelling choice.',
    'Excitatory/inhibitory sign comes from the predicted transmitter; receptor identity, which actually determines sign, is unknown.',
    'Conduction delays are absent from the dataset and are assigned by the simulator.',
    'Layout positions are rescaled soma coordinates where present; screen distance is not anatomical distance.',
    ...req.extraAssumptions,
  ];

  post({ type: 'progress', phase: 'done', detail: `${((performance.now() - t0) / 1000).toFixed(1)}s, ${rows.toLocaleString()} rows read`, frac: 1 });
  post(
    {
      type: 'done', compiled, stats, modelAssumptions,
      validation: { ok: !issues.some((i) => i.level === 'error'), issues, checked: n + rows },
    },
    [posX.buffer, posY.buffer, posZ.buffer, rowStart.buffer, colIdx.buffer, weight.buffer, delay.buffer, edgeSource.buffer],
  );
}

self.onmessage = (ev: MessageEvent<ImportRequest>) => {
  runImport(ev.data).catch((err) =>
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
};
