// a chunk's modules (the `// path` lines of an unminified build), each minified on its own (whitespace and local
// names only, nothing dropped) and gzipped: roughly what each costs in the minified chunk. node regions.mjs <chunk.js>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import zlib from 'node:zlib';
const { minifySync } = createRequire(process.cwd() + '/')('rolldown/experimental');
const src = fs.readFileSync(process.argv[2], 'utf8').split('\n'), marks = [];
src.forEach((l, i) => { if (/^\/\/ (\.\.|\\0)/.test(l)) marks.push([i, l.slice(3)]); });
let tot = 0; const rows = [];
for (let k = 0; k < marks.length; k++) {
  const [a, name] = marks[k], b = k + 1 < marks.length ? marks[k + 1][0] : src.length;
  const code = src.slice(a, b).join('\n').replace(/^export \{[\s\S]*?\};?\s*$/m, '');
  let min;
  try { min = minifySync('x.js', `(()=>{${code}\n})`, { compress: false, mangle: true }).code; } catch (e) { min = code; }
  const g = zlib.gzipSync(min, { level: 9 }).length; tot += g;
  rows.push([name.replace(/^.*\/(dist|direct)\//, '$1/'), min.length, g]);
}
rows.sort((x, y) => y[2] - x[2]);
for (const r of rows) console.log(r[0].padEnd(36), (r[1] / 1000).toFixed(1).padStart(6), (r[2] / 1000).toFixed(1).padStart(6));
console.log('sum of parts, gzip each', (tot / 1000).toFixed(1));
