/** Streaming-friendly parsers for connectome files (CSV / TSV / JSON). */

export function detectDelimiter(head: string): string {
  const line = head.split(/\r?\n/).find((l) => l.trim().length) ?? '';
  const counts: Record<string, number> = { ',': 0, '\t': 0, ';': 0 };
  let inQ = false;
  for (const ch of line) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

/** RFC4180-ish CSV row splitter supporting quotes and embedded delimiters. */
export function splitRow(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseCSV(text: string, limit = Infinity): Record<string, unknown>[] {
  const delim = detectDelimiter(text.slice(0, 4096));
  const lines = text.split(/\r?\n/);
  let hi = 0;
  while (hi < lines.length && !lines[hi].trim()) hi++;
  if (hi >= lines.length) return [];
  const header = splitRow(lines[hi], delim).map((h) => h.trim().replace(/^"|"$/g, ''));
  const rows: Record<string, unknown>[] = [];
  for (let i = hi + 1; i < lines.length && rows.length < limit; i++) {
    if (!lines[i].trim()) continue;
    const cells = splitRow(lines[i], delim);
    const r: Record<string, unknown> = {};
    for (let j = 0; j < header.length; j++) r[header[j]] = cells[j];
    rows.push(r);
  }
  return rows;
}

export interface ParsedBundle {
  neurons: Record<string, unknown>[];
  connections: Record<string, unknown>[];
  warnings: string[];
}

/** Accepts our own JSON schema plus a few common shapes. */
export function parseJSONBundle(text: string): ParsedBundle {
  const warnings: string[] = [];
  const data = JSON.parse(text);
  const neurons =
    data.neurons ?? data.nodes ?? data.cells ?? [];
  const connections =
    data.connections ?? data.synapses ?? data.edges ?? data.links ?? [];
  if (!Array.isArray(neurons)) throw new Error('JSON: "neurons" must be an array');
  if (!Array.isArray(connections)) throw new Error('JSON: "connections" must be an array');
  if (!neurons.length) warnings.push('JSON contained no neurons.');
  return { neurons, connections, warnings };
}

export function parseFileText(name: string, text: string): ParsedBundle {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) return parseJSONBundle(text);
  const rows = parseCSV(text);
  const keys = new Set(Object.keys(rows[0] ?? {}));
  const isEdge =
    ['source', 'target', 'pre', 'post', 'pre_root_id', 'post_root_id', 'pre_pt_root_id', 'post_pt_root_id']
      .some((k) => keys.has(k));
  return isEdge
    ? { neurons: [], connections: rows, warnings: [] }
    : { neurons: rows, connections: [], warnings: [] };
}

/**
 * Derive a neuron table from an edge list when no neuron file was supplied.
 * Marked as DERIVED: these neurons carry no annotations beyond their identity.
 */
export function neuronsFromEdges(edges: Record<string, unknown>[]): Record<string, unknown>[] {
  const ids = new Set<string>();
  for (const e of edges) {
    for (const k of ['source', 'pre', 'pre_root_id', 'pre_pt_root_id', 'from']) {
      if (e[k] !== undefined && e[k] !== '') { ids.add(String(e[k])); break; }
    }
    for (const k of ['target', 'post', 'post_root_id', 'post_pt_root_id', 'to']) {
      if (e[k] !== undefined && e[k] !== '') { ids.add(String(e[k])); break; }
    }
  }
  return Array.from(ids, (id) => ({ id, type: 'unannotated', region: 'unassigned' }));
}
