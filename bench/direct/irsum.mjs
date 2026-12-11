// summary of a raw page module's IR: resources, actions, roots/templates binding kinds
import fs from 'node:fs';
const code = fs.readFileSync(process.argv[2], 'utf8');
const ir = JSON.parse(code.match(/^const ir = (.*);$/m)[1]);
const short = (o) => JSON.stringify(o, (k, v) => (k == 'd' || k == 'w' || k == 'deps' || k == 'at' ? undefined : v));
console.log('top:', Object.keys(ir).filter((k) => !['resources', 'roots', 'templates', 'actions', 'ps'].includes(k)).map((k) => k + '=' + JSON.stringify(ir[k])).join(' '));
for (const r of ir.resources) console.log('res', short(r));
for (const a of ir.actions) console.log('act', short(a));
const kinds = {};
for (const nd of [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)]) for (const b of nd.b) kinds[b.k] = (kinds[b.k] || 0) + 1;
console.log('kinds', JSON.stringify(kinds), 'templates', ir.templates.length, 'roots', ir.roots.length);
for (const [i, t] of ir.templates.entries()) { const x = { ...t }; delete x.nodes; console.log('tpl', i, short(x), t.nodes.filter((n) => n.state != null || n.dl).map((n) => short({ ...n, b: undefined }))); }
for (const nd of ir.roots) if (nd.state != null || nd.dl) console.log('root', short({ ...nd, b: undefined }));
for (const nd of [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)]) for (const b of nd.b) if (['cmp', 'imp', 'ch', 'prop', 'style'].includes(b.k) || b.x != null && b.k == 'on' || b.e || b.ms) console.log('b', nd.tag, short(b));
