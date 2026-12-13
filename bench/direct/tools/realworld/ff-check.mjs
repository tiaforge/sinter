// The first frame against the page's first render in the RealWorld e2e (run-e2e.sh, FF_CHECK=1, the default): every
// page of the build that has a first frame (src/lean/ff.ts) reports, as it mounts, whether the body the first frame drew
// is what the page's first render left on all the first frame drew (src/lean/ff-check.ts `ffDiff`; again after a
// microtask before it counts as a difference); the suite fails on any difference, or when no page reported.
//   node ff-check.mjs inject <dist> <port>   a script first in each page's head: the hook, reporting to 127.0.0.1:<port>
//   node ff-check.mjs serve <log> <port>     the collector: each report a line of <log>
//   node ff-check.mjs report <log>           the summary; exit 1 on a difference or no report
import { appendFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [cmd, a, port] = process.argv.slice(2);
const repo = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

if (cmd == 'inject') {
  // (ff-check.ts is plain JavaScript but for its `export`)
  const diff = readFileSync(join(repo, 'src/lean/ff-check.ts'), 'utf8').replace(/^\/\/.*\n/gm, '').replace(/^export /m, '');
  const hook = `<script>(() => {
${diff}
window.__snFFDebug = true;
const sn = globalThis[Symbol.for('sinter')] ??= {}, at = location.pathname + location.search;
const post = (o) => { try { navigator.sendBeacon('http://127.0.0.1:${port}/', JSON.stringify({ page: at, ...o })); } catch {} };
let f = null;
Object.defineProperty(sn, 'ff', { configurable: true, get: () => f, set(v) {
  if (typeof v != 'function') { f = v; return; }
  const first = document.body.innerHTML, drew = sn.drew, drawn = !!drew && !drew.no.includes(-1);
  f = () => { const k = v(); return () => {
    k?.();
    if (!ffDiff(first, document.body.innerHTML, drew)) return post({ ok: 1, drawn });
    queueMicrotask(() => { const d = ffDiff(first, document.body.innerHTML, drew); post(d ? { ok: 0, why: d } : { ok: 1, drawn }); });
  }; };
} });
})();</script>`;
  let n = 0;
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.html')) { const h = readFileSync(p, 'utf8'); if (h.includes('-ff-')) { writeFileSync(p, h.replace(/<head>/i, (m) => m + hook)); n++; } } } };
  walk(a);
  console.log(`ff-check: hook in ${n} page(s) with a first frame`);
} else if (cmd == 'serve') {
  createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { if (b) appendFileSync(a, b.replace(/\n/g, ' ') + '\n'); res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }); res.end(); });
  }).listen(+port, '127.0.0.1');
} else if (cmd == 'report') {
  const lines = readFileSync(a, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const bad = lines.filter((l) => !l.ok), pages = new Set(lines.map((l) => l.page.replace(/\?.*$/, '')));
  console.log(`\nFIRST FRAME checked=${lines.length} drawn=${lines.filter((l) => l.drawn).length} pages=${pages.size} differ=${bad.length}`);
  for (const l of bad.slice(0, 10)) console.log(`  ${l.page}\n${l.why.replace(/^/gm, '    ')}`);
  process.exit(bad.length || !lines.length ? 1 : 0);
} else {
  console.error('usage: ff-check.mjs inject <dist> <port> | serve <log> <port> | report <log>');
  process.exit(2);
}
