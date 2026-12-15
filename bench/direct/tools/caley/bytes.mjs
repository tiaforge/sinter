// Per-page first-load bytes for Caley's built pages, split by origin.
// usage: node bytes.mjs <minified dist> <unminified dist> [lang] [--json out.json]
// The minified build has no module boundaries, so each minified chunk is matched to its twin in the
// unminified build (same name prefix, same import/export shape) and its bytes are apportioned to
// categories by the twin's per-module (`// path` region) raw byte shares.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [MIN, UNMIN, LANG = 'en'] = process.argv.slice(2);
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const gz = (b) => gzipSync(b, { level: 9 }).length;

const PAGES = { login: '', calendar: 'calendar/', tasks: 'tasks/', contacts: 'contacts/', mail: 'mail/', mailView: 'mail/view/', search: 'search/', settings: 'settings/' };

const FEATURES = new Set(['back', 'backoff', 'cache', 'call', 'components', 'confirm', 'debounce', 'for', 'form', 'fields', 'keys', 'lazy', 'lets', 'links', 'location', 'models',
  'navigate', 'nested', 'optimistic', 'options', 'paginate', 'persist', 'query-links', 'select', 'sse', 'sse-handover', 'swap', 'swap-run', 'typing', 'versions',
  'vt-types', 'write-through', 'refresh', 'transition', 'signed-in', 'computed', 'prefetch', 'token', 'remote']);
const SINTER_LIB = new Set(['memo', 'messages', 'retry']);

function categorize(path, chunk) {
  if (/home\/user\/sinter\/dist\//.test(path)) {
    const m = /sinter\/dist\/(.*)\.js$/.exec(path)[1];
    if (m.startsWith('runtime/') || m === 'paths' || m === 'index' || m === 'early' || m === 'runtime-entry') return 'sinterCore';
    if (FEATURES.has(m)) return 'sinterFeature';
    if (SINTER_LIB.has(m)) return 'sinterLib';
    return 'sinterOther:' + m;
  }
  if (/^\\0\/@sinter\/(en|de)\//.test(path)) return 'pageModule';
  if (path === '\\0/@sinter/early-entry.js') return /^sinter-head-/.test(chunk) ? 'sinterCore' : 'pageModule';
  if (path === '\\0/@sinter/prefetch.js' || path === '\\0/@sinter/swap.js') return 'sinterFeature';
  if (path.startsWith('\\0/@sinter/component-base/')) {
    const n = path.slice('\\0/@sinter/component-base/'.length);
    return n.startsWith('alloy-') ? 'alloy' : n.startsWith('mail-') ? 'sinterMail' : 'app';
  }
  if (path.startsWith('\\0/@sinter/lazy/')) return 'glue';
  if (path.startsWith('\\0vite/')) return 'glue';
  if (path.includes('@tiavision/sinter-mail')) return 'sinterMail';
  if (path.includes('@tiavision/sinter-alloy')) return 'alloy';
  if (path.includes('node_modules/openpgp')) return 'openpgp';
  if (path.startsWith('src/')) return 'app';
  return 'other:' + path;
}

const REGION = /^\s*\/\/ ([^\s]+)$/;
function regions(name, code) {
  // chunks with no regions: message dictionaries (`<lang>-m-*`), re-export stubs
  const lines = code.split('\n');
  const out = new Map();
  let cur = null, pre = 0;
  for (const l of lines) {
    const m = REGION.exec(l);
    if (m && !m[1].startsWith('#')) { cur = categorize(m[1], name); continue; }
    const n = Buffer.byteLength(l) + 1;
    if (cur) out.set(cur, (out.get(cur) ?? 0) + n); else pre += n;
  }
  const fallback = /^(en|de)-m-/.test(name) ? 'messages' : out.size ? [...out.keys()][0] : 'glue';
  if (pre) out.set(fallback, (out.get(fallback) ?? 0) + pre);
  return out;
}

const IMPORT = /\b(?:import|export)\s*(?:[^();'"]*?\bfrom\s*)?["'](\.\/[^"']+\.js)["']/g;
const staticImports = (code) => [...code.matchAll(IMPORT)].map((m) => m[1].slice(2));
const prefix = (f) => f.replace(/-[\w-]{8}\.js$/, '');
const exportsOf = (code) => {
  const m = /export\s*\{([^}]*)\}\s*;?\s*$/.exec(code.trim());
  return m ? m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).sort().join(',') : '';
};

function load(dir) {
  const files = readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js'));
  const m = new Map();
  for (const f of files) {
    const code = readFileSync(join(dir, 'assets', f), 'utf8');
    m.set(f, { f, code, imports: staticImports(code) });
  }
  // shape signatures: prefix, exports, imported prefixes (recursively stable enough), size class not used
  for (const c of m.values()) c.sig = [prefix(c.f), exportsOf(c.code), c.imports.map(prefix).sort().join(',')].join('|');
  return m;
}

const min = load(MIN), unmin = load(UNMIN);
const bySig = new Map();
for (const c of unmin.values()) { const l = bySig.get(c.sig) ?? []; l.push(c); bySig.set(c.sig, l); }

// twin matching; ambiguous signatures (en/de twins of the same page, message chunks) are matched by
// language and then by relative size order
const twin = new Map();
const amb = [];
const groups = new Map();
for (const c of min.values()) { const l = groups.get(c.sig) ?? []; l.push(c); groups.set(c.sig, l); }
for (const [sig, ms] of groups) {
  const us = bySig.get(sig) ?? [];
  if (us.length === ms.length && us.length === 1) { twin.set(ms[0].f, us[0]); continue; }
  if (us.length !== ms.length) { amb.push(sig); continue; }
  // match by imported language dictionary/early name, then size rank
  const key = (c, all) => {
    const lang = /\$lang\("(\w+)"\)|\b(en|de)-m-/.exec(c.code); return (lang?.[1] ?? lang?.[2] ?? '');
  };
  const ms2 = [...ms].sort((a, b) => key(a).localeCompare(key(b)) || a.code.length - b.code.length);
  const us2 = [...us].sort((a, b) => key(a).localeCompare(key(b)) || a.code.length - b.code.length);
  ms2.forEach((c, i) => twin.set(c.f, us2[i]));
}
if (amb.length) console.error('unmatched signatures:', amb);

const breakdown = new Map(); // min chunk -> {cat: raw share}
function split(f) {
  if (breakdown.has(f)) return breakdown.get(f);
  const c = min.get(f), u = twin.get(f);
  const raw = Buffer.byteLength(c.code), g = gz(c.code);
  const regs = u ? regions(u.f, u.code) : new Map([[/^(en|de)-m-/.test(f) ? 'messages' : 'unknown', 1]]);
  const tot = [...regs.values()].reduce((a, b) => a + b, 0);
  const r = { raw, gz: g, unminRaw: u ? Buffer.byteLength(u.code) : 0, cats: {} };
  for (const [k, v] of regs) r.cats[k] = { raw: (raw * v) / tot, gz: (g * v) / tot, share: v / tot };
  breakdown.set(f, r);
  return r;
}

function closure(entries, graph) {
  const seen = new Set(), todo = [...entries];
  while (todo.length) { const f = todo.pop(); if (seen.has(f) || !graph.get(f)) continue; seen.add(f); todo.push(...graph.get(f).imports); }
  return seen;
}

const CATS = ['sinterCore', 'sinterFeature', 'sinterLib', 'pageModule', 'messages', 'sinterMail', 'alloy', 'app', 'glue'];
const result = {};
for (const [page, rel] of Object.entries(PAGES)) {
  const html = readFileSync(join(MIN, LANG, rel, 'index.html'), 'utf8');
  const attr = (re) => [...html.matchAll(re)].map((m) => m[1].replace(/^\/assets\//, ''));
  const moduleEntries = attr(/<script type="module"[^>]*src="([^"]+)"/g);
  const head = attr(/<script src="([^"]+)"/g);
  const preloads = attr(/<link rel="modulepreload"[^>]*href="([^"]+)"/g);
  const css = attr(/<link rel="stylesheet"[^>]*href="([^"]+)"/g);
  const graph = closure(moduleEntries, min);
  const extraPreload = preloads.filter((p) => !graph.has(p));
  const notPreloaded = [...graph].filter((p) => !preloads.includes(p) && !moduleEntries.includes(p));
  const sum = (files) => {
    const t = { raw: 0, gz: 0, cats: {} };
    for (const f of files) {
      const s = split(f); t.raw += s.raw; t.gz += s.gz;
      for (const [k, v] of Object.entries(s.cats)) { const o = (t.cats[k] ??= { raw: 0, gz: 0 }); o.raw += v.raw; o.gz += v.gz; }
    }
    return t;
  };
  const pageChunk = moduleEntries.find((f) => /var \$page\s*=|\bir:\{|\bfns:\[/.test(min.get(f).code)) ?? [...graph].find((f) => /\bfns:\[/.test(min.get(f).code));
  const cssBytes = css.map((f) => readFileSync(join(MIN, 'assets', f)));
  result[page] = {
    html: { raw: Buffer.byteLength(html), gz: gz(html) },
    entry: moduleEntries, pageChunk, chunks: [...graph].sort(), head, extraPreload, notPreloaded,
    module: sum(graph), early: sum(head),
    css: { files: css.length, raw: cssBytes.reduce((a, b) => a + b.length, 0), gzSum: cssBytes.reduce((a, b) => a + gz(b), 0) },
    pageModule: pageChunk ? { file: pageChunk, raw: split(pageChunk).raw, gz: split(pageChunk).gz, cats: split(pageChunk).cats } : null,
  };
}

const k = (n) => (n / 1000).toFixed(1);
const row = (cells) => '| ' + cells.join(' | ') + ' |';
const lines = [];
lines.push(`### Module JS loaded on first load (${LANG}; entry + static imports; minified raw / gzip kB; mixed chunks apportioned by unminified module shares)`);
lines.push(row(['page', 'chunks', 'total', ...CATS]));
lines.push(row(Array(CATS.length + 3).fill('---')));
for (const [p, r] of Object.entries(result)) lines.push(row([p, r.chunks.length, `${k(r.module.raw)} / **${k(r.module.gz)}**`, ...CATS.map((c) => r.module.cats[c] ? `${k(r.module.cats[c].raw)} / ${k(r.module.cats[c].gz)}` : '-')]));
lines.push('');
lines.push('### Early (classic `<script>` in head) JS, raw / gzip kB');
lines.push(row(['page', 'files', 'total', 'sinterCore', 'pageModule (early bindings)', 'app', 'sinterLib']));
lines.push(row(Array(7).fill('---')));
for (const [p, r] of Object.entries(result)) lines.push(row([p, r.head.join(' + '), `${k(r.early.raw)} / ${k(r.early.gz)}`, ...['sinterCore', 'pageModule', 'app', 'sinterLib'].map((c) => r.early.cats[c] ? `${k(r.early.cats[c].raw)} / ${k(r.early.cats[c].gz)}` : '-')]));
lines.push('');
lines.push('### Page module chunk, HTML and CSS, raw / gzip kB');
lines.push(row(['page', 'page module chunk', 'chunk raw / gz', 'of which page module', 'HTML raw / gz', 'CSS files', 'CSS raw / gz (sum per file)']));
lines.push(row(Array(7).fill('---')));
for (const [p, r] of Object.entries(result)) lines.push(row([p, r.pageModule?.file, `${k(r.pageModule.raw)} / ${k(r.pageModule.gz)}`, `${k(r.pageModule.cats.pageModule?.raw ?? 0)} / ${k(r.pageModule.cats.pageModule?.gz ?? 0)}`, `${k(r.html.raw)} / ${k(r.html.gz)}`, r.css.files, `${k(r.css.raw)} / ${k(r.css.gzSum)}`]));
lines.push('');
for (const [p, r] of Object.entries(result)) if (r.extraPreload.length || r.notPreloaded.length) lines.push(`- ${p}: modulepreload not in static graph: ${r.extraPreload.join(', ') || 'none'}; static graph not preloaded: ${r.notPreloaded.join(', ') || 'none'}`);
const other = new Set(); for (const r of breakdown.values()) for (const c of Object.keys(r.cats)) if (!CATS.includes(c)) other.add(c);
if (other.size) lines.push(`- other categories seen: ${[...other].join(', ')}`);
console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ result, chunks: Object.fromEntries(breakdown) }, null, 1));
