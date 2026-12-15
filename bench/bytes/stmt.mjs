// gzip cost of each top-level statement of a minified IIFE (a lean classic script): the whole file's gzip minus its gzip without it
//   node bench/bytes/stmt.mjs <script.js> [rows]
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const acorn = createRequire('/home/user/sinter/')('acorn');
const js = readFileSync(process.argv[2], 'utf8'), g = (s) => gzipSync(s, { level: 9 }).length, all = g(js);
const ast = acorn.parse(js, { ecmaVersion: 'latest' });
const fn = ast.body[0].expression.callee ?? ast.body[0].expression; // (function(){...})()
const body = (fn.body ?? fn.callee.body).body;
const rows = [];
for (const st of body) {
  const parts = st.type == 'VariableDeclaration' ? st.declarations.map((d) => [d.start, d.end, d.id.name]) : [[st.start, st.end, st.id?.name ?? st.type]];
  for (const [a, b, n] of parts) rows.push([all - g(js.slice(0, a) + js.slice(b)), b - a, n, js.slice(a, a + 70)]);
}
rows.sort((x, y) => y[0] - x[0]);
for (const r of rows.slice(0, +(process.argv[3] ?? 40))) console.log(String(r[0]).padStart(5), String(r[1]).padStart(6), r[3].replace(/\n/g, ' '));
console.log('total gzip', all);
