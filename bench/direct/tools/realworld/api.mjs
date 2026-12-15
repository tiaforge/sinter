// The RealWorld API alone (no pages): the official Nitro backend built by examples/realworld/backend/setup.mjs
// (BACKEND overrides the build's .output dir), run in-process under Bun.serve on its own port, with CORS added so a page served
// from another origin (vite preview) can call it. Same database prep as backend/server.mjs (fresh file, seed authors).
//   PORT=8000 HOST=127.0.0.1 CONDUIT_ISOLATE=0 DATA=/path/conduit.db bun api.mjs
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepare } from '../../../../examples/realworld/backend/seed.mjs';

const here = import.meta.dirname;
const backend = process.env.BACKEND ?? join(here, '../../../../examples/realworld/backend/nitro/.output');
const data = process.env.DATA ?? join(tmpdir(), `conduit-api-${process.pid}.db`);
process.env.CONDUIT_ISOLATE ??= '0';
prepare(data, join(backend, 'schema.sql'));
process.env.DATABASE_URL = `file:${data}`;
process.env.JWT_SECRET ??= randomBytes(32).toString('base64url');
const { fetch: nitro } = await import(join(backend, 'server', 'index.mjs'));

const cors = (req, h) => {
  h.set('access-control-allow-origin', req.headers.get('origin') ?? '*');
  h.set('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
  h.set('access-control-allow-headers', req.headers.get('access-control-request-headers') ?? 'authorization,content-type');
  h.set('access-control-max-age', '600');
  h.append('vary', 'origin');
};
const port = Number(process.env.PORT ?? 8000), hostname = process.env.HOST ?? '127.0.0.1';
Bun.serve({
  port, hostname, idleTimeout: 60,
  async fetch(req) {
    if (req.method === 'OPTIONS') { const h = new Headers(); cors(req, h); return new Response(null, { status: 204, headers: h }); }
    const res = await nitro(req);
    const h = new Headers(res.headers); cors(req, h);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  },
});
console.log(`api: http://${hostname}:${port}/api (db ${data})`);
