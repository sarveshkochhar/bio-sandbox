/**
 * BIO — core data model.
 *
 * Scientific-integrity rule enforced by the type system:
 * every dataset carries a `Provenance` record whose `kind` states what the data
 * actually IS. Nothing in this codebase may present SYNTHETIC data as MEASURED.
 */

export type ProvenanceKind =
  | 'MEASURED'      // real biological measurement (e.g. an EM connectome)
  | 'DERIVED'       // computed from measured data (subsetting, aggregation)
  | 'SYNTHETIC'     // procedurally generated; not biology
  | 'MODEL'         // parameters chosen by a modeller, not measured
  | 'SIMULATED';    // output of this software

export interface Provenance {
  kind: ProvenanceKind;
  /** Human label, e.g. "Synthetic demonstration" or "FlyWire FAFB v783". */
  label: string;
  species?: string;
  sex?: string;
  coverage?: string;          // e.g. "Central brain (EM volume FAFB)"
  version?: string;
  sourceName?: string;        // e.g. "FlyWire / Codex"
  sourceUrl?: string;
  citation?: string;
  license?: string;
  importedAt?: number;
  sourceFiles?: string[];
  notes?: string;
}

/** Neuron as stored structurally. Position is in an arbitrary layout space. */
export interface Neuron {
  id: string;
  /** original identifier from the source dataset, never overwritten */
  original_id?: string;
  type: string;               // cell type / class label from the dataset
  region: string;             // neuropil / brain region
  position: [number, number, number];
  morphology?: string | null; // URI or key to a skeleton, if available
  metadata?: Record<string, unknown>;
}

export interface Connection {
  source: string;
  target: string;
  /** normalised weight used by the simulation (dimensionless model quantity) */
  weight: number;
  /** measured synapse count where available (structural, not a model quantity) */
  synapse_count?: number;
  neurotransmitter?: string | null;
  /** sign convention: +1 excitatory, -1 inhibitory, 0 unknown/unassigned */
  sign?: 1 | -1 | 0;
  delay?: number;             // ms (MODEL quantity unless measured)
  position?: [number, number, number] | null;
  metadata?: Record<string, unknown>;
}

export interface ConnectomeStats {
  neurons: number;
  connections: number;
  neuronTypes: Record<string, number>;
  regions: Record<string, number>;
  neurotransmitters: Record<string, number>;
  weight: { min: number; max: number; mean: number };
  synapseCountTotal?: number;
  hasMorphology: boolean;
  hasAnnotations: boolean;
}

export interface Connectome {
  id: string;
  name: string;
  provenance: Provenance;
  neurons: Neuron[];
  connections: Connection[];
  stats: ConnectomeStats;
  /** which fields are model assumptions rather than measurements */
  modelAssumptions: string[];
}

/**
 * Compact, simulation-ready form. Structure-of-arrays + CSR adjacency so the
 * engine never walks object graphs and can be moved across a worker boundary.
 */
export interface CompiledConnectome {
  id: string;
  name: string;
  n: number;                  // neuron count
  m: number;                  // connection count
  ids: string[];
  typeOf: Uint16Array;        // index into typeNames
  regionOf: Uint16Array;      // index into regionNames
  typeNames: string[];
  regionNames: string[];
  posX: Float32Array;         // layout coords, normalised 0..1
  posY: Float32Array;
  posZ: Float32Array;
  // CSR over outgoing edges
  rowStart: Uint32Array;      // length n+1
  colIdx: Uint32Array;        // length m
  weight: Float32Array;       // length m (signed: negative = inhibitory)
  delay: Uint16Array;         // length m, in simulation steps
  edgeSource: Uint32Array;    // length m (needed for STDP / reporting)
  provenance: Provenance;
}

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  count?: number;
}

export interface ValidationReport {
  ok: boolean;
  issues: ValidationIssue[];
  checked: number;
}
