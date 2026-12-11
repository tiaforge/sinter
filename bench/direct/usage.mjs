// what each page uses of the optional parts of the direct runtime, from its raw page module (dumpraw)
import fs from 'node:fs';
const dir = process.argv[2];
for (const f of fs.readdirSync(dir).filter((f) => f.startsWith('raw-') && !f.startsWith('raw-de'))) {
  const src = fs.readFileSync(dir + '/' + f, 'utf8');
  const m = /const ir = (\{.*?\});\n/s.exec(src); if (!m) continue;
  const ir = JSON.parse(m[1]), fns = /const fns = \[(.*?)\];\n/s.exec(src)?.[1] ?? '';
  const acts = ir.actions ?? [];
  const u = {
    actions: acts.length,
    writeThrough: acts.filter((a) => a.ap).length,
    nested: acts.filter((a) => a.ap?.nt).length + (/\$f\.(remove|upsert|merge)\(\[/.test(fns) ? 1 : 0),
    optimistic: acts.filter((a) => a.optimistic != null).length,
    resources: ir.resources.length,
    paged: ir.resources.filter((r) => r.paginate).length,
    syncs: (ir.syncs ?? []).length,
    typing: (fns.match(/\$u\([^)]*, [23]\)/g) ?? []).length,
    versions: /runtime\/versions/.test(src),
    lists: (src.match(/"k":"for"/g) ?? []).length,
  };
  console.log(f.replace(/^raw-|_html_js\.js$|_index/g, '').padEnd(14), JSON.stringify(u));
}
