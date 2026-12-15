// HTTP/2 over TLS in front of plain HTTP backends (the static servers and Caley's backend speak HTTP/1.1 only).
//   node bench/lean/measure/h2proxy.mjs <listen>=<target> ...   target: a port on localhost, or an http:// base
//   e.g. node bench/lean/measure/h2proxy.mjs 4321=3321 4301=http://localhost:3301
// Self-signed (a localhost certificate made with openssl into $MEASURE_WORK/h2 on first use, or H2_CERT / H2_KEY);
// clients must ignore certificate errors (the tools do). Streams pass through unbuffered; the backend's redirects are
// rewritten to the proxy's origin. --strip-csp drops Content-Security-Policy headers. load.mjs, ab.mjs and click.mjs
// start one per build with --h2.
import http2 from 'node:http2';
import http from 'node:http';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORK } from './lib.mjs';

function cert() {
  if (process.env.H2_CERT && process.env.H2_KEY) return { cert: readFileSync(process.env.H2_CERT), key: readFileSync(process.env.H2_KEY) };
  const dir = join(WORK, 'h2'), c = join(dir, 'h2.crt'), k = join(dir, 'h2.key');
  if (!existsSync(c) || !existsSync(k)) {
    mkdirSync(dir, { recursive: true });
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '3650',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  }
  return { cert: readFileSync(c), key: readFileSync(k) };
}

const HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'http2-settings'];

/** Starts a proxy to `target` (port or http:// base) on `port` (0: any free one). Returns { base, port, close }. */
export function startH2Proxy({ target, port = 0, stripCsp = false }) {
  const t = new URL(/^\d+$/.test(String(target)) ? `http://localhost:${target}` : target);
  const tls = cert();
  const srv = http2.createSecureServer({ ...tls, allowHTTP1: true });
  let listen;
  srv.on('request', (req, res) => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':') && !HOP.includes(k)) headers[k] = v;
    headers.host = t.host;
    const up = http.request({ host: t.hostname, port: t.port || 80, method: req.method, path: req.url, headers }, (r) => {
      const h = {};
      for (const [k, v] of Object.entries(r.headers)) if (!HOP.includes(k) && !(stripCsp && k === 'content-security-policy')) h[k] = v;
      // the backend's redirects name its own origin: the proxy's instead
      if (h.location) h.location = String(h.location).replace(t.origin, `https://localhost:${listen}`);
      res.writeHead(r.statusCode, h);
      r.pipe(res);
    });
    up.on('error', () => { try { res.writeHead(502); res.end(); } catch {} });
    req.pipe(up);
    res.on('close', () => up.destroy());
  });
  return new Promise((ok, fail) => {
    srv.once('error', fail);
    srv.listen(port, () => {
      listen = srv.address().port;
      ok({ base: `https://localhost:${listen}`, port: listen, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), stripCsp = args.includes('--strip-csp') || !!process.env.STRIP_CSP;
  const specs = args.filter((a) => !a.startsWith('--'));
  if (!specs.length) { console.error('usage: node h2proxy.mjs [--strip-csp] <listen>=<target port or http:// base> ...'); process.exit(2); }
  for (const spec of specs) {
    const i = spec.indexOf('='), listen = +spec.slice(0, i), target = spec.slice(i + 1);
    const p = await startH2Proxy({ target, port: listen, stripCsp });
    console.log(`h2: ${p.base} -> ${/^\d+$/.test(target) ? 'http://localhost:' + target : target}`);
  }
}
