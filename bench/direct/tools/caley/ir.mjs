// IR feature inventory of Caley's page modules.
// usage: node ir.mjs <unminified dist> <minified dist> [lang] [--json out.json]
// Finds each page's module (the chunk holding `// \0/@sinter/<lang>/<page>/index.html.js`), parses it, and evaluates
// the `$page` object literal's `ir` (data only) and the `fns`/`features` sources; resolves every imported binding of the
// page module to the source module that defines it.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseAst } from '/tmp/claude-0/s/685324023975/scratchpad/caley/frontend/node_modules/vite/dist/node/index.js';

const [UNMIN, MIN, LANG = 'en'] = process.argv.slice(2);
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const gz = (s) => gzipSync(s, { level: 9 }).length;
const PAGES = { login: '', calendar: 'calendar/', tasks: 'tasks/', contacts: 'contacts/', mail: 'mail/', mailView: 'mail/view/', search: 'search/', settings: 'settings/' };

const files = (dir) => readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js')).map((f) => ({ f, code: readFileSync(join(dir, 'assets', f), 'utf8') }));
const U = files(UNMIN), M = files(MIN);

const short = (p) => p.replace(/^(\.\.\/)+home\/user\/sinter\//, 'sinter/').replace(/^node_modules\//, '');
// the source module (region) of a chunk's local declaration
function declModule(chunk, local) {
  const lines = chunk.code.split('\n');
  let cur = '(chunk)';
  const re = new RegExp(`^\\s*(?:export\\s+)?(?:var|let|const|function\\*?|async function|class)\\s+${local.replace(/\$/g, '\\$')}(?![\\w$])`);
  for (const l of lines) {
    const m = /^\s*\/\/ ([^\s]+)$/.exec(l);
    if (m) cur = m[1];
    else if (re.test(l)) return short(cur);
  }
  return short(cur) + '?';
}
function resolveImport(fromFile, alias) {
  const chunk = U.find((c) => c.f === fromFile);
  if (!chunk) return '?';
  const ex = /export\s*\{([^}]*)\}\s*;?\s*$/.exec(chunk.code.trim());
  // re-export stubs: `export { a as b } from "./x.js"`
  const re = /export\s*\{([^}]*)\}\s*from\s*"\.\/([^"]+)"/.exec(chunk.code);
  if (re) {
    for (const s of re[1].split(',')) { const [l, a = l] = s.trim().split(/\s+as\s+/); if (a === alias) return resolveImport(re[2], l); }
  }
  if (!ex) return '?';
  for (const s of ex[1].split(',')) {
    const [l, a = l] = s.trim().split(/\s+as\s+/);
    if (a === alias) {
      // imported then re-exported?
      const imp = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*"\\./([^"]+)"`, 'g');
      for (const m of chunk.code.matchAll(imp)) for (const s2 of m[1].split(',')) { const [l2, a2 = l2] = s2.trim().split(/\s+as\s+/); if (a2 === l) return resolveImport(m[2], l2); }
      return declModule(chunk, l);
    }
  }
  return '?';
}

function pageObject(code) {
  const ast = parseAst(code);
  let obj = null, imports = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object' || obj) return;
    if (n.type === 'ObjectExpression' && n.properties.some((p) => p.key?.name === 'ir' || p.key?.value === 'ir') && n.properties.some((p) => p.key?.name === 'fns' || p.key?.value === 'fns')) { obj = n; return; }
    for (const k in n) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  for (const s of ast.body) {
    if (s.type === 'ImportDeclaration') imports.push({ from: s.source.value.replace(/^\.\//, ''), names: s.specifiers.map((sp) => ({ local: sp.local.name, imported: sp.imported?.name ?? sp.imported?.value ?? 'default' })) });
    else walk(s);
  }
  const prop = (k) => obj.properties.find((p) => (p.key?.name ?? p.key?.value) === k).value;
  const src = (n) => code.slice(n.start, n.end);
  const ir = Function(`return (${src(prop('ir'))})`)();
  const fns = prop('fns').elements.map(src);
  const features = prop('features').elements.map(src);
  return { ir, fns, features, imports, objSrc: src(obj), irSrc: src(prop('ir')) };
}

const inc = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
function inventory(ir) {
  const inv = { roots: ir.roots.length, templates: ir.templates.length, nodes: 0, bindings: 0, kinds: {}, bflags: {}, tflags: {}, nflags: {}, onEvents: {}, modelKinds: {}, res: {}, resFields: {}, paginate: {}, syncs: 0, syncEvents: 0, syncOps: {}, syncFields: {}, act: 0, actFields: {}, methods: {}, concurrency: {}, retry: {}, top: {} };
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)];
  inv.nodes = nodes.length;
  for (const n of nodes) {
    for (const k of ['state', 'persist', 'dl', 'cl']) if (n[k] != null) inc(inv.nflags, k);
    for (const b of n.b) {
      inv.bindings++; inc(inv.kinds, b.k);
      for (const f of ['e', 's', 'ms', 'q', 'm', 'i', 'g', 'r', 'p', 'w']) if (b[f] != null) inc(inv.bflags, f);
      if (b.k === 'on') inc(inv.onEvents, b.n + (b.x != null ? '(action)' : ''));
      if (b.k === 'model') inc(inv.modelKinds, b.n);
      if (b.k === 'if' && b.z != null) inc(inv.bflags, 'if+else');
    }
  }
  for (const t of ir.templates) for (const k of ['o', 'a', 'tx', 'dv', 'w', 'sm', 'ri', 'item', 'key', 'keyFields', 'find', 'make']) if (t[k] != null) inc(inv.tflags, k);
  inv.res = ir.resources.length;
  for (const r of ir.resources) {
    for (const k of Object.keys(r)) if (!['name', 'u', 'src', 'at'].includes(k)) inc(inv.resFields, k);
    if (r.paginate) inc(inv.paginate, r.paginate.mode);
  }
  for (const s of ir.syncs ?? []) {
    inv.syncs++; inv.syncEvents += s.events.length;
    for (const k of Object.keys(s)) if (!['events', 'u', 'src'].includes(k)) inc(inv.syncFields, k);
    for (const e of s.events) inc(inv.syncOps, e.op ?? 'then-only');
  }
  inv.act = ir.actions.length;
  for (const a of ir.actions) {
    inc(inv.methods, a.method); inc(inv.concurrency, a.concurrency);
    for (const k of Object.keys(a)) if (!['method', 'concurrency', 'u', 'url', 'at'].includes(k)) inc(inv.actFields, k);
    if (a.ap?.t) inc(inv.actFields, 'ap.t(spec)');
    if (a.ap?.nt) inc(inv.actFields, 'ap.nt(nested)');
    if (a.retry) inc(inv.retry, a.retry);
  }
  for (const k of ['si', 'tw', 'po', 'now', 'path', 'urlArrays', 'urlReads', 'lm', 'cp', 'sg', 'ev', 'lf']) if (ir[k] != null) inv.top[k] = Array.isArray(ir[k]) ? (k === 'ev' || k === 'urlReads' || k === 'urlArrays' || k === 'path' ? ir[k] : ir[k].length) : ir[k];
  inv.psNodes = ir.ps?.p.length ?? 0;
  return inv;
}

const out = {};
for (const [page, rel] of Object.entries(PAGES)) {
  const marker = `// \\0/@sinter/${LANG}/${rel}index.html.js`;
  const uc = U.find((c) => c.code.includes(marker));
  const u = pageObject(uc.code);
  // minified twin: same IR (compare JSON)
  const irJson = JSON.stringify(u.ir);
  let mm = null, mc = null;
  for (const c of M.filter((c) => /\bfns:\[/.test(c.code))) {
    try { const p = pageObject(c.code); if (JSON.stringify(p.ir) === irJson) { mm = p; mc = c; break; } } catch {}
  }
  // what the page module imports: by source module
  const imported = [];
  for (const imp of u.imports) for (const n of imp.names) imported.push({ local: n.local, module: resolveImport(imp.from, n.imported), chunk: imp.from });
  const sideEffect = u.imports.filter((i) => !i.names.length).map((i) => i.from);
  const featureMods = u.features.map((f) => ({ name: f, module: imported.find((i) => i.local === f)?.module ?? '(local)' }));
  const used = (l) => new RegExp(`(?<![\\w$])${l.replace(/\$/g, '\\$')}(?![\\w$])`).test(u.objSrc);
  out[page] = {
    chunk: uc.f, minChunk: mc?.f,
    fns: u.fns.length, fnsSrcUnmin: u.fns.reduce((a, s) => a + s.length, 0), fnsSrcMin: mm ? mm.fns.reduce((a, s) => a + s.length, 0) : null,
    fnsMinGz: mm ? gz(mm.fns.join(',')) : null,
    irJsonRaw: irJson.length, irJsonGz: gz(irJson), irMinSrc: mm?.irSrc.length, pageChunkMin: mc?.code.length, pageChunkMinGz: mc ? gz(mc.code) : null,
    features: featureMods,
    imports: imported.map((i) => ({ ...i, usedInPage: used(i.local) })),
    sideEffectImports: sideEffect,
    inv: inventory(u.ir),
    resources: u.ir.resources.map((r) => ({ name: r.name, fields: Object.keys(r).filter((k) => !['name', 'u', 'src'].includes(k)), paginate: r.paginate?.mode })),
    actions: u.ir.actions.map((a) => ({ method: a.method, concurrency: a.concurrency, fields: Object.keys(a).filter((k) => !['method', 'concurrency', 'u', 'url'].includes(k)), retry: a.retry })),
    syncs: (u.ir.syncs ?? []).map((s) => ({ fields: Object.keys(s).filter((k) => k !== 'events'), events: s.events.map((e) => `${e.name}:${e.op ?? 'then'}${e.resource ? '→' + e.resource : ''}`) })),
  };
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(out, null, 1));

// markdown
const P = Object.keys(out);
const row = (c) => '| ' + c.join(' | ') + ' |';
const table = (title, keys, get) => {
  const L = [`#### ${title}`, row(['', ...P]), row(Array(P.length + 1).fill('---'))];
  for (const k of keys) L.push(row([k, ...P.map((p) => { const v = get(out[p], k); return v == null || v === 0 ? '-' : typeof v === 'object' ? JSON.stringify(v) : v; })]));
  return L.join('\n');
};
const union = (f) => [...new Set(P.flatMap((p) => Object.keys(f(out[p]))))].sort();
const lines = [];
lines.push(table('Sizes', ['fns', 'fnsSrcUnmin', 'fnsSrcMin', 'fnsMinGz', 'irJsonRaw', 'irJsonGz', 'pageChunkMin', 'pageChunkMinGz'], (o, k) => o[k]));
lines.push('');
lines.push(table('Structure', ['roots', 'templates', 'nodes', 'bindings', 'psNodes', 'res', 'syncs', 'syncEvents', 'act'], (o, k) => o.inv[k]));
lines.push('');
lines.push(table('Bindings by kind', ['text', 'attr', 'class', 'style', 'show', 'model', 'prop', 'for', 'if', 'on', 'ch', 'cmp', 'imp'], (o, k) => o.inv.kinds[k]));
lines.push('');
lines.push(table('Binding flags (e=$el, s=selection, ms=debounce, q=key filter, m=key mods, i=index, g=style group, r=ref, p=persist, w=writes)', union((o) => o.inv.bflags), (o, k) => o.inv.bflags[k]));
lines.push('');
lines.push(table('Template flags', union((o) => o.inv.tflags), (o, k) => o.inv.tflags[k]));
lines.push('');
lines.push(table('Node flags', union((o) => o.inv.nflags), (o, k) => o.inv.nflags[k]));
lines.push('');
lines.push(table('Resource fields (count of resources using each)', union((o) => o.inv.resFields), (o, k) => o.inv.resFields[k]));
lines.push('');
lines.push(table('Paginate modes', union((o) => o.inv.paginate), (o, k) => o.inv.paginate[k]));
lines.push('');
lines.push(table('Sync fields and event ops', [...union((o) => o.inv.syncFields), ...union((o) => o.inv.syncOps).map((k) => 'op:' + k)], (o, k) => k.startsWith('op:') ? o.inv.syncOps[k.slice(3)] : o.inv.syncFields[k]));
lines.push('');
lines.push(table('Actions: methods, concurrency, fields', [...union((o) => o.inv.methods).map((k) => 'method:' + k), ...union((o) => o.inv.concurrency).map((k) => 'conc:' + k), ...union((o) => o.inv.actFields)], (o, k) => k.startsWith('method:') ? o.inv.methods[k.slice(7)] : k.startsWith('conc:') ? o.inv.concurrency[k.slice(5)] : o.inv.actFields[k]));
lines.push('');
lines.push(table('Top-level IR flags', ['si', 'tw', 'po', 'now', 'path', 'urlArrays', 'urlReads', 'lm', 'cp', 'sg', 'ev'], (o, k) => o.inv.top[k]));
lines.push('');
lines.push('#### `features: [...]` passed to mount (source module)');
for (const p of P) lines.push(`- **${p}**: ${out[p].features.map((f) => `${f.name} (${f.module})`).join(', ')}`);
lines.push('');
lines.push('#### Other bindings the page module imports from sinter (runtime / generated) modules');
for (const p of P) lines.push(`- **${p}**: ${out[p].imports.filter((i) => /^sinter\/|\\0\/@sinter/.test(i.module) && !out[p].features.some((f) => f.name === i.local)).map((i) => `${i.local} (${i.module})`).join(', ')}`);
lines.push('');
lines.push('#### Library components / app imports (count by source package)');
for (const p of P) {
  const by = {};
  for (const i of out[p].imports) { const m = i.module.startsWith('sinter/') || i.module.includes('@sinter') ? null : i.module.startsWith('@tiavision/sinter-alloy') ? 'alloy' : i.module.startsWith('@tiavision/sinter-mail') ? 'sinter-mail' : 'app'; if (m) (by[m] ??= []).push(i.local); }
  lines.push(`- **${p}**: ${Object.entries(by).map(([k, v]) => `${k} ${v.length} (${v.slice(0, 12).join(', ')}${v.length > 12 ? ', …' : ''})`).join('; ')}; side-effect imports: ${out[p].sideEffectImports.join(', ')}`);
}
console.log(lines.join('\n'));
