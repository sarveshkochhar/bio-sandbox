import { blobStore } from './store';

/**
 * Download manager for external dataset files.
 *
 * Honest limits, surfaced in the UI rather than hidden:
 *  - A browser can only fetch a cross-origin file if the host sends permissive
 *    CORS headers. Dataset portals generally do not, so a direct fetch will fail
 *    with an opaque network error. That is a real limitation, not a bug here.
 *  - Resume requires the server to honour HTTP Range requests. We probe for it
 *    and report whether resume is actually available for this transfer.
 *  - Nothing is mirrored or bundled by this application.
 */

export type DownloadState = 'idle' | 'probing' | 'downloading' | 'paused' | 'done' | 'error' | 'cancelled';

export interface DownloadProgress {
  key: string;
  url: string;
  state: DownloadState;
  received: number;
  total: number | null;
  resumable: boolean;
  error: string | null;
  sha256: string | null;
  startedAt: number;
  bytesPerSec: number;
}

type Listener = (p: DownloadProgress) => void;

export class Download {
  progress: DownloadProgress;
  private chunks: Uint8Array[] = [];
  private controller: AbortController | null = null;
  private listeners = new Set<Listener>();
  private pauseRequested = false;

  constructor(key: string, url: string) {
    this.progress = {
      key, url, state: 'idle', received: 0, total: null, resumable: false,
      error: null, sha256: null, startedAt: 0, bytesPerSec: 0,
    };
  }

  on(l: Listener) { this.listeners.add(l); return () => this.listeners.delete(l); }
  private emit() { this.listeners.forEach((l) => l({ ...this.progress })); }

  async start() {
    if (this.progress.state === 'downloading') return;
    this.pauseRequested = false;
    this.progress.state = this.progress.received ? 'downloading' : 'probing';
    this.progress.error = null;
    this.progress.startedAt = this.progress.startedAt || Date.now();
    this.emit();
    this.controller = new AbortController();

    try {
      const headers: Record<string, string> = {};
      if (this.progress.received > 0) headers.Range = `bytes=${this.progress.received}-`;
      const res = await fetch(this.progress.url, { headers, signal: this.controller.signal, mode: 'cors' });
      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      this.progress.resumable = res.headers.get('accept-ranges') === 'bytes' || res.status === 206;
      const len = res.headers.get('content-length');
      if (len) this.progress.total = this.progress.received + Number(len);
      this.progress.state = 'downloading';
      this.emit();

      if (!res.body) {
        const buf = new Uint8Array(await res.arrayBuffer());
        this.chunks.push(buf);
        this.progress.received += buf.byteLength;
      } else {
        const reader = res.body.getReader();
        const t0 = performance.now();
        let sinceStart = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            this.chunks.push(value);
            this.progress.received += value.byteLength;
            sinceStart += value.byteLength;
            const dt = (performance.now() - t0) / 1000;
            this.progress.bytesPerSec = dt > 0 ? sinceStart / dt : 0;
            this.emit();
          }
          if (this.pauseRequested) {
            await reader.cancel();
            this.progress.state = 'paused';
            this.emit();
            return;
          }
        }
      }
      const blob = new Blob(this.chunks as BlobPart[]);
      await blobStore.put(this.progress.key, this.progress.key, blob);
      this.progress.sha256 = await sha256(await blob.arrayBuffer());
      this.progress.state = 'done';
      this.emit();
    } catch (err) {
      if (this.progress.state === 'paused') return;
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      this.progress.state = aborted ? 'cancelled' : 'error';
      this.progress.error = aborted
        ? 'Cancelled by user.'
        : describeFetchError(err, this.progress.url);
      this.emit();
    }
  }

  pause() {
    if (this.progress.state !== 'downloading') return;
    if (!this.progress.resumable) {
      this.progress.error = 'This server does not advertise HTTP Range support, so pausing would ' +
        'discard the transfer. Pause is unavailable for this file.';
      this.emit();
      return;
    }
    this.pauseRequested = true;
  }

  cancel() {
    this.controller?.abort();
    this.chunks = [];
    this.progress.received = 0;
    this.progress.state = 'cancelled';
    this.emit();
  }

  retry() {
    this.progress.error = null;
    void this.start();
  }
}

export function describeFetchError(err: unknown, url: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return (
      'The browser blocked or could not complete this request. The usual cause is that ' +
      `${new URL(url).host} does not send cross-origin (CORS) headers permitting a browser tab to ` +
      'read the file, or the file requires an authenticated session. Use the manual route: ' +
      'download the file from the official page in a normal browser tab, then import it below. ' +
      `(underlying error: ${msg})`
    );
  }
  return msg;
}

export async function sha256(buf: ArrayBuffer): Promise<string> {
  if (!crypto.subtle) return '';
  const d = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
