// What a built page's first-load JS is made of, per source file: the head scripts (classic <script src> and inline
// scripts), the page's module script, its static imports and its modulepreloads. Each file is gzipped at level 9 on its
// own; a chunk's gzip size is shared among its sources in proportion to the minified characters each source map
// segment covers. Needs a build with source maps (vite build --sourcemap). Dynamic imports are not followed.
//   node bench/bytes/attr.mjs <dist-dir> <page.html>
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { SourceMapConsumer } = require('source-map-js');
const [dist0, page] = process.argv.slice(2); const dist = resolve(dist0);
const html = readFileSync(join(dist, page), 'utf8');
const gz = (s) => gzipSync(Buffer.from(s), { level: 9 }).length;
const seen = new Set(); const files = [];
const add = (p) => { if (!p || seen.has(p) || !existsSync(p)) return; seen.add(p); files.push(p);
  const js = readFileSync(p, 'utf8');
  for (const m of js.matchAll(/(?:^|[;}\n\s])import\s*(?:[\w$*{}\s,]+?\s*from\s*)?["'`](\.{1,2}\/[^"'`]+)["'`]/g)) add(resolve(dirname(p), m[1]));
  for (const m of js.matchAll(/export\s*(?:\*|\{[^}]*\})\s*from\s*["'`](\.{1,2}\/[^"'`]+)["'`]/g)) add(resolve(dirname(p), m[1]));
};
const head = [];
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
  const src = /src="([^"]+)"/.exec(m[1])?.[1];
  const mod = /type="module"/.test(m[1]);
  // (a classic script with a map, the lean back end's per page (LEAN_MAP=1, compose.mjs): by its sources too)
  if (src) { const p = join(dist, src); if (mod || existsSync(p + '.map')) add(p); else head.push(p); }
  else if (m[2].trim() && !/importmap|application\/json|speculationrules/.test(m[1])) head.push({ inline: m[2] });
}
for (const m of html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)) add(join(dist, m[1]));
const by = new Map(); let total = 0;
const bump = (k, v) => by.set(k, (by.get(k) ?? 0) + v);
for (const h of head) { const t = typeof h === 'string' ? readFileSync(h, 'utf8') : h.inline; const g = gz(t); total += g; bump('HEAD ' + (typeof h === 'string' ? h.split('/').pop().replace(/-[\w-]{8}\.js$/, '') : 'inline'), g); }
for (const f of files) {
  let js = readFileSync(f, 'utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '');
  const g = gz(js); total += g;
  const mapf = f + '.map';
  if (!existsSync(mapf)) { bump('?nomap ' + f.split('/').pop(), g); continue; }
  const c = new SourceMapConsumer(JSON.parse(readFileSync(mapf, 'utf8')));
  const lines = js.split('\n'); const owner = lines.map((l) => new Array(l.length).fill(null));
  const ms = []; c.eachMapping((m) => ms.push(m));
  ms.sort((a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn);
  for (let i = 0; i < ms.length; i++) { const m = ms[i], n = ms[i + 1];
    const end = n && n.generatedLine === m.generatedLine ? n.generatedColumn : (lines[m.generatedLine - 1]?.length ?? 0);
    const row = owner[m.generatedLine - 1]; if (!row) continue;
    for (let k = m.generatedColumn; k < end; k++) row[k] = m.source; }
  const cnt = new Map(); let n = 0;
  for (const row of owner) for (const s of row) { const k = s ?? '(unmapped ' + f.split('/').pop().replace(/-[\w-]{8}\.js$/, '') + ')'; cnt.set(k, (cnt.get(k) ?? 0) + 1); n++; }
  for (const [k, v] of cnt) bump(k.replace(/^.*\/(dist|src|bench\/direct|node_modules)\//, '$1/'), g * v / n);
}
const rows = [...by].sort((a, b) => b[1] - a[1]);
for (const [k, v] of rows) if (v > 50) console.log((v / 1000).toFixed(2).padStart(6), k);
console.log((total / 1000).toFixed(2).padStart(6), 'TOTAL (gzip each file)');
