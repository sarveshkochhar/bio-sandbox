import type { Connectome, Provenance } from '../types';
import { parseFileText, neuronsFromEdges, parseJSONBundle } from './parse';
import { normalize } from './normalize';
import { getSource } from './sources';

export interface ImportInput {
  sourceId: string;
  datasetName: string;
  version: string;
  files: File[];
  /** overrides the catalogue provenance for ad-hoc user files */
  provenanceOverride?: Partial<Provenance>;
  onProgress?: (msg: string, frac: number) => void;
}

async function readText(f: File): Promise<string> {
  if (f.name.toLowerCase().endsWith('.gz')) {
    if (!('DecompressionStream' in globalThis)) {
      throw new Error(
        `${f.name} is gzip-compressed and this browser has no DecompressionStream. ` +
        'Decompress the file locally and import the plain .csv/.json.',
      );
    }
    const ds = new (globalThis as any).DecompressionStream('gzip');
    const stream = f.stream().pipeThrough(ds);
    return new Response(stream).text();
  }
  return f.text();
}

export async function importFiles(input: ImportInput): Promise<Connectome> {
  const { files, onProgress } = input;
  if (!files.length) throw new Error('No files selected.');
  const src = getSource(input.sourceId);

  let neurons: Record<string, unknown>[] = [];
  let connections: Record<string, unknown>[] = [];
  const usedFiles: string[] = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    onProgress?.(`Reading ${f.name}`, i / files.length);
    const text = await readText(f);
    usedFiles.push(f.name);
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.json') || lower.endsWith('.json.gz')) {
      const b = parseJSONBundle(text);
      neurons = neurons.concat(b.neurons as Record<string, unknown>[]);
      connections = connections.concat(b.connections as Record<string, unknown>[]);
    } else {
      const b = parseFileText(lower.replace(/\.gz$/, ''), text);
      neurons = neurons.concat(b.neurons);
      connections = connections.concat(b.connections);
    }
  }

  if (!connections.length) {
    throw new Error(
      'No connection rows were found. Supply a connection/edge table with columns such as ' +
      'source/target, pre/post, or pre_pt_root_id/post_pt_root_id.',
    );
  }
  let derivedNeurons = false;
  if (!neurons.length) {
    neurons = neuronsFromEdges(connections);
    derivedNeurons = true;
  }

  onProgress?.('Normalising', 0.85);
  const provenance: Provenance = {
    ...(src?.provenance ?? {
      kind: 'MEASURED',
      label: input.datasetName,
    }),
    ...input.provenanceOverride,
    version: input.version || src?.provenance.version || 'unspecified (recorded from import)',
    sourceFiles: usedFiles,
    importedAt: Date.now(),
  } as Provenance;

  const { connectome } = normalize(neurons, connections, {
    provenance,
    datasetId: `${input.sourceId}:${input.version || 'v?'}:${Date.now().toString(36)}`,
    datasetName: input.datasetName,
  });
  if (derivedNeurons) {
    connectome.modelAssumptions.unshift(
      'No neuron table was supplied. The neuron list was DERIVED from the edge table, so cell ' +
      'types, regions and positions are absent and shown as "unannotated"/"unassigned".',
    );
  }
  onProgress?.('Done', 1);
  return connectome;
}
