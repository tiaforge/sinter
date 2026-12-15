// @ts-nocheck -- ported from bench/lean/plugin.mjs (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The lean back end's generator: a page's IR and expression functions, as sinter's compiler made them, become one
// module of binding tables and resource definitions against the lean runtime (./rt.ts).

import * as acorn from 'acorn';
import { eachPath } from '../paths.js';
import type { Switches } from '../compiler/proc.js';

const PKG = '@tiaforge-ui/sinter';

/**
 * Where the generated module imports the runtime from: `rt` the runtime, `opt(file)` one of its optional parts
 * (`rt-pager.js`, ...). The Vite plugin gives files on disk; the testing harness, names it resolves itself.
 */
export interface Paths { rt: string; opt: (file: string) => string; ff?: string }

/** a page module's parts, read from its code (`ast`: the bundler's parse of it) */
export function parts(code, ast) {
  const imports = [], runtimeNames = new Set(), other = [], dropped = [], features = [], declared = [], movable = [];
  let ir, fns, kept = '[]', swap = null;
  // (a value made without running anything: a function, a literal, a template without expressions)
  const pure = (e) => !!e && (e.type == 'ArrowFunctionExpression' || e.type == 'FunctionExpression' || e.type == 'Literal' || (e.type == 'TemplateLiteral' && !e.expressions.length));
  for (const st of ast.body) {
    const src = code.slice(st.start, st.end);
    if (st.type == 'ImportDeclaration') {
      const from = st.source.value;
      if (from == PKG + '/runtime' || from == PKG + '/runtime/token') {
        for (const s of st.specifiers) if (s.type == 'ImportSpecifier') runtimeNames.add(s.imported.name);
      } else if (from.startsWith(PKG + '/runtime')) {
        // a feature module (a default import, the core's): left out; named imports (the lazy loader) kept
        const named = st.specifiers.filter((s) => s.type == 'ImportSpecifier');
        if (named.length) imports.push(`import { ${named.map((s) => code.slice(s.start, s.end)).join(', ')} } from ${JSON.stringify(from)};`);
        else dropped.push(from);
      } else if (from === PKG || from.startsWith(PKG + '/')) {
        imports.push(src); // another entry of the package: kept as it is
      } else if (/^\/@sinter\/swap(-[\w-]+)?\.js$/.test(from)) {
        // swaps on: sinter's swap stub with the build's list of pages, installed on this runtime (rt-app.js)
        imports.push(src);
        swap = st.specifiers[0]?.local.name ?? null;
      } else if (from == '/@sinter/prefetch.js') {
        // no data prefetch
      } else imports.push(src);
    } else if (st.type == 'VariableDeclaration' && st.declarations[0].id.name == 'ir') {
      const init = st.declarations[0].init;
      ir = JSON.parse(code.slice(init.start, init.end));
    } else if (st.type == 'VariableDeclaration' && st.declarations[0].id.name == 'fns') {
      fns = st.declarations[0].init.elements.map((e) => code.slice(e.start, e.end));
    } else if (/^\s*(await (parsed|rendered)\(\)|mount\()|\$boot|\$page|sinter\.swapping|sinter\.pages/.test(src)) {
      // the core's start: replaced (the names the page keeps across swaps, `data-sn-permanent`, are read from it)
      const k = /kept: (\[[^\]]*\])/.exec(src);
      if (k) kept = k[1];
    } else if (st.type == 'VariableDeclaration' && st.kind == 'const' && st.declarations.every((d) => d.id.type == 'Identifier' && pure(d.init))) {
      // a constant of functions or plain values (the page's messages, `m$...`): one statement each, which the later
      // module takes where only it uses the name (generatePage)
      for (const d of st.declarations) { other.push(`const ${code.slice(d.start, d.end)};`); movable[other.length - 1] = d.id.name; declared.push(d.id.name); }
    } else {
      other.push(src);
      // the names it declares at the top: the page's later module imports those it uses
      const ids = (p) => (!p ? [] : p.type == 'Identifier' ? [p.name] : p.type == 'ObjectPattern' ? p.properties.flatMap((q) => ids(q.value ?? q.argument))
        : p.type == 'ArrayPattern' ? p.elements.flatMap(ids) : p.type == 'AssignmentPattern' ? ids(p.left) : p.type == 'RestElement' ? ids(p.argument) : []);
      if (st.type == 'VariableDeclaration') for (const d of st.declarations) declared.push(...ids(d.id));
      else if ((st.type == 'FunctionDeclaration' || st.type == 'ClassDeclaration') && st.id) declared.push(st.id.name);
    }
  }
  return { imports, runtimeNames, other, ir, fns, dropped, features, kept, declared, swap, movable };
}

/**
 * the features a compiled page names (`import … from '@tiaforge-ui/sinter/runtime/<feature>'`, compiler/index.ts): markers
 * of what the page uses, which this runtime does itself (no such modules exist); any other name is reported
 */
const FEATURES_OK = new Set(['computed', 'refresh', 'fields', 'cache', 'back', 'transition', 'options', 'navigate', 'call', 'typing', 'nested', 'sse', 'components', 'confirm', 'debounce', 'for', 'form', 'keys', 'lets', 'location', 'models', 'optimistic', 'paginate', 'persist', 'query-links', 'select', 'signed-in', 'write-through']);

/** sinter's feature modules installed unchanged on the adapter (what they need of an app, it has) */
const REUSE = new Set(['fields', 'cache', 'back', 'options', 'navigate', 'transition']);

/**
 * What the build can tell of a URL attribute's value, from its expression function's source: 2 it never has a scheme
 * a link could run (it starts with `http://`, `https://`, `mailto:` or `tel:`, or is null/false/undefined: no
 * attribute), 1 it has no scheme of its own (it starts with `/`, `#`, `?` or `.`: relative, the base's scheme),
 * 0 unknown (sinter's check at run time). Only a string's start fixes its scheme: a literal, a template's first
 * part, the left end of a `+` chain; a conditional is as safe as its worse branch.
 */
export function urlKind(src) {
  let e;
  try { e = acorn.parseExpressionAt(src, 0, { ecmaVersion: 'latest' }); } catch { return 0; }
  if (e.type != 'ArrowFunctionExpression' || e.body.type == 'BlockStatement') return 0;
  const of = (q) => (/^(https?:\/\/|mailto:|tel:)/i.test(q) ? 2 : /^[/#?.]/.test(q) ? 1 : 0);
  // the string an expression starts with, where its value is a string that starts so
  const start = (n) => (n.type == 'Literal' && typeof n.value == 'string' ? n.value
    : n.type == 'TemplateLiteral' ? n.quasis[0].value.cooked ?? ''
      : n.type == 'BinaryExpression' && n.operator == '+' ? start(n.left) : null);
  const kind = (n) => {
    if ((n.type == 'Literal' && (n.value === null || n.value === false)) || (n.type == 'Identifier' && n.name == 'undefined')) return 2;
    if (n.type == 'ConditionalExpression') return Math.min(kind(n.consequent), kind(n.alternate));
    const q = start(n);
    return q == null ? 0 : of(q);
  };
  return kind(e.body);
}

/**
 * Whether two of these resources (those that load a URL) can ask for the same URL at once, and so share a request:
 * not when each URL starts with a literal that fixes its origin and path start (`https://…`, `/…`) and no two of those
 * literals can begin the same string (neither is the other's prefix). Anything else (a computed start, an API prefix,
 * a POST's body in its identity) may.
 */
export function mayShare(rs, fns) {
  if (rs.length < 2) return false;
  const starts = rs.map((r) => {
    if (r.u == null || r.body != null) return null;
    let e;
    try { e = acorn.parseExpressionAt(fns[r.u], 0, { ecmaVersion: 'latest' }); } catch { return null; }
    if (e.type != 'ArrowFunctionExpression' || e.body.type == 'BlockStatement') return null;
    const start = (n) => (n.type == 'Literal' && typeof n.value == 'string' ? n.value : n.type == 'TemplateLiteral' ? n.quasis[0].value.cooked ?? ''
      : n.type == 'BinaryExpression' && n.operator == '+' ? start(n.left) : null);
    const q = start(e.body);
    return q != null && /^(https?:\/\/[^/]+\/|\/(?!\/))/i.test(q) ? q : null;
  });
  if (starts.includes(null)) return true;
  return starts.some((a, i) => starts.some((b, j) => i < j && (a.startsWith(b) || b.startsWith(a))));
}

/**
 * a list's key expression (`($) => $.d.date`) as a function of the item alone (`($) => $.date`), where it reads nothing
 * but the item (`$.<item>`, not computed): the list calls it with the item, no scope made per key (rt.ts `list`, `kit`);
 * else null
 */
export function itemKey(src, item) {
  let e;
  try { e = acorn.parseExpressionAt(src, 0, { ecmaVersion: 'latest' }); } catch { return null; }
  if (e.type != 'ArrowFunctionExpression' || e.async || e.params.length != 1 || e.params[0].type != 'Identifier' || src.slice(e.end).trim()) return null;
  const p = e.params[0].name, at = [];
  let ok = true;
  const walk = (n, up) => {
    if (!ok || !n || typeof n.type != 'string') return;
    // (a function of its own that names it: not followed)
    if (/Function/.test(n.type) && n !== e && n.params.some((x) => x.type != 'Identifier' || x.name == p)) return void (ok = false);
    if (n.type == 'Identifier' && n.name == p && n !== e.params[0]) {
      if (up?.type == 'MemberExpression' && up.object === n && !up.computed && !up.optional && up.property.name == item) at.push(up);
      else ok = false;
      return;
    }
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) for (const c of v) walk(c, n);
      else if (v && typeof v.type == 'string' && k != 'loc') walk(v, n);
    }
  };
  walk(e.body, e);
  if (!ok) return null;
  let out = src.slice(e.start, e.end);
  for (const m of at.sort((a, b) => b.start - a.start)) out = out.slice(0, m.start - e.start) + p + out.slice(m.end - e.start);
  return out;
}

/** the binding kinds that are one updater each in a row */
const VALUE = new Set(['text', 'attr', 'class', 'show', 'prop', 'style']);

/** sinter's formatters, which the expression functions call by name */
/**
 * every runtime flag (`globalThis.__snNo_<flag>`): a page's (`on` below), and the app-wide and build-wide ones
 * (vite.ts). The build defines each in every script it writes, true where that script leaves the path out, else
 * false: none is read from `window` at run time, where an element's id or name could set it (named access)
 */
export const FLAG_NAMES = ['syn', 'tslot', 'pp', 'refresh', 'when', 'call', 'select', 'then', 'list', 'order', 'pager', 'emb', 'so', 'each', 'ver', 'typing', 'share',
  'keys', 'debounce', 'layers', 'dialog', 'body', 'cache', 'total', 'fields', 'url', 'now', 'd', 'loc', 'locale', 'svg', 'pgmodel', 'pgfree', 'pgkey', 'pgappend',
  'uw', 'ul', 'swap', 'dev', 'nav', 'ff', 'early', 'twin', 'acall', 'confirm', 'aretry', 'ablock', 'alatest', 'wtpatch', 'wtpost', 'wtdel', 'wtrs', 'wtnest',
  'mcheck', 'mselect', 'mnum', 'mp', 'f', 'si', 'ownhold', 'kfn', 'kfl', 'kid', 'tmark', 'vt', 'sse', 'fed', 'fx', 'lo', 'acache', 'rows', 'lz', 'er', 'kmod', 'klet', 'conds', 'ins', 'wired', 'cm', 'env', 'tokens', 'apis', 'retry', 'again', 'rg', 'rgh', 'rgp', 'rso', 'eclick', 'clear', 'kit', 'else'];
const FORMATTERS = new Set(['date', 'number', 'relative', 'bytes']);
const RUNTIME_OK = new Set(['mount', 'parsed', 'rendered', '$hq', '$hv', '$k', '$origins', '$apis', '$tokens', '$lang', '$dates', ...FORMATTERS]);

/**
 * a resource's `paginate` as the lean runtime reads it (rt-pager.ts, runtime/pages.ts): without `cursor` (its function
 * is the resource's own `cursor`) and `start` (the early script's, vite.ts), and without the parameters its mode never
 * sends: a direction only in keyset and append lists, the page number only in a numbered list without `skipParam`
 */
const pagerCfg = ({ cursor, start, ...p }) => {
  if (p.mode == 'numbered') { delete p.directionParam; delete p.directionValues; }
  if (p.mode != 'numbered' || p.skipParam != null) delete p.pageParam;
  return p;
};

/**
 * whether the run time has checks to make when a mark spreads: a reach entry with conditions (a row's index, a marked
 * row). (Simple rows are no reason: without conditions, their list's pick is the values a dependency reaches, which
 * the wired way hands it with the dependency's number, rt.ts `spread`.)
 */
const needsChecks = (ir) => (ir.ps?.r ?? []).some((es) => (es || []).some((e) => typeof e != 'number'));

/**
 * the IR's path lists with what each is read as: `dep` a dependency list, `write` a write list (../paths.ts `eachPath`
 * visits the same fields); `byPlace`: a component's, whose entries the runtime reads by position (rt.ts `component`)
 */
export function eachList(ir, dep, write) {
  const list = (o, key, f) => { if (o[key]) f(o[key]); };
  const nodes = (ns) => { for (const n of ns) for (const b of n.b) { list(b, 'd', dep); if (b.s) list(b.s, 'd', dep); list(b, 'w', (v) => write(v, b.k == 'cmp')); } };
  nodes(ir.roots);
  for (const t of ir.templates) nodes(t.nodes);
  for (const r of ir.resources) { list(r, 'deps', dep); list(r, 'w', write); }
  for (const s of ir.syncs ?? []) for (const e of s.events) list(e, 'w', write);
  for (const a of ir.actions) list(a, 'w', write);
}

/**
 * The path table of a page without such checks, wired, and the page's IR numbered for it (a copy). The runtime needs
 * neither the nodes' parents nor their kinds (rt.ts `spread`): `r[w]` is everything a mark of write `w` runs.
 * - A dependency reached from inside the value it reads (a write below it, or a `**` at or above it: the runtime's
 *   `INSIDE`) is `~dependency` in the row.
 * - Dependencies that the same writes reach the same way are one: the lists name it once. One no write reaches is in
 *   no list; a write that reaches nothing is in none either, and a fixed path (`x`) that reaches nothing has no name.
 *   Where every write reaches one dependency, the write has that dependency's number and the table has no `r`.
 * - What the runtime's own effects follow has a dependency by name in `y`: a persisted state's top (`$s<sid>`: any
 *   write under it), the URL parameter a pager reads, the `$meta` a fan-out resource follows.
 * - `$s<sid>.**` keeps its name only for the testing module (`marks`), which marks it by name.
 * - Where something runs after every flush (`all` below), a write that reaches nothing keeps its number.
 * `wm`: the IR's node of each write, for the dev module's write check. With a persisted model (its write list is what
 * its saving follows, rt.ts `model`), or a list the IR reads both ways, the numbers stay the IR's.
 */
export function wire(ir0, marks, dev) {
  const { p, k = {}, r, x } = ir0.ps, ir = structuredClone(ir0);
  const depth = (n) => { let d = 0; for (; n >= 0; n = p[n]) d++; return d; }, top = (n) => { while (p[n] >= 0) n = p[n]; return n; };
  const dls = new Set(), wls = new Map();
  eachList(ir, (v) => dls.add(v), (v, byPlace) => wls.set(v, byPlace || wls.get(v)));
  // (a guard for a field `eachPath` learns and `eachList` does not: a build error, not a mark that reaches nothing)
  let n = 0, m = 0;
  eachPath(ir0, () => n++, () => n++);
  eachList(ir0, (v) => (m += v.length), (v) => (m += v.length));
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)], kept = nodes.flatMap((nd) => nd.b).filter((b) => b.k == 'model' && b.p != null);
  if (n - kept.reduce((a, b) => a + (b.w?.length ?? 0), 0) != m) throw new Error('sinter lean: a path list the wiring does not know');
  const same = kept.length > 0 || [...dls].some((v) => wls.has(v));
  // what the runtime follows by name
  const y0 = {};
  for (const nd of nodes) if (nd.state != null && nd.persist && x[`$s${nd.sid}.**`] != null) y0['$s' + nd.sid] = p[x[`$s${nd.sid}.**`]];
  const tops = new Set(Object.values(y0));
  for (const res of ir.resources) {
    if (res.paginate?.model) for (const name of ['$url', '$url.' + res.paginate.model]) if (x[name] != null) y0[name] = x[name];
    if (res.each?.of && x['$meta.' + res.each.of] != null) y0['$meta.' + res.each.of] = x['$meta.' + res.each.of];
  }
  const own = new Set(Object.values(y0).filter((d) => !tops.has(d)));
  const D = new Set([...Object.values(y0)]);
  for (const v of dls) for (const d of v) D.add(d);
  // (a persisted model's saving follows its own writes)
  for (const b of kept) for (const w of b.w ?? []) D.add(w);
  const written = new Set();
  for (const v of wls.keys()) for (const w of v) written.add(w);
  // a mark that reaches nothing still starts a flush, and something may run after every flush: a dev build's write
  // check, the sign-in guard (rt.ts `AFTER`), what a test waits for. There every write and fixed path keeps a number
  const all = marks || dev || !!ir.si;
  // (`$s<sid>.$error`: an action's failure, rt-act.ts)
  const named = Object.entries(x).filter(([name]) => all || (!/^\$s\d+\.\*\*$/.test(name) && (ir.actions.length > 0 || !/^\$s\d+\.\$error$/.test(name))));
  for (const [, w] of named) written.add(w);
  // each write's row, in the IR's numbers
  const rows = new Map();
  for (const w of written) {
    const es = r[w] || [], out = [];
    for (const d of es) if (D.has(d)) out.push((k[w] == '**' ? depth(w) - 1 <= depth(d) : depth(w) > depth(d)) ? ~d : d);
    // (an effect that follows the written node itself, where the table has no entry of it for itself)
    if (D.has(w) && !es.includes(w)) out.push(w);
    if (tops.has(top(w)) && !out.includes(top(w))) out.push(top(w));
    if (out.length || all) rows.set(w, out);
  }
  // dependencies the same writes reach the same way: one number
  const sig = new Map();
  for (const [w, out] of [...rows].sort((a, b) => a[0] - b[0])) for (const e of out) { const d = e < 0 ? ~e : e; sig.set(d, (sig.get(d) ?? '') + (e < 0 ? '~' : '') + w + ','); }
  const dn = new Map(), wn = new Map(), classes = new Map();
  for (const d of [...sig.keys()].sort((a, b) => a - b)) {
    if (same) { dn.set(d, d); continue; }
    if (!classes.has(sig.get(d))) classes.set(sig.get(d), classes.size);
    dn.set(d, classes.get(sig.get(d)));
  }
  const row = (out) => [...new Set(out.map((e) => (e < 0 ? ~dn.get(~e) : dn.get(e))))];
  // every write reaches one dependency, from outside: a write has its dependency's number, and the table no rows
  // (not in a dev build, whose write check wants each write's own node, `wm`)
  // (a write that reaches nothing, kept for its flush: a number no dependency has)
  const flat = !same && !dev && [...rows.values()].every((out) => !out.length || (row(out).length == 1 && row(out)[0] >= 0));
  let free = classes.size;
  for (const w of [...rows.keys()].sort((a, b) => a - b)) wn.set(w, same ? w : flat ? (rows.get(w).length ? row(rows.get(w))[0] : free++) : wn.size);
  const table = [];
  for (const [w, out] of rows) table[wn.get(w)] = out.length ? row(out) : 0;
  for (let i = 0; i < table.length; i++) table[i] ??= 0;
  while (table.length && table[table.length - 1] === 0) table.pop();
  const renumber = (v, to) => { const out = [...new Set(v.map((a) => to.get(a)).filter((a) => a != null))]; v.splice(0, v.length, ...out); };
  if (!same) {
    for (const v of dls) renumber(v, dn);
    for (const [v, byPlace] of wls) byPlace ? v.splice(0, v.length, ...v.map((a) => wn.get(a) ?? -1)) : renumber(v, wn);
  }
  const xs = {}, ys = {};
  for (const [name, w] of named) if (wn.has(w)) xs[name] = wn.get(w);
  for (const [name, d] of Object.entries(y0)) if (dn.has(d)) ys[name] = dn.get(d);
  const wm = [];
  for (const [w, i] of wn) wm[i] = w;
  return { ir, ps: { ...(flat ? {} : { r: table }), x: xs, ...(Object.keys(ys).length ? { y: ys } : {}) }, wm: same || flat ? null : wm };
}

/** a list of lists with a hole for each empty one, none after the last full one (`[,,[0,1]]`: rt.ts `roots` reads `need?.[i] ?? []`) */
const holes = (ls) => `[${ls.slice(0, ls.findLastIndex((l) => l.length) + 1).map((l) => (l.length ? JSON.stringify(l) : '')).join(',')}]`;

/** the page module `code` (parsed: `ast`) as a lean module; `lz`: its later module's key, or null for none */
export function generate(code, ast, lz, paths) {
  return generatePage(parts(code, ast), lz, paths);
}

/**
 * A page as a lean module, from its parts: `ir` (compactIR, without names), `fns` (the expression functions'
 * sources), `imports` and `other` (the page module's statements to keep), `runtimeNames` (what it imported of the
 * runtime), `dropped` (the feature modules it imported), `declared` (the names `other` declares), `kept`.
 */
export function generatePage(p, lz, paths) {
  const { imports: imports0 = [], runtimeNames = new Set(), other = [], ir: ir0, dropped = [], declared = [] } = p;
  // (a page whose reach leaves no check to the run time: its table wired and its lists numbered for it, `wire`; `ir0`
  // keeps the compiler's numbers, which what is decided from the table below reads)
  const wired = ir0.ps && (process.env as Switches).SN_WIRE !== '0' && !needsChecks(ir0) ? wire(ir0, paths.marks, !!(p.dev ?? dropped.some((d) => /\/runtime\/dev$/.test(d)))) : null, ir = wired ? wired.ir : ir0;
  const imports = [...imports0]; // (its own: a swap page adds sinter's stub)
  // a binding the compiler found depends on `$now` or `$locale` without reading it (`relative()`, a formatter, a helper
  // of the app's that reads the locale itself): its expression reads it, so that it follows it (`$locale`: on a page
  // that sets it)
  const loc = p.fns.some((f) => /\$locale\s*=(?!=)/.test(f)), x = ir0.ps?.x ?? {}, reads = new Map();
  for (const nd of [...ir0.roots, ...ir0.templates.flatMap((t) => t.nodes)]) for (const b of nd.b) if (b.f != null && b.k != 'on' && b.d) {
    const r = [...(b.d.includes(x.$now) ? ['$.$now'] : []), ...(loc && b.d.includes(x.$locale) ? ['$.$locale'] : [])];
    if (r.length) reads.set(b.f, r);
  }
  // the page formats (a binding depends on the locale) or reads `$locale`
  const locale = loc || p.fns.some((f) => /\$locale\b/.test(f)) || [...ir0.roots, ...ir0.templates.flatMap((t) => t.nodes)].some((nd) => nd.b.some((b) => b.d?.includes(x.$locale)));
  const fns = p.fns.map((f, i) => (reads.has(i) ? `((f) => ($) => (${reads.get(i).join(', ')}, f($)))(${f})` : f));
  const RT = paths.rt, OPT = paths.opt;
  const unsupported = new Set();
  const no = (what) => unsupported.add(what);
  for (const n of runtimeNames) if (!RUNTIME_OK.has(n)) no('runtime:' + n);

  const rt = new Set(['page', 'boot']), rtL = new Set();
  // what is generated now goes to the page's later module (its closed dialogs' bindings and templates)
  let late = false;
  // an expression function's place in the generated code: a mark, replaced at the end by its source where it is used
  // once (no name ships), by its name where it is used more than once
  const F = (i) => `\u0001${i}\u0002`;
  /** what the page's bindings use of the runtime's optional paths (FLAGS) */
  const use = new Set();
  const R = (name) => { (late ? rtL : rt).add(name); return name; };
  const J = JSON.stringify;
  // the optional modules this page needs: file -> names it takes from it (an empty set: imported for its hooks)
  const opt = new Map(), optL = new Map();
  const M = (file, name) => { const o = late ? optL : opt; if (!o.has(file)) o.set(file, new Set()); if (name) o.get(file).add(name); return name; };
  const lines = [];
  /** a call of an optional module's export once the page has rendered: the module is loaded then (a script of its own) */
  const lazily = (file, call) => `${R('later')}(() => import(${J(OPT(file))}), (m) => m.${call});`;
  const typedState = new Set();
  let versioned = false;
  const feats = new Set(dropped.map((d) => d.replace(/^.*\/runtime\//, '')));
  for (const d of dropped) {
    { const f = d.replace(/^.*\/runtime\//, ''); if (f == 'versions') versioned = true; else if (f != 'dev' && !FEATURES_OK.has(f)) no('feature ' + f); }
  }

  // the nearest state of each node (its `$s<sid>`): an action's failure shows in that state's `$error`
  const near = (nodes, i, outer) => {
    for (let k = i; k != null && k >= 0; k = nodes[k].p) if (nodes[k].state != null) return '$s' + nodes[k].sid;
    return outer;
  };
  const tplOuter = [];
  const anchors = (nodes, outerOf) => nodes.forEach((nd, i) => {
    for (const b of nd.b) for (const x of [b.x, b.z].filter((x) => x != null && b.k != 'on')) tplOuter[x] ??= near(nodes, i, outerOf);
  });
  anchors(ir.roots, null);
  ir.templates.forEach((t, id) => anchors(t.nodes, tplOuter[id] ?? null));
  /** arguments without the trailing ones that say nothing (`0`) */
  const trim = (a) => { while (a.length && a.at(-1) === '0') a.pop(); return a; };

  /**
   * Generated rows (lean-direct.md §8zc): a simple template of one element (`t.o`, or one between white space, `t.os`)
   * gets code of its own for its rows in place of its dependency lists (rt.ts `list`): `genRow`. Its bound nodes are
   * found once, as the row is made, by fixed `firstChild`/`nextSibling` steps, and kept on the row's record: they stay
   * the row's whatever an extension does to its text nodes later (a translation replaces, splits or wraps them, so
   * neither child nor element positions are stable). Its handlers are the template's, once per template: dispatch runs
   * them at the elements the row's record names, as if each had them in its `$h`; the row's element has its record
   * (`$r`), on which dispatch finds them (one field a row, only where its template has handlers).
   */
  let gens = 0, ghs = 0;
  /** why template `t`'s rows can't be generated (null: they can) */
  function whyNot(t) {
    if (!t.sm) return 'not simple';
    if ((process.env as Switches).SN_ROWGEN === '0') return 'off';
    if (t.w) return 'foreign content';
    if (t.a || t.tx || !(t.o || t.os)) return 'not one element';
    let vals = 0, hs = 0;
    for (const nd of t.nodes) {
      if (nd.tag == '#' || nd.tag == 'template' || nd.state != null || nd.dl) return 'node ' + (nd.tag == '#' || nd.tag == 'template' ? nd.tag : 'state');
      for (const b of nd.b) {
        if (b.k == 'on') {
          if (b.x != null) return 'action';
          hs++;
        } else if (!(b.k == 'text' ? !b.n : /^(class|attr|show|style|prop)$/.test(b.k))) return 'binding ' + b.k + (b.k == 'text' ? ' after an element' : '');
        else vals++;
      }
    }
    // (one bit of a 32-bit mask each: past 32 values, bits would stand for several values, which would run when another changes)
    if (vals > 32) return 'more than 32 values';
    // which templates: every one that can be (the default: SN_ROWGEN unset, 1 or all; =0: none). SN_ROWGEN=policy:
    // only one with a handler or two values or more, measured and not taken: where a page set keeps some simple rows on
    // the table path, the shared runtime carries both ways and is larger than with all (lean-direct.md §8zc)
    if ((process.env as Switches).SN_ROWGEN === 'policy' && !hs && vals < 2) return 'policy: one value, no handler';
    return null;
  }
  /**
   * a generated template's rows (`whyNot`): `[make, update, masks, handlers]` (trailing zeros left out), where the
   * list makes a row's record, `make(r, el)` adds the nodes its bindings write (fixed steps from the row's element,
   * taken before anything is written into it), `update(r, S, m)` writes the values whose bit is in `m` (-1: all),
   * `masks` gives each dependency its values' bits (0: none) and each handler is `[its node's field, type, handler]`
   */
  function genRow(t) {
    if (!t.g) return null;
    const mk = [], up = [], masks = {}, hands = [], dev = [];
    let v = 0, k = 0, q = 0, px = 0;
    // (one element between white space, `os`: the row's element is its first field, `n0`, whether bound or not)
    if (t.os) mk.push(`r.n${k++} = el`);
    for (const nd of t.nodes) {
      const pa = nd.path;
      let n = t.os ? 'r.n0' : 'r.first';
      if (pa.length > 1) {
        let ex = 'el';
        for (let x = 1; x < pa.length; x++) { ex += '.firstChild'; for (let c = pa[x]; c--;) ex += '.nextSibling'; }
        n = 'r.n' + k;
        mk.push(`r.n${k++} = ${ex}`);
      }
      for (const b of nd.b) {
        if (b.k == 'on') {
          if (b.q != null) { use.add('keys'); if (b.m) use.add('kmod'); if (/^[a-z]$/.test(b.q)) use.add('klet'); }
          if (b.ms) use.add('debounce');
          const extra = b.q != null || b.ms ? `, ${J(b.q ?? null)}, ${b.m ?? 0}${b.ms ? ', ' + b.ms : ''}` : '';
          hands.push(`[${J(n.slice(2))}, ${J(b.n)}, ${R('on')}(0, 0, ${b.w?.length ? J(b.w) : '0'}, 0, ${DEV ? `${M('rt-dev.js', 'dh')}(${F(b.f)}, ${J(ats(b, b.f)[0])})` : F(b.f)}${extra})]`);
          continue;
        }
        // (its function: in a dev build, one that names the binding where it throws, made once: `dw`)
        let f = F(b.f);
        if (DEV) { dev.push(`${M('rt-dev.js', 'dw')}(${f}, ${J(b.k)}, ${J(nd.tag)}, ${J(ats(b, b.f)[0])})`); f = 'v' + (dev.length - 1); }
        const val = `(${f})(${b.e ? `${R('sub')}(S, { $el: ${n} })` : 'S'})`;
        // (the writer the table's binder uses; one that keeps its last value keeps it on the record, `x<i>`)
        const N = J(b.n);
        let w;
        if (b.k == 'text') w = `${R('tw')}(${n}, ${val})`;
        else if (b.k == 'class') w = b.n ? `${R('cw')}(${n}, ${N}, ${val})` : `(r.x${q} = ${R('xc')}(${n}, ${val}, r.x${q++}))`;
        else if (b.k == 'attr') {
          const a = attrKind(b);
          w = a == 'fattr' ? `${R('aw')}(${n}, ${N}, ${R('fw')}(${n}, ${N}, ${val}))` : a == 'attrx' ? `${R('xw')}(${n}, ${N}, ${val})`
            // (a relative URL: the document's base tested once, as the row is made, as the table's binder does)
            : a == 'rattr' ? (mk.push(`r.x${q} = ${R('rok')}()`), `${R('aw')}(${n}, ${N}, r.x${q++} ? ${val} : null)`) : `${R('aw')}(${n}, ${N}, ${val})`;
        } else if (b.k == 'show') w = `${R('sw')}(${n}, ${val})`;
        else if (b.k == 'style') w = b.g != null ? `${R('ssw')}(${n}, ${J(ir.sg[b.g])}, ${val})` : `${R('setStyle')}(${n}, ${N}, ${val})`;
        // (a property: written when its value changed, as the binder; the record's field starts as the record, which no value is)
        else { w = `(Object.is(x = ${val}, r.x${q}) || ${R('pw')}(${n}, ${N}, r.x${q} = x))`; mk.push(`r.x${q++} = r`); px = 1; }
        const bit = 1 << v++;
        up.push([bit, w]);
        for (const x of b.d ?? []) masks[x] = (masks[x] ?? 0) | bit;
      }
    }
    // (one value: the list calls the update only with its bit, or -1)
    // (a production build: each binding under a `try`, one that throws fails alone and writes nothing, as the table's
    // rows' do, rt.ts `call`; a dev build's functions warn 6 and return nothing, `dw`)
    const st = (s) => (DEV ? s : `try { ${s} } catch {}`);
    const upd = up.length ? `(r, S, m) => { ${px ? 'let x; ' : ''}${up.map(([bit, w]) => st((up.length > 1 ? `m & ${bit} && ` : '') + w)).join('; ')} }` : '() => {}';
    const src = `[${trim([mk.length ? `(r, el) => { ${mk.join('; ')} }` : '0', upd, Object.keys(masks).length ? J(masks) : '0', hands.length ? `[${hands.join(', ')}]` : '0', t.os ? '1' : '0']).join(', ')}]`;
    return dev.length ? `((${dev.map((_, i) => 'v' + i).join(', ')}) => ${src})(${dev.join(', ')})` : src;
  }

  /** an attribute binding's binder: sinter's scheme check for a URL where the build cannot tell its value is safe; a form control's state */
  const attrKind = (b) => {
    const url = /^(href|src|action|formaction|poster|cite|data|ping|xlink:href)$/i.test(b.n) ? urlKind(fns[b.f]) : /srcset$/i.test(b.n) ? 0 : 3;
    return /^(checked|selected|indeterminate|value)$/i.test(b.n) ? 'fattr' : url == 0 ? 'attrx' : url == 1 ? 'rattr' : 'attr';
  };
  /** one binding as the runtime's table has it: `[binder, argument...]`; `err` the state its actions report to */
  function binding(b, err) {
    // its dependency paths and the paths it writes (node ids of the page's path table), `0` for none
    const D = b.d?.length ? J(b.d) : '0', W = b.w?.length ? J(b.w) : '0';
    // an expression that reads its element (`$el`): the binder through `E`, which adds it to the scope
    const w = (name, ...args) => `[${b.e ? R('E') + ', ' : ''}${R(name)}, ${[D, ...args].join(', ')}]`;
    switch (b.k) {
      // (`n`: the text after the element, a run of text in a row: `<i>…</i>{x.t}`)
      case 'text': return b.n ? w('text', F(b.f), '1') : w('text', F(b.f));
      case 'attr': return w(attrKind(b), J(b.n), F(b.f));
      case 'class': return !b.n ? w('clsx', F(b.f)) : w('cls', J(b.n), F(b.f));
      case 'show': return w('show', F(b.f));
      case 'prop': return w('prop', J(b.n), F(b.f));
      case 'style':
        if (b.g != null) return w('styles', J(ir.sg[b.g]), F(b.f));
        return w('style', J(b.n), F(b.f));
      case 'model':
        use.add('m:' + b.n);
        // a text field's keystrokes: the state they write (`$s1.q`), for the resources that wait for a pause
        if (b.n == 'text') for (const m of fns[b.a].matchAll(/\$\.(\$s\d+\.[\w$]+)\s*=/g)) typedState.add(m[1]);
        if (b.ms) use.add('debounce');
        if (b.p) use.add('mp');
        return `[${R('model')}, ${D}, ${W}, ${J(b.n)}, ${F(b.f)}, ${F(b.a)}${b.p || b.ms ? ', ' + J(b.p ?? 0) : ''}${b.ms ? ', ' + b.ms : ''}]`;
      case 'on': {
        if (b.x != null) {
          const a = ir.actions[b.x], o = [`method: ${J(a.method)}`];
          if (a.call) o.push(`call: { args: ${F(a.call.args)}, run: ${F(a.call.run)} }`);
          else if (a.u != null) o.push(`url: ${F(a.u)}`); else no('action without compiled url');
          for (const k of ['body', 'then', 'catch', 'optimistic', 'confirm', 'when']) if (a[k] != null) o.push(`${k}: ${k == 'then' || k == 'catch' ? H(a[k], a) : F(a[k])}`);
          if (a.enc) o.push('enc: 1');
          if (a.retry) o.push(`retry: ${J(a.retry)}`);
          if (a.form) o.push('form: 1');
          // sinter's form module, for the actions that serialize their form or encode their body
          if (!a.call && (a.enc || (a.form && a.body == null && a.method != 'DELETE'))) o.push(`fm: ${M('rt-form.js', 'forms')}`);
          // (`queue`, the default: what the runtime does for any other value)
          if (a.concurrency != 'queue') o.push(`concurrency: ${J(a.concurrency)}`);
          if (a.ap) o.push(`ap: ${J(a.ap)}`);
          // (the runtime's parts this action needs: the rest is dropped from a page whose actions none need)
          if (a.call) use.add('acall');
          if (a.confirm != null) use.add('confirm');
          if (a.retry) use.add('aretry');
          if (a.concurrency == 'block' && a.form) use.add('ablock');
          if (a.concurrency == 'latest') use.add('alatest');
          if (a.ap) {
            const m = a.method;
            if (m == 'PUT' || m == 'PATCH') use.add('wtpatch');
            if (m == 'POST' && a.ap.t) use.add('wtpost');
            if (m == 'DELETE') use.add('wtdel');
            if (a.ap.rs?.length) use.add('wtrs');
            if (a.ap.nt) use.add('wtnest');
          }
          if (err) o.push(`err: ${J(err)}`);
          if (a.w?.length) o.push(`w: ${J(a.w)}`);
          if (a.debounce != null) { o.push(`debounce: ${a.debounce}`); use.add('debounce'); }
          if (b.q != null) no('action with key filter');
          return `[${R('action')}, ${J(b.n)}, { ${o.join(', ')} }]`;
        }
        if (b.q != null) { use.add('keys'); if (b.m) use.add('kmod'); if (/^[a-z]$/.test(b.q)) use.add('klet'); }
        if (b.ms) use.add('debounce');
        const extra = b.q != null || b.ms ? `, ${J(b.q ?? null)}, ${b.m ?? 0}${b.ms ? ', ' + b.ms : ''}` : '';
        return `[${R('on')}, ${W}, ${J(b.n)}, ${F(b.f)}${extra}]`;
      }
      case 'if': {
        const rest = `${b.x}${b.z != null ? ', ' + b.z : ''}`;
        if (b.e) return `(el, S) => ${R('when')}(el, S, ${D}, (S) => ${F(b.f)}(${R('sub')}(S, { $el: el })), ${rest})`;
        return `[${R('when')}, ${D}, ${F(b.f)}, ${rest}]`;
      }
      case 'for': {
        const t = ir.templates[b.x];
        // (a key that reads only the item: called with the item, `kit`, flag 4)
        const ik = t.key != null && t.item ? itemKey(fns[t.key], t.item) : null;
        const key = ik ?? (t.key != null ? F(t.key) : t.keyFields?.length ? J(t.keyFields) : '0');
        use.add(ik ? 'kit' : t.key != null ? 'kfn' : t.keyFields?.length ? 'kfl' : 'kid');
        // (`ri`: its rows read the loop index; `dv`: the list is computed, its rows render again at each evaluation)
        // a simple template (value bindings and handlers only): its rows make no effects; the list runs their bindings,
        // by these dependencies (one list per value binding, in order)
        // (a simple template generated: its rows' code instead, `genRow`)
        const sd = genRow(t) ?? (t.sm ? J(t.nodes.flatMap((nd) => nd.b.filter((b) => VALUE.has(b.k)).map((b) => b.d ?? []))) : '0');
        const rest = trim([String(b.x), key, J(t.item), t.index ? J(t.index) : '0', t.ii ? J(t.ii) : '0', String((t.ri ? 1 : 0) | (t.dv ? 2 : 0) | (ik ? 4 : 0)), sd]).join(', ');
        if (b.e) return `(el, S) => ${R('list')}(el, S, ${D}, (S) => ${F(b.f)}(${R('sub')}(S, { $el: el })), ${rest})`;
        return `[${R('list')}, ${D}, ${F(b.f)}, ${rest}]`;
      }
      case 'ch': {
        const rest = `${J(b.c)}, ${J(b.c.map((x) => ir.templates[x]?.item ?? 'item'))}`;
        if (b.e) return `(el, S) => ${R('choose')}(el, S, ${D}, (S) => ${F(b.f)}(${R('sub')}(S, { $el: el })), ${rest})`;
        return `[${R('choose')}, ${D}, ${F(b.f)}, ${rest}]`;
      }
      case 'cmp':
        return w('component', F(b.f) + (err || b.w?.length ? `, ${J(err ?? 0)}` : '') + (b.w?.length ? `, ${W}` : ''));
      case 'imp':
        return w('imp', F(b.f));
      default:
        no('binding:' + b.k);
        return '0';
    }
  }

  // a dev build (rt-dev.js): a binding's expressions that throw name the binding and where they were written (its `at`)
  // (a built page module imports sinter's dev module in a dev build; the testing module says so itself)
  const DEV = !!(p.dev ?? feats.has('dev'));
  const ats = (o, ...fs) => fs.map((f) => (f != null && o.at?.[f]) || '');
  /** a function the runtime calls as a handler (`then`, `catch`): in a dev build, one that names its place when it throws */
  const H = (f, o) => (DEV ? `${M('rt-dev.js', 'dh')}(${F(f)}, ${J(ats(o, f)[0])})` : F(f));
  const devB = (b, src) => {
    if (!DEV || src[0] != '[') return src;
    const at = b.k == 'model' ? ats(b, b.f, b.a) : b.k == 'on' && b.x != null ? null : ats(b, b.f);
    if (!at) return src;
    // (the binder, wrapped: a table entry's arguments are as many as without)
    const i = src.startsWith('[E, ') ? 4 : 1, j = src.indexOf(',', i);
    return `${src.slice(0, i)}${M('rt-dev.js', 'dv')}(${src.slice(i, j)}, ${J(b.k)}, ${J(at)})${src.slice(j)}`;
  };
  /** a node as the table has it: `[where, (1: an anchor,) its state, binding...]`; in a closed dialog (`dl`), the bindings are made when it first opens (refs at once) */
  function node(nd, where, err, root) {
    const now = [], later = [];
    if (nd.state != null) now.push(`[${R('st')}, ${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`);
    // (a ref and a model's write are bound at once: a script reaches the ref, a change before the dialog opens is the state's)
    // (handlers are bound at once: an event a script sends into the closed dialog, its own `beforetoggle`, is heard)
    const waits = (b) => nd.dl && !b.r && b.k != 'model' && b.k != 'on';
    for (const b of nd.b) if (!waits(b)) now.push(devB(b, binding(b, err)));
    // a root in a closed dialog, where the page has a later module: its bindings are there, here their number
    const was = late;
    if (root && split) late = true;
    for (const b of nd.b) if (waits(b)) later.push(devB(b, binding(b, err)));
    late = was;
    if (later.length || (nd.dl && nd.b.some((b) => b.k == 'model'))) use.add('dialog');
    if (later.length && root && split) now.push(`[${R('dlg')}, ${lateRoots.push(`[${later.join(', ')}]`) - 1}]`);
    else if (later.length) now.push(`[${R('dlg')}, [${later.join(', ')}]]`);
    // (`#`: an anchor, or a text's two empty comments in a template, its mark and its place)
    const anchor = nd.tag == '#' && nd.b.some((b) => b.k == 'for' || b.k == 'if' || b.k == 'ch');
    return `[${[where, ...(anchor ? ['1'] : []), ...now].join(', ')}]`;
  }

  // the later module: the bindings of the roots in closed dialogs, and the templates only those reach. The page loads
  // it once it has loaded (its `load` event), or when such a dialog opens first: none of it is in the first render's
  // script (Caley mail: its page script 79 -> 70 KB gzip, its text 70 ms sooner over HTTP/2, lean-direct.md §8j)
  const reach = (bs, seen) => {
    for (const b of bs) for (const x of b.k == 'on' ? [] : [b.x, b.z]) if (x != null && !seen.has(x)) { seen.add(x); for (const nd of ir.templates[x].nodes) reach(nd.b, seen); }
    return seen;
  };
  const eagerT = reach(ir.roots.flatMap((nd) => nd.b.filter((b) => !(nd.dl && !b.r))), new Set());
  const lateT = new Set([...reach(ir.roots.flatMap((nd) => nd.b.filter((b) => nd.dl && !b.r)), new Set())].filter((x) => !eagerT.has(x)));
  const split = !!lz && ir.roots.some((nd) => nd.dl && nd.b.some((b) => !b.r && b.k != 'model'));
  const lateRoots = [], lateTpl = [];

  // which templates' rows are generated: decided before any template's table entry is written (a generated one's
  // entry is its nodes' paths only, which a swap's adoption reads: `fit`)
  // (a template one `for` uses, or more (`forUses`): generated only where every use can be)
  const forUses = new Map();
  for (const nds of [ir.roots, ...ir.templates.map((t) => t.nodes)]) for (const nd of nds) for (const b of nd.b) if (b.k == 'for') {
    const t = ir.templates[b.x];
    forUses.set(t, forUses.get(t) ?? whyNot(t));
  }
  for (const [t, why] of forUses) {
    if (why) t.ng = 1;
    else { t.g = 1; gens++; if (t.nodes.some((n) => n.b.some((x) => x.k == 'on'))) ghs++; }
    // (coverage: what was generated, what was not and why, to a collector a build or a test run installs, lean/vite.ts)
    globalThis.__snRowgen?.(why ? { gen: 0, why, dev: DEV, nodes: t.nodes.length } : { gen: 1, dev: DEV, nodes: t.nodes.length });
  }

  // templates: each its nodes (after a 1 where it has state: its scope is its own)
  const tpl = ir.templates.map((t, id) => {

    late = split && lateT.has(id);
    // (generated rows: their nodes' paths, which a swap's adoption checks the old page's rows by, `fit`)
    const ns = t.g ? t.nodes.map((nd) => `[${J(nd.path)}]`) : t.nodes.map((nd, i) => node(nd, J(nd.path), near(t.nodes, i, tplOuter[id] ?? null)));
    const syn = [...(t.w ? ['0'] : []), ...(t.a ? ['"<!--sn--><!--/sn-->"'] : t.tx ? ['" "'] : [])];
    const src = `[${[...syn, ...(t.nodes.some((nd) => nd.state != null) ? ['1'] : []), ...ns].join(',\n    ')}],`;
    if (!late) return '  ' + src;
    late = false;
    lateTpl.push(`  ${id}: ${src}`);
    return '  0,';
  });

  // the page: state, resources, then the roots' bindings
  if (ir.cp?.length) lines.push(`${M('rt-computed.js', 'computed')}($, ${J(ir.cp)});`);
  if (ir.si) lines.push(`${R('signedIn')}($, ${J(ir.si)}${ir.si.f != null ? ', ' + F(ir.si.f) : ''});`);
  const states = ir.roots.filter((nd) => nd.state != null).map((nd) => `[${R('st')}, ${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`);
  if (states.length) lines.push(`${R('roots')}($, [[-1, ${states.join(', ')}]]);`);
  // the resources: what sinter's own modules read of a def (the IR's), and what this runtime loads them with
  const defs = ir.resources.map((r) => {
    const o = [`name: ${J(r.name)}`];
    const put = (k, v) => o.push(`${k}: ${v}`);
    if (r.sch) put('sch', J(r.sch));
    if (r.u != null) put('url', F(r.u));
    else if (!r.call) no('resource without compiled src');
    if (r.when != null) put('when', F(r.when));
    // what its request depends on, what its `then` writes
    if (r.deps?.length) put('deps', J(r.deps));
    if (r.w?.length) put('w', J(r.w));
    if (r.call) put('call', `{ args: ${F(r.call.args)}, run: ${F(r.call.run)} }`);
    if (r.select) put('select', J(r.select));
    if (r.then != null) put('then', H(r.then, r));
    if (r.key || r.ls) put('list', 1);
    if (r.key) put('key', J(r.key));
    if (r.order) put('order', J(r.order));
    if (r.total) put('total', J(r.total));
    if (r.paginate) { put('paginate', J(pagerCfg(r.paginate))); M('rt-pager.js', 'pager'); }
    if (versioned && !r.call && !r.each) M('rt-versions.js', 'versions');
    if (r.paginate?.cursor != null) put('cursor', F(r.paginate.cursor));
    if (r.data != null) put('data', r.data);
    if (r.so) put('so', 1);
    // (read only inside a closed dialog: requested with low priority)
    if (r.lo) put('lo', 1);
    if (r.fed) put('fed', 1);
    if (r.cache != null) put('cache', J(r.cache));
    if (r.each) { put('each', `{ item: ${J(r.each.item)}, list: ${F(r.each.list)}${r.each.of ? ', of: ' + J(r.each.of) : ''} }`); M('rt-each.js', 'fan'); }
    if (r.refresh != null) put('refresh', r.refresh);
    if (r.body != null) put('body', F(r.body));
    // a constant (a `file:` glob, content): its embedded value, never loaded
    if (r.fx != null) put('fx', 1);
    return `  { ${o.join(', ')} },`;
  });
  // the store's layers (rt-layers.js): optimistic changes, and the writes a load replays on its response
  // (only optimistic changes: loaded after the first render, as the actions that make them are)
  if (ir.syncs?.length) { use.add('layers'); lines.push(`${M('rt-layers.js', 'layers')}();`); }
  else if ((ir.actions ?? []).some((a) => a.optimistic != null)) { use.add('layers'); lines.push(lazily('rt-layers.js', 'layers()')); }
  // server errors on a form's fields (rt-fields.js): sinter's fields module
  const fielded = dropped.some((d) => /\/fields$/.test(d));
  if (fielded) lines.push(`${M('rt-fields.js', 'fields')}();`);
  // `data-sn-options` (rt-options.js): sinter's options module
  if (dropped.some((d) => /\/options$/.test(d))) lines.push(`${M('rt-options.js', 'options')}();`);
  // the page-load cache and Back (rt-cache.js): sinter's `cache` feature, or its smaller `back`
  // (not `back`: with platform navigation the browser's back/forward cache restores a page)
  const cached = dropped.some((d) => /\/cache$/.test(d));
  if (cached) lines.push(`${M('rt-cache.js', 'cache')}();`);
  if (ir.actions?.length) lines.push(`${R('acting')}();`);
  if (ir.resources.length) {
    const a = trim([opt.get('rt-versions.js') ? 'versions' : '0', opt.get('rt-pager.js') ? 'pager' : '0', opt.get('rt-each.js') ? 'fan' : '0']);
    lines.push(`${R('resources')}($${a.map((x) => ', ' + x).join('')});`);
  }
  const rootNodes = [], needs = [];
  ir.roots.forEach((nd, i) => {
    if (!nd.b.length) return;
    // (a root's state is made before the resources, above)
    rootNodes.push(node({ ...nd, state: null }, nd.id, near(ir.roots, i, null), true));
    needs.push([...reach(nd.b, new Set())].filter((x) => !ir.templates[x].a && !ir.templates[x].tx));
  });
  if (rootNodes.length) lines.push(`${R('roots')}($, [\n    ${rootNodes.join(',\n    ')},\n  ]${needs.some((n) => n.length) ? ', ' + holes(needs) : ''});`);
  // (before the roots bind: their dialogs' bindings wait for it; `\u0003`, what the page hands it, filled in below)
  if (split) lines.splice(lines.length - (rootNodes.length ? 1 : 0), 0, `${R('lateMod')}(() => import(${J(lz.key)}).then((m) => m.late(\u0003)));`);
  // streams
  for (const sy of ir.syncs ?? []) {
    const evs = sy.events.map((e) => `{ ${[`name: ${J(e.name)}`, e.resource ? `resource: ${J(e.resource)}, op: ${J(e.op)}` : '', ...['value', 'when', 'then'].filter((k) => e[k] != null).map((k) => `${k}: ${k == 'then' ? H(e[k], e) : F(e[k])}`), e.w?.length ? `w: ${J(e.w)}` : ''].filter(Boolean).join(', ')} }`);
    // (connected once the page has rendered; its layers are there from the start, so a load that runs meanwhile
    // replays what the stream writes)
    lines.push(lazily('rt-sse.js', `sync($, ${F(sy.u)}, [${evs.join(', ')}]${sy.heartbeat ? ', ' + sy.heartbeat : ''})`));
    // (`scope`: a root node's, which adds its state; every root's state is on `$` too, `$.$s<sid>`)
  }

  const rs = ir.resources;
  // typing: a write to `$url` the compiler marks as typed (2) or a number field's burst (3)
  const typed = fns.some((f) => /\$u\("[^"]*",[^;]*?,\s*[23]\)/.test(f));
  // nested lists: write-through into them, or a handler naming one (`comments>replies`)
  if ((ir.actions ?? []).some((a) => a.ap?.nt) || fns.some((f) => /\$f\.(merge|remove|upsert)\(\[[^\]]*>/.test(f))) M('rt-nested.js');
  // a page that writes `$url` from its handlers: the event types it binds (whose outermost one says push or replace)
  const urlWrites = fns.some((f) => /\$[ul]\(/.test(f));
  // the `$f` functions its expressions name, `$url` history where it writes `$url` or reads links' parameters, lazy lets
  const fnNames = [...new Set(fns.flatMap((f) => [...f.matchAll(/\$f\.([A-Za-z]\w*)/g)].map((m) => m[1])))].sort();
  const fnObj = `{ ${fnNames.map((n) => `${n}: ${R('F_' + n)}`).join(', ')} }`;
  const hist = urlWrites || ir.urlReads || rs.some((r) => r.paginate?.model) ? `${R('history')}(${typed ? M('rt-typing.js', 'typing') : 'null'}${urlWrites && ir.ev?.length ? ', ' + J(ir.ev) : ''})` : '';
  const lzy = ir.lm?.length ? `${R('lazy')}([${ir.lm.map((i) => F(i)).join(', ')}])` : '';
  // sinter's modules that decide on navigations, installed unchanged (rt-app.js)
  // same-page links: this runtime's own (rt-qlink.js), or sinter's where `sn-navigate` guards must be asked (its chain)
  // a page that swaps: with guards, sinter's chain decides on its navigations and installs sinter's swap stub;
  // without, this runtime's (rt-swap.js) listens itself (the build's list: the default export of sinter's swap module)
  const guarded = feats.has('navigate');
  // (in a build with the shared runtime: those modules are the navigation script, loaded once the page has rendered
  // (rt.js `navs`, vite.ts); the new page's side of a morph listens from the first render, rt-reveal.js)
  const lateNav = !!paths.nav;
  let navOn = false;
  const navCalls = [];
  if (p.swap && !guarded) navCalls.push(['rt-swap.js', 'swaps', `(${p.swap})`]);
  if (p.swap && guarded && !lateNav) imports.push("import { swap as sn$swap } from '@tiaforge-ui/sinter/runtime/swap';");
  // (after the first render: a click on such a link before then loads the page)
  if (feats.has('query-links') && !guarded) lines.unshift(lazily('rt-qlink.js', `qlinks(${J(ir.urlReads ?? [])})`));
  // `data-sn-transition`: this runtime's morph (rt-morph.js), or sinter's where the chain decides on navigations
  if (feats.has('transition') && !guarded) navCalls.unshift(['rt-morph.js', 'morph', '()']);
  const navs = [['query-links', 'rt-ql.js', 'ql'], ['navigate', 'rt-nav.js', 'nav'], ['transition', 'rt-vt.js', 'vt']].filter(([f]) => feats.has(f) && (f == 'navigate' || guarded));
  if (navs.length || (p.swap && guarded)) {
    const fs = [...navs.map(([, f, n]) => (lateNav ? 'm.' + n : M(f, n))), ...(p.swap && guarded ? [lateNav ? `m.swap(${p.swap})` : `sn$swap(${p.swap})`] : [])];
    navCalls.unshift(['rt-app.js', 'install', `(${J({ urlReads: ir.urlReads, path: ir.path })}, ${fs.join(', ')})`]);
  }
  navOn = lateNav && navCalls.length > 0;
  // (the names it takes in the import's own callback: the bundler keeps only what some page takes of the script)
  const navNames = [...new Set(navCalls.flatMap(([, n, a]) => [n, ...[...a.matchAll(/\bm\.(\w+)/g)].map((x) => x[1])]))].join(', ');
  if (navOn) lines.unshift(`${R('navs')}(() => import(${J(OPT('rt-navs.js'))}).then(({ ${navNames} }) => ({ ${navNames} })), (m) => { ${navCalls.map(([, n, a]) => `m.${n}${a};`).join(' ')} });`);
  else for (const [f, n, a] of navCalls.reverse()) lines.unshift(`${M(f, n)}${a};`);
  if (feats.has('transition')) {
    if (!guarded) lines.unshift(`${M('rt-reveal.js', 'reveal')}();`);
    else if (lateNav) lines.unshift(`${M('rt-reveal.js', 'reveal')}(1);`);
  }
  // the path table the runtime spreads marks by (its names left out), and each template's item name (a marked row's)
  const { n: _names, ...table } = ir0.ps ?? { p: [], r: [], x: {} };
  const ps = wired ? wired.ps : table;
  if (DEV) lines.unshift(`${M('rt-dev.js', 'dev')}($, ${J({ ps: ir0.ps ?? null, n: ir0.ps?.n ?? null, ...(wired?.wm && { wm: wired.wm }), retry: [...new Set((ir.actions ?? []).map((a) => a.retry).filter(Boolean))], cp: ir.cp ?? [], lf: ir.lf ?? null })});`);
  const pageLine = `const $ = page(${J(ps)}, ${J(ir.templates.map((t) => t.item ?? 0))}, ${J(ir.path ?? [])}, ${J(ir.urlArrays ?? [])}, ${fnObj}${hist || lzy ? ', ' + (hist || 'null') : ''}${lzy ? ', ' + lzy : ''});`;
  const names = [...rt].sort();
  const body = [
    `const DEFS = [\n${defs.join('\n')}\n];`,
    `const TS = [\n${tpl.join('\n')}\n];`,
    // the page mounts at `boot`: at once on a load, or when a swap brings it in (sinter's own contract, swap-run.ts)
    `boot(DEFS, TS, () => {\n${[pageLine, ...lines].map((l) => '  ' + l).join('\n')}\n}${p.swap ? ', ' + (p.kept ?? '[]') : ''});`,
  ].join('\n');
  const lateBody = split ? `  t: {\n${lateTpl.join('\n')}\n  },\n  r: [\n  ${lateRoots.join(',\n  ')},\n  ],` : '';
  const runtimeImports = [...runtimeNames].filter((n) => RUNTIME_OK.has(n) && (n.startsWith('$') || FORMATTERS.has(n)));
  // the expression functions: one used once goes where it is used, the others keep a name
  // (one both modules use is the page's, which exports it)
  const count = (s) => { const u = new Map(); for (const m of s.matchAll(/\u0001(\d+)\u0002/g)) u.set(+m[1], (u.get(+m[1]) ?? 0) + 1); return u; };
  const uses = count(body), usesL = count(lateBody);
  for (const i of usesL.keys()) if (uses.has(i)) { uses.set(i, 2); usesL.set(i, 2); }
  const named = (u, own) => [...u].filter(([i, n]) => n > 1 && own(i)).map(([i]) => i).sort((a, b) => a - b).map((i) => `const f${i} = ${fns[i]};`);
  const fill = (s, u) => s.replace(/\u0001(\d+)\u0002/g, (_, i) => (u.get(+i) > 1 ? 'f' + i : fns[+i]));
  const fnSrc = named(uses, () => true);
  let later = null;
  const shared = [];
  // the page module's statements: those the later module takes (`moved`) are not the page's; its imports, those it reads
  const moved = new Set();
  let pageImports = imports;
  if (split) {
    const code = fill(lateBody, usesL), fnL = named(usesL, (i) => !uses.has(i));
    // a constant only the later module reads (its closed dialogs' messages): its, not handed over, until none is left
    // (counted by name: a name the page has anywhere else, even as a property, stays the page's)
    const counts = (t) => { const c = new Map(); for (const m of t.matchAll(/[\w$]+/g)) c.set(m[0], (c.get(m[0]) ?? 0) + 1); return c; };
    const movable = p.movable ?? [], pageBody = fill(body, uses) + fnSrc.join('\n');
    for (let changed = true; changed;) {
      changed = false;
      const kept = other.filter((_, i) => !moved.has(i)), inPage = counts(pageBody + kept.join('\n'));
      const inLate = counts(fnL.join('\n') + code + [...moved].map((i) => other[i]).join('\n'));
      movable.forEach((n, i) => {
        if (n == null || moved.has(i) || !inLate.get(n)) return;
        if ((inPage.get(n) ?? 0) - (counts(other[i]).get(n) ?? 0) > 0) return;
        moved.add(i);
        changed = true;
      });
    }
    const own = [...moved].sort((a, b) => a - b).map((i) => other[i]);
    // the page's imports: of the names they bring, those the page reads (the bundle keeps a module it imports, for its
    // effects: one only the closed dialogs use is the later module's). An import for its effects alone stays
    const inPage = counts(pageBody + other.filter((_, i) => !moved.has(i)).join('\n'));
    pageImports = imports.map((src) => {
      let st;
      try { st = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }).body[0]; } catch { return src; }
      if (st?.type != 'ImportDeclaration' || !st.specifiers.length) return src;
      const keep = st.specifiers.filter((sp) => inPage.get(sp.local.name));
      if (keep.length == st.specifiers.length) return src;
      if (!keep.length) return null;
      const def = keep.find((sp) => sp.type == 'ImportDefaultSpecifier'), ns = keep.find((sp) => sp.type == 'ImportNamespaceSpecifier'), named = keep.filter((sp) => sp.type == 'ImportSpecifier');
      const parts = [...(def ? [def.local.name] : []), ...(ns ? ['* as ' + ns.local.name] : []), ...(named.length ? [`{ ${named.map((sp) => src.slice(sp.start, sp.end)).join(', ')} }`] : [])];
      // (a namespace import beside named ones: two statements)
      return ns && named.length ? `import ${parts.slice(0, -1).join(', ')} from ${src.slice(st.source.start, st.source.end)};\nimport ${parts.at(-1)} from ${src.slice(st.source.start, st.source.end)};` : `import ${parts.join(', ')} from ${src.slice(st.source.start, st.source.end)};`;
    }).filter((x) => x != null);
    const all = fnL.join('\n') + code + own.join('\n'), mine = new Set([...moved].map((i) => movable[i]));
    // of the page module, handed over by it (an import of it from here would make the page's entry a shared chunk):
    // the expression functions both use, and the names it declares that this one reads
    shared.push(...[...usesL.keys()].filter((i) => uses.has(i)).sort((a, b) => a - b).map((i) => 'f' + i));
    for (const n of new Set(declared)) if (!mine.has(n) && new RegExp('(?<![\\w$])' + n.replace(/\$/g, '\\$') + '(?![\\w$])').test(all)) shared.push(n);
    later = [
      // the page's imports (not those for their effects alone): the bundler drops what this module does not use
      ...imports.filter((s) => !/^import\s*["']/.test(s)),
      // (with what the expression functions call of the runtime: `$k`, `$hv`)
      `import { ${[...new Set([...[...rtL].sort(), ...runtimeImports])].join(', ')} } from ${J(RT)};`,
      ...[...optL].filter(([, n]) => n.size).map(([f, n]) => `import { ${[...n].join(', ')} } from ${J(OPT(f))};`),
      `export const late = (${shared.join(', ')}) => {`,
      ...own,
      ...fnL,
      `return {\n${code}\n};\n};`,
    ].join('\n') + '\n';
  }
  const out = [
    ...pageImports,
    `import { ${[...new Set([...names, ...runtimeImports])].join(', ')} } from ${J(RT)};`,
    ...[...opt].map(([f, n]) => (n.size ? `import { ${[...n].join(', ')} } from ${J(OPT(f))};` : `import ${J(OPT(f))};`)),
    ...other.filter((_, i) => !moved.has(i)),
    ...fnSrc,
    fill(body, uses).replace('\u0003', shared.join(', ')),

  ].join('\n');
  // the runtime's optional paths no part of this page uses: true in its classic script (`globalThis.__snNo_<flag>`)
  // (what a model writes reaches the nodes `ps.r` gives for it: those of a resource's `deps`, the resource follows it)
  const rdeps = new Set(ir0.resources.flatMap((r) => r.deps ?? [])), soft = rdeps.size > 0 && [...ir0.roots, ...ir0.templates.flatMap((t) => t.nodes)].some((nd) => nd.b.some((b) =>
    b.k == 'model' && !/^(checkbox|radio|select|select-multiple|number|range)$/.test(b.n) && (b.w ?? []).some((w) => rdeps.has(w) || (ir0.ps?.r?.[w] || []).some((e) => rdeps.has(Array.isArray(e) ? e[0] : e)))));
  const has = (k) => rs.some((r) => r[k] != null && r[k] !== false);
  const ts = ir.templates;
  const on = { syn: ts.some((t) => t.a || t.tx), tslot: ts.some((t) => t.nodes.some((nd) => nd.tag == '#' && nd.b.some((b) => b.k == 'text'))),
    pp: ts.some((t) => t.item?.[0] == '$' && t.item[1] == 'p'), refresh: has('refresh'), when: has('when'), call: has('call'), select: has('select'), then: has('then'), list: rs.some((r) => r.key || r.ls),
    order: has('order'), pager: has('paginate'), emb: has('data'), so: has('so'), each: has('each'),
    ver: !!versioned && rs.some((r) => !r.call && !r.each), typing: typed || soft || rs.some((r) => [r.u, r.when, r.call?.args, r.each?.list].some((f) => f != null && [...typedState].some((p) => new RegExp(p.replace(/\$/g, '\\$') + '(?![\\w$])').test(fns[f])))),
    share: mayShare(rs.filter((r) => !r.call && !r.each), p.fns),
    // (simple rows: a template of value bindings and handlers only; lazy modules, or a later module, whose failed load
    // `callError` tells a stale page from; requests the early script may send)
    // (a reach entry with checks left to the run time, or simple rows, whose list picks rows by an entry's checks)
    conds: !wired, wired: !!wired,
    // (a wired table with no `~node`: nothing is reached from inside a value, rt.ts `INSIDE`)
    ins: !wired || !!ps.r?.some((es) => es && es.some((x) => x < 0)),
    rows: ts.some((t) => t.sm), rg: gens > 0, rgh: ghs > 0, rgp: ts.some((t) => t.g && t.os), rso: ts.some((t) => t.sm && (t.ng || !t.g)), lz: !!ir.lm?.length || split, er: rs.some((r) => r.er && r.u != null),
    // (a model kept in localStorage; `$f` named by an expression; `data-sn-signed-in`; a stream, a resource one feeds; a
    // constant resource; a low-priority one)
    kfn: use.has('kfn'), kfl: use.has('kfl'), kid: use.has('kid'), kit: use.has('kit'),
    mp: use.has('mp'), f: fnNames.length > 0 || fns.some((f) => /\$f\b/.test(f)), si: !!ir.si, sse: (ir.syncs?.length ?? 0) > 0, fed: has('fed'), fx: rs.some((r) => r.fx != null), lo: has('lo'),
    // (a text binding that writes a text node of its own: after an element, at a `<template data-sn-text>` or a comment)
    tmark: [...ir.roots, ...ts.flatMap((t) => t.nodes)].some((nd) => nd.b.some((b) => b.k == 'text' && (b.n || nd.tag == 'template' || nd.tag == '#'))),
    // (a root a morph names, `data-sn-transition`: bound when the page is revealed, rt.ts `morphNow`)
    vt: ir.roots.some((nd) => nd.b.some((b) => b.n == 'data-sn-vt')),
    // (the runtime's own hold of early clicks: off where a script before it holds them, lean/vite.ts and ./hold.ts)
    ownhold: true,
    // (the page-load cache's entries go at a 401: on wherever a page of the build caches, lean/vite.ts)
    acache: true,
    keys: use.has('keys'), kmod: use.has('kmod'), klet: use.has('klet'), debounce: use.has('debounce'), layers: use.has('layers'), dialog: use.has('dialog'), body: has('body'), cache: cached, total: has('total'), fields: fielded,
    url: !!(hist || rs.some((r) => r.paginate?.model) || fns.some((f) => /\$url\b/.test(f))),
    now: fns.some((f) => /\$now\b|\brelative\(/.test(f)), d: fns.some((f) => /\$d\(/.test(f)),
    // (a write through a callback: the compiler's `$.$m(row, …)`, ../compiler/expr.ts)
    cm: fns.some((f) => /\$m\(/.test(f)),
    // (both: the page sets `$locale` (rt-app's locale source), or reads it)
    loc: loc || fns.some((f) => /\$locale\b/.test(f)), locale, svg: ir.templates.some((t) => t?.w),
    // pagination: by the URL (`model`), or not; numbered or keyset (append is keyset too)
    pgmodel: rs.some((r) => r.paginate?.model), pgfree: rs.some((r) => r.paginate && !r.paginate.model),
    pgkey: rs.some((r) => r.paginate && r.paginate.mode !== 'numbered'), pgappend: rs.some((r) => r.paginate?.mode === 'append'),
    // `$url` writes by the page's own expressions (`$u`, a list parameter's `$l`), not only by a pager
    uw: fns.some((f) => /\$u\(/.test(f)), ul: fns.some((f) => /\$l\(/.test(f)),
    swap: !!p.swap, dev: DEV, nav: navOn,
    // (the first frame's hand-over, rt.ts: on for the pages the build gives one, vite.ts)
    ff: false,
    // (a click or submit handler in the page's markup: what holds one that comes before the page's script, rt.ts `early`)
    early: ir.roots.some((nd) => nd.b.some((b) => b.k == 'on' && (b.n == 'click' || b.n == 'submit'))),
    // (a branch with an else, or none of its own: `when` renders nothing or that one where its condition is false)
    else: [...ir.roots, ...ts.flatMap((t) => t.nodes)].some((nd) => nd.b.some((b) => b.k == 'if' && (b.z != null || b.x == null))),
    // (a list that may be all its parent holds, whose rows can go at once (rt.ts `list`): one with no node before it, at
    // a root by the markup (compiler/finish.ts `ld`), in a row by its path (its template's content keeps white space))
    clear: ir.roots.some((nd) => nd.b.some((b) => b.k == 'for' && !b.ld)) || ts.some((t) => t.nodes.some((nd) => nd.b.some((b) => b.k == 'for') && !(nd.path?.at(-1) > 0))),
    // (of those, a click handler (`data-sn-click`, compiler/walk.ts): without one only a submit is held)
    eclick: ir.roots.some((nd) => nd.b.some((b) => b.k == 'on' && b.n == 'click')),
    // (an action's state handed to the same id's control that a branch swap puts in its place: pages with actions)
    twin: (ir.actions?.length ?? 0) > 0,
    acall: use.has('acall'), confirm: use.has('confirm'), aretry: use.has('aretry'), ablock: use.has('ablock'), alatest: use.has('alatest'),
    wtpatch: use.has('wtpatch'), wtpost: use.has('wtpost') && rs.some((r) => r.key), wtdel: use.has('wtdel'), wtrs: use.has('wtrs'), wtnest: use.has('wtnest') };
  // a model's input type: text-like ones need none of the checkbox, select and number paths (an unknown one needs them all)
  const kinds = [...use].filter((u) => u.startsWith('m:')).map((u) => u.slice(2)), odd = kinds.some((k) => !/^(text|checkbox|radio|select|multi|number)$/.test(k));
  on.mcheck = odd || kinds.some((k) => k == 'checkbox' || k == 'radio');
  on.mselect = odd || kinds.some((k) => k == 'select' || k == 'multi');
  on.mnum = odd || kinds.includes('number');
  const off = Object.keys(on).filter((k) => !on[k]);
  for (const k of Object.keys(on)) if (!FLAG_NAMES.includes(k)) throw new Error(`sinter: runtime flag ${k} is not in FLAG_NAMES`);
  // the page's early-requests script (vite.ts `earlyScript`): each resource's URL function, its `when`, its pager; the `$url` the page reads (its path patterns, its array parameters); its APIs (the `$apis` table)
  const er = ir.resources.filter((r) => r.er && r.u != null);
  const apis = other.map((x) => /^\s*\$apis\((\[[\s\S]*\])\);?\s*$/.exec(x)?.[1]).find(Boolean);
  const early = er.length ? { reqs: er.map((r) => ({ u: p.fns[r.u], ...(r.when != null && { w: p.fns[r.when] }), ...(r.paginate && { pg: r.paginate }) })), path: ir.path ?? [], arrays: ir.urlArrays ?? [], apis: apis ? JSON.parse(apis) : [] } : null;
  // the page's first-frame module (./ff.ts), where the build asks for one (vite.ts: `head: 'async'`), or why it has none
  const lang = other.map((x) => /^\s*\$lang\(("[^"]*"|'[^']*')\);?\s*$/.exec(x)?.[1]).find(Boolean);
  const ff = paths.ff ? ffModule({ ir, fns: p.fns, imports: imports0, other, runtimeNames, nav: navOn || !!p.swap, check: !!paths.ffCheck, lang: paths.appLocale ? 1 : 'lang' in paths ? paths.lang : lang ? JSON.parse(lang.replace(/^'(.*)'$/, '"$1"')) : null, cached, early }, paths.ff) : null;
  return { code: out + '\n', later, unsupported: [...unsupported], no: off, early, ff };
}


/**
 * a template node's child path in the first frame's tables: its indices as one string of digits where each is under 10
 * (`"0102"`, not `[0,1,0,2]`: ff.ts `tp` reads a path by `for...of`, and a digit counts down as its number). The page
 * script's tables keep the array: there the string did not shrink gzip
 */
const digits = (p) => (p.every((x) => x < 10) ? `"${p.join('')}"` : JSON.stringify(p));

/**
 * The page's first-frame module (./ff.ts; docs/spec.md, "The first frame"): tables of what the page's first render
 * shows, drawn before its script runs, or `{ why }` where the page gets none. A page gets none where its script must
 * request data for its first render (a resource with a URL, not embedded, not a constant, not `lo`, not sent by the
 * page's early-requests script or preloaded by a link in its head, whose `when` the build cannot tell is false at the first render), where data a server embedded runs a `then`
 * (it writes state as the page mounts), or where nothing would be drawn (no text, no branch or row). Drawn: root states
 * (with the values kept in storage), each resource as it is at the first render, the branches, rows and cases of the
 * anchors and the value bindings of the roots, whose expressions read only what is known before the page's script runs
 * (state, `$url`, `$now`, `$locale`, `$d`, rows' items, `$r` and `$meta`, the app's helpers and messages). A template
 * is drawn whole or not at all (a binding it cannot draw: `$el`, `$f`, a resource it cannot know...), but for
 * components' scripts and the page's imports, which do not run (the element shows its markup, as before the page's
 * script: a component's script is constructed at the first render and runs only after it, `connected` in a microtask,
 * rt.ts `component`); a root's binding it cannot draw is left to the page's script. Decided as it draws (ff.ts `$x`, the
 * shared script's `NO`): a formatter (`date`, `number`, `relative`, `bytes`, a page's `$dates` one) is bound to a function
 * that throws, so a template or a root's binding that calls one is the page script's then, and one whose call is not
 * reached is drawn; a resource of an API with a token whose request is signed out (no token stored, ./share-token.ts) is
 * loaded and empty, as the runtime has it (one with a `then`, which then runs as the page mounts: the first frame draws nothing,
 * ff.ts); one of the page-load cache shows the entry the cache kept for its request
 * (rt-cache.ts), as it loads. Not drawn: closed dialogs, resources it cannot know at the first render (paginated, fanned
 * out, a signed-out answer, a `when` or URL it cannot read), handlers.
 */
export function ffModule(p, ffPath) {
  const { ir, fns: fns0, imports = [], other = [], runtimeNames = new Set(), nav = false, lang = null, cached = false, early = null, check = false } = p;
  const J = JSON.stringify, fns = [...fns0];
  const parse = (src) => { try { return acorn.parseExpressionAt(src, 0, { ecmaVersion: 'latest' }); } catch { return null; } };
  // the states' fields whose first value is a literal (`open: false`): what decides a `when` at the first render (not a
  // state kept in storage, whose value may be another)
  const lit = new Map();
  const literal = (n) => {
    if (n.type == 'Literal') return { v: n.value };
    if (n.type == 'Identifier' && n.name == 'undefined') return { v: undefined };
    if (n.type == 'TemplateLiteral' && !n.expressions.length) return { v: n.quasis[0].value.cooked };
    if (n.type == 'UnaryExpression' && n.operator == '-' && n.argument.type == 'Literal' && typeof n.argument.value == 'number') return { v: -n.argument.value };
    return null;
  };
  for (const nd of ir.roots) if (nd.state != null && !nd.persist) {
    const e = parse(fns[nd.state]), o = e?.type == 'ArrowFunctionExpression' && e.body.type == 'ObjectExpression' ? e.body : null, m = new Map();
    for (const pr of o?.properties ?? []) if (pr.type == 'Property' && !pr.computed && pr.key.type == 'Identifier') { const v = literal(pr.value); if (v) m.set(pr.key.name, v.v); }
    lit.set(nd.sid, m);
  }
  // (a field a control writes from storage, `data-sn-persist`, is no literal at the first render)
  for (const nd of ir.roots) for (const b of nd.b) if (b.k == 'model' && b.p && b.a != null) for (const [, sid, f] of fns[b.a].matchAll(/\$\.\$s(\d+)\.([\w$]+)\s*=(?!=)/g)) lit.get(+sid)?.delete(f);
  const NO = Symbol();
  const value = (n) => {
    const l = literal(n);
    if (l) return l.v;
    switch (n.type) {
      case 'MemberExpression': {
        if (n.computed || n.object.type != 'MemberExpression' || n.object.computed || n.object.object.type != 'Identifier' || n.object.object.name != '$') return NO;
        const s = /^\$s(\d+)$/.exec(n.object.property.name), m = s && lit.get(+s[1]);
        return m && m.has(n.property.name) ? m.get(n.property.name) : NO;
      }
      case 'UnaryExpression': { if (n.operator != '!') return NO; const v = value(n.argument); return v === NO ? NO : !v; }
      case 'BinaryExpression': {
        const a = value(n.left), b = value(n.right);
        if (a === NO || b === NO) return NO;
        return n.operator == '===' ? a === b : n.operator == '!==' ? a !== b : n.operator == '==' ? a == b : n.operator == '!=' ? a != b : NO;
      }
      case 'LogicalExpression': {
        const a = value(n.left);
        if (a === NO) return NO;
        return n.operator == '&&' ? (a ? value(n.right) : a) : n.operator == '||' ? (a ? a : value(n.right)) : NO;
      }
      case 'ConditionalExpression': { const c = value(n.test); return c === NO ? NO : value(c ? n.consequent : n.alternate); }
      default: return NO;
    }
  };
  /** a resource's `when` is false at the first render, as the build reads it */
  const off = (r) => { if (r.when == null) return false; const e = parse(fns[r.when]); return e?.type == 'ArrowFunctionExpression' && e.body.type != 'BlockStatement' && !value(e.body) && value(e.body) !== NO; };
  // (its script requests data for the first render: drawing first would hold those requests; not one the page's
  // early-requests script sends or a link in its head preloads, which leave before any script has run, lean-direct.md
  // §8r, §8zl)
  const req = ir.resources.find((r) => (r.u != null || r.each) && !r.call && r.data == null && !r.fx && !r.lo && !(r.er && early) && !r.pl && !off(r));
  if (req) return { why: `requests ${req.name}` };
  const then = ir.resources.find((r) => r.data != null && r.then != null && !off(r));
  if (then) return { why: `then of ${then.name}` };

  // what an expression may read: the runtime's names (formatters...), what the page imports of the package or sinter's
  // modules, the declarations that use those, a state that reads them, a resource the first render cannot know
  const esc = (s) => s.replace(/\$/g, '\\$');
  const pkg = (from) => from === PKG || from.startsWith(PKG + '/') || from.startsWith('/@sinter/') || /[\\/](dist|src)[\\/]lean[\\/][\w-]+\.[jt]s$/.test(from);
  // (a formatter is no bad name: the tables bind it to the shared script's `$x`, which throws as it is called, and what
  // calls it is left to the page's script then (ff.ts); what runs before any is drawn (a root state, a model's write,
  // a declaration that is not a function) must not call one)
  const fmts = [...runtimeNames].filter((n) => FORMATTERS.has(n));
  const badNames = new Set([...runtimeNames].filter((n) => n != '$hq' && n != '$hv' && n != '$k' && !FORMATTERS.has(n)));
  for (const src of imports) {
    let st;
    try { st = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }).body[0]; } catch { continue; }
    if (st?.type == 'ImportDeclaration' && pkg(st.source.value)) for (const sp of st.specifiers) {
      if (sp.type == 'ImportSpecifier' && FORMATTERS.has(sp.imported.name ?? sp.imported.value)) fmts.push(sp.local.name);
      else badNames.add(sp.local.name);
    }
  }
  const decls = [];
  for (const src of other) {
    let st;
    try { st = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }).body[0]; } catch { continue; }
    const names = st?.type == 'VariableDeclaration' ? st.declarations.map((x) => x.id.name).filter(Boolean) : (st?.type == 'FunctionDeclaration' || st?.type == 'ClassDeclaration') && st.id ? [st.id.name] : [];
    // (a formatter the build made for the page's language, `const date = $dates(...)`: a formatter as the runtime's are)
    if (st?.type == 'VariableDeclaration' && st.declarations.length == 1 && st.declarations[0].init?.type == 'CallExpression' && st.declarations[0].init.callee.type == 'Identifier' && st.declarations[0].init.callee.name == '$dates' && runtimeNames.has('$dates')) { fmts.push(...names); continue; }
    // (`fn`: it runs nothing as it is declared, a function)
    const fn = st?.type == 'FunctionDeclaration' || (st?.type == 'VariableDeclaration' && st.declarations.every((x) => /^(Arrow)?FunctionExpression$/.test(x.init?.type ?? '')));
    if (names.length) decls.push({ src, names, fn });
  }
  const refs = (s, n) => new RegExp(`(?<![\\w$.])${esc(n)}(?![\\w$])`).test(s);
  // the page's APIs (`$apis`): where one has a token, a resource's request may be signed out (no token stored for a
  // request that needs one), which the first frame decides as the runtime does (./share-token.ts `signedOut`): it reads the
  // URL of each resource with one
  const apisSrc = other.map((x) => /^\s*\$apis\((\[[\s\S]*\])\);?\s*$/.exec(x)?.[1]).find(Boolean);
  const apis0 = early?.apis ?? (apisSrc ? (() => { try { return JSON.parse(apisSrc); } catch { return null; } })() : null);
  const apis = apis0?.some((a) => a.t) ? apis0.map(({ b, t }) => ({ b, ...(t && { t: { s: t.s, k: t.k, ...(t.r && { r: t.r }) } }) })) : null;
  // a resource of the page-load cache (rt-cache.ts, `cache`): its entry for the request is what the first render shows,
  // read by the first frame as by the runtime; with a pager, its request is the pager's (unknown)
  const lc = (r) => cached && r.cache != null && r.u != null && !r.call && !r.each && r.body == null && !r.fx && !r.paginate && !r.so;
  // (`urled`: the first frame reads its URL, for its token or its cache entry)
  const urled = (r) => (!!apis && r.u != null && !r.call && r.body == null && !r.fx) || lc(r);
  const badStates = new Set(), unknown = new Set(ir.resources.filter((r) => r.paginate || r.so || r.each).map((r) => r.name));
  let BAD, STRICT;
  const badRe = () => new RegExp([
    '\\$\\.\\$(?!(?:s\\d+|r|meta|now|locale|d|url|i\\d+|p\\w*)(?![\\w$]))',
    '\\$a\\$|\\$cm\\$|sn\\$',
    ...(badNames.size ? [`(?<![\\w$.])(?:${[...badNames].map(esc).join('|')})(?![\\w$])`] : []),
    ...(badStates.size ? [`\\$\\.\\$s(?:${[...badStates].join('|')})(?![\\w$])`] : []),
    ...(unknown.size ? [`\\$\\.\\$(?:r|meta)(?:\\.(?:${[...unknown].map(esc).join('|')})(?![\\w$])|\\[)`] : []),
  ].join('|'));
  // (`strict`: what runs before anything is drawn, outside a template or a root's binding: no formatter)
  const strictRe = () => new RegExp([BAD.source, ...(fmts.length ? [`(?<![\\w$.])(?:${fmts.map(esc).join('|')})(?![\\w$])`] : [])].join('|'));
  const ok = (i) => i != null && !BAD.test(fns[i]), strict = (i) => i != null && !STRICT.test(fns[i]);
  for (let again = true; again;) {
    again = false;
    BAD = badRe();
    STRICT = strictRe();
    for (const x of decls) if (!x.names.every((n) => badNames.has(n)) && (x.fn ? BAD : STRICT).test(x.src)) { for (const n of x.names) badNames.add(n); again = true; }
    for (const nd of ir.roots) if (nd.state != null && !badStates.has(nd.sid) && !strict(nd.state)) { badStates.add(nd.sid); again = true; }
    // (a `when` or URL it cannot read: unknown; one that meets a formatter as it runs: unknown then, ff.ts)
    for (const r of ir.resources) if (!unknown.has(r.name) && ((r.when != null && !ok(r.when)) || (urled(r) && !ok(r.u)))) { unknown.add(r.name); again = true; }
  }
  BAD = badRe();
  STRICT = strictRe();

  const used = new Map();
  const F = (i) => { used.set(i, (used.get(i) ?? 0) + 1); return `\u0001${i}\u0002`; };
  const anchor = (nd) => nd.tag == '#' && nd.b.some((b) => b.k == 'for' || b.k == 'if' || b.k == 'ch');
  // (what a template's element is held for before the page's script: 1 a click (a control's too: it is drawn again), 2 a submit)
  const mask = (nd) => nd.b.reduce((m, b) => m | (b.k == 'model' ? 1 : b.k != 'on' ? 0 : b.n == 'submit' ? 2 : 1), 0);
  const tpls = new Map(), whyT = new Map();
  /** template `id` as the first frame draws it, or null: one it cannot draw whole */
  const tpl = (id) => {
    if (tpls.has(id)) return tpls.get(id);
    tpls.set(id, null);
    const t = ir.templates[id];
    if (t.nodes.some((nd) => nd.state != null && !ok(nd.state))) return null;
    const ns = [];
    for (const nd of t.nodes) {
      const bs = nd.state != null ? [`[e$st, ${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`] : [];
      // (a component's script, an import the page runs: not run, the element shows its markup, as before the page's
      // script; any other binding it cannot draw would leave a hole the page's script fills: the template is not drawn)
      for (const b of nd.b) {
        if (b.k == 'imp') { const x = gone(b); if (x) bs.push(x); continue; }
        if (b.k == 'on' || b.k == 'cmp') continue;
        // (in a closed dialog: bound when it first opens, rt.ts; not in the first render)
        if (nd.dl && !b.r && b.k != 'model') continue;
        const x = eb(b, false);
        if (!x) { if (process.env.LEAN_DEBUG && !whyT.has(id)) whyT.set(id, `${b.k} ${b.k == 'cmp' || b.f == null ? '' : fns[b.f]?.slice(0, 120)}`); return null; }
        bs.push(x);
      }
      const m = mask(nd);
      if (m) bs.push(`[e$h, ${m}]`);
      if (bs.length) ns.push(`[${[digits(nd.path), ...(anchor(nd) ? ['1'] : []), ...bs].join(', ')}]`);
    }
    const syn = [...(t.w ? ['0'] : []), ...(t.a ? ['"<!--sn--><!--/sn-->"'] : t.tx ? ['" "'] : [])];
    const src = `[${[...syn, ...(t.nodes.some((nd) => nd.state != null) ? ['1'] : []), ...ns].join(', ')}]`;
    tpls.set(id, src);
    return src;
  };
  // the marker a list over late data leaves after it while its first rows load (src/compiler/space.ts `goneWithRows`,
  // its static form: `($) => (cond) && $.$el.remove()`, the only binding of that shape): removed where its condition
  // holds, as the page's first render removes it (a page-load cache hit, a visitor signed out); its condition, a function of its own
  const GONE = /^\(\$\) => (\(.+\)) && \$\.\$el\.remove\(\)$/s, goneAt = new Map();
  const gone = (b) => {
    const m = b.k == 'imp' && b.e && b.f != null && GONE.exec(fns[b.f]);
    if (!m) return null;
    if (!goneAt.has(b.f)) goneAt.set(b.f, fns.push(`($) => ${m[1]}`) - 1);
    const i = goneAt.get(b.f);
    return ok(i) ? `[e$gone, ${F(i)}]` : null;
  };
  let draws = 0;
  /** a binding as the first frame draws it, or null (`root`: a root's, whose branch it may leave to the page's script) */
  function eb(b, root) {
    if (b.k == 'imp') return gone(b);
    if (b.e || !ok(b.f)) return null;
    if (root && VALUE.has(b.k) && !b.d?.length) return null;
    switch (b.k) {
      case 'text': return `[e$text, ${F(b.f)}${b.n ? ', 1' : ''}]`;
      case 'attr': {
        const url = /^(href|src|action|formaction|poster|cite|data|ping|xlink:href)$/i.test(b.n) ? urlKind(fns[b.f]) : /srcset$/i.test(b.n) ? 0 : 3;
        return `[${/^(checked|selected|indeterminate|value)$/i.test(b.n) ? 'e$fattr' : url == 0 ? 'e$attrx' : url == 1 ? 'e$rattr' : 'e$attr'}, ${J(b.n)}, ${F(b.f)}]`;
      }
      case 'class': return b.n ? `[e$cls, ${J(b.n)}, ${F(b.f)}]` : `[e$clsx, ${F(b.f)}]`;
      case 'show': return `[e$show, ${F(b.f)}]`;
      case 'prop': return `[e$prop, ${J(b.n)}, ${F(b.f)}]`;
      case 'model': return `[e$model, ${J(b.n)}, ${F(b.f)}]`;
      case 'style': return b.g != null ? `[e$styles, ${J(ir.sg[b.g])}, ${F(b.f)}]` : `[e$style, ${J(b.n)}, ${F(b.f)}]`;
      case 'if': {
        // (a branch the first render cannot take, as the states' literal fields decide it: not in the tables)
        const e = parse(fns[b.f]), v = e?.type == 'ArrowFunctionExpression' && e.body.type != 'BlockStatement' ? value(e.body) : NO;
        const nx = v !== NO && !v, nz = v !== NO && !!v;
        const a = b.x != null && !nx ? tpl(b.x) : null, c = b.z != null && !nz ? tpl(b.z) : null;
        if (!root && ((b.x != null && !nx && a == null) || (b.z != null && !nz && c == null))) return null;
        if (root && a == null && c == null) return null;
        return `[e$when, ${F(b.f)}, ${a != null ? b.x : 'null'}${c != null ? ', ' + b.z : ''}]`;
      }
      case 'for': {
        const t = ir.templates[b.x];
        if (tpl(b.x) == null) return null;
        return `[e$list, ${F(b.f)}, ${b.x}, ${J(t.item)}${t.index || t.ii ? `, ${J(t.index ?? 0)}, ${J(t.ii ?? 0)}` : ''}]`;
      }
      case 'ch':
        if (b.c.some((x) => tpl(x) == null)) return null;
        return `[e$choose, ${F(b.f)}, ${J(b.c)}, ${J(b.c.map((x) => ir.templates[x]?.item ?? 'item'))}]`;
      default: return null;
    }
  }
  const roots = [], models = [], part = [];
  for (const nd of ir.roots) {
    for (const b of nd.b) if (b.k == 'model' && b.p && strict(b.a)) models.push(`[${F(b.a)}, ${J(b.p)}]`);
    // (a root element with a binding the tables leave to the page's script: `part`, for the check of the first frame, ./ff-check.ts)
    const xs = nd.b.filter((b) => b.k != 'on').map((b) => [b, nd.dl ? null : eb(b, true)]);
    if (!anchor(nd) && xs.some(([b, x]) => !x && !b.r)) part.push(nd.id);
    if (nd.dl) continue;
    const bs = xs.map(([, x]) => x).filter(Boolean);
    draws += bs.filter((x) => /^\[e\$(text|when|list|choose),/.test(x)).length;
    if (bs.length) roots.push(`[${[nd.id, ...(anchor(nd) ? ['1'] : []), ...bs].join(', ')}]`);
  }
  if (process.env.LEAN_DEBUG && whyT.size) console.log('first frame: templates not drawn', [...whyT].map(([i, w]) => i + ': ' + w).join('\n  '));
  if (!draws) return { why: 'nothing to draw' };
  const states = ir.roots.filter((nd) => nd.state != null && !badStates.has(nd.sid)).map((nd) => `[${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`);
  // (a resource it cannot know: not on `$r` at all, what reads it is not drawn)
  const defs = ir.resources.filter((r) => !unknown.has(r.name)).map((r) => `[${[J(r.name), r.key || r.ls ? 1 : 0, r.when != null ? F(r.when) : 0, r.data ?? 'null', J(r.select ?? 0), J(r.order ?? 0), J(r.total ?? 0), (r.fx ? 1 : 0) | (r.then != null ? 2 : 0), ...(urled(r) ? [F(r.u), lc(r) ? J(r.cache) : 'null'] : [])].join(', ')}]`);
  const ts = ir.templates.map((_, id) => tpls.get(id) ?? '0');
  const fill = (s) => s.replace(/\u0001(\d+)\u0002/g, (_, i) => (used.get(+i) > 1 ? 'e$f' + i : fns[+i]));
  const named = [...used].filter(([, n]) => n > 1).map(([i]) => `const e$f${i} = ${fns[i]};`);
  let body = fill(`${named.join('\n')}\ne$ff([${defs.join(', ')}], [${states.join(', ')}], [${models.join(', ')}], [\n${roots.join(',\n')}\n], [\n${ts.join(',\n')}\n], ${J(ir.path ?? [])}, ${J(ir.urlArrays ?? [])}, ${nav ? 1 : 0}, ${J(lang)}${apis || (check && part.length) ? ', ' + (apis ? J(apis) : 0) : ''}${check && part.length ? ', ' + J(part) : ''});`);
  // the page module's declarations it reads (the app's messages, helpers), and its imports of them
  const kept = new Set();
  for (let again = true; again;) {
    again = false;
    for (const x of decls) if (!kept.has(x) && x.names.some((n) => refs(body, n))) { kept.add(x); body = x.src + '\n' + body; again = true; }
  }
  const imps = [];
  for (const src of imports) {
    let st;
    try { st = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }).body[0]; } catch { continue; }
    if (st?.type != 'ImportDeclaration' || pkg(st.source.value)) continue;
    const sp = st.specifiers.filter((s) => refs(body, s.local.name));
    if (!sp.length) continue;
    const def = sp.find((s) => s.type == 'ImportDefaultSpecifier'), ns = sp.find((s) => s.type == 'ImportNamespaceSpecifier'), nm = sp.filter((s) => s.type == 'ImportSpecifier');
    const list = nm.map((s) => ((s.imported.name ?? s.imported.value) == s.local.name ? s.local.name : `${s.imported.name ?? J(s.imported.value)} as ${s.local.name}`));
    if (def || nm.length) imps.push(`import ${[...(def ? [def.local.name] : []), ...(nm.length ? [`{ ${list.join(', ')} }`] : [])].join(', ')} from ${J(st.source.value)};`);
    if (ns) imps.push(`import * as ${ns.local.name} from ${J(st.source.value)};`);
  }
  // (the formatters it calls: the shared script's `$x`, which leaves what calls one to the page's script)
  const stubs = fmts.filter((n) => refs(body, n));
  const binders = ['text', 'attr', 'attrx', 'rattr', 'fattr', 'cls', 'clsx', 'show', 'prop', 'style', 'styles', 'model', 'h', 'st', 'when', 'list', 'choose', 'gone'].filter((n) => body.includes('e$' + n));
  return {
    code: [
      ...imps,
      `import { ff as e$ff, $hq, $hv, $k${binders.map((n) => `, ${n} as e$${n}`).join('')}${stubs.map((n) => `, $x as ${n}`).join('')} } from ${J(ffPath)};`,
      body,
    ].join('\n') + '\n',
    draws,
  };
}
