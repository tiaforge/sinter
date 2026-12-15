// One source file's share (DECL=1: per top-level declaration) of a built chunk, split by the file's `// ---- <section>` comments: minified characters
// and gzip (the chunk's gzip size shared in proportion to characters, as attr.mjs does). Needs the chunk's .map.
//   node bench/bytes/sections.mjs <chunk.js> <source-path-suffix>
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const { SourceMapConsumer } = createRequire(import.meta.url)('source-map-js');
const [chunk, suffix] = process.argv.slice(2);
const js = readFileSync(chunk, 'utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '');
const map = JSON.parse(readFileSync(chunk + '.map', 'utf8'));
const c = new SourceMapConsumer(map);
const si = map.sources.findIndex((s) => s.endsWith(suffix));
const src = (map.sourcesContent[si] ?? '').split('\n');
// DECL=1: by top-level declaration instead of section
const secs = []; src.forEach((l, i) => { const m = process.env.DECL ? /^(?:export )?(?:async )?(?:const|let|function\*?|class) (\w+)/.exec(l) : /^\/\/ ---- (.*)/.exec(l); if (m) secs.push([i + 1, m[1]]); });
const secOf = (line) => { let s = '(top)'; for (const [l, n] of secs) if (l <= line) s = n; return s; };
const g = gzipSync(js, { level: 9 }).length;
const lines = js.split('\n'); const ms = []; c.eachMapping((m) => ms.push(m));
ms.sort((a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn);
const cnt = new Map(); let total = 0;
for (const l of lines) total += l.length;
for (let i = 0; i < ms.length; i++) { const m = ms[i], n = ms[i + 1];
  const end = n && n.generatedLine === m.generatedLine ? n.generatedColumn : lines[m.generatedLine - 1].length;
  if (!m.source || !m.source.endsWith(suffix)) continue;
  const k = secOf(m.originalLine); cnt.set(k, (cnt.get(k) ?? 0) + (end - m.generatedColumn)); }
let sum = 0;
for (const [k, v] of [...cnt].sort((a, b) => b[1] - a[1])) { sum += v; console.log((g * v / total / 1000).toFixed(2).padStart(6), (v / 1000).toFixed(1).padStart(6), 'min', k); }
console.log((g * sum / total / 1000).toFixed(2).padStart(6), (sum / 1000).toFixed(1).padStart(6), 'min TOTAL', suffix);
