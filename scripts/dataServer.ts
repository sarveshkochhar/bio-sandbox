import type { Plugin, ViteDevServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Dev-server middleware that gives the browser a real folder on disk.
 *
 * A browser tab cannot write to the project directory. This plugin exposes a
 * narrow API under /api/data that reads and writes inside ./data only — paths
 * are sanitised and anything resolving outside the folder is rejected.
 *
 *   POST /api/data/append   { file, lines: [...] }   append JSONL records
 *   POST /api/data/write    { file, json }           overwrite a JSON file
 *   POST /api/data/binary   ?file=...  (raw body)    write a binary blob
 *   GET  /api/data/read     ?file=...                read a text/JSON file
 *   GET  /api/data/binary   ?file=...                read a binary blob
 *   GET  /api/data/list                              list stored files
 *   POST /api/data/delete   { file }
 */

const ROOT = path.resolve(process.cwd(), 'data');

function safePath(rel: string): string | null {
  if (!rel || rel.includes('\0')) return null;
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const full = path.resolve(ROOT, clean);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) return null;
  return full;
}

function json(res: ServerResponse, code: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function walk(dir: string, base = ''): { file: string; bytes: number; modified: number }[] {
  if (!fs.existsSync(dir)) return [];
  const out: { file: string; bytes: number; modified: number }[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, rel));
    else {
      const st = fs.statSync(full);
      out.push({ file: rel, bytes: st.size, modified: st.mtimeMs });
    }
  }
  return out;
}

export function dataServer(): Plugin {
  return {
    name: 'bio-data-server',
    configureServer(server: ViteDevServer) {
      fs.mkdirSync(ROOT, { recursive: true });
      server.middlewares.use('/api/data', async (req, res, next) => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const route = url.pathname.replace(/^\/+/, '');

          if (req.method === 'GET' && route === 'list') {
            return json(res, 200, { root: ROOT, files: walk(ROOT) });
          }

          if (req.method === 'GET' && (route === 'read' || route === 'binary')) {
            const p = safePath(url.searchParams.get('file') ?? '');
            if (!p) return json(res, 400, { error: 'bad path' });
            if (!fs.existsSync(p)) {
              // 200 with an empty body: a missing record is a normal answer to
              // "is there a saved session?", not a client error worth logging.
              res.statusCode = 200;
              res.setHeader('content-type', route === 'binary' ? 'application/octet-stream' : 'text/plain; charset=utf-8');
              res.setHeader('x-bio-missing', '1');
              return res.end('');
            }
            if (route === 'binary') {
              res.statusCode = 200;
              res.setHeader('content-type', 'application/octet-stream');
              return res.end(fs.readFileSync(p));
            }
            res.statusCode = 200;
            res.setHeader('content-type', 'text/plain; charset=utf-8');
            return res.end(fs.readFileSync(p, 'utf8'));
          }

          if (req.method === 'POST' && route === 'binary') {
            const p = safePath(url.searchParams.get('file') ?? '');
            if (!p) return json(res, 400, { error: 'bad path' });
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, await readBody(req));
            return json(res, 200, { ok: true, file: path.relative(ROOT, p), bytes: fs.statSync(p).size });
          }

          if (req.method === 'POST') {
            const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
            const p = safePath(String(body.file ?? ''));
            if (!p) return json(res, 400, { error: 'bad path' });

            if (route === 'append') {
              fs.mkdirSync(path.dirname(p), { recursive: true });
              const lines = (body.lines ?? []) as unknown[];
              if (lines.length) {
                fs.appendFileSync(p, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
              }
              return json(res, 200, { ok: true, appended: lines.length });
            }
            if (route === 'write') {
              fs.mkdirSync(path.dirname(p), { recursive: true });
              fs.writeFileSync(p, JSON.stringify(body.json, null, 2), 'utf8');
              return json(res, 200, { ok: true, bytes: fs.statSync(p).size });
            }
            if (route === 'delete') {
              if (fs.existsSync(p)) fs.rmSync(p, { recursive: true });
              return json(res, 200, { ok: true });
            }
          }
          return next();
        } catch (err) {
          return json(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      // eslint-disable-next-line no-console
      console.log(`[bio] data folder served at ${ROOT}`);
    },
  };
}
