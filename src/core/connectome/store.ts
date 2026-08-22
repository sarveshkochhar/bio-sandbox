import type { CompiledConnectome, ConnectomeStats, Provenance, ValidationReport } from '../types';

/**
 * Local connectome store (IndexedDB).
 *
 * Imported datasets are kept in their compiled, typed-array form so a large
 * dataset never has to be re-parsed and never enters React state. Structured
 * clone preserves the typed arrays, so no JSON round-trip occurs.
 */

const DB_NAME = 'bio-sandbox';
const DB_VERSION = 1;
const STORE_CONNECTOMES = 'connectomes';
const STORE_RUNS = 'runs';
const STORE_BLOBS = 'blobs';

export interface StoredConnectomeMeta {
  id: string;
  name: string;
  sourceId: string;
  provenance: Provenance;
  stats: ConnectomeStats;
  modelAssumptions: string[];
  validation: ValidationReport;
  importedAt: number;
  approxBytes: number;
}

export interface StoredConnectome extends StoredConnectomeMeta {
  compiled: CompiledConnectome;
}

let dbp: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONNECTOMES)) db.createObjectStore(STORE_CONNECTOMES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_RUNS)) db.createObjectStore(STORE_RUNS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export function estimateBytes(c: CompiledConnectome): number {
  return (
    c.posX.byteLength * 3 +
    c.typeOf.byteLength +
    c.regionOf.byteLength +
    c.rowStart.byteLength +
    c.colIdx.byteLength +
    c.weight.byteLength +
    c.delay.byteLength +
    c.edgeSource.byteLength +
    c.ids.reduce((a, s) => a + s.length * 2, 0)
  );
}

export const connectomeStore = {
  async put(rec: StoredConnectome): Promise<void> {
    await tx(STORE_CONNECTOMES, 'readwrite', (s) => s.put(rec) as IDBRequest<any>);
  },
  async get(id: string): Promise<StoredConnectome | undefined> {
    return tx<StoredConnectome | undefined>(STORE_CONNECTOMES, 'readonly', (s) => s.get(id));
  },
  async list(): Promise<StoredConnectomeMeta[]> {
    const all = await tx<StoredConnectome[]>(STORE_CONNECTOMES, 'readonly', (s) => s.getAll());
    return all
      .map(({ compiled, ...meta }) => ({ ...meta, approxBytes: meta.approxBytes || estimateBytes(compiled) }))
      .sort((a, b) => b.importedAt - a.importedAt);
  },
  async delete(id: string): Promise<void> {
    await tx(STORE_CONNECTOMES, 'readwrite', (s) => s.delete(id) as IDBRequest<any>);
  },
};

export interface StoredRun {
  id: string;
  experimentId: string;
  name: string;
  createdAt: number;
  config: unknown;
  metrics: unknown;
  series: unknown;
  events: unknown;
}

export const runStore = {
  async put(rec: StoredRun): Promise<void> {
    await tx(STORE_RUNS, 'readwrite', (s) => s.put(rec) as IDBRequest<any>);
  },
  async list(): Promise<StoredRun[]> {
    const all = await tx<StoredRun[]>(STORE_RUNS, 'readonly', (s) => s.getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async delete(id: string): Promise<void> {
    await tx(STORE_RUNS, 'readwrite', (s) => s.delete(id) as IDBRequest<any>);
  },
  async clear(): Promise<void> {
    const db = await openDB();
    await new Promise<void>((res, rej) => {
      const t = db.transaction(STORE_RUNS, 'readwrite');
      const r = t.objectStore(STORE_RUNS).clear();
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  },
};

/** Raw downloaded/imported files, kept so an import can be re-run offline. */
export const blobStore = {
  async put(key: string, name: string, data: Blob | ArrayBuffer): Promise<void> {
    await tx(STORE_BLOBS, 'readwrite', (s) => s.put({ key, name, data, savedAt: Date.now() }) as IDBRequest<any>);
  },
  async get(key: string): Promise<{ key: string; name: string; data: Blob | ArrayBuffer } | undefined> {
    return tx(STORE_BLOBS, 'readonly', (s) => s.get(key));
  },
  async list(): Promise<{ key: string; name: string; savedAt: number }[]> {
    const all = await tx<any[]>(STORE_BLOBS, 'readonly', (s) => s.getAll());
    return all.map(({ key, name, savedAt }) => ({ key, name, savedAt }));
  },
  async delete(key: string): Promise<void> {
    await tx(STORE_BLOBS, 'readwrite', (s) => s.delete(key) as IDBRequest<any>);
  },
};

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage || !navigator.storage.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}
