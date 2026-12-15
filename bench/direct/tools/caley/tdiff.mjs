import fs from 'node:fs';
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
for (const p of Object.keys(a)) {
  const la = a[p].split('\n'), lb = (b[p] ?? '').split('\n');
  const d = []; const n = Math.max(la.length, lb.length);
  if (la.length != lb.length) d.push(`line count ${la.length} vs ${lb.length}`);
  for (let i = 0; i < n && d.length < 6; i++) if (la[i] !== lb[i]) d.push(`  ${i}: ${JSON.stringify(la[i])} | ${JSON.stringify(lb[i])}`);
  console.log(p, a[p].length, (b[p] ?? '').length, d.length ? '\n' + d.join('\n') : 'identical');
}
