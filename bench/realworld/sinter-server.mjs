// RealWorld's build (examples/realworld, built with SINTER_EMBED=1) served by @tiaforge-ui/sinter/server,
// as packages/sinter-axum/examples/realworld.rs serves it: every placeholder but one is described by the
// build, on an API origin allowed here; the profile's article list (a ternary the build cannot describe)
// comes from a resolver. Signed-out view: it is for measuring.
//
//   npm run build                                          (the package's dist/, at the repository root)
//   node sinter-server.mjs <dist> [port] [api origin]      @hono/node-server
//   bun sinter-server.mjs <dist> [port] [api origin]       Bun.serve, the same handler
// both with gzip flushed per chunk (bench/gzip.mjs: the head goes out first)
//   FETCH=undici node sinter-server.mjs …                    the API through undici.request() instead of fetch (docs/server.md#on-node)
//   SINTER_COMPUTE=0 node sinter-server.mjs …                without the helpers the server runs (on whenever the build has them)
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { embed } from '../../dist/server.js';
import { gzip } from '../gzip.mjs';

const [dir, port = '4370', api = 'http://localhost:4400'] = process.argv.slice(2);
if (!dir) { console.error('usage: sinter-server.mjs <dist> [port] [api origin]'); process.exit(1); }

// on Node, undici's request() behind a fetch-shaped function: the same client as fetch, without its WHATWG layer
let apiFetch = fetch;
if (process.env.FETCH == 'undici') {
  const { request } = await import('undici');
  apiFetch = async (url, init) => {
    const r = await request(url, { headers: init?.headers instanceof Headers ? Object.fromEntries(init.headers) : init?.headers, signal: init?.signal });
    return new Response(r.statusCode == 204 ? null : await r.body.arrayBuffer(), { status: r.statusCode, headers: r.headers });
  };
}

const sinter = await embed({
  dir,
  fetch: apiFetch,
  origins: [api],
  timeout: 800,
  ...(process.env.SINTER_COMPUTE == '0' ? { compute: false } : {}),
  data: {
    // ?author=… on the profile's own tab, ?favorited=… on its favorites
    'profile.html:articles': (r) => {
      const user = r.params.username;
      if (!user) return null;
      const by = r.params.tab == 'favorites' ? 'favorited' : 'author';
      const offset = (Math.max(1, parseInt(r.params.page ?? '', 10) || 1) - 1) * 10;
      return apiFetch(`${api}/api/articles?${by}=${encodeURIComponent(user)}&offset=${offset}&limit=10`, { signal: r.signal });
    },
  },
});

// the build's other files: hashed assets cached for good, everything else revalidated
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
// the server's files, never the site's: the layer answers 404 for them on a GET or HEAD, and other methods reach this
const hidden = new Set(['sinter-embed.json', 'sinter-embed.d.ts', 'sinter-compute.mjs', 'sinter-compute-worker.mjs']);
async function files(req) {
  if (req.method != 'GET' && req.method != 'HEAD') return new Response(null, { status: 405 });
  let path;
  try { path = normalize(decodeURIComponent(new URL(req.url).pathname)); } catch { return new Response(null, { status: 400 }); }
  if (path.includes('..')) return new Response(null, { status: 400 });
  if (hidden.has(path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop().replace(/[. ]+$/, '').toLowerCase())) return new Response(null, { status: 404 });
  let file = join(dir, path);
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch { return new Response(null, { status: 404 }); }
  try {
    return new Response(await readFile(file), { headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });
  } catch { return new Response(null, { status: 404 }); }
}

const handler = sinter.wrap(files);

// gzip as every layer here does: zlib level 6, flushed after each chunk the layer sends (bench/gzip.mjs)
const serve = async (req) => gzip(req, await handler(req));
if (globalThis.Bun) {
  Bun.serve({ port: +port, hostname: '127.0.0.1', fetch: serve });
  console.log(`http://127.0.0.1:${port}`);
} else {
  // @hono/node-server: the adapter docs/server.md recommends (it writes a response's body as it is, and
  // makes the Request only when it is read)
  const { serve: listen } = await import('@hono/node-server');
  listen({ fetch: serve, port: +port, hostname: '127.0.0.1' }, () => console.log(`http://127.0.0.1:${port}`));
}
