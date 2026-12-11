#!/usr/bin/env node
// Bytes each page of a built sinter app loads on first load, by kind. Knows nothing of sinter's chunk names.
//   node tools/realworld/bytes.mjs <dist-dir> [--json] [--chunks]
//
// Per page (every *.html at the top of <dist-dir>):
//   head   classic <script src> and inline <script> in the HTML (sinter's early/head scripts)
//   entry  the page's <script type=module src> (the page module: `ir` + `fns`; flagged if neither is found)
//   static every chunk reachable from the entry by static `import … from "./x.js"` / `import "./x.js"`, plus every
//          <link rel=modulepreload>; dynamic import() targets are not followed (reported as `lazy`, not in totals)
//   JS     head + entry + static; raw and gzip (zlib level 9, each file compressed on its own)
//   CSS    <link rel=stylesheet> outside <noscript> (gzip); `fonts` = stylesheets inside <noscript> (loaded later by JS)
//   HTML   the page itself
// By source (only if the build has *.js.map, e.g. tools/realworld/build.sh with SOURCEMAP=1): each JS chunk's characters are
// attributed to the source of their sourcemap segment, then scaled to the chunk's raw and gzip size:
//   runtime  sinter itself (…/sinter/dist|src/…, @tiaforge-ui/sinter) other than packages/
//   page     the app's .html sources (page, components, layouts: the compiled ir, fns, templates)
//   md       the markdown package (sinter-markdown, markdown-it…)
//   app      the app's own JS (src/*.js, apis.js…) and any other source
//   unmapped bytes no segment covers: in the page module counted as page (the compiler's generated ir/fns have no
//            source), in other chunks reported on their own (bundler glue, generated config modules)
// Without maps the split is per chunk: entry -> page, static -> runtime(+shared), head -> head.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const dist = resolve(args.find((a) => !a.startsWith('--')) ?? 'dist');
const asJson = args.includes('--json'), showChunks = args.includes('--chunks');
const gz = (buf) => gzipSync(buf, { level: 9 }).length;
const cache = new Map();
const file = (abs) => {
  if (!cache.has(abs)) {
    let buf = readFileSync(abs);
    // a --sourcemap build's trailing comment is not counted (same code as the build without maps)
    if (abs.endsWith('.js')) buf = Buffer.from(buf.toString('utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, ''));
    cache.set(abs, { abs, raw: buf.length, gzip: gz(buf), text: buf.toString('utf8') });
  }
  return cache.get(abs);
};
const urlToPath = (url, from) => {
  url = url.split(/[?#]/)[0];
  if (/^[a-z]+:\/\//i.test(url) || url.startsWith('//') || url.startsWith('data:')) return null;
  return url.startsWith('/') ? join(dist, url) : resolve(dirname(from), url);
};
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-:]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].slice(1).map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']));

// static and dynamic imports of a minified ES module (relative specifiers only)
function imports(js) {
  const stat = new Set(), dyn = new Set();
  for (const m of js.matchAll(/(?:^|[;}\n\s])import\s*(?:[\w$*{}\s,]+?\s*from\s*)?["'`](\.{1,2}\/[^"'`]+)["'`]/g)) stat.add(m[1]);
  for (const m of js.matchAll(/(?:^|[;}\n\s,])export\s*(?:\*|\{[^}]*\})\s*from\s*["'`](\.{1,2}\/[^"'`]+)["'`]/g)) stat.add(m[1]);
  for (const m of js.matchAll(/import\(\s*["'`](\.{1,2}\/[^"'`]+)["'`]\s*\)/g)) dyn.add(m[1]);
  // vite's __vite__mapDeps lists dynamic deps as "assets/x.js"
  for (const m of js.matchAll(/__vite__mapDeps=[^\n]*?\[([^\]]*)\]/g)) for (const s of m[1].matchAll(/["'`]([^"'`]+\.js)["'`]/g)) dyn.add('/' + s[1]);
  return { stat, dyn };
}

// --- sourcemap attribution
const B64 = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));
function vlq(str) {
  const out = []; let v = 0, shift = 0;
  for (const c of str) {
    const d = B64[c]; v += (d & 31) << shift;
    if (d & 32) shift += 5; else { out.push(v & 1 ? -(v >>> 1) : v >>> 1); v = 0; shift = 0; }
  }
  return out;
}
function classify(src) {
  const s = src.replace(/\\/g, '/');
  if (/sinter-markdown|markdown-it|\/mdast|micromark|entities\//.test(s)) return 'md';
  if (/\.html$/.test(s)) return 'page';
  if (/node_modules\/@tiaforge-ui\/sinter\//.test(s) || (/\/sinter\/(dist|src)\//.test(s) && !/\/packages\//.test(s))) return 'runtime';
  return 'app';
}
const CATS = ['runtime', 'page', 'md', 'app', 'unmapped'];
const split = new Map();
function bySource(f) {
  if (split.has(f.abs)) return split.get(f.abs);
  let res = null;
  const mapPath = f.abs + '.map';
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    const cats = map.sources.map((s) => classify(resolve(dirname(mapPath), map.sourceRoot ?? '', s)));
    const count = Object.fromEntries(CATS.map((c) => [c, 0]));
    const text = f.text.replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '');
    const lines = text.split('\n'), mlines = map.mappings.split(';');
    let srcIdx = 0;
    lines.forEach((line, i) => {
      const segs = [];
      let col = 0;
      for (const seg of (mlines[i] ?? '').split(',')) {
        if (!seg) continue;
        const v = vlq(seg); col += v[0];
        if (v.length >= 4) { srcIdx += v[1]; segs.push([col, cats[srcIdx]]); } else segs.push([col, 'unmapped']);
        // the remaining fields (line, column, name) accumulate but are not needed
      }
      // fields 2..4 are deltas across the whole map: keep srcIdx only (above); line/col deltas don't matter here
      if (!segs.length) { count.unmapped += line.length + 1; return; }
      count.unmapped += segs[0][0];
      segs.forEach(([c, cat], k) => { count[cat] += (k + 1 < segs.length ? segs[k + 1][0] : line.length + 1) - c; });
    });
    const total = Object.values(count).reduce((a, b) => a + b, 0) || 1;
    res = Object.fromEntries(CATS.map((c) => [c, { raw: f.raw * count[c] / total, gzip: f.gzip * count[c] / total }]));
  }
  split.set(f.abs, res);
  return res;
}

// --- pages
const pages = readdirSync(dist).filter((n) => n.endsWith('.html')).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
const report = [];
let haveMaps = true;
for (const name of pages) {
  const htmlPath = join(dist, name), html = readFileSync(htmlPath, 'utf8');
  const noscript = [...html.matchAll(/<noscript[\s\S]*?<\/noscript>/gi)].map((m) => [m.index, m.index + m[0].length]);
  const inNoscript = (i) => noscript.some(([a, b]) => i >= a && i < b);
  const head = [], entries = [], preload = [], css = [], fonts = [];
  let inline = { raw: 0, gzip: 0 };
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = attrs('<x ' + m[1] + '>');
    if (a.type && a.type !== 'module' && !/javascript/.test(a.type)) continue; // JSON data, templates
    if (a.src) { const p = urlToPath(a.src, htmlPath); if (p && existsSync(p)) (a.type === 'module' ? entries : head).push(p); }
    else if (m[2].trim()) { const b = Buffer.from(m[2]); inline = { raw: inline.raw + b.length, gzip: inline.gzip + gz(b) }; }
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]), rel = (a.rel ?? '').toLowerCase().split(/\s+/), p = a.href && urlToPath(a.href, htmlPath);
    if (!p || !existsSync(p)) continue;
    if (rel.includes('modulepreload')) preload.push(p);
    else if (rel.includes('stylesheet')) (inNoscript(m.index) ? fonts : css).push(p);
  }
  // static closure from the entries, plus modulepreloads (and their closure)
  const seen = new Set(), lazy = new Set();
  const visit = (p) => {
    if (seen.has(p) || !existsSync(p)) return; seen.add(p);
    const { stat, dyn } = imports(file(p).text);
    for (const s of stat) visit(s.startsWith('/') ? join(dist, s) : resolve(dirname(p), s));
    for (const s of dyn) lazy.add(s.startsWith('/') ? join(dist, s) : resolve(dirname(p), s));
  };
  entries.forEach(visit); preload.forEach(visit);
  const statics = [...seen].filter((p) => !entries.includes(p));
  const lazyOnly = [...lazy].filter((p) => !seen.has(p) && existsSync(p));
  // a lazy chunk's own static imports load with it: follow them, outside the first-load set
  const lazySeen = new Set();
  const visitLazy = (p) => { if (seen.has(p) || lazySeen.has(p) || !existsSync(p)) return; lazySeen.add(p); for (const s of imports(file(p).text).stat) visitLazy(resolve(dirname(p), s)); };
  lazyOnly.forEach(visitLazy);

  const sum = (ps) => ps.reduce((acc, p) => ({ raw: acc.raw + file(p).raw, gzip: acc.gzip + file(p).gzip }), { raw: 0, gzip: 0 });
  const add = (...xs) => xs.reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip }), { raw: 0, gzip: 0 });
  const headT = add(sum(head), inline), entryT = sum(entries), staticT = sum(statics);
  const pageFlag = entries.every((p) => /\bir\b/.test(file(p).text) && /\bfns\b/.test(file(p).text));
  // by source
  const src = Object.fromEntries(CATS.map((c) => [c, { raw: 0, gzip: 0 }]));
  for (const p of [...entries, ...statics]) {
    const s = bySource(file(p));
    if (!s) { haveMaps = false; const c = entries.includes(p) ? 'page' : 'runtime'; src[c] = add(src[c], file(p)); continue; }
    // the page module's unmapped code is the compiler's own output for the page (ir, fns): count it as page
    for (const c of CATS) { const to = c === 'unmapped' && entries.includes(p) ? 'page' : c; src[to] = add(src[to], s[c]); }
  }
  const rel = (p) => relative(dist, p);
  report.push({
    page: name,
    js: add(headT, entryT, staticT), head: headT, entry: entryT, static: staticT,
    bySource: src, lazy: sum([...lazySeen]),
    css: sum(css), fonts: sum(fonts), html: file(htmlPath) && { raw: file(htmlPath).raw, gzip: file(htmlPath).gzip },
    pageModuleHasIrFns: pageFlag,
    chunks: {
      head: head.map(rel), inlineScripts: inline, entry: entries.map(rel), static: statics.map(rel), lazy: [...lazySeen].map(rel), css: css.map(rel), fonts: fonts.map(rel),
      sizes: Object.fromEntries([...head, ...entries, ...statics, ...lazySeen, ...css, ...fonts].map((p) => [rel(p), { raw: file(p).raw, gzip: file(p).gzip,
        ...(p.endsWith('.js') && bySource(file(p)) ? { bySource: Object.fromEntries(Object.entries(bySource(file(p))).filter(([, v]) => v.raw >= 1).map(([c, v]) => [c, Math.round(v.raw)])) } : {}) }])),
    },
  });
}

if (asJson) { console.log(JSON.stringify({ dist, sourcemaps: haveMaps, pages: report }, null, 2)); process.exit(0); }
const k = (n) => (n / 1000).toFixed(1);
const pair = (x) => `${k(x.raw)} / ${k(x.gzip)}`;
console.log(`${dist}\nkB (1000 bytes), raw / gzip -9, each file compressed on its own. First-load JS = head scripts + page module + its static imports.`);
console.log(`\n| page | JS total | head scripts | page module (entry) | static imports | CSS gzip | fonts CSS gzip | HTML | lazy JS (not counted) |`);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of report) console.log(`| ${r.page}${r.pageModuleHasIrFns ? '' : ' (entry lacks ir/fns?)'} | ${pair(r.js)} | ${pair(r.head)} | ${pair(r.entry)} | ${pair(r.static)} | ${k(r.css.gzip)} | ${k(r.fonts.gzip)} | ${pair(r.html)} | ${pair(r.lazy)} |`);
console.log(`\nModule JS (page module + static imports) by source${haveMaps ? ' (sourcemaps)' : ' (NO sourcemaps for some chunks: entry counted as page, imports as runtime)'}, raw / gzip share:`);
console.log(`\n| page | sinter runtime | page code (.html sources + unmapped code in the page module: ir, fns, templates) | markdown | app JS / other | unmapped in shared chunks |`);
console.log('| --- | --- | --- | --- | --- | --- |');
for (const r of report) console.log(`| ${r.page} | ${pair(r.bySource.runtime)} | ${pair(r.bySource.page)} | ${pair(r.bySource.md)} | ${pair(r.bySource.app)} | ${pair(r.bySource.unmapped)} |`);
if (showChunks) for (const r of report) {
  console.log(`\n${r.page}`);
  for (const [kind, list] of Object.entries(r.chunks)) if (Array.isArray(list) && list.length) console.log(`  ${kind}: ${list.map((c) => `${c} ${pair(r.chunks.sizes[c])}${r.chunks.sizes[c].bySource ? ' ' + JSON.stringify(r.chunks.sizes[c].bySource) : ''}`).join(', ')}`);
}
