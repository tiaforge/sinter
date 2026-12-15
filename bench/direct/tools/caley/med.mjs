// medians from mount json files: node med.mjs <minRun> <file>...   (runs < minRun of the FIRST file are dropped)
import fs from 'node:fs';
const [minRun, ...files] = process.argv.slice(2);
let res = [];
files.forEach((f, i) => { for (const x of JSON.parse(fs.readFileSync(f, 'utf8'))) if (i > 0 || x.run >= +minRun) res.push(x); });
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const paths = [...new Set(res.map((x) => x.path))], names = [...new Set(res.map((x) => x.name))];
console.log('| page | build | n | script | task | settled | settled min..max | LCP | errors |');
for (const p of paths) for (const n of names) {
  const xs = res.filter((x) => x.path == p && x.name == n), f = (k) => med(xs.map((x) => x[k])).toFixed(0);
  const s = xs.map((x) => x.settled);
  console.log(`| ${p} | ${n} | ${xs.length} | ${f('script')} | ${f('task')} | ${f('settled')} | ${Math.min(...s).toFixed(0)}..${Math.max(...s).toFixed(0)} | ${f('lcp')} | ${xs.reduce((a, x) => a + x.errors, 0)} |`);
}
