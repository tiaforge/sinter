// Static server for a build (lh.sh): gzip (level 6) for text, `_redirects` 200 rules (/article/:slug -> /article),
// /login -> login.html, hashed assets cached for a year.   node serve.mjs <dist-dir> [port=4190]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = process.argv[2], port = Number(process.argv[3] ?? 4190);
const rules = existsSync(join(dir, '_redirects')) ? readFileSync(join(dir, '_redirects'), 'utf8').split('\n').map((l) => l.trim().split(/\s+/))
  .filter(([f, t, c]) => f && !f.startsWith('#') && t && c === '200').map(([f, t]) => [new RegExp(`^${f.replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '.*')}/?$`), t]) : [];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain' };
createServer((req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.includes('..')) { res.writeHead(400).end(); return; }
  p = rules.find(([re]) => re.test(p))?.[1] ?? p;
  let f = join(dir, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f) && existsSync(f + '.html')) f += '.html';
  if (!existsSync(f)) { res.writeHead(404).end('not found'); return; }
  let body = readFileSync(f); const type = types[extname(f)] ?? 'application/octet-stream';
  const h = { 'content-type': type, 'cache-control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (/text|javascript|json|svg/.test(type) && /gzip/.test(req.headers['accept-encoding'] ?? '')) { body = gzipSync(body, { level: 6 }); h['content-encoding'] = 'gzip'; h.vary = 'accept-encoding'; }
  res.writeHead(200, h).end(body);
}).listen(port, '127.0.0.1', () => console.log(`serving ${dir} on http://127.0.0.1:${port}`));
