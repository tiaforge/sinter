import fs from 'node:fs';
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
for (const p of Object.keys(a)) {
  const da = a[p].dialogs, db = b[p].dialogs; let bad = 0;
  da.forEach((d, i) => { const e = db[i] ?? {}; for (const k of ['id', 'text', 'els', 'fields', 'attrs']) if (d[k] !== e[k]) { bad++; if (bad < 4) console.log(`  ${p} dialog ${i} #${d.id} ${k}: ${JSON.stringify(String(d[k]).slice(0, 100))} | ${JSON.stringify(String(e[k]).slice(0, 100))}`); } });
  console.log(p, da.length, db.length, bad ? `${bad} DIFFERENCES` : 'identical', 'errors', a[p].errors.length, b[p].errors.length);
}
