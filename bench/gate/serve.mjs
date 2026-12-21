// The servers a gate run needs, all in this process:
// - staticServer(dir): a build's directory as a static host serves it: gzip (level 9) for text, the build's
//   _redirects for page routes (/article/:slug -> article.html), clean URLs, /assets/* immutable for a year, HTML
//   no-cache with an ETag (304 on revalidation). HTTP/1.1.
// - h2Proxy(base): HTTP/2 over TLS (self-signed localhost certificate) in front of an http:// base; streams pass
//   through unbuffered, redirects are rewritten to the proxy's origin, `stripCsp` drops Content-Security-Policy.
// - mockApi(): RealWorld's API from recorded responses (mock/*.json), HTTP/2 + TLS, CORS, gzip, no server time
//   (`delay` ms to add some). Chromium reaches it under the real host name (api.realworld.show) through
//   --host-resolver-rules, so the builds stay byte-identical; avatar images (raw.githubusercontent.com) too.
import http from 'node:http';
import http2 from 'node:http2';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { WORK } from './util.mjs';

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.txt', '.webmanifest']);

const listen = (srv) => new Promise((ok, fail) => { srv.once('error', fail); srv.listen(0, '127.0.0.1', () => ok(srv.address().port)); });

export async function staticServer(root) {
  const redirects = path.join(root, '_redirects');
  const rules = fs.existsSync(redirects) ? fs.readFileSync(redirects, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [from, to] = l.split(/\s+/);
    return [new RegExp('^' + from.replace(/[.]/g, '\\.').replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '.*') + '/?$'), to];
  }) : [];
  const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();
  const resolve = (u) => {
    if (u.includes('..')) return null;
    if (u.endsWith('/')) u += 'index.html';
    const f = path.join(root, u);
    if (isFile(f)) return f;
    if (isFile(f + '.html')) return f + '.html';
    for (const [re, to] of rules) if (re.test(u)) { const t = path.join(root, to === '/' ? 'index.html' : to.endsWith('.html') ? to : to + '.html'); if (isFile(t)) return t; }
    return null;
  };
  const cache = new Map();
  const srv = http.createServer((q, r) => {
    let u; try { u = decodeURIComponent(q.url.split('?')[0]); } catch { u = q.url; }
    const f = resolve(u);
    if (!f) { r.writeHead(404, { 'content-type': 'text/plain' }); r.end('not found'); return; }
    const ext = path.extname(f);
    let e = cache.get(f);
    if (!e) {
      const raw = fs.readFileSync(f);
      e = { raw, gz: TEXT.has(ext) ? zlib.gzipSync(raw, { level: 9 }) : null, etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"' };
      cache.set(f, e);
    }
    const h = { 'content-type': TYPES[ext] ?? 'application/octet-stream', etag: e.etag,
      'cache-control': u.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (q.headers['if-none-match'] === e.etag) { r.writeHead(304, h); r.end(); return; }
    let body = e.raw;
    if (e.gz && /\bgzip\b/.test(q.headers['accept-encoding'] ?? '')) { body = e.gz; h['content-encoding'] = 'gzip'; h.vary = 'accept-encoding'; }
    h['content-length'] = body.length;
    r.writeHead(200, h); r.end(q.method === 'HEAD' ? undefined : body);
  });
  srv.keepAliveTimeout = 60_000;
  const port = await listen(srv);
  return { base: `http://localhost:${port}`, port, close: () => srv.close() };
}

/** A self-signed localhost certificate, made once into the work directory. */
export function cert() {
  const dir = path.join(WORK, 'tls'), c = path.join(dir, 'localhost.crt'), k = path.join(dir, 'localhost.key');
  if (!fs.existsSync(c) || !fs.existsSync(k)) {
    fs.mkdirSync(dir, { recursive: true });
    const tk = k + '.' + process.pid, tc = c + '.' + process.pid;
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', tk, '-out', tc, '-days', '3650',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
    fs.renameSync(tk, k); fs.renameSync(tc, c);
  }
  return { cert: fs.readFileSync(c), key: fs.readFileSync(k) };
}

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'http2-settings']);

export async function h2Proxy(target, { stripCsp = false } = {}) {
  const t = new URL(target);
  const srv = http2.createSecureServer({ ...cert(), allowHTTP1: true });
  let origin;
  srv.on('request', (req, res) => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(':') && !HOP.has(k)) headers[k] = v;
    headers.host = t.host;
    const up = http.request({ host: t.hostname, port: t.port || 80, method: req.method, path: req.url, headers }, (r) => {
      const h = {};
      for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k) && !(stripCsp && k === 'content-security-policy')) h[k] = v;
      if (h.location) h.location = String(h.location).replace(t.origin, origin);
      res.writeHead(r.statusCode, h);
      r.pipe(res);
    });
    up.on('error', () => { try { res.writeHead(502); res.end(); } catch {} });
    req.pipe(up);
    res.on('close', () => up.destroy());
  });
  const port = await listen(srv);
  origin = `https://localhost:${port}`;
  return { base: origin, port, close: () => srv.close() };
}

/** A plain HTTP/1.1 pass-through that drops Content-Security-Policy (inline-script experiments on Caley). */
export async function h1StripCsp(target) {
  const t = new URL(target);
  let origin;
  const srv = http.createServer((req, res) => {
    const up = http.request({ host: t.hostname, port: t.port || 80, method: req.method, path: req.url, headers: { ...req.headers, host: t.host } }, (r) => {
      const h = { ...r.headers }; delete h['content-security-policy'];
      if (h.location) h.location = String(h.location).replace(t.origin, origin);
      res.writeHead(r.statusCode, h);
      // (Node sends HTTP/1 headers with the first body bytes: a stream's would wait for its first event, e.g. Caley's
      // 30 s heartbeat, and its EventSource would not open while measured; the backend and the HTTP/2 proxy send them
      // at once)
      if (/^text\/event-stream/.test(h['content-type'] ?? '')) res.flushHeaders();
      r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  const port = await listen(srv);
  origin = `http://localhost:${port}`;
  return { base: origin, port, close: () => srv.close() };
}

// ---- RealWorld's API, recorded (signed out)

const MOCK = new URL('./mock/', import.meta.url).pathname;
/** the token of a signed-in load on the mock API (gate.mjs `--signin`) */
export const MOCK_TOKEN = 'gate-mock-token';
const AVATAR = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#5cb85c"/></svg>';

export async function mockApi({ delay = 0 } = {}) {
  const load = (n) => JSON.parse(fs.readFileSync(MOCK + n + '.json', 'utf8'));
  const data = { tags: load('tags'), articles: load('articles'), article: load('article'), comments: load('comments') };
  const authors = new Map(data.articles.articles.map((a) => [a.author.username, a.author]));
  // signed in (`--signin` on the mock API: a constant token, MOCK_TOKEN): the user and the following feed, with a token only
  const me = { username: 'gatereader', email: 'gatereader@example.com', token: MOCK_TOKEN, bio: null, image: null };
  const route = (p, q, auth) => {
    if (p === '/api/user') return auth ? { user: me } : null;
    if (p === '/api/articles/feed') return auth ? { articles: data.articles.articles.slice(0, 10), articlesCount: 10 } : null;
    if (p === '/api/tags') return data.tags;
    if (p === '/api/articles') {
      if (q.get('favorited')) return { articles: [], articlesCount: 0 };
      const by = q.get('author'), tag = q.get('tag');
      const list = data.articles.articles.filter((a) => (!by || a.author.username === by) && (!tag || a.tagList.includes(tag)));
      return { articles: list, articlesCount: list.length };
    }
    let m;
    if ((m = /^\/api\/articles\/([^/]+)\/comments$/.exec(p))) return data.comments;
    if ((m = /^\/api\/articles\/([^/]+)$/.exec(p))) {
      const s = decodeURIComponent(m[1]), a = data.articles.articles.find((x) => x.slug === s);
      return { article: { ...data.article.article, ...(a ?? {}), body: data.article.article.body } };
    }
    if ((m = /^\/api\/profiles\/([^/]+)$/.exec(p))) {
      const u = decodeURIComponent(m[1]);
      return { profile: authors.get(u) ?? { username: u, bio: null, image: null, following: false } };
    }
    return null;
  };
  const gz = new Map();
  const srv = http2.createSecureServer({ ...cert(), allowHTTP1: true }, (q, r) => {
    const u = new URL(q.url, 'https://x'), host = String(q.headers[':authority'] ?? q.headers.host ?? '');
    const h = { 'access-control-allow-origin': q.headers.origin ?? '*', 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type, x-requested-with', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-max-age': '86400', 'cache-control': 'no-store', vary: 'origin' };
    if (q.method === 'OPTIONS') { r.writeHead(204, h); r.end(); return; }
    if (!host.startsWith('api.')) { r.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }); r.end(AVATAR); return; }
    setTimeout(() => {
      const body = q.method === 'GET' ? route(u.pathname, u.searchParams, !!q.headers.authorization) : null;
      if (!body) { r.writeHead(401, { ...h, 'content-type': 'application/json' }); r.end('{"errors":{"token":["is missing"]}}'); return; }
      const key = u.pathname + u.search;
      if (!gz.has(key)) gz.set(key, zlib.gzipSync(JSON.stringify(body)));
      r.writeHead(200, { ...h, 'content-type': 'application/json', 'content-encoding': 'gzip' });
      r.end(gz.get(key));
    }, delay);
  });
  const port = await listen(srv);
  return {
    port, close: () => srv.close(),
    /** Chromium flags that send the API's and the avatars' hosts here. */
    // --no-proxy-server: a Chromium that takes a proxy from the environment would resolve the hosts there, not here
    flags: [`--host-resolver-rules=MAP api.realworld.show 127.0.0.1:${port}, MAP raw.githubusercontent.com 127.0.0.1:${port}`, '--no-proxy-server'],
  };
}
