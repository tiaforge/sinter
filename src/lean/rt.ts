// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
import * as sys from './env.js';
// Lean back end: the runtime a sinter page compiled to direct code imports. One export per thing markup can say; the
// generated page module imports only what its IR uses, so the bundler drops the rest.
//
// Reactivity is the compiler's: each effect has the dependency paths the compiler found for it (node ids of the page's
// path table, `ps`), and each write marks the paths the compiler found it writes (a handler's, a model's, an action's
// `w`), or the runtime marks the fixed paths it writes itself (`$r.<name>`, `$meta.<name>`, `$url`, `$now`, ...).
// A flush runs the effects the marked paths reach, by the table's reach entries (`ps.r`), with the checks the build
// left (a row's index, a row a callback marked). State is plain objects: no proxies, nothing tracked at run time.
import { decode, passes, level } from '../paths.js';

let owner = null; // the scope what is created now belongs to
let ids = 0;
const queue = new Set();
let queued = false;

// ---- effects

function schedule(e) {
  if (e.dead) return;
  queue.add(e);
  want();
}
const want = () => {
  if (queued) return;
  // (a server event's changes: with the next frame, so a burst renders once; a flush before it takes them along)
  if (!globalThis.__snNo_sse && streaming && !sys.hidden() && (framed || sys.frame(() => { framed = false; if (!queued && (DIRTY.length || queue.size)) { queued = true; flush(); } }))) return void (framed = true);
  queued = true;
  queueMicrotask(flush);
};
let streaming = 0, framed = false;
/** runs `f`, a server event's changes, which render with the next frame (sinter's `streamed`) */
export const streamed = (f) => { streaming++; try { f(); } finally { streaming--; } };

/**
 * the marked paths spread to the effects they reach, which run, outer before inner (by creation), so a branch closes
 * before its insides run; what they mark in turn spreads in the next pass
 */
function flush() {
  for (let pass = 0; pass < 100 && (DIRTY.length || queue.size); pass++) {
    // (a dev build's checks: around each pass that spreads marks, rt-dev.js)
    const dv = !globalThis.__snNo_dev && DEV && DIRTY.length > 0;
    if (dv) DEV.before(globalThis.__snNo_conds || (!globalThis.__snNo_wired && !PS.p) ? DIRTY.map((w) => [w, []]) : DIRTY);
    if (DIRTY.length) spread();
    const list = [...queue].sort((a, b) => a.id - b.id);
    queue.clear();
    // (an effect of a dialog an event is closing waits: it runs if the dialog stays open, or when it opens again)
    // (and one of a closed dialog: it runs when the dialog opens again)
    for (const e of list) !globalThis.__snNo_dialog && e.dl && (closing.has(e.dl) || !isOpen(e.dl)) ? held.add(e) : run(e);
    if (dv) DEV.after();
  }
  if (!globalThis.__snNo_conds) MARKED.clear();
  queued = false;
  if (!globalThis.__snNo_si) for (const f of AFTER) f();
  // what the swap waits on (a view transition's morph, swap-run.ts): after each flush
  if (!globalThis.__snNo_swap) for (const f of AF.slice()) f();
}
/** what runs after each flush (swap-run.js's wait for a morph's element) */
export const AF = [];
/**
 * the reason every abort of the runtime's gives (§8zm): made once, here. An `abort()` without one makes a new
 * DOMException, whose stack keeps the functions running at that moment, and their scopes, as long as the signal
 * lives: aborts during a swap kept the swap's code, the previous swap's controllers through it, and with each the page
 * it replaced, one more page a swap
 */
export const GONE = new DOMException('aborted', 'AbortError');
/** the runtime's own checks after each flush (`data-sn-signed-in`) */
const AFTER = [];

/** `d`: its dependency nodes (0 for none), `S` the scope its checks read (a row's index), `t` a state scope's top node */
function node(fn, d, S, t) {
  // (`kids` and `ends` made when first needed: most effects own nothing)
  // (only the fields the build reads: `S`, `t` a page with conditional reach's, `in` one with whole-item writes', `dl` one with dialogs')
  const n = { id: ids++, fn, d: d || null, ...(!globalThis.__snNo_conds && { S, t }), ...(!globalThis.__snNo_ins && { in: 0 }), kids: null, ends: null, dead: false, ...(!globalThis.__snNo_dialog && { dl: DL ?? owner?.dl }) };
  if (owner) (owner.kids ??= []).push(n);
  if (n.d) for (const x of n.d) (SUBS[x] ??= new Set()).add(n);
  if (!globalThis.__snNo_conds && t != null) (TOPS[t] ??= new Set()).add(n);
  return n;
}

function clean(e) {
  const ks = e.kids, fs = e.ends;
  e.kids = e.ends = null;
  if (ks) for (const k of ks) dispose(k);
  if (fs) for (const f of fs) f();
}

/** the effect running now was reached from inside a value it reads (a write below its dependency, or a `**` at or above it) */
let INSIDE = 0;
function run(e) {
  if (e.dead) return;
  clean(e);
  const pw = owner, pi = INSIDE;
  owner = e;
  // (`__snNo_ins`: no write of the build's pages is inside a value an effect reads)
  if (!globalThis.__snNo_ins) { INSIDE = e.in; e.in = 0; }
  // (a throw: nothing shown, as sinter's; a dev build's bindings warn 6, other effects to the console)
  try { e.fn(); } catch (err) { if (!globalThis.__snNo_dev && DEV) console.error(err); } finally { owner = pw; if (!globalThis.__snNo_ins) INSIDE = pi; }
}

export function dispose(n) {
  if (n.dead) return;
  n.dead = true;
  queue.delete(n);
  if (n.d) for (const x of n.d) SUBS[x].delete(n);
  if (!globalThis.__snNo_conds && n.t != null) TOPS[n.t].delete(n);
  clean(n);
}

/** runs `fn` now and again whenever a path of `d` it depends on is marked (its checks read `S`) */
export function effect(fn, d, S) {
  // a simple row's binding: one of its row's updaters, which its list runs (no effect of its own)
  // (one that throws fails alone: the row's other bindings and the list's other rows render, `call`)
  if (!globalThis.__snNo_rows && !globalThis.__snNo_rso && ROW) { ROW.push(fn); call(fn); return; }
  const e = node(fn, d, S);
  run(e);
  return e;
}
/** the updaters of the simple row being made (gathered in `RB`, then a row's array of its own: as long as they are) */
let ROW = null;
const RB = [];

/** an owned scope for what `fn` creates */
export function scope(fn, parent = owner) {
  const pw = owner;
  owner = parent;
  const s = node(null);
  owner = s;
  try { fn(); } finally { owner = pw; }
  return s;
}


/** runs when the current effect runs again or its scope ends */
export const onEnd = (f) => owner && (owner.ends ??= []).push(f);

/**
 * the effects of scope `n` run again (a row's item changed: what reads it has no path the change marked), and those of
 * its branches; not those of its nested rows and cases (`b`), whose own list or choice decides whether they changed
 */
// (`ins`: a change from inside a value carries down: the lists and choices below look at their rows and cases again too)
const rerun = (n, ins) => {
  if (n?.kids) for (const k of n.kids) if (!k.dead) k.fn ? (!globalThis.__snNo_ins && ins && (k.in = 1), schedule(k)) : k.b || rerun(k, ins);
};

// ---- dependency paths: the compiler numbered them and decided which written path reaches which dependency

/** the page's path table (`p` parents, `k` kinds, `r` reach, `x` fixed paths by name); the templates' item names */
let PS = null, ITEMS = [];
let DIRTY = [];
/** by dependency node, the effects that depend on it; by a state's top node, those that follow anything under it */
let SUBS = [], TOPS = [];
/** the row items written through a callback (`$.$m(row, …)`) since the last flush */
const MARKED = new Set();
let entriesOf = [], slotsOf = [], topOf = [];
const entries = (w) => (entriesOf[w] ??= (PS.r[w] || []).map(decode));
/** the scope names of a written node's `{name}` segments, top-down */
const slots = (w) => {
  let s = slotsOf[w];
  if (!s) { s = slotsOf[w] = []; for (let n = w; n >= 0; n = PS.p[n]) { const k = PS.k?.[n]; if (k?.[0] == '{') s.unshift(k.slice(1, -1)); } }
  return s;
};
let depthOf = [];
const depth = (n) => {
  let k = depthOf[n];
  if (k == null) { k = 0; for (let m = n; m >= 0; m = PS.p[m]) k++; depthOf[n] = k; }
  return k;
};
const top = (w) => {
  let t = topOf[w];
  if (t == null) { for (t = w; PS.p[t] >= 0; t = PS.p[t]); topOf[w] = t; }
  return t;
};
// (`__snNo_wired`: no page of the build has a wired table; `__snNo_conds`: every page has one)
/** the dependency of a fixed path that the runtime's own effects follow, by name (a wired table: its `y`) */
const named = (p) => (globalThis.__snNo_conds || (!globalThis.__snNo_wired && !PS.p) ? PS.y?.[p] : PS.x[p]);
/** a write of path node `w`, its `{name}` segments as the writer's scope `S` has them: what it reaches runs at the flush */
export function mark(w, S) {
  if (w == null || w < 0 || !PS) return;
  // (a table the build wired, generate.ts `wire`: the node alone)
  DIRTY.push(globalThis.__snNo_conds || (!globalThis.__snNo_wired && !PS.p) ? w : [w, slots(w).map((n) => (S ? '' + S[n] : '{' + n + '}'))]);
  want();
}
/** each path of a write list */
export const marks = (ws, S) => { if (ws) for (const w of ws) mark(w, S); };
/** a fixed path (`$r.todos`, `$url`), by name */
export const markAt = (p) => PS && mark(PS.x[p] ?? -1);
const isMarked = (t, s) => MARKED.has(s[ITEMS[t]]);
function spread() {
  const ds = DIRTY;
  DIRTY = [];
  // a table the build wired (a page whose reach leaves no check to the run time, `__snNo_conds` where no page of the
  // build has one): each write's row is what it runs, `~dependency` an effect reached from inside the value it reads;
  // without rows, a write has the number of the one dependency it reaches
  if (globalThis.__snNo_conds || (!globalThis.__snNo_wired && !PS.p)) {
    for (const w of ds) for (const x of PS.r ? PS.r[w] || [] : [w]) {
      const d = globalThis.__snNo_ins || x >= 0 ? x : ~x, s = SUBS[d];
      // (a simple template's rows: their list's subscriber takes the values the dependency reaches, `list`)
      if (s) for (const f of s) { if (!globalThis.__snNo_ins && x < 0) f.in = 1; if (!globalThis.__snNo_rows) f.L?.(d); schedule(f); }
    }
    return;
  }
  for (const [w, v] of ds) {
    for (const e of entries(w)) {
      if (!passes(e, v)) continue;
      const s = SUBS[e.d];
      if (!s) continue;
      const ins = PS.k?.[w] == '**' ? depth(w) - 1 <= depth(e.d) : depth(w) > depth(e.d);
      for (const f of s) if (f.L ? f.L(e, v) : !e.conds.length || level(e, v, f.S, isMarked)) { if (ins) f.in = 1; schedule(f); }
    }
    // (what the runtime itself follows of a fixed path, `$meta.<name>`, that no binding of the page reads: the table
    // has no entry of it for itself)
    const o = SUBS[w];
    if (o && !entries(w).some((e) => e.d === w)) for (const f of o) schedule(f);
    const t = TOPS[top(w)];
    if (t) for (const f of t) schedule(f);
  }
}

// ---- values

const plain = (v) => {
  if (v === null || typeof v != 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === Array.prototype || p === null;
};

/**
 * `f(copy)` on a copy of `obj` where it is in resource `n`'s data, and copies of what holds it up to the resource:
 * the store's objects are not changed in place, so a list sees a new item and renders its row again. False where the
 * resource does not hold it
 */
export function rewrite(n, obj, f) {
  const $ = PAGE;
  const walk = (x) => {
    if (x === obj) { const c = Array.isArray(x) ? [...x] : { ...x }; f(c); return c; }
    if (!plain(x)) return;
    if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { const c = walk(x[i]); if (c) { const a = [...x]; a[i] = c; return a; } } }
    else for (const k in x) { const c = walk(x[k]); if (c) return { ...x, [k]: c }; }
  };
  const c = $ && walk($.$r[n]);
  if (c) $.$r[n] = c;
  return !!c;
}

// ---- finding nodes

let found, walker;
/** the page's `data-sn` elements and anchors (`<!--sn id-->`), found in one walk */
// (while the document loads, for an id it has not found (`roots`' passes: -1, none), the walk goes on from the node it
// stopped at, for the nodes parsed since: a walk of the whole page on each parser chunk would cost nodes x chunks; a
// fresh one once `found` is null or that node has left the page)
const index = (id?) => {
  if (found && (id === undefined || found.has(id) || document.readyState != 'loading')) return found;
  if (!found || !walker.currentNode.isConnected) { found = new Map(); walker = document.createTreeWalker(document, 129); }
  for (let n; (n = walker.nextNode());) {
    // (a node seen again, when the walk's node was moved back, is not a second one)
    if (n.nodeType == 1) { const id = n.getAttribute('data-sn'); if (id != null && found.get(+id) !== n) found.set(+id, found.has(+id) ? null : n); }
    else if (n.data.startsWith('sn ')) { const id = +n.data.slice(3); if (found.get(id) !== n) found.set(id, found.has(id) ? null : n); }
  }
  return found;
};
/** a root by its `data-sn` id */
export const R = (id) => index(id).get(id);
/** the end comment of the anchor `<!--sn id-->`, where its rows and branches go (it knows its start: `$s`) */
export const A = (id) => {
  const c = index(id).get(id);
  // (a page nothing rendered into before this script, neither a first frame nor a page swapped from: its ranges are empty)
  let e = globalThis.__snNo_ff && globalThis.__snNo_swap ? c.nextSibling : end(c);
  // (no end: a minifier stripped it; one goes after the start, with a dev warning)
  if (e?.data != '/sn') { globalThis.__snNo_dev || warn(31, c.data); c.after((e = new Comment('/sn'))); }
  e.$s = c;
  return e;
};

/** an anchor's start comment: `<!--sn 4-->` at the top level, `<!--sn-->` in a row */
const isStart = (n) => n.nodeType == 8 && (n.data == 'sn' || n.data.startsWith('sn '));
/** the `<!--/sn-->` that closes the anchor starting at `c`, past the anchors nested in what was rendered there */
const end = (c) => {
  let depth = 0;
  for (let n = c.nextSibling; n; n = n.nextSibling) {
    if (n.nodeType != 8) continue;
    if (n.data == '/sn') { if (!depth--) return n; }
    else if (isStart(n)) depth++;
  }
};

/** a node and what was rendered after it: an anchor's start stands for everything up to its end comment */
const extent = (n) => (n.nodeType == 8 && isStart(n) ? end(n) ?? n : n);
/** one path step: an anchor's start and end count a node each (as the compiler counts them), what is rendered between them none */
const step = (n) => { const e = extent(n); return e !== n ? e : n.nextSibling; };

/**
 * a node of a template's nodes by its child path; for an anchor, its end comment (which knows its start). `f` is a
 * clone, or `{ first }` for nodes the early script rendered: those may hold their nested anchors' branches and rows
 * already, which the walk steps over
 */
export function P(f, path, anchor, fresh?) {
  let n = f.firstChild;
  // (a clone: nothing is rendered in it yet, so the compiler's counts are child indices; only nodes a page rendered,
  // which a swap hands over, need the walk that steps over what their anchors hold)
  if (globalThis.__snNo_swap || fresh) for (let x = 0; ; n = n.firstChild) { for (let c = path[x]; c--;) n = n.nextSibling; if (++x == path.length) break; }
  else {
    for (let c = path[0]; c-- && n;) n = step(n);
    for (let x = 1; x < path.length && n; x++) { n = n.firstChild; for (let c = path[x]; c-- && n;) n = step(n); }
    if (!n) throw Error(`sinter direct: no node at ${path} in ${f.firstElementChild?.outerHTML?.slice(0, 120)}`);
  }
  if (!anchor) return n;
  // (its end: the next node in a clone, where nothing is rendered yet)
  const e = globalThis.__snNo_swap || fresh ? n.nextSibling : end(n);
  e.$s = n;
  return e;
}

const tpls = [];
/** the page's templates: each its nodes `[path, (1: an anchor,) binding...]`, after a leading 1 where it has state of its own */
let TS = [];
/** a node's bindings: `[binder, argument...]` each, or a function of the node and the scope */
const bind = (el, S, n, i = n[1] === 1 ? 2 : 1) => {
  if (globalThis.__snNo_dialog) return bound(el, S, n, i);
  // (the dialog its effects are in: `DL`)
  const was = DL;
  DL = (el.nodeType == 1 ? el : el.parentElement)?.closest('dialog');
  try { bound(el, S, n, i); } finally { DL = was; }
};
const bound = (el, S, n, i) => {
  for (; i < n.length; i++) { const b = n[i]; typeof b == 'function' ? b(el, S) : b[0](el, S, b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9]); }
};
/** template `id` of `ts` rendered in scope `S` (its own, where it has state): a clone, or the early nodes `pre`, bound */
function tp(ts, id, S, one?) {
  // a template the page has no element of (a wrapper: one anchor; a text run: one text node) starts with its markup
  // (a leading 0: foreign content, the rows are the children of the `<svg>` or `<math>` the head template holds)
  const t = ts[id], w = !globalThis.__snNo_svg && t[0] === 0, h = !globalThis.__snNo_syn && typeof t[+w] == 'string', k = w + h + (t[w + h] === 1), els = [];
  const c = T(id, h && t[+w]);
  // (a row of one node: that node, without a fragment)
  // (its shape looked at once per template: the content's `$1`)
  let f = one && !w && (c.$1 ??= c.firstChild === c.lastChild && c.firstChild.nodeType == 1 && c.firstChild.localName != 'template') ? { firstChild: c.firstChild.cloneNode(true) } : c.cloneNode(true);
  if (w) { const g = document.createDocumentFragment(); g.append(...f.firstChild.childNodes); f = g; }
  if (k) S = sub(S, {});
  // every node found before anything renders into the clone (a branch would move the paths after it)
  for (let i = k; i < t.length; i++) els.push(P(f, t[i][0], t[i][1] === 1, 1));
  for (let i = k; i < t.length; i++) bind(els[i - k], S, t[i]);
  return f.nodeType ? f : f.firstChild;
}

// ---- kept elements (`data-sn-permanent`): the next page's code takes over the rows and branches the old one rendered

/** the kept elements a swap brought over: while the next page mounts (`KEPT`, swap-run.js), while the old one unmounts (`STAY`) */
let KEPT = null, STAY = null;
const inside = (ks, n) => !!ks && ks.some((k) => k.contains(n));
/** what the old page rendered at anchor `at` in a kept element (its first node, or null: nothing to take over) */
const adoptable = (at) => (!globalThis.__snNo_swap && at.$s && inside(KEPT, at) && at.$s.nextSibling !== at ? at.$s.nextSibling : null);
/**
 * template `id` on the nodes from `first` on, which a page rendered from it: their nodes to bind (as `tp` finds them in
 * a clone) and the last one, or null where they are not that template's (a load's checks: same nodes, same types)
 */
function fit(ts, id, first, stop) {
  const t = ts[id], w = !globalThis.__snNo_svg && t[0] === 0, h = !globalThis.__snNo_syn && typeof t[+w] == 'string', k = w + h + (t[w + h] === 1), els = [];
  if (w) return null;
  const c = T(id, h && t[+w]), f = { firstChild: first };
  let last = null, n = first;
  for (let x = c.firstChild; x; x = step(x)) {
    if (!n || n === stop || n.nodeType != x.nodeType || n.nodeName != x.nodeName) return null;
    last = n;
    n = step(n);
  }
  if (!last) return null;
  const cl = c.cloneNode(true);
  for (let i = k; i < t.length; i++) {
    const a = t[i][1] === 1;
    let m, o;
    try { m = P(f, t[i][0], a); o = P(cl, t[i][0], a, 1); } catch { return null; }
    if (m.nodeType != o.nodeType || m.nodeName != o.nodeName || !range(first, last).some((x) => x.contains(m))) return null;
    els.push(m);
  }
  return { els, k, last };
}
/** a fitted template's nodes bound in place, in scope `S` (its own, where it has state), as `tp` binds a clone's */
function bindFit(ts, id, S, { els, k }) {
  const t = ts[id];
  if (k) S = sub(S, {});
  for (let i = k; i < t.length; i++) bind(els[i - k], S, t[i]);
}
/** the page's roots `[data-sn id, (1: an anchor,) binding...]`, bound in the page scope */
export const roots = ($, ns, need) => {
  const parent = owner, todo = ns.map((n, i) => [n, need?.[i] ?? []]);
  // `vt`: only the parsed nodes a morph names (`data-sn-transition`), past or not (`morphNow`)
  const pass = (last, vt) => {
    // (a page a server ended with its error text, `<body data-sn-failed>`: nothing rendered over it)
    if (document.body?.hasAttribute('data-sn-failed')) return !(todo.length = 0);
    // (once the parser has stopped: a walk of the whole page, as a binding can have put a root before where the walk
    // stopped. That is the last pass (DOMContentLoaded, or a page already parsed) and the observer's callback for the
    // parser's last piece, which runs after readyState changed, before DOMContentLoaded)
    if (document.readyState != 'loading') found = null;
    let m = index(-1);
    for (let i = 0; i < todo.length;) {
      const [n, ts] = todo[i];
      let at = n[0] < 0 ? document : m.get(n[0]);
      // (a root a binding of this pass replaced: found again)
      if (at && !at.isConnected) { found = null; at = (m = index()).get(n[0]); }
      // bound once the parser is past it (it or an ancestor has a following node) and the templates it renders are there
      if (!last && n[0] >= 0 && (!at || !(!globalThis.__snNo_vt && vt ? n[1] !== 1 && n.some(isVt) : past(at)) || ts.some((t) => !document.getElementById('sn-t-' + t)))) { i++; continue; }
      todo.splice(i, 1);
      if (at) scope(() => bind(n[1] === 1 ? A(n[0]) : at, $, n), parent);
      // (a dev build: a node twice (warning 1) or missing (2), as a comment-stripping minifier leaves an anchor)
      else if (!globalThis.__snNo_dev && DEV) warn(m.has(n[0]) ? 1 : 2, n[0]);
    }
    return !todo.length;
  };
  if (pass(document.readyState != 'loading')) return;
  const hurry = () => pass(false, 1);
  const done = () => { mo.disconnect(); if (!globalThis.__snNo_vt) HURRY.delete(hurry); };
  const mo = new MutationObserver(() => pass() && done());
  mo.observe(document, { childList: true, subtree: true });
  if (!globalThis.__snNo_vt) HURRY.add(hurry);
  document.addEventListener('DOMContentLoaded', () => { done(); pass(true); }, { once: true });
};
const past = (n) => { for (; n && n !== document; n = n.parentNode) if (n.nextSibling) return true; return false; };
/** a node's `data-sn-transition` binding (an attribute binding of `data-sn-vt`) */
const isVt = (b) => Array.isArray(b) && b[2] === 'data-sn-vt';
/** the roots still waiting for the parser */
const HURRY = new Set();
/**
 * the nodes a morph names, bound now: a page load's `pagereveal` can come while the parser is still in the page (before
 * the last element is past), and the browser takes the new page's snapshot right after it (rt-reveal.js)
 */
export const morphNow = () => { for (const f of [...HURRY]) f(); };
/** binding: the node's state `$s<sid>` */
export const st = (el, S, sid, f, key) => {
  S['$s' + sid] = state(f(S), key, sid);
  if (!globalThis.__snNo_env && el) stateOf.set(el, [sid, S['$s' + sid]]);
  // (a page root's: what a dev build's checks look at)
  if (!globalThis.__snNo_dev && DEV && el == document) DEV.state(sid, S['$s' + sid]);
};
/** binding: an import the page runs, or what a list's placeholder does (it goes once its rows are there): again on a change */
export const imp = (el, S, d, f) => effect(() => f(S), d, S);
/** a binding whose expression reads its element (`$el`) */
export const E = (el, S, b, ...a) => b(el, sub(S, { $el: el }), ...a);
/** a head template's content */
export const T = (id, h) => (tpls[id] ??= !globalThis.__snNo_syn && h ? frag(h) : document.getElementById('sn-t-' + id).content);
// (built, not parsed: no innerHTML under Trusted Types; the generator's two shapes, a space or an empty range)
const frag = (h) => { const f = document.createDocumentFragment(); h == ' ' ? f.append(' ') : f.append(new Comment('sn'), new Comment('/sn')); return f; };

// ---- bindings

// (null and undefined are empty; false is "false", as sinter writes it)
const str = (v) => (v == null ? '' : String(v));
export const text = (el, S, d, f, after) => {
  // `<template data-sn-text>`: a text node after it
  // (the early script's text there, else in place of the empty comment that holds its place)
  // (in a clone: an empty comment, its mark, then another, its place)
  let m;
  // (a text run's own node, `" "` in its template, is written itself)
  if (!globalThis.__snNo_tmark && el.nodeType != 3 && (after || el.localName == 'template' || !globalThis.__snNo_tslot && el.nodeType == 8)) {
    const n = (m = el).nextSibling;
    if (n?.nodeType == 3) el = n;
    else { const t = new Text(); n?.nodeType == 8 && !n.data ? n.replaceWith(t) : el.after(t); el = t; }
  }
  // a value the server already rendered is not written again (no mutation, no style or layout work)
  // (as sinter's: `false` reads as such, null and undefined as nothing)
  // (`rg`: the write is `tw`, which generated rows use too; without, as it was, one copy either way)
  return effect(() => {
    const v = globalThis.__snNo_rg ? '' + (f(S) ?? '') : f(S);
    // a text node something else replaced (a translation extension): the text after the mark now
    if (!globalThis.__snNo_tmark && m && el.parentNode !== m.parentNode) { const n = m.nextSibling; n?.nodeType == 3 ? (el = n) : m.after((el = new Text())); }
    if (!globalThis.__snNo_rg) tw(el, v);
    else if (el.nodeType == 3) { if (el.data !== v) el.data = v; } else if (el.textContent !== v) el.textContent = v;
  }, d, S);
};
/** a text's write (a generated row's too): its node's text, or an element's */
export const tw = (el, v) => {
  v = '' + (v ?? '');
  if (el.nodeType == 3) { if (el.data !== v) el.data = v; } else if (el.textContent !== v) el.textContent = v;
};
// TWO COPIES, ON PURPOSE: where a page generates rows (`rg`), the binders below write through the writers its rows call
// (`tw`, `aw`, `xw`, `fw`, `cw`, `xc`, `sw`, `pw`, `ssw`); elsewhere each keeps its own body as it was, which is the same
// logic: a fix to one copy goes to the other (the single-copy form costs weather +33 B gzip and RealWorld's runtime
// +24 B where nothing is generated: rows-prod report, "owner decides")
export const attr = (el, S, d, name, f) => effect(globalThis.__snNo_rg ? () => {
  const v = f(S);
  if (v == null || v === false) el.removeAttribute(name);
  else { const s = v === true ? '' : String(v); if (el.getAttribute(name) !== s) el.setAttribute(name, s); }
} : () => aw(el, name, f(S)), d, S);
/** an attribute's write (a generated row's too) */
export const aw = (el, name, v) => {
  if (v == null || v === false) el.removeAttribute(name);
  else { const s = v === true ? '' : String(v); if (el.getAttribute(name) !== s) el.setAttribute(name, s); }
};
/**
 * a URL attribute (href, src, ...) whose value the build cannot judge (`attrx`): an allowed scheme only (sinter's
 * check: never javascript:, vbscript: or data:)
 */
let schemes;
/** sinter's `attrAllowed` (a component script's check of what it writes itself), on this runtime's own check */
export const attrAllowed = (el, name, v) => !/^(href|src|action|formaction|poster|cite|data|ping|xlink:href)$|srcset$/.test((name = name.toLowerCase())) || urlsOk(el, name, v);
/** a URL attribute's value (a srcset's each candidate) allowed (./share.ts: sinter's urlAllowed), with the schemes the config adds */
const urlsOk = (el, name, v) => urlsIn(el, name, v, (schemes ??= new Set([...SCHEMES, ...(config.urlSchemes ?? []).map((s) => s.toLowerCase().replace(/:$/, ''))])));
export const attrx = (el, S, d, name, f) => effect(globalThis.__snNo_rg ? () => {
  let v = f(S);
  if (v == null || v === false) return el.removeAttribute(name);
  v = v === true ? '' : String(v);
  if (!urlsOk(el, name.toLowerCase(), v)) return el.removeAttribute(name);
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
} : () => xw(el, name, f(S)), d, S);
/** a URL attribute's write, its value checked (a generated row's too) */
export const xw = (el, name, v) => {
  if (v == null || v === false) return el.removeAttribute(name);
  v = v === true ? '' : String(v);
  if (!urlsOk(el, name.toLowerCase(), v)) return el.removeAttribute(name);
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
};
/**
 * a URL attribute whose value the build proved relative (it starts with `/`, `#`, `?` or `.`, so it has no scheme of
 * its own): it takes the document's base's, allowed where that is http(s); under another base (`<base href="ftp:…">`)
 * it is refused, as sinter's check refuses it (a scheme a page allows besides those does not reach such a value)
 */
export const rattr = (el, S, d, name, f) => attr(el, S, d, name, (globalThis.__snNo_rg ? /^https?:/i.test(document.baseURI) : rok()) ? f : () => null);
/** the document's base is http(s): a relative URL attribute is allowed (`rattr`, a generated row's too) */
export const rok = () => /^https?:/i.test(document.baseURI);
/** a form control's checked, selected, indeterminate or value: its state too (the attribute is only its default once the user has changed it) */
export const fattr = (el, S, d, name, f) => attr(el, S, d, name, globalThis.__snNo_rg ? (S) => {
  const v = f(S);
  if (name in el) el[name] = name == 'value' ? (v == null || v === false || v === true ? '' : v) : v != null && v !== false;
  return v;
} : (S) => fw(el, name, f(S)));
/** a form control's state written (then its attribute: `aw`, a generated row's too); the value */
export const fw = (el, name, v) => {
  if (name in el) el[name] = name == 'value' ? (v == null || v === false || v === true ? '' : v) : v != null && v !== false;
  return v;
};
// (no class attribute: no class to look for, and no DOMTokenList made for a row's element that only gets one later)
export const cls = (el, S, d, c, f) => effect(globalThis.__snNo_rg ? () => { const on = !!f(S); if ((!!el.getAttribute('class') && el.classList.contains(c)) != on) el.classList.toggle(c, on); } : () => cw(el, c, f(S)), d, S);
/** a named class's write (a generated row's too) */
export const cw = (el, c, on) => { on = !!on; if ((!!el.getAttribute('class') && el.classList.contains(c)) != on) el.classList.toggle(c, on); };
/** `data-sn-class` whose class name is a value too (`[name, on]`): the last name goes when it changes */
export const clsx = (el, S, d, f) => { let was; effect(globalThis.__snNo_rg ? () => { const v = f(S); if (was?.[0] && was[0] != v?.[0]) el.classList.remove(was[0]); if (v?.[0]) el.classList.toggle(v[0], !!v[1]); was = v; } : () => { was = xc(el, f(S), was); }, d, S); };
/** `clsx`'s write, `was` its last value (a generated row's too: on its record); the value */
export const xc = (el, v, was) => { if (was?.[0] && was[0] != v?.[0]) el.classList.remove(was[0]); if (v?.[0]) el.classList.toggle(v[0], !!v[1]); return v; };
export const show = (el, S, d, f) => effect(globalThis.__snNo_rg ? () => { const h = !f(S); if (el.hidden != h) el.hidden = h; } : () => sw(el, f(S)), d, S);
/** `show`'s write (a generated row's too) */
export const sw = (el, v) => { const h = !v; if (el.hidden != h) el.hidden = h; };
export const prop = (el, S, d, name, f) => { let was = prop; effect(() => {
  const v = f(S);
  // written when its value changed, as sinter's (a custom element's setter runs code of its own, which may send events)
  if (Object.is(v, was)) return;
  was = v;
  if (!globalThis.__snNo_rg) return pw(el, name, v);
  (() => {
    if (el[name] !== v) el[name] = v;
    // a custom element not defined yet, or defined but not upgraded yet (a row cloned from a template): set again,
    // through its class, once it is
    if (el.localName.includes('-') && (late.has(el) || !(el instanceof (customElements.get(el.localName) ?? Boolean)))) {
      let m = late.get(el);
      if (!m) late.set(el, (m = new Map())), customElements.whenDefined(el.localName).then(() => { late.delete(el); for (const [k, x] of m) { delete el[k]; el[k] = x; } });
      m.set(name, v);
    }
  })();
}, d, S); };
/** `prop`'s write, once its value changed (a generated row's too: its last value on its record) */
export const pw = (el, name, v) => {
  if (el[name] !== v) el[name] = v;
  if (el.localName.includes('-') && (late.has(el) || !(el instanceof (customElements.get(el.localName) ?? Boolean)))) {
    let m = late.get(el);
    if (!m) late.set(el, (m = new Map())), customElements.whenDefined(el.localName).then(() => { late.delete(el); for (const [k, x] of m) { delete el[k]; el[k] = x; } });
    m.set(name, v);
  }
};
const late = new WeakMap();
/** a style property's write (a generated row's too) */
export const setStyle = (el, n, v) => {
  // a value that could load a URL is not written (sinter's check)
  if (v == null || v === false || STYLE_BAD.test(v)) { if (el.style.getPropertyValue(n) !== '') el.style.removeProperty(n); }
  else if (el.style.getPropertyValue(n) !== String(v)) el.style.setProperty(n, v);
};
/** a group of style properties: `f()` gives their values in the order of `names` */
export const styles = (el, S, d, names, f) => effect(globalThis.__snNo_rg ? () => {
  const v = f(S) ?? [];
  names.forEach((n, i) => setStyle(el, n, v[i]));
} : () => ssw(el, names, f(S)), d, S);
/** a group of style properties' write (a generated row's too) */
export const ssw = (el, names, v) => { v ??= []; names.forEach((n, i) => setStyle(el, n, v[i])); };
export const style = (el, S, d, name, f) => effect(() => setStyle(el, name, f(S)), d, S);

/** a two-way field: `get` its value, `set(v)` on input; `key` keeps it in localStorage */
/** `d` what it shows depends on, `w` what its write changes */
export function model(el, S, d, w, kind, get0, set0, key, ms) {
  const get = () => get0(S), set = (v) => { set0(S, v); marks(w, S); };
  const C = !globalThis.__snNo_mcheck, L = !globalThis.__snNo_mselect, check = C && (el.type == 'checkbox' || el.type == 'radio'),
    num = !globalThis.__snNo_mnum && (el.type == 'number' || el.type == 'range');
  if (!globalThis.__snNo_mp && key) {
    const v = load(key);
    if (v !== undefined) set(v);
    effect(() => save(key, get()), w, S);
  }
  let last;
  const put = () => {
    const v = last;
    if (C && el.type == 'checkbox') el.checked = Array.isArray(v) ? v.includes(el.value) : !!v;
    else if (C && el.type == 'radio') el.checked = v == el.value;
    else if (L && el.multiple) for (const o of el.options) o.selected = [v].flat().includes(o.value);
    // (a number field keeps what was typed for the same number: `1.0`)
    else if (num ? (v == null || v === '' ? el.value !== '' : el.value === '' || +el.value != +v) : el.value !== str(v)) el.value = str(v);
  };
  const show = () => effect(() => { last = get(); put(); }, d, S);
  const write = () => set(
    C && el.type == 'checkbox' ? (Array.isArray(last) ? (el.checked ? [...last, el.value] : last.filter((x) => x != el.value)) : el.checked)
      : L && el.multiple ? [...el.selectedOptions].map((o) => o.value) : num ? (el.value === '' ? null : +el.value) : el.value);
  // a field changed before the page's script bound it, as the page loads (typed while the build's markup showed, filled in
  // by the browser): what it holds is the state's, not overwritten by it
  if (document.readyState != 'complete' && (el.localName == 'input' || el.localName == 'textarea') && (check ? el.checked != (globalThis.__snNo_ff ? el.defaultChecked : el.$ffc ?? el.defaultChecked) && (el.type == 'checkbox' || el.checked) : el.value != (globalThis.__snNo_ff ? el.defaultValue : el.$ffv ?? el.defaultValue))) { last = get(); write(); }
  // (in a closed dialog: read once it opens, as its other bindings; its write is bound at once)
  if (!globalThis.__snNo_dialog && DL && !isOpen(DL)) { const parent = owner; let q = waiting.get(DL); if (!q) waiting.set(DL, (q = [])); q.push(() => scope(show, parent)); }
  else show();
  // a select whose options render later (a list): its value again once they are there
  if (L && el.localName == 'select') new MutationObserver(put).observe(el, { childList: true, subtree: true });
  // a text field writes on `input`, other controls on `change`
  const type = kind == 'text' ? 'input' : 'change';
  const ev = (t, f) => hand(el, t, (e) => (e.target == el && f(), 0), 1);
  // a form's reset: the model takes the value it restored (the event comes before the browser restores it)
  if (el.form) hand(el.form, 'reset', (e) => (sys.setTimeout(() => e.defaultPrevented || (C && el.type == 'radio' && !el.checked) || write(), 0, 'task'), 0));
  // a keystroke in a text field: the resources it changes load once the typing pauses (sinter's `changed(soft)`)
  // (a field's `change` too: a value set without `input`, as a number field's spinner may)
  if (globalThis.__snNo_debounce || !ms) {
    if (type == 'input') ev('change', write);
    ev(type, () => { write(); if (!globalThis.__snNo_typing && kind == 'text' && !el.localName.includes('-')) { SOFT = true; queueMicrotask(() => { SOFT = false; }); } });
  } else {
    // `data-sn-model-debounce`: it writes once the field pauses, with the value it has then (not typing: the pause is
    // over); a text field's `change` (Enter, leaving it) ends the pause
    let t;
    const later = (wait) => { const u = cause(); sys.clearTimeout(t); t = sys.setTimeout(() => el.isConnected && as(u, write), wait, 'debounce'); };
    onEnd(() => sys.clearTimeout(t));
    ev('change', () => { if (type != 'input') return later(ms); sys.clearTimeout(t); write(); });
    if (type == 'input') ev('input', () => later(ms));
  }
}

/** a handler: `f(event)`; `q`/`m` a key filter (sinter's keys.ts), `ms` a debounce */
export function on(el, S, w, type, f0, q, m = 0, ms) {
  // one handler for every element of the binding, which gets the element and its scope; a debounced one's timers are
  // the element's (`$t`, by handler)
  // (by its key filter and wait too: a minified build may give two bindings one function, `click` and `keydown-enter`)
  const hs0 = SH.get(f0) ?? (SH.set(f0, new Map()), SH.get(f0)), k = q == null && !ms ? '' : q + '\0' + m + '\0' + ms;
  let h = hs0.get(k);
  if (!h) hs0.set(k, (h = (e, el, S) => {
    if (!globalThis.__snNo_keys && q != null && !keyMatch(q, m, el, e, globalThis.__snNo_kmod ? false : (MAC ??= isMac()))) return 0;
    // (one that throws is reported, as sinter's: the event goes on; what it wrote before is marked)
    const f = () => { try { f0(hs(S, el, e)); } catch (err) { console.error(err); } marks(w, S); };
    // (a debounced handler runs in the context of the event that caused it, as sinter's does; it counts as handled; not
    // once its page has gone, as on an element a swap kept: `GEN`)
    if (!globalThis.__snNo_debounce && ms) {
      const u = cause(), g = GEN, t = (el.$t ??= new Map());
      sys.clearTimeout(t.get(h));
      t.set(h, sys.setTimeout(() => g == GEN && el.isConnected && as(u, f), ms, 'debounce'));
      return 3;
    }
    f();
    return 1;
  }));
  // (no element: the handler itself, a generated row's template's, generate.ts `genRow`)
  if (!globalThis.__snNo_rgh && !el) return h;
  hand(el, type, h, 0, S);
}
let MAC;
const SH = new WeakMap();

// ---- events (sinter's dispatch): one capture listener per type at the document, which walks from the target up; the
// nearest element with a handler for it handles it. A bubbling custom event is a notification: it goes on up until a
// handler prevents it. A key goes on up unless a filter matched, an action or a debounced handler ran, or a handler
// prevented it. A model's write comes before the other handlers on its element

const types = new Set();
/** `f(e)`: 0 it did not handle it (a key filter that did not match, a model), 1 it did, 3 it did and keeps a key; an
 * element's handlers are its `$h`: type, function and its argument (`f(e, el, a)`) in turn */
export const hand = (el, type, f, first, a?) => {
  // (the first: an array of its own three, not a grown one)
  const l = el.$h;
  l ? (first ? l.unshift(type, f, a) : l.push(type, f, a)) : (el.$h = [type, f, a]);
  if (!globalThis.__snNo_rgh) return ear(type);
  // (without generated rows, as it was)
  if (!types.has(type)) { types.add(type); document.addEventListener(type, dispatch, true); }
  if (!globalThis.__snNo_early && HELD.length && !replaying) { replaying = true; queueMicrotask(replay); }
};
/** a handler of `type` bound (an element's, or a generated row's template's): listened for */
const ear = (type) => {
  if (!types.has(type)) { types.add(type); document.addEventListener(type, dispatch, true); }
  // (an interaction held for an element: replayed once the binding it is part of is done)
  if (!globalThis.__snNo_early && HELD.length && !replaying) { replaying = true; queueMicrotask(replay); }
};

// ---- early interactions: the build marks the elements of the page's markup that its script gives a click or submit
// handler (`data-sn-click`, `data-sn-submit`). Where the markup paints before that script has run (`head: 'async'`), a
// click or submit on one not bound yet is held (its default prevented, sinter's dispatch not reached) and replayed once
// it is bound, in order: its handler runs once. A link, a form control or a `commandfor` button with no handler of its
// own keeps its native behaviour; a form without a submit handler submits. Installed when this script first runs (the
// shared runtime, in the head before the body); at the window's `load` it ends, and what is still held is replayed as
// it is (a page whose script did not run: what the browser would have done)
const HELD = [];
let replaying = false;
const boundTo = (m, type) => !!m.$h?.includes(type);
// (held on what the first-frame script drew, `[5]`: bound once the page has rendered in its place, ff.ts)
function replay(all) {
  replaying = false;
  while (HELD.length && (all === 1 || (!globalThis.__snNo_ff && HELD[0][5]) || boundTo(HELD[0][0], HELD[0][1]))) {
    const [, type, t, e, s] = HELD.shift();
    if (!t.isConnected) continue;
    if (type == 'submit') { try { t.requestSubmit(s); } catch { t.requestSubmit(); } }
    // (the same kind of event, with its modifiers and position: a synthetic click has the element's activation too)
    else t.dispatchEvent(new e.constructor(type, e));
  }
}
function early(e) {
  // (`eclick` off: no element of the page's markup has a click handler, so no click is held, ./share.ts `heldFor`)
  const m = globalThis.__snNo_eclick ? e.target.closest?.('[data-sn-submit]') : heldFor(e);
  if (!m || boundTo(m, e.type)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  HELD.push([m, e.type, e.target, e, e.submitter]);
}
if (!globalThis.__snNo_early && (globalThis.__snDom || typeof document != 'undefined') && document.readyState != 'complete') {
  // (`ownhold` off: a script before this one holds them, ./hold.ts, in a build whose runtime comes with the page's script)
  if (!globalThis.__snNo_ownhold) for (const t of globalThis.__snNo_eclick ? ['submit'] : ['click', 'submit']) document.addEventListener(t, early, true);
  // (what the first-frame script held, ff.ts, or that script: this list's now, which it goes on adding to)
  if (!globalThis.__snNo_ff || globalThis.__snNo_ownhold) { const sn = handed(); if (Array.isArray(sn.held)) { HELD.push(...sn.held); sn.held = HELD; } }
  addEventListener('load', () => { if (!globalThis.__snNo_ownhold) for (const t of globalThis.__snNo_eclick ? ['submit'] : ['click', 'submit']) document.removeEventListener(t, early, true); replay(1); }, { once: true });
}
function dispatch(e) {
  if (!globalThis.__snNo_nav && NAVR && e.type == 'click') return;
  let el = e.target.nodeType == 1 ? e.target : e.target.parentElement;
  const d = !globalThis.__snNo_dialog && el && closes(e, el);
  if (d && !closing.has(d)) {
    closing.add(d);
    // the close runs after this event's handlers, in the same task; if it did not (prevented), what waits runs now
    sys.setTimeout(() => { closing.delete(d); if (isOpen(d)) release(d); }, 0, 'task');
  }
  // the generated rows the target is in (a row's element has its record, `$r`, as an element has its `$h`: for good,
  // a removed or ended row's too, until a swap's `leave` or an adoption replaces it): their templates' handlers of this
  // type, `[element, handler, row scope, ...]`, gathered before any runs (one that removes its row does not stop the
  // others), each run at its element as if it were in its `$h`, before them
  let G = null;
  if (!globalThis.__snNo_rgh) for (let n = el, w; n; n = n.parentElement) if ((w = n.$r)) for (const [k, t, h] of w.fx.h) if (t == e.type) (G ??= []).push(w[k], h, w.sc);
  for (; el; el = el.parentElement) {
    let r = 0;
    if (!globalThis.__snNo_rgh && G) for (let i = 0; i < G.length; i += 3) if (G[i] === el) r |= G[i + 1](e, el, G[i + 2]);
    const l = el.$h;
    if (l) for (let i = 0; i < l.length; i += 3) if (l[i] == e.type) r |= l[i + 1](e, el, l[i + 2]);
    if (r && (e instanceof CustomEvent && e.bubbles ? e.defaultPrevented : !/^key/.test(e.type) || e.defaultPrevented || r & 2)) return;
  }
}

// ---- structure

/** a row's or a branch's nodes, `first` to `last` (an anchor among them ends with its end comment, so what it rendered is between the two) */
const range = (first, last) => {
  const out = [];
  if (!first) return out;
  for (let n = first; n; n = n.nextSibling) { out.push(n); if (n === last) break; }
  return out;
};

/**
 * `if`: branch `a` while `cond` holds, else `b` (either may be absent); each renders a clone of its template. The
 * branch the early script rendered is taken over when it is the one to show (bound in place, not rendered again)
 */
export function when(at, S, d, cond, a, b) {
  const parent = owner, ts = TS;
  let on, first = null, last = null, s = null, pre = adoptable(at);
  effect(() => {
    const v = !!cond(S);
    if (v === on) return;
    on = v;
    // the branch the old page rendered in a kept element: bound in place when it is the one to show, else removed
    if (!globalThis.__snNo_swap && pre) {
      const r = v ? a : b, p = pre, g = r != null && fit(ts, r, p, at);
      pre = null;
      if (g && g.last.nextSibling === at) { s = scope(() => { bindFit(ts, r, S, g); [first, last] = [p, g.last]; }, parent); return; }
      drop(range(p, at.previousSibling));
    }
    // same id, same control: the focused element of the old branch goes with it, its twin in the new one takes focus
    const fe = document.activeElement;
    if (s) { dispose(s); drop(range(first, last)); first = last = s = null; }
    // (`else` off: no branch of the page has an else, generate.ts)
    const r = globalThis.__snNo_else ? a : v ? a : b;
    if (globalThis.__snNo_else ? v : r != null) s = scope(() => {
      const f = tp(ts, r, S);
      [first, last] = [f.firstChild, f.lastChild];
      at.before(f);
    }, parent);
    if (fe?.id && !fe.isConnected) document.getElementById(fe.id)?.focus();
  }, d, S);
  onEnd(() => { s && dispose(s); drop(range(first, last)); });
}

/**
 * `<sn-component use>`: the case `v` names (`[case, props]`, or null for none) renders the clone of its template,
 * its props under the case's item name; the same case again takes the new props in place
 */
export function choose(at, S, d, v, cases, items) {
  const parent = owner, ts = TS;
  let on = -1, first = null, last = null, s = null, o = null;
  effect(() => {
    const c = v(S), k = c ? c[0] : -1;
    // the same case: the new props in place, what reads them runs again (not when they are the same values, as
    // sinter's `sameProps`)
    if (k === on) { if (o && ((!globalThis.__snNo_ins && INSIDE) || !sameProps(o[items[k]], c[1]))) { put(o, items[k], c[1]); rerun(s, !globalThis.__snNo_ins && INSIDE); } return; }
    on = k;
    if (s) { dispose(s); drop(range(first, last)); first = last = s = o = null; }
    if (k < 0) return;
    o = Object.create(S);
    put(o, items[k], c[1]);
    s = scope(() => {
      const f = tp(ts, cases[k], o);
      [first, last] = [f.firstChild, f.lastChild];
      at.before(f);
    }, parent);
    s.b = 1;
  }, d, S);
  onEnd(() => { s && dispose(s); drop(range(first, last)); });
}

/**
 * `for`: a keyed list. `render(item, index, pre)` returns a row's fragment, reading the item and index through the
 * functions it is given; rows are kept, updated, moved and removed by `key(item, index)`. The rows the early script
 * rendered are taken over when there are as many as items (sinter's rule), else removed
 */
/**
 * the kept rows (`was`, not null: their place among them before) that form the longest run in their old order: they
 * need no move. Left with `was` not null, every other row of `rs` with it null (indexes into `rs`: no Set, no Map)
 */
function inOrder(rs) {
  // (the usual case, nothing moved: rows added or removed, or none: every kept row stays, nothing to write)
  let last = -1, sorted = true;
  for (const r of rs) if (r.was != null) { if (r.was < last) { sorted = false; break; } last = r.was; }
  if (sorted) return;
  const tails = [], prev = [];
  for (let j = 0; j < rs.length; j++) {
    const r = rs[j];
    if (r.was == null) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (rs[tails[m]].was < r.was) lo = m + 1; else hi = m; }
    prev[j] = tails[lo - 1];
    tails[lo] = j;
  }
  for (const r of rs) r.was = null;
  for (let j = tails[tails.length - 1]; j >= 0; j = prev[j]) rs[j].was = 0;
}

/**
 * `ri`: a binding in its rows reads the loop index (a row that moved renders again); `dv`: the list is computed, its
 * rows render again at each evaluation (an item may have changed in place, which no path of the row's says)
 */
/**
 * `sd`: a simple template's (value bindings and handlers only) dependencies, by its value bindings in order; a generated
 * one's (generate.ts `genRow`) `[make, update, its dependencies' value bindings (a bit each), its handlers]`
 */
export function list(at, S, d, items, x, k, item, index, ii, fl = 0, sd) {
  const parent = owner, ts = TS, ri = fl & 1, dv = fl & 2, simple = !globalThis.__snNo_rows && !!sd, k0 = !!k;
  // (`rso`: a page with a simple template not generated; `rg`: with one generated)
  const gr = !globalThis.__snNo_rg && simple && (globalThis.__snNo_rso || typeof sd[1] == 'function') ? sd : null;
  // a row's key: the template's key expression, its key fields, else the item itself (an object) or its index
  // (per page, the build keeps the kinds of key its lists have: `kfn`, `kfl`, `kid`)
  // (flag 4, `kit`: a key that reads only the item, generate.ts `itemKey`, called with it)
  const key = !globalThis.__snNo_kit && (globalThis.__snNo_kfn || fl & 4) && typeof k == 'function' ? k
    : !globalThis.__snNo_kfn && typeof k == 'function' ? (it, i) => k(sub(S, { [item]: it, ...(index && { [index]: i }), ...(ii && { [ii]: i }) }))
    : !globalThis.__snNo_kfl && k ? (it) => k.reduce((a, f, i) => (i ? a + '|' + it[f] : it[f]), 0)
      : globalThis.__snNo_kid ? null : (it) => (it && typeof it == 'object' ? it : typeof it + it);
  // (a definition's rows, a component's props: a new object of the same values keeps the row as it is)
  const pp = !globalThis.__snNo_pp && item[0] == '$' && item[1] == 'p';
  let rows = new Map(), order = [], due = [], pre = adoptable(at);
  // a generated template's handlers: on its update function, which each row's record has (`r.fx.h`), and each row's
  // element has its record (`$r`), which dispatch finds as it finds an element's `$h`, wherever the element is
  if (!globalThis.__snNo_rgh && gr?.[3]) gr[1].h = gr[3];
  effect(() => {
    const v = items(S), all = v == null ? [] : Array.isArray(v) ? v : [...v];
    // (`rows`: the last run that ended, in the order of the document; `rs`: this run's rows by item. Nothing else of
    // an earlier run is read: a run that threw midway (a key; a row's binding fails alone, `call`) leaves `rows` as it was)
    const next = new Map(), fresh = !rows.size, rs = [];
    let seen, got = null, kept = 0;
    // the rows the old page rendered in a kept element: taken over when there are as many as items, else removed
    if (!globalThis.__snNo_swap && pre) {
      const p = pre;
      pre = null;
      got = [];
      for (let n = p; n && n !== at;) { const g = fit(ts, x, n, at); if (!g) { got = null; break; } got.push([n, g]); n = g.last.nextSibling; }
      if (got?.length != all.length) { got = null; drop(range(p, at.previousSibling)); }
    }
    // a generated template's row: its element (the template's one, `t.o`), or the one the old page rendered; a
    // record of one shape with its bound nodes (`make`), its values written by its update (`r.fx`) as they come
    // (one element between white space, `gr[4]`: the row is the three nodes, made from a fragment)
    // (the template's content looked up once per run, not per row)
    const tc = !globalThis.__snNo_rg && gr && T(x), grow = (o, i) => {
      const pad = !globalThis.__snNo_rgp && gr[4], c = !globalThis.__snNo_swap && got ? null : pad ? tc.cloneNode(true) : tc.firstChild.cloneNode(true),
        n = c ? (pad ? c.firstChild : c) : got[i][0], e = pad && n.nodeType != 1 ? n.nextSibling : n;
      const r = { sc: o, f: c, first: n, last: pad ? (c ? c.lastChild : got[i][1].last) : n, o: i, was: null, fx: gr[1] };
      // (a removed or ended row: `o` -1, which the list's subscriber skips; its `fx` stays, its element's way to its handlers)
      // (its element has its record before anything is written into it or it is inserted: an event a write or its
      // insertion causes, a custom element's, finds it; an adopted row's element, the old page's record replaced)
      if (!globalThis.__snNo_rgh && gr[3]) e.$r = r;
      if (gr[0]) gr[0](r, e);
      r.fx(r, o, -1);
      return r;
    };
    // (its handlers' events listened for, as an element's are when it gets one (`hand`): before its rows are written)
    if (!globalThis.__snNo_rgh && gr?.[3] && all.length) for (const h of gr[3]) ear(h[1]);
    for (let i = 0; i < all.length; i++) {
      const it = all[i];
      // a value or object that is there more than once: its occurrence is in its key
      let k = key(it, i);
      while (next.has(k)) {
        // (a dev build: two rows with one key the page gave them, warning 11)
        if (!globalThis.__snNo_dev && DEV && k0) warn(11, typeof k == 'object' && k ? 'the same object twice' : String(k));
        const c = (seen ??= new Map()).get(k) ?? 1;
        seen.set(k, c + 1);
        k = (typeof k == 'object' ? (oid.get(k) ?? (oid.set(k, ++oids), oids)) : k) + '\u0000' + c;
      }
      let r = fresh ? null : rows.get(k);
      // (a kept row stays in `rows`: the loop of the old rows below tells it by `rs`)
      if (r) {
        kept++;
        // the row's scope: its item and index (and the internal index, which marks read) as they are now; what reads
        // them runs again where they changed
        const o = r.sc, moved = o[ii || index] !== i;
        let again = dv || (!globalThis.__snNo_ins && INSIDE);
        if (o[item] !== it && !(pp && !(!globalThis.__snNo_ins && INSIDE) && sameProps(o[item], it))) { put(o, item, it); again = 1; }
        if (moved) { if (index) o[index] = i; if (ii) o[ii] = i; if (ri) again = 1; }
        if (again) !globalThis.__snNo_rg && gr ? r.fx(r, o, -1) : !globalThis.__snNo_rows && !globalThis.__snNo_rso && r.fx ? r.fx.forEach(call) : rerun(r.s, !globalThis.__snNo_ins && INSIDE);
      } else {
        const o = Object.create(S);
        put(o, item, it);
        if (index) o[index] = i;
        if (ii) o[ii] = i;
        // (a generated template's row: `grow`; the table's below, as they were)
        r = !globalThis.__snNo_rg && gr ? grow(o, i) : { sc: o };
        // (the table's ways: not for a generated row; written so that where nothing is generated they are as they were)
        const tb = globalThis.__snNo_rg || !gr;
        if (!globalThis.__snNo_swap && got && tb) {
          // (in place: no fragment to insert)
          const [n, g] = got[i];
          if (!globalThis.__snNo_rso && simple) { ROW = RB; try { bindFit(ts, x, o, g); } finally { ROW = null; r.fx = RB.splice(0); } }
          else { r.s = scope(() => bindFit(ts, x, o, g), parent); r.s.b = 1; }
          r.first = n; r.last = g.last;
        } else if (!globalThis.__snNo_rso && simple && tb) {
          // (no scope, no effects: its updaters, which this list runs when what they depend on reaches the row)
          ROW = RB;
          try { const f = tp(ts, x, o, 1); r.f = f; f.nodeType == 11 ? ((r.first = f.firstChild), (r.last = f.lastChild)) : (r.first = r.last = f); } finally { ROW = null; r.fx = RB.splice(0); }
        } else if (tb) {
          r.s = scope(() => { const f = tp(ts, x, o, 1); r.f = f; f.nodeType == 11 ? ((r.first = f.firstChild), (r.last = f.lastChild)) : (r.first = r.last = f); }, parent);
          r.s.b = 1;
        }
      }
      r.o = i;
      next.set(k, r);
      rs[i] = r;
    }
    const f = document.activeElement, box = at.parentNode;
    // no row stays, and the list is all its parent holds: the old rows go at once (`replaceChildren`, below), a clear
    // too; left out (`clear`) where every list of the page has a node before it, generate.ts
    const none = !globalThis.__snNo_clear && !kept && (globalThis.__snNo_env || !KEEP) && at.$s && box.firstChild === at.$s && box.lastChild === at,
      fin = f !== box && box.contains(f);
    // the old rows, in their order: one this run kept (its `o` this run's index of it: `rs` has it there; a row that
    // goes is nowhere in `rs`), its place among those kept (`was`); one that goes, the focus in it (sinter's, looked for
    // only when the focus is inside the list's parent): where it was among the rows that stay, and which of its
    // focusable elements had it
    let lost = -1, fat, p = 0;
    for (const r of rows.values()) {
      if (rs[r.o] === r) { r.was = p++; continue; }
      const ns = none && !fin ? null : range(r.first, r.last);
      if (lost < 0 && fin && ns.some((x) => x.contains(f))) (lost = p), (fat = focusables(ns).indexOf(f));
      globalThis.__snNo_rows || r.s ? dispose(r.s) : !globalThis.__snNo_rg && gr ? (r.o = -1) : (r.fx = null);
      if (!none) drop(ns);
    }
    if (none && rows.size) box.replaceChildren(at.$s, at);
    // in order, from the end: a row already in place is not moved (a moved element loses focus)
    // (the first render: in order, one by one into the live parent, every row already made and written, as the parser
    // would put them: an `<option selected>` selects; not through a fragment, which inserts every row twice)
    let ref = at;
    if (fresh) for (const r of rs) { if (r.f) at.before(r.f); r.f = null; }
    else {
      // the rows that stay where they are: the longest run of kept rows already in their order (`was` not null; the
      // rest move: two rows swapped are two moves, not every row between them)
      inOrder(rs);
      for (let j = rs.length - 1; j >= 0; j--) {
        const r = rs[j];
        if (r.f) { ref.before(r.f); r.f = null; }
        else if (r.first && r.was == null && r.last.nextSibling !== ref) ref.before(...range(r.first, r.last));
        ref = r.first ?? ref;
      }
    }
    rows = next;
    if (simple) order = rs;
    // never left on <body>: the same control of the row now where it was (the next one), else of the last row; else
    // that row's first; else the list's parent, given `tabindex="-1"` when it takes no focus itself
    if (lost >= 0 && !f.isConnected) {
      const r = rs[Math.min(lost, rs.length - 1)], fs = r ? focusables(range(r.first, r.last)) : [];
      (fs[fat] ?? fs[0] ?? (box.matches(FOCUSABLE) || (box.tabIndex = -1), box)).focus();
    }
  }, d, S);
  // a simple template's rows: one subscriber for all of them, by the dependencies of the template's bindings; a mark
  // that reaches one picks the rows by the reach entry's checks (a row's index, the rows a callback marked), else
  // every row, and the bindings it reaches run there
  if (simple) {
    // (a generated template's: a mark reaches the bindings of a bit mask, which its update runs)
    const t = TD[x] ??= !globalThis.__snNo_rg && gr ? { by: gr[2] || {}, all: Object.keys(gr[2] || 0) } /* (strings where `tdeps` gives numbers: only keys of `SUBS`) */ : tdeps(sd), w = node(() => {
      const q = due;
      due = [];
      for (const [rs, bs] of q) for (const r of rs ?? order) if (!globalThis.__snNo_rg && gr ? r.o >= 0 : r.fx) if (!globalThis.__snNo_rg && gr) r.fx(r, r.sc, bs); else for (const b of bs) call(r.fx[b]);
    }, t.all, S);
    // (a wired table's: `e` the dependency's number; it is one of `t.all`, and no check is left, generate.ts `wire`)
    w.L = (e, v) => {
      const bs = t.by[globalThis.__snNo_conds ? e : globalThis.__snNo_wired ? e.d : e.d ?? e];
      if (!bs) return false;
      let rs = null;
      if (!globalThis.__snNo_conds && (globalThis.__snNo_wired ? e.conds.length : e.conds?.length)) {
        const c = e.conds.find((c) => (c[0] == 1 || c[0] == 2) && c[1] == ii), m = e.conds.some((c) => c[0] == 3 && c[1] == x);
        // by its index; the rows of the items a callback marked; else each row's checks
        rs = c ? [order[+(c[0] == 1 ? v[c[2]] : c[2])]].filter(Boolean) : m && typeof k != 'function' ? [...MARKED].map((it) => rows.get(key(it))).filter(Boolean) : order;
        rs = rs.filter((r) => level(e, v, r.sc, isMarked));
        if (!rs.length) return false;
      }
      due.push([rs, bs]);
      return true;
    };
  }
  onEnd(() => { for (const r of rows.values()) { globalThis.__snNo_rows || r.s ? dispose(r.s) : !globalThis.__snNo_rg && gr ? (r.o = -1) : (r.fx = null); drop(range(r.first, r.last)); } });
}
// a row's binding that throws fails alone (a production build's: a dev build's functions warn 6 and give nothing):
// nothing written, the list's run goes on (a generated row's: each statement of its update, generate.ts `genRow`)
const call = (f) => { try { f(); } catch {} };
/** a simple template's value bindings (its rows' updaters): by dependency node, their places; all their nodes */
let TD = [];
function tdeps(sd) {
  const by = [], all = new Set();
  sd.forEach((ds, n) => { for (const x of ds) { (by[x] ??= []).push(n); all.add(x); } });
  return { by, all: [...all] };
}

// (a test's app destroyed: its effects end, what it rendered stays, as the interpreter's)
// (a swap's unmount: what the old page rendered in a kept element stays, for the next page's code: `STAY`)
const drop = (nodes) => { if (globalThis.__snNo_env || !KEEP) for (const n of nodes) if (globalThis.__snNo_swap || !inside(STAY, n)) n.remove(); };

/** what takes the focus by itself; a row's nodes' elements that can take it now, in order (sinter's) */
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]';
const focusables = (ns) => ns.flatMap((n) => (n.nodeType == 1 ? [n, ...n.querySelectorAll(FOCUSABLE)] : [])).filter((e) => e.matches(FOCUSABLE) && !e.closest(':disabled,[hidden],[inert]'));
const oid = new WeakMap();
let oids = 0;

/** the same fields with the same values (raw); props: a `$` entry (what the compiler builds) by its own entries */
const sameEntries = (a, b, eq = Object.is) => { let n = 0; for (const k in a) { if (!(k in b) || !eq(a[k], b[k], k)) return false; n++; } for (const _ in b) n--; return !n; };
const sameProps = (a, b) => !!a && !!b && typeof a == 'object' && typeof b == 'object'
  && sameEntries(a, b, (x, y, k) => Object.is(x, y) || (k[0] == '$' && x && y && typeof x == 'object' && typeof y == 'object' && sameEntries(x, y)));

/** a row's or a branch's scope: the outer one with these names on top */
// (own fields: a name the outer scope has as a row's getter is shadowed, not written)
export const sub = (s, o) => Object.create(s, Object.getOwnPropertyDescriptors(o));

/** a row's or a case's item (a shared definition's row: its props by one more name, which a template it shares with others reads) */
const put = (o, item, v) => { o[item] = v; if (!globalThis.__snNo_pp && item[0] == '$' && item[1] == 'p') o.$pp = v; };

// ---- state

// (in a try: where nothing else reads local storage, a page without tokens, the one that can throw, without a wrapper of its own)
const store = () => (globalThis.__snNo_tokens ? sys.local() : sys.storage());
const load = (key) => {
  try { const v = store().getItem('sn:' + key); return v == null ? undefined : JSON.parse(v); } catch { return undefined; }
};
const save = (key, v) => {
  try { store().setItem('sn:' + key, JSON.stringify(v)); } catch { /* ignored */ }
};

/** a state object; `key` keeps it in localStorage (its own fields only) */
export function state(o, key, sid) {
  if (key) {
    const v = load(key);
    if (v && typeof v == 'object') for (const k of Object.keys(o)) if (Object.hasOwn(v, k)) o[k] = v[k];
    // saved again after any change under it
    // (a wired table: any write under it reaches its top node)
    const fn = () => save(key, JSON.parse(JSON.stringify(o)));
    run(globalThis.__snNo_conds || (!globalThis.__snNo_wired && !PS.p) ? node(fn, [named('$s' + sid)]) : node(fn, 0, null, top(PS.x[`$s${sid}.**`])));
  }
  return o;
}

// ---- data: sinter's own request layer, config and token modules, unchanged (middleware, APIs, tokens, timeouts,
// origin checks, SinterError); what follows calls them

import { config, configure, $apis, $origins, SinterError, apiFor, tok, toError, isAbort, layer, inflight, resetNet } from './net.js';
import { readToken, signInOf, signOutAll, tokens, clearStored } from './net-token.js';
export { $tokens } from './net-token.js';
import { readUrl, STYLE_BAD, sortBy, received, pick, SCHEMES, urlsOk as urlsIn, heldFor, plainLink, handed } from './share.js';
import { clean as safe, collator } from '../runtime/store.js';
import { config as appConfig } from '../runtime/config.js';
import { loadError } from '../lazy.js';
import { keyMatch, isMac } from '../keys.js';
export { configure, $apis, $origins, SinterError, clearStored };
export { $lang, $dates, date, relative, number, bytes } from '../runtime/helpers.js';
// (the package's own middleware and sign-in helpers, as they are: what an app's config module imports)
export { header, onUnauthorized, loginRedirect, takeReturnUrl } from '../runtime/config.js';
/** the name of the API a URL belongs to (sinter's `apiOf`), by this page's APIs */
export const apiOf = (url) => apiFor(url)?.n ?? null;
export { styleAllowed } from '../runtime/safe.js';
// what the expression functions call: sinter's own
export { $hv, $hq } from '../runtime/url.js';
export { $k } from '../runtime/keys.js';

/** the request layer: ./net.js */
export const http = () => layer;

export { pick };

/** the page scope, and each resource's loader (`load`, `page`) and definition */
let PAGE;
/** the page scope now (the optional modules read it) */
export const pageNow = () => PAGE;
/** what the optional modules (rt-*.js) put in: the page imports those its IR needs */
export const X = {};
export const loaders = {}, defs = {};

let DEFS_ALL = [];
/** where a form's state is (`[id, state]`) */
export const STATE = Symbol.for('sinter.state');
/** what an island reads of the page (`instance(document).resource(name)`): its state and data */
export const instance = () => ({
  resource(name) {
    const $ = PAGE;
    if (!$ || !(name in $.$meta)) throw Error(`no resource ${name}`);
    const d = defs[name], all = () => $.$r[name] ?? [], key = (k) => (typeof k == 'object' ? keyOf(d, k) : String(k));
    const get = (k) => all().find?.((x) => x === k || (d?.key && keyOf(d, x) === key(k)));
    // the store handle (`Resource`): reads, writes to the data (no layers: what this runtime holds is its base), a reload
    const h = {
      name, key: d?.key ?? null, isCollection: !!d?.list, keyOf: (x) => keyOf(d, x),
      get meta() { return $.$meta[name]; }, value: () => $.$r[name], all, get, has: (k) => get(k) !== undefined,
      replace: (v) => { $.$r[name] = v; }, upsert: (v) => upsert(name, v), merge: (k, f) => mergeInto(name, get(k), f), remove: (k) => remove(name, get(k)),
      refresh: async () => { await loaders[name]?.load(); },
    };
    // the testing module's: what a test waits for
    if (!globalThis.__snNo_env) Object.assign(h, {
      waiting: () => X.wait?.(name) ?? 0, base: () => { const [items, total] = X.base?.(name) ?? [($.$r[name]), ($.$meta[name])?.total ?? null]; return { items, total }; },
    });
    return h;
  },
  /** a request through the app's middleware chain (401 handling, origins, timeout); the parsed body */
  request: (url, init) => layer.send(url, init),
  /** a server event, from every stream of the page, open or opened later (sinter's `app.on`); the remover */
  on(name, fn) {
    const l = { name, fn, off: null };
    hears.add(l);
    for (const s of streams.values()) hear(s, l);
    return () => { hears.delete(l); l.off?.(); };
  },
});
export const hears = new Set();
export const hear = (s, l) => {
  const off = s.on(l.name, l.fn), prev = l.off;
  l.off = () => { prev?.(); off(); };
};

// (sinter's store: strings by the locale's collation, the app's locale source's, none last, ./share.ts)
const LOC = () => appConfig.locale?.get();
export const sorted = (list, order) => (globalThis.__snNo_order || !order || !Array.isArray(list) ? list : sortBy(list, order, LOC, collator));

/** resources that load the same URL at once share one request: it is aborted when all of them are */
const sharing = new Map();
// (`quiet`: background reloads, not retried, share among themselves)
const shared = (id, signal, lo, quiet?) => {
  const k = quiet ? '\u0001' + id : id;
  let e = sharing.get(k);
  if (!e) {
    const ac = new AbortController();
    // (a POST resource's id: its URL, NUL, its body as JSON)
    const i = id.indexOf('\u0000');
    sharing.set(k, (e = { n: 0, ac, p: layer.send(i < 0 ? id : id.slice(0, i), { ...(i >= 0 && { method: 'POST', body: JSON.parse(id.slice(i + 1)) }), ...(lo && { priority: 'low' }), ...(!globalThis.__snNo_retry && quiet && { retry: false }), signal: ac.signal }).finally(() => sharing.get(k) == e && sharing.delete(k)) }));
  }
  e.n++;
  signal.addEventListener('abort', () => { if (!--e.n) { e.ac.abort(GONE); sharing.get(k) == e && sharing.delete(k); } });
  return e.p;
};

/** a page's embedded data for a resource (`<script type="application/json" data-sn>` in the head, filled by a server), or undefined */
function embedded(id, name) {
  const el = R(id);
  // (a dev build: data that is no script in the head (warning 4), or no JSON (5))
  if (el && !(el.localName == 'script' && el.parentNode == document.head)) return void (globalThis.__snNo_dev || warn(4, name));
  const t = el?.textContent.trim();
  if (t) try { return JSON.parse(t); } catch { globalThis.__snNo_dev || warn(5, name); /* unreadable: requested */ }
}

export const keyOf = (d, x) => (d?.key ? d.key.map((k) => x?.[k]).join('\u0000') : null);

/**
 * a resource: loads `url()` (or runs `call`, or one request per item of `each`) whenever what it reads changes and
 * `when()` holds; a new load aborts the one before. Its data goes to `$r.<name>`, its state to `$meta.<name>`:
 * `loading`, `error`, `loadedAt`, with a pager `page`, `pages`, `hasNext`, `hasPrev`, fed by a stream `live`.
 * Embedded data (`data`) is used at mount instead of a request
 */
/** what a resource's request depends on: the paths its `src`, `when`, arguments and body read; its pager's page in the URL */
export const deps = ($, o) => (globalThis.__snNo_pgmodel ? o.deps : [...(o.deps ?? []), ...(o.paginate?.model ? [named('$url.' + o.paginate.model) ?? named('$url')] : [])]);
/** every resource's `$r` and `$meta` entries, before any of them runs (one's `when` may read another's state) */
function declare($, all) {
  for (const d of all) {
    const m = {}, o = { loading: false, error: null, loadedAt: null };
    if ((!globalThis.__snNo_total || !globalThis.__snNo_pager) && (d.total || d.paginate)) o.total = null;
    if (!globalThis.__snNo_pager && d.paginate) Object.assign(o, { page: 1, pages: null, from: null, to: null, hasNext: false, hasPrev: false });
    if (!globalThis.__snNo_fed && d.fed) o.live = null;
    for (const k in o) cell(m, k, '$meta.' + d.name, o[k]);
    $.$meta[d.name] = m;
    cell($.$r, d.name, '$r.' + d.name, !globalThis.__snNo_list && d.list ? [] : null);
  }
}
/** a field whose write (of another value) marks the fixed path `p` */
const cell = (o, k, p, v) => Object.defineProperty(o, k, { enumerable: true, configurable: true, get: () => v, set: (x) => { if (x !== v) { v = x; markAt(p); } } });

/** the page's resources, in the order of their defs; `ver` and `pager`: rt-versions.js and rt-pager.js, where the page needs them */
export function resources($, ver, pager, fan) {
  declare($, DEFS_ALL);
  for (const d of DEFS_ALL) resource($, d, ver, pager, fan);
  // back from the bfcache, or online again: the data may have changed meanwhile (a stream's resources: its reconnect reloads them)
  // (`all` 1: a stream's too)
  const again = (all) => { for (const d of DEFS_ALL) if (globalThis.__snNo_fed || all === 1 || !d.fed) loaders[d.name]?.load(); };
  onEnd(sys.listen('pageshow', (e) => e?.persisted && again()));
  onEnd(sys.listen('online', again));
  // prerendered (Speculation Rules): loaded while nobody saw it, maybe minutes ago; shown, everything loads again
  if (document.prerendering) { const on = () => { if (document.prerendering) return; document.removeEventListener('prerenderingchange', on); again(1); }; listen(document, 'prerenderingchange', on); }
}

/**
 * `refresh`: reloaded in the background (`fire`) once that long has passed since the last load, whatever caused it;
 * paused while the page is hidden (one that fell due then runs when it shows); a failure waits twice as long, up to
 * 30 s. What a load calls when it settles, `(ok) => ...`, or null for none
 */
function clock(o, fire0) {
  const every = !globalThis.__snNo_refresh && o.refresh;
  if (!every) return null;
  let rt = null, wait = every, due = false;
  const fire = () => {
    rt = null;
    if (sys.hidden()) return void (due = true);
    fire0();
  };
  onEnd(sys.listen('visibilitychange', () => { if (due && !sys.hidden()) { due = false; fire(); } }));
  onEnd(() => sys.clearTimeout(rt));
  return (ok) => {
    wait = ok ? every : Math.min(wait * 2, Math.max(every, 30_000));
    sys.clearTimeout(rt);
    rt = sys.setTimeout(fire, Math.round(wait * (0.9 + sys.random() * 0.2)), 'clock');
  };
}

function resource($, o, versions, pager, fan) {
  // one request per item of a list (rt-each.js)
  if (!globalThis.__snNo_each && o.each) {
    defs[o.name] = o;
    const meta = $.$meta[o.name];
    return fan($, o, meta, { sorted, hold, clock, at: (p) => named(p) ?? -1, failed: (e) => { const known = meta.error != null; meta.error = toError(e); if (!known) unhandled(meta.error, null, o.name); } });
  }
  // per page, the build drops what no resource of the page uses (`globalThis.__snNo_<feature>`, plugin.mjs `FLAGS`)
  const { name, url } = o, total = !globalThis.__snNo_total && o.total, when = !globalThis.__snNo_when && o.when, call = !globalThis.__snNo_call && o.call,
    select = !globalThis.__snNo_select && o.select, then = !globalThis.__snNo_then && o.then, list = !globalThis.__snNo_list && o.list,
    order = !globalThis.__snNo_order && o.order, pg = !globalThis.__snNo_pager && o.paginate, data = globalThis.__snNo_emb ? null : o.data,
    so = !globalThis.__snNo_so && o.so, body = !globalThis.__snNo_body && o.body,
    lc = !globalThis.__snNo_cache && X.c;
  defs[name] = o;
  const meta = $.$meta[name];
  let lag = null, off = false;
  if (!globalThis.__snNo_typing) onEnd(() => sys.clearTimeout(lag));
  // the page gone (a swap): its load on the way is not stored, and it loads nothing more
  onEnd(() => { off = true; c?.abort(GONE); });
  const ver = globalThis.__snNo_ver || call || body || !versions ? null : versions(() => JSON.stringify(($.$r[name])));
  let last, c, emb = data != null ? embedded(data, name) : undefined;
  // the pager (rt-pager.js): the page shown, and where `page()` goes
  const P = pg ? pager.make({ $, o, meta, all: () => ($.$r[name]) ?? [], load: (m) => last != null && load(last, null, m), url: () => last, busy: () => flying > 0, failed: (e) => fail(e) }) : null;
  /** the data into `$r` (a list sorted), its total into `$meta`, positions into the pager's state; `m` the pager's move */
  const fill = (v, t, m, more, s) => {
    if (list) v = Array.isArray(v) ? v : [];
    // (a dev build: its items' keys checked, its data frozen)
    if (!globalThis.__snNo_dev && DEV) v = DEV.data(name, list && o.key, v);
    if (!globalThis.__snNo_pager && P?.appends(m) && list) for (const x of v) upsert(name, x);
    // (what `$r` holds of it, as the first frame has it too, ./share.ts `inR`: written with `sorted`, so that a page with no ordered list ships no sort)
    else if ((s = list ? sorted(v, order) : v ?? null), globalThis.__snNo_layers || !X.st?.(name, s, t)) {
      $.$r[name] = s;
      if (total || pg) meta.total = t;
    }
    if (!globalThis.__snNo_pager && P) P.received(Array.isArray(v) ? v : [], t, m, more);
  };
  /** a response stored (`req` its URL, for the page-load cache); what `then` gets */
  const store = (b, m, req) => {
    const [v, t] = received(b, select, total), more = pg ? pg.more : null;
    fill(v, t, m, more ? !!pick(b, more) : null);
    meta.error = null;
    if (lc) lc.loaded(o, req, !globalThis.__snNo_pager && P?.appends(m));
    return v;
  };
  /** loaded: `then` runs with what the load stored */
  const done = (v) => {
    // (a constant, `fx`: read at build time, never loaded, `loadedAt` stays null)
    if (globalThis.__snNo_fx || !o.fx) meta.loadedAt = new Date(sys.now());
    meta.loading = false;
    if (then) { then(sub($, { $result: v })); marks(o.w, $); }
  };
  const fail = (e, known) => {
    meta.error = e;
    meta.loading = false;
    if (!globalThis.__snNo_si) for (const g of guards) g();
    if ((globalThis.__snNo_refresh && globalThis.__snNo_sse) || !known) unhandled(e, null, name);
  };
  let flying = 0;
  // `refresh` (clock): a load running settles and starts the clock again; with `when` falsy there is nothing to load
  const settled = globalThis.__snNo_refresh ? null : clock(o, () => !flying && last != null && load(last, call && cargs, undefined, true));
  let first = true, again = null, loud = false, cargs;
  /** loads `id` (a URL, a call's arguments as JSON); `m`: the pager's move, its current one by default */
  const load = (id, args, m, quiet) => {
    if (off) return;
    c?.abort(GONE);
    // signed out (no token stored, and the request needs one, ./share-token.ts `signedOut`): the request layer would refuse it
    // (a 401, below); read as signed out at once, empty and loaded, as the first frame draws it (ff.ts)
    if (!globalThis.__snNo_tokens && !call && !body && tok.out?.(id)) {
      if (!globalThis.__snNo_pager && P) m ??= P.current();
      fill(null, null, m, null);
      if (!globalThis.__snNo_si) for (const g of guards) g();
      done(null);
      settled?.(meta.error == null);
      P?.settled(meta.error == null);
      return;
    }
    const ac = (c = new AbortController());
    if (!globalThis.__snNo_pager && P) m ??= P.current();
    const req = !globalThis.__snNo_pager && P ? P.request(id, m) : id;
    if ((globalThis.__snNo_refresh && globalThis.__snNo_sse) || !quiet) meta.loading = true;
    // (nothing to settle after it: no clock, no pager, no layers)
    hold((globalThis.__snNo_refresh && globalThis.__snNo_pager && globalThis.__snNo_layers) ? get().then((r) => r && done(r[0])) : (async () => {
      if (!globalThis.__snNo_refresh || !globalThis.__snNo_pager) flying++;
      // writes made while it runs (server events, settled optimistic changes) are replayed on its response (rt-layers.js)
      const mark = !globalThis.__snNo_layers && X.sl?.(name);
      let r;
      try { r = await get(); } finally {
        if (!globalThis.__snNo_refresh || !globalThis.__snNo_pager) flying--;
        if (!globalThis.__snNo_layers) X.el?.(name, mark, !!r);
        if (!ac.signal.aborted) { settled?.(meta.error == null); P?.settled(meta.error == null); }
      }
      if (r) done(r[0]);
    })());
    async function get() {
      let v;
      try {
        if (call) v = await call.run(args, { signal: ac.signal, request: (u, i) => layer.send(u, { ...i, signal: ac.signal }), el: null });
        else if (body && !(globalThis.__snNo_share || quiet)) v = await shared(req, ac.signal, o.lo);
        else if (body) v = await layer.send(req.slice(0, req.indexOf('\u0000')), { method: 'POST', body: JSON.parse(req.slice(req.indexOf('\u0000') + 1)), signal: ac.signal });
        else if (ver) {
          // unchanged since the data shown (rt-versions.js): nothing stored, `then` runs with what that load stored
          const r = await ver.get(req, ac.signal, quiet);
          if (ac.signal.aborted) return;
          if ('same' in r) {
            meta.error = null;
            return [r.same];
          }
          v = r.v;
        }
        else v = await (globalThis.__snNo_share ? layer.send(req, { signal: ac.signal, ...(!globalThis.__snNo_lo && o.lo && { priority: 'low' }), ...(!globalThis.__snNo_retry && quiet && { retry: false }) }) : shared(req, ac.signal, o.lo, quiet));
        if (ac.signal.aborted) return;
      } catch (e) {
        if (ac.signal.aborted) return;
        // a 401 with no token stored (signed out, or the token just went): the resource reads as signed out, empty
        const a = !globalThis.__snNo_tokens && !call && e instanceof SinterError && e.status == 401 && apiFor(id);
        if (globalThis.__snNo_tokens || !(a?.t && tok.read?.(a.t) == null)) {
          // reported (`sn-error`, `onError`) once: a reload that fails while it is failing already reports nothing new
          fail(call ? await callError(e) : toError(e), !(globalThis.__snNo_refresh && globalThis.__snNo_sse) && quiet && meta.error != null);
          return;
        }
        fill(null, null, m, null);
        if (!globalThis.__snNo_si) for (const g of guards) g();
        return [null];
      }
      const out = store(v, m, req);
      ver?.stored(req, ($.$r[name]));
      return [out];
    }
  };
  /** the request: a URL (without a pager's parameters), a call's arguments, a POST's URL and body; null for none */
  const ident = () => {
    if (!when ? false : !when($)) return null;
    // (its identity is its arguments' JSON; what changes it is what the arguments' expression reads, as sinter tracks
    // it, not every field under them: a change to an object it passes, made through a resource's row, loads nothing)
    // (the arguments themselves go to the call: a File, a Blob are no JSON)
    if (call) { const a = (cargs = call.args($)); return JSON.stringify(a); }
    // (a src that cannot be resolved, a refused path value: nothing loads, warning 17 in a dev build)
    try { return body ? url($) + '\u0000' + JSON.stringify(body($) ?? null) : url($); } catch (e) {
      globalThis.__snNo_dev ? console.error(e) : tell(17, [name, e?.message ?? e], () => console.error(e));
      return null;
    }
  };
  effect(() => {
    // `model` (paginate): the page the URL names
    const n = !globalThis.__snNo_pager && pg?.model ? pager.toPage($.$url[pg.model]) : 0;
    const id = ident();
    // typing: any change ends a pause (what it changed loads once it pauses, if it still differs then)
    if (!globalThis.__snNo_typing) { sys.clearTimeout(lag); lag = null; }
    if (id === last) {
      // the page in the URL changed: the pager follows it (once a typing run pauses)
      if (globalThis.__snNo_pager || !P) return;
      if (!globalThis.__snNo_typing && SOFT) lag = sys.setTimeout(() => { lag = null; P.follow(n); }, TYPING, 'debounce');
      else P.follow(n);
      return;
    }
    const prev = last;
    last = id;
    // `when` falsy: emptied, and not loaded, as before the first load (a list's empty state waits for one)
    if (id == null) {
      c?.abort(GONE);
      if (meta.loadedAt || meta.error) { $.$r[name] = list ? [] : null; meta.loadedAt = meta.error = null; }
      if (lc) lc.cleared(o);
      meta.loading = false;
      return;
    }
    (() => {
      // the server put the data in the page: used once, at mount (a signed-out answer only while no token is stored)
      if (!globalThis.__snNo_emb && emb !== undefined) {
        const v = emb, a = so && apiFor(id);
        emb = undefined;
        if (!(a?.t && tok.read?.(a.t) != null)) {
          first = false;
          P?.reset(0);
          const m = P?.current();
          return done(store(v, m, P ? P.request(id, m) : id));
        }
      }
      // the page-load cache (rt-cache.js): what this request showed before, shown now and revalidated
      if (lc && first) {
        P?.reset(0);
        const m = P?.current(), hit = lc.read(o, P ? P.request(id, m) : id);
        if (hit) fill(hit.items, hit.total, m, null);
      }
      // (a constant loads nothing: its value is the one embedded)
      if (!globalThis.__snNo_fx && o.fx) return;
      if (!globalThis.__snNo_pager) P?.reset(first ? 0 : 2);
      first = false;
      // typing: once it pauses (sinter's `changed(soft)`); anything else loads now
      // (not loaded yet: a change back to what it shows during the pause loads nothing)
      if (!globalThis.__snNo_typing && SOFT) { last = prev; lag = sys.setTimeout(() => { lag = null; last = id; load(id, call && cargs); }, TYPING, 'debounce'); }
      else load(id, call && cargs);
    })();
  }, deps($, o), $);
  const L = (loaders[name] = {
    /** `quiet`: in the background, `loading` unchanged; several in one task share one request (quiet only if every one was) */
    load(quiet) {
      if (!globalThis.__snNo_fx && o.fx) return Promise.resolve();
      // (quiet: a clock's or a stream's reload; a page with neither asks for none)
      if ((globalThis.__snNo_refresh && globalThis.__snNo_sse)) return (again ??= Promise.resolve().then(() => { again = null; last != null && load(last, call && cargs); }));
      if (!quiet) loud = true;
      return (again ??= Promise.resolve().then(() => { again = null; const q = !loud; loud = false; last != null && load(last, call && cargs, undefined, q); }));
    },
  });
  // the URL it loads from (without a page's parameters), null when it loads from none: read by write-through (rt-act.ts, rt-nested.ts)
  if (!(globalThis.__snNo_wtpost && globalThis.__snNo_wtdel && globalThis.__snNo_wtnest)) L.url = () => (last == null || call || body ? null : url($));
  // `page(name, target)`: a page number, or first, prev, next, last (rt-pager.js)
  if (!globalThis.__snNo_pager) L.page = (target) => P?.go(target);
}

// ---- changes to a resource's data: by handlers (`$f`), by server events, by responses (write-through)

/** inserts or replaces `v` in a keyed list resource by its key; a single resource takes it whole */
export function upsert(name, v) {
  const $ = PAGE, d = defs[name], cur = $.$r[name];
  // (a dev build: one item into a resource without `key` that holds a list replaces the list, warning 33)
  if (!globalThis.__snNo_dev && DEV) { if (!d?.key && !d?.each && Array.isArray(cur) && !Array.isArray(v)) warn(33, 'upsert', name); v = DEV.prep(v); }
  if (!globalThis.__snNo_layers && X.w?.(name, { o: 'u', k: keyOf(d, v), v: (v) })) return;
  if (!d?.list) return void ($.$r[name] = v);
  const k = keyOf(d, v), i = (cur).findIndex((x) => keyOf(d, x) === k);
  // (a new list: the item's place in the order may change)
  const next = [...cur];
  i >= 0 ? (next[i] = (v)) : next.push((v));
  $.$r[name] = sorted(next, d.order);
}
/** removes the item with `v`'s key (or `v` itself) from a list resource; a single resource goes to null */
export function remove(name, v) {
  const $ = PAGE, d = defs[name], cur = ($.$r[name]);
  if (!globalThis.__snNo_layers && X.w?.(name, { o: 'r', k: keyOf(d, v), x: (v) })) return;
  if (!d?.list) return void ($.$r[name] = null);
  const k = keyOf(d, v), r = (v);
  $.$r[name] = cur.filter((x) => !(x === r || (k != null && keyOf(d, x) === k)));
}
/** merges `fields` into the item of a list resource with `v`'s key, or into a single resource */
export function mergeInto(name, v, fields) {
  const $ = PAGE, d = defs[name], cur = $.$r[name];
  if (!cur) return;
  if (!globalThis.__snNo_dev && DEV && !d?.key && !d?.each && Array.isArray(cur)) warn(33, 'merge', name);
  fields = safe(fields);
  if (!globalThis.__snNo_dev && DEV) fields = DEV.prep(fields);
  if (!globalThis.__snNo_layers && X.w?.(name, { o: 'm', k: keyOf(d, v), x: (v), v: fields })) return;
  if (!d?.list) return void ($.$r[name] = { ...cur, ...fields });
  const k = keyOf(d, v), i = cur.findIndex((y) => keyOf(d, y) === k);
  if (i < 0) return;
  // (a new object: its row renders again) an ordered list stays in order (the field it orders by may have changed)
  $.$r[name] = sorted(cur.with(i, { ...cur[i], ...fields }), d.order);
}

export const resolve = ($, v) => {
  // a scope path (`$r.article`, `a`) to the object it names
  let o = $;
  for (const k of v.split('.')) o = o?.[k];
  return o;
};

/** the event that caused what runs now, where it is no longer the one being dispatched (`window.event`): an action's `then` */
let EV = null;
/**
 * the outermost event being dispatched (a library's custom event inside a user's click counts as that click, as in
 * sinter, whose root listener sees the click first); `NOUSER`: one a `run()` caused
 */
let OUT = null, SYNTH = false;
const NOUSER = new WeakSet();
export const cause = () => EV ?? (OUT?.eventPhase ? OUT : window.event);
export const as = (u, fn) => { const was = EV; EV = u; try { return fn(); } finally { EV = was; } };


// ---- nested lists (sinter's nested module): a source `comments>replies` names lists under a resource's items

/** `merge`/`remove` of an item: a nested list's (rt-nested.js, the item itself), then a row, then a nested list's by key */
export function byItem(op, names, item, set) {
  const row = () => names.some((n) => {
    if (n.includes('>')) return false;
    const d = defs[n], cur = (PAGE.$r[n]);
    // `remove(list)`: the resource itself, which goes whole (a list's empty value, `[]`)
    if (op == 'remove' && cur != null && (item) === cur) return (PAGE.$r[n] = d?.list ? [] : null), true;
    if (d?.list && !(item && d.key?.every((f) => item[f] !== undefined) && cur?.some((x) => keyOf(d, x) === keyOf(d, item)))) return false;
    op == 'merge' ? mergeInto(n, item, set) : remove(n, item);
    return true;
  });
  return X.nested?.(op, names, item, set, true) || row() || X.nested?.(op, names, item, set, false);
}

// `$f`: each function its own export, a factory of the element it acts from; a page passes those its code names to
// `page()` (the generator reads them off the expressions), so a page that names none carries none
const byId = (id) => document.getElementById(id);
export const F_merge = () => (names, obj, fields) => {
  if (!obj) return;
  // an object of the store: changed where it is, wherever it shows (a row, a nested list, another resource); with
  // layers (rt-layers.js), a keyed resource's item by its key
  const ns = [names].flat(), f = safe(fields);
  if ((globalThis.__snNo_layers || !X.w || !ns.some((n) => defs[n]?.key)) && ns.some((n) => !n.includes('>') && rewrite(n, obj, (c) => Object.assign(c, f)))) {
    // an ordered list that holds it stays in order
    if (!globalThis.__snNo_order) for (const n of ns) { const d = defs[n]; if (d?.order && Array.isArray(PAGE.$r[n])) PAGE.$r[n] = sorted(PAGE.$r[n], d.order); }
    return;
  }
  byItem('merge', ns, obj, fields);
};
// `upsert(['comments>replies'], c, 'replies', x)`: the item that holds the list gets it, by the resource's key
export const F_upsert = () => (name, v, field, x) => (Array.isArray(name) ? X.upsert?.(name, v, field, x) : upsert(name, v));
export const F_remove = () => (name, v) => (Array.isArray(name) ? byItem('remove', name, v) : remove(name, v));
export const F_refresh = () => (...names) => { for (const n of names) loaders[n]?.load(); };
export const F_page = () => (name, target) => loaders[name]?.page?.(target);
// (the navigation chain where the page has a feature that decides on navigations, rt-app.js; else the page loads)
export const F_navigate = (el) => function go(u, o) {
  // (the navigation script not run yet: once it has, rt.js `navs`)
  if (!globalThis.__snNo_nav && X.navP) { const g = GEN; return void X.navP.then(() => g == GEN && go(u, o)); }
  const to = new URL(u, sys.href()).href;
  // (this page with only parameters it reads changed: rt-qlink.js, in the page)
  if (X.ql?.(new URL(to), o?.replace, el)) return;
  // (what started it, for a morph across the load: rt-morph.js)
  X.trig = el;
  X.app?.go ? X.app.go({ to, kind: o?.replace ? 'replace' : 'push', source: 'call', trigger: el }) : o?.replace ? sys.replace(to) : sys.navigate(to);
};
export const F_signOut = () => () => { signOutAll(); for (const k in loaders) loaders[k].load(); };
export const F_openDialog = () => (id) => { const d = byId(id); if (d && !d.open) { d.showModal(); opened(d); } };
export const F_closeDialog = (el) => (id) => (id ? byId(id) : el?.closest('dialog'))?.close();
export const F_closePopover = (el) => (id) => (id ? byId(id) : el?.closest('[popover]'))?.hidePopover();
export const F_emitAt = (el) => (k) => (n, detail) => el?.dispatchEvent(Object.assign(new CustomEvent(n, { detail, bubbles: true, cancelable: true }), { snAt: k }));
export const F_run = () => (id) => {
  const t = byId(id), d = t?.closest('dialog');
  // (an action in a closed dialog is bound now: it runs as one shown would)
  if (!globalThis.__snNo_dialog && d) opened(d);
  if (!t || !ACT.has(t)) return void (globalThis.__snNo_dev || warn(20, id));
  if (t.matches(':disabled') || t.closest('[inert]')) return;
  if (t.localName != 'form') return void ACT.get(t)(null);
  // (the submit this causes is no user's event, though the browser trusts it: sinter's `synth`)
  SYNTH = true;
  try { t.localName != 'form' ? t.click() : t.requestSubmit(); } finally { SYNTH = false; }
};
let FNS = {};
const fnsOf = (el) => { const o = {}; if (!globalThis.__snNo_f) for (const k in FNS) o[k] = FNS[k](el); return o; };

/** a handler's scope: the event, the element, its `$f`, and what else the handler reads (`$error`) */
export const hs = (S, el, e, extra) => Object.assign(Object.create(S), globalThis.__snNo_f ? { $event: e, $el: el } : { $event: e, $el: el, $f: fnsOf(el) }, extra);

// ---- server events

export const streams = new Map();
/**
 * `<sn-sync>`: a server-event stream (one connection per URL); each event changes a resource (`op`: refresh, upsert,
 * merge, remove; `value` what it writes, the payload by default), where `when` holds, then runs `then`. The resources
 * it feeds show its state in `$meta.<name>.live`
 */
// ---- actions

/**
 * a mutation's response written into what the page shows (sinter's write-through, simplified): each object of a
 * named schema in the response merges into the rows the request was about and the single resources of that schema,
 * and goes into a keyed list of that schema that lacks it; a DELETE without one takes its row out of its list
 */
export const isObj = (v) => !!v && typeof v == 'object' && !Array.isArray(v);
/** the fields of `fields` that differ from what is at path `p` of `cur` (sinter's write-through `changed`) */
export const changedFields = (cur, p, fields) => {
  const c = p.reduce((x, k) => x?.[k], cur);
  let out = null;
  for (const k of Object.keys(fields)) if (!isObj(c) || !(k in c) || JSON.stringify(c[k]) !== JSON.stringify(fields[k])) (out ??= {})[k] = fields[k];
  return out;
};
/** `diff` into `x` at path `p`, the objects on the way copied (what else holds them keeps them as they were) */
export const assignAt = (x, p, diff) => {
  for (const k of p) x = x[k] = isObj(x[k]) ? { ...x[k] } : {};
  Object.assign(x, diff);
};
/**
 * an action on an element: `url` (or `call`), `body` and the handlers are the page's functions, `err` the state
 * whose `$error` shows its failure (else `sn-error` from the element, which a handler reads as `$error`). What runs it
 * is rt-act.js, which loads after the first render: a trigger before then waits for it (a native default prevented now)
 */
export function action(el, S, type, a) {
  if (ACTS && !LATE.size) return ACTS.action(el, S, type, a);
  const g = GEN;
  const go = (e) => {
    if (ACTS && !LATE.size) return ACTS.trigger(el, S, a, g)(e);
    // (what it sends is read now, as it would have been: a debounced one reads it when it runs)
    const u = cause(), $ = hs(S, el, e), pre = { $ };
    if (globalThis.__snNo_debounce || !a.debounce) try { pre.r = args(a, $, el); } catch (x) { pre.x = x; }
    hold(Promise.all([acts(), ...LATE]).then(([m]) => { if (g == GEN) as(u, () => m.trigger(el, S, a, g)(e, a.debounce ? undefined : pre)); }, (err) => unhandled(toError(err), el)));
  };
  ACT.set(el, go);
  hand(el, type, (e) => { prevent(e, el); go(e); return 3; });
}
/** a page with actions: rt-act.js loads once it has rendered */
export const acting = () => { if (!ACTS) later(acts, () => {}); };
/**
 * what an action sends, read at its trigger: `[url, body]` (a call's: its arguments as the body), null where its
 * `when` says no. (`fm`: rt-form.js, which the page imports for the actions that read a form or encode a body)
 */
export const args = (a, $, el) => {
  if (a.when && !a.when($)) return null;
  if (!globalThis.__snNo_acall && a.call) return [undefined, a.call.args($)];
  const url = a.url($), body = a.body ? a.body($) : a.form && a.method != 'DELETE' ? (a.enc ? new FormData(el) : a.fm.serialize(el)) : undefined;
  return [url, a.enc ? a.fm.formBody(body) : body];
};
/** an action prevents only native defaults: a submit, a link, a form's button */
export const prevent = (e, el) => {
  if (!(e instanceof CustomEvent) && (e.type == 'submit' || el.localName == 'a' || (e.type == 'click' && /^(button|input)$/.test(el.localName) && el.closest('form')))) e.preventDefault();
};
/** rt-act.js, once loaded */
let ACTS = null, AP = null;
const acts = () => (AP ??= import('./rt-act.js').then((m) => (ACTS = m), (e) => { AP = null; throw e; }));
export const ACT = new WeakMap();
/** what a called function's `ctx.signal` is: aborted when the page is hidden (pagehide), as sinter's */
let HIDE = null;
export const hideSignal = () => {
  if (!HIDE) { const c = (HIDE = new AbortController()), off = sys.listen('pagehide', () => { off(); if (HIDE == c) HIDE = null; c.abort(GONE); }); }
  return HIDE.signal;
};

/** a call's failure: SinterErrors as they are, anything else with status null (sinter's call.ts) */
export const callError = (e) => {
  if (e instanceof SinterError) return e;
  // a lazy script that did not load (`__snLd`): stale, the network, or what it threw (sinter's loadError), a promise
  if (!globalThis.__snNo_lz && e?.url) return loadError(e, e.url);
  const detail = (e instanceof Error ? e.message : typeof e == 'string' ? e : '') || null;
  return new SinterError(null, e, detail ?? String(e), detail);
};

/** sinter's unhandled-error path: `sn-error` from the element (cancelable), then `onError` */
export function unhandled(error, el, resource) {
  const target = el ?? document, ev = new CustomEvent('sn-error', { detail: { error, element: target, resource }, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  if (ev.defaultPrevented) return;
  config.onError?.(error, target);
}

// ---- dialogs: what is inside a closed `<dialog>` renders when it first opens

const waiting = new Map();
/** a dialog open as a dialog (`open`) or as a popover (`showPopover()`, a `popovertarget` button: no `open`) */
const isOpen = (d) => {
  if (d.open) return true;
  try { return d.matches(':popover-open'); } catch { return false; }
};
const opened = (d) => {
  const w = waiting.get(d);
  if (!w) return;
  waiting.delete(d);
  for (const f of w) f();
};
if (!globalThis.__snNo_dialog && (globalThis.__snDom || typeof document != 'undefined')) document.addEventListener('toggle', (e) => e.target.localName == 'dialog' && isOpen(e.target) && (opened(e.target), release(e.target)), true);

/** the dialogs an event is closing, and the effects in them that wait */
let DL = null;
const closing = new Set(), held = new Set();
const release = (d) => { for (const e of held) if (e.dl == d) { held.delete(e); schedule(e); } };
/**
 * the open dialog the default action of `e` closes, before the handlers run (sinter's): a `close` or `request-close`
 * command button, a submit of a `method="dialog"` form, Escape in a dialog that closes on it
 */
function closes(e, el) {
  let d = null;
  const viaForm = (s, f) => f && (s?.getAttribute('formmethod') ?? f.getAttribute('method'))?.toLowerCase() == 'dialog' ? f.closest('dialog') : null;
  if (e.type == 'click') {
    const b = el.closest('button');
    if (!b || b.disabled) return null;
    const c = b.getAttribute('command'), t = b.getAttribute('commandfor');
    if (t && (c == 'close' || c == 'request-close')) d = b.commandForElement ?? byId(t);
    else if (b.type == 'submit') d = viaForm(b, b.form);
  } else if (e.type == 'submit') d = viaForm(e.submitter, el);
  else if (e.type == 'keydown' && e.key == 'Escape' && !e.defaultPrevented) {
    d = el.closest('dialog[open]');
    let modal = false;
    try { modal = !!d?.matches(':modal'); } catch { /* no :modal */ }
    if (d && !modal && !/^(any|closerequest)$/.test(d.getAttribute('closedby') ?? '')) d = null;
  }
  return d?.localName == 'dialog' && d.hasAttribute('open') ? d : null;
}

/**
 * The page's later module (generate.ts: the bindings of the roots in its closed dialogs, and the templates only they
 * render): `load` gives it. Fetched once the page has loaded (the window's `load` event), so it takes nothing from
 * the first render; sooner where such a dialog opens first.
 */
let LATER = null;
export function lateMod(load) {
  const g = GEN, at = { load, p: null, r: null, told: null };
  LATER = at;
  const go = () => g == GEN && lateGet(at).catch(() => {});
  if (document.readyState == 'complete') sys.setTimeout(go, 0, 'task');
  else listen(window, 'load', go, { once: true });
}
/** the later module, loading (again, after a failure) or loaded: its templates are the page's from then on */
const lateGet = (at) => (at.p ??= Promise.resolve(at.load()).then((m) => {
  if (LATER != at) return;
  for (const id of Object.keys(m.t)) TS[id] = m.t[id];
  at.r = m.r;
}, (e) => { at.p = null; throw e; }));

/**
 * the bindings `bs` creates for `el`, made now, or (`el` in a closed dialog) when that dialog first opens; a number:
 * the later module's roots `bs`, once it is there (the dialog's markup is the server's meanwhile)
 */
export function dlg(el, S, bs) {
  const parent = owner, at = LATER, g = GEN;
  const d = (el.nodeType == 1 ? el : el.parentElement)?.closest('dialog');
  const wait = () => {
    let w = waiting.get(d);
    if (!w) waiting.set(d, (w = []));
    w.push(() => scope(fn, parent));
  };
  const fn = () => {
    if (typeof bs != 'number') return bind(el, S, bs, 0);
    if (at.r) return bind(el, S, at.r[bs], 0);
    // (not there: it loads now; one that fails is reported, once for all the roots waiting for it, and asked for
    // again at the dialog's next opening)
    const p = lateGet(at);
    p.then(() => g == GEN && at.r && scope(() => bind(el, S, at.r[bs], 0), parent), (e) => {
      if (g != GEN) return;
      // (`callError` of a lazy script's failure is a promise: its fetch tells a stale page)
      if (at.told != p) Promise.resolve(callError(e)).then((x) => g == GEN && unhandled(x, el));
      at.told = p;
      if (d) wait();
    });
  };
  if (!d || isOpen(d)) return fn();
  wait();
}

// ---- later: code a page needs only for interactions (rt-act.js, and what the generator defers) loads once the page
// has rendered, so the scripts that block the first paint hold only rendering and loading

/** settles once the page has rendered: the parser done and what it queued run (at once in a test) */
let SHOWN = null;
const shown = () => (SHOWN ??= new Promise((ok) => {
  if (!globalThis.__snNo_env && sys.testing()) return ok();
  const go = () => setTimeout(ok, 0);
  document.readyState == 'loading' ? document.addEventListener('DOMContentLoaded', go, { once: true }) : go();
}));
/** the page's later loads not settled yet: an action's trigger waits for them too (an optimistic change's layers) */
const LATE = new Set();
/** `f(module)` once `load()` gave the module, after the first render, in the scope that asked (not for a page gone) */
export const later = (load, f) => {
  const o = owner, g = GEN;
  const run = (m) => {
    if (g != GEN) return;
    const w = owner;
    owner = o;
    try { f(m); } finally { owner = w; }
  };
  // (a test's module is there at once: it runs now)
  if (!globalThis.__snNo_env && sys.testing()) { const m = load(); if (!m?.then) return run(m); }
  const p = shown().then(load).then(run, () => {});
  LATE.add(p);
  hold(p.finally(() => LATE.delete(p)));
  return p;
};

/**
 * the page's navigation code (rt-navs.js: its swaps, guards, the old page's side of a morph; one script all pages share,
 * vite.ts), as `later` loads it: `f(module)` installs it. A link clicked before then (a plain click its handlers left
 * alone, not to a fragment of this page) waits for it: its default prevented, the script asked for at once, and the
 * last such link clicked again once it has run (or failed: the browser's then), so its navigation swaps, asks the
 * guards and morphs as any other. A `navigate()` call waits too (`X.navP`); an action waits for every later load already
 */
export const navs = (load, f) => {
  let last = null;
  const hold = (e) => {
    const a = plainLink(e, sys.href());
    if (!a) return;
    e.preventDefault();
    last = a;
    Promise.resolve(load()).catch(() => {});
  };
  // (a link clicked before the runtime had run, held by the first-frame script, ff.ts: asked for at once too)
  if (!globalThis.__snNo_ff && handed().link) Promise.resolve(load()).catch(() => {});
  const off = () => document.removeEventListener('click', hold);
  document.addEventListener('click', hold);
  onEnd(off);
  const g = GEN;
  let mine = null;
  const end = () => {
    off();
    if (X.navP == mine) X.navP = null;
    let a = last, ff = 0;
    last = null;
    // (one the first-frame script held: no handler of the page's has run for it, sinter's dispatch runs them now)
    if (!globalThis.__snNo_ff) { const sn = handed(); if (!a && (a = sn.link)) ff = 1; sn.link = null; }
    // (sinter's dispatch leaves the click alone: the page's own handlers ran at the first one)
    if (g == GEN && a?.isConnected) { NAVR = !ff; try { a.click(); } finally { NAVR = false; } }
  };
  const p = later(load, f);
  if (p?.then) mine = X.navP = p.then(end);
  else end();
};
/** a held link clicked again (`navs`) */
let NAVR = false;
/** for rt-act.js: the page's generation (a swap ends one), its resources' definitions, what it is busy with */
export const gen = () => GEN;
export const defsAll = () => DEFS_ALL;
export const busy = (n) => { if (!globalThis.__snNo_env) BUSY += n; };

// ---- mounting: once on a load, at each swap that brings a page in

/** a listener on the document or window, removed when the page goes */
export const listen = (t, type, f, o) => { t.addEventListener(type, f, o); onEnd(() => t.removeEventListener(type, f, o)); };

/**
 * mounts the page: `run` creates its scope, resources and bindings in the page's root scope (what `destroy` ends);
 * `features` (the swap) install on its app adapter. What the previous page left in this module goes first
 */
/** mounts the page: `run` creates its scope, resources and bindings (roots bind as the parser passes them) */
export function boot(all, ts, run, kept) {
  // `keep`: the kept elements a swap brought over, whose rows and branches this page takes over
  const mount = (keep) => {
    // what the first-frame script drew (ff.ts) goes as the page renders, in the same task; what was held on it, the
    // focus and a link clicked move to the same place in what the page rendered (`k`). A link held on a page whose
    // navigation code is not later code (`navs`) is clicked now
    const f = !globalThis.__snNo_ff && handed().ff, k = typeof f == 'function' && f();
    DEFS_ALL = all;
    TS = ts;
    if (globalThis.__snNo_swap) ROOT = scope(run, null);
    else {
      KEPT = keep?.length ? keep : null;
      try { ROOT = scope(run, null); } finally { KEPT = null; }
    }
    if (!globalThis.__snNo_ff && k) { k(); const sn = handed(), a = sn.link; if (a && !X.navP) { sn.link = null; a.click(); } }
    if (!globalThis.__snNo_dev && DEV) DEV.after();
    return 1; // (mounted: swap-run.js)
  };
  // the page registers under its script's URL, at a load and when a swap loads it (swap-run.ts), which mounts it when
  // it commits: a swap back to a page registered mounts it again, its script evaluated once per document (§8zp). A
  // script without a URL of its own (none is built: a page's script is an external classic one) does not register
  const g = globalThis, src = document.currentScript?.src;
  if (!globalThis.__snNo_swap) {
    if (src) (g[Symbol.for('sinter.pages')] ??= {})[src] = { boot: mount, kept: kept ?? [] };
    if (g[Symbol.for('sinter.swapping')]) return;
  }
  return mount();
}

/**
 * the page shown goes (a swap brings in the next): its bindings, listeners, timers and loads end; what it left in
 * this module goes too. The DOM it rendered goes with its bindings; the swap replaces the rest
 */
export function unmount(keep) {
  GEN++;
  STAY = keep?.length ? keep : null;
  try { if (ROOT) dispose(ROOT); } finally { STAY = null; }
  ROOT = null;
  clear();
}
/** what a page left in this module (its definitions, hooks, listeners), before the next one mounts */
function clear() {
  queue.clear(); queued = false; owner = null;
  DIRTY = []; SUBS = []; TOPS = []; MARKED.clear(); AFTER.length = 0; PS = null; ITEMS = [];
  tpls.length = 0; TS = []; TD = []; found = null; DEFS_ALL = []; PAGE = null; FNS = {};
  for (const o of [X, loaders, defs]) for (const k of Object.keys(o)) delete o[k];
  HURRY.clear(); hears.clear(); streams.clear(); waiting.clear(); sharing.clear(); closing.clear(); held.clear(); DL = null; guards.length = 0;
  for (const t of types) document.removeEventListener(t, dispatch, true);
  types.clear(); MAC = null; framed = false; streaming = 0; AF.length = 0; TWINS.clear();
  EV = OUT = schemes = HIDE = null; SYNTH = SOFT = false; DEV = null;
}

// ---- dev builds (rt-dev.js): its hooks, none of them in a production build (`__snNo_dev`)

/** what rt-dev.js installed for the page: its warnings and checks */
let DEV = null;
export const setDev = (d) => { DEV = d; };
/** hook `k` of the dev module, in a dev build (an optional module's: rt-sse.js's stream check) */
export const devHook = (k, ...a) => globalThis.__snNo_dev || DEV?.[k]?.(...a);
/** a dev warning (rt-dev.js's message `code`), in a dev build */
export const warn = (...a) => globalThis.__snNo_dev || DEV?.warn(...a);
/** dev warning `code` with `args` in a dev build; else what `short` says (a production build's shorter console line) */
export const tell = (code, args, short) => (!globalThis.__snNo_dev && DEV ? DEV.warn(code, ...args) : short?.());

// ---- the testing module's hooks (src/testing): none of it in a built page (`__snNo_env`)

let ROOT = null, BUSY = 0, KEEP = false, GEN = 0;
/** the action state of each running control by its id (a twin takes it over) */
export const TWINS = new Map();
/** a promise the page is busy with until it settles (a resource's load) */
const hold = (p) => {
  if (globalThis.__snNo_env) return p;
  BUSY++;
  return p.finally(() => BUSY--);
};
/** each state's element: what `state(el)` finds, `[sid, state]` */
export const stateOf = new WeakMap();
export const $test = globalThis.__snNo_env ? null : {
  dirty: () => queue.size > 0 || DIRTY.length > 0,
  /** a path marked by name (a test's `state(el).update`: `$s<sid>.**`) */
  mark: (p) => markAt(p),
  flush,
  /** resource loads, action runs and requests not settled */
  busy: () => BUSY + inflight(),
  page: () => PAGE,
  destroy: () => { GEN++; KEEP = true; try { if (ROOT) dispose(ROOT); } finally { KEEP = false; } ROOT = null; },
  /** rt-act.js, which a test has at once (the behaviour tests' triggers run as they fire; a test of the wait clears it) */
  acts: (m) => { ACTS = m; AP = m && Promise.resolve(m); },
  /** what a page left in this module: gone before the next one mounts */
  reset() {
    $test.destroy();
    clear();
    BUSY = 0;
    resetNet();
  },
};

// ---- the page

/** `data-sn-signed-in`: with no token stored (and its condition true), to the sign-in page */
/** re-checked after a resource failed: a 401 that took the token */
const guards = [];
export function signedIn($, si, cond) {
  let gone = false;
  tokens.out = false;
  // (a change's check goes after the turn's `$url` writes are in the address: the return URL has them)
  let now = true;
  const check = () => {
    const t = config.apis.find((a) => a.n == si.a)?.t ?? si.t;
    if (gone || tokens.out || readToken(t) != null) return;
    if (cond && !cond($)) return;
    gone = true;
    now ? sys.replace(signInOf(si.i)) : queueMicrotask(() => sys.replace(signInOf(si.i)));
  };
  check();
  now = false;
  // (what its condition reads has no list of paths: checked after each flush)
  AFTER.push(check);
  onEnd(() => AFTER.splice(AFTER.indexOf(check) >>> 0, 1));
  guards.push(check);
}

const REPLACE = 1, TYPED = 2, BURST = 3, PUSH = 4, TYPING = 250;
/** a `$url` write of this turn came from typing: the resources it changes load once the typing pauses */
let SOFT = false;
const WAIT = Symbol('wait');

/**
 * the page scope: `$r`, `$meta`, `$url` (its `data-sn-path` patterns `path`, list parameters `arrays`), `$now`,
 * `$f` (the parts `fns` its code names), `$locale`. Optional parts, passed by pages that need them: `hist` (`$url`
 * writes and Back within the page: `history()` below, with `reads`, `typing`, `evs`), `lazy` (lets that wait for a
 * lazy helper module: `lazy()` below, with `lm`)
 */
export function page(ps, items, path, arrays, fns, hist, lazy) {
  FNS = fns;
  PS = ps;
  ITEMS = items;
  entriesOf = []; slotsOf = []; topOf = []; depthOf = [];
  const urlNow = (h = sys.href()) => {
    const u = readUrl(h, path), q = new URL(h).searchParams;
    for (const k of arrays) u[k] = q.getAll(k);
    return u;
  };
  const $url = globalThis.__snNo_url ? {} : urlNow();
  let now = null;
  if (!globalThis.__snNo_now) {
    now = new Date(sys.now());
    let h;
    const tick = () => { h = sys.setTimeout(() => { now = new Date(sys.now()); markAt('$now'); tick(); }, 60_000, 'clock'); };
    tick();
    onEnd(() => sys.clearTimeout(h));
  }
  // `$locale` written (by the page, or the app's locale source): what the formatters wrote follows, and the ordered
  // resources sort again
  const L = globalThis.__snNo_loc ? null : appConfig.locale;
  if (!globalThis.__snNo_loc && L && !L.$sn) {
    const { set } = L;
    Object.assign(L, { $sn: 1, set: (v) => { set(v); relocale(); } });
  }
  const relocale = () => {
    markAt('$locale');
    // ordered lists sort strings by locale
    for (const d of DEFS_ALL) if (d.order && Array.isArray(PAGE?.$r[d.name])) PAGE.$r[d.name] = sorted(PAGE.$r[d.name], d.order);
  };
  // (the fields no expression of the page reads are left out: generate.ts' flags `url`, `f`, `now`, `cm`, `d`)
  PAGE = globalThis.__snNo_now ? { $r: {}, $meta: {} } : { $r: {}, $meta: {}, get $now() { return now; } };
  if (!globalThis.__snNo_url) PAGE.$url = $url;
  // (a resource's `then` has the handlers' `$f` too: `run`, the dialogs)
  if (!globalThis.__snNo_f) PAGE.$f = fnsOf(null);
  // a write through a callback (`$.$m(row, …)`): the row's item is marked, which the reach checks of its rows ask
  if (!globalThis.__snNo_cm) PAGE.$m = (el, v) => (globalThis.__snNo_conds || MARKED.add(el), v);
  if (!globalThis.__snNo_d) PAGE.$d = (id) => { try { return JSON.parse(R(id).textContent); } catch { return undefined; } };
  // the app's locale source (sinter's `configure({ locale })`, `<html lang>`), for a page that reads `$locale`
  if (!globalThis.__snNo_locale) Object.defineProperty(PAGE, '$locale', {
    get: () => appConfig.locale?.get(),
    set(v) {
      appConfig.locale?.set(v);
      if (globalThis.__snNo_loc || appConfig.locale?.$sn) return;
      relocale();
    },
  });
  if (!globalThis.__snNo_url) {
    /** `$url` read again from `h` */
    const read = (h) => {
      const n = urlNow(h);
      for (const k of Object.keys($url)) if (!(k in n)) delete $url[k];
      Object.assign($url, n);
      markAt('$url');
    };
    // Back, Forward: a handler of the navigation chain may take it (rt-app.js); else `$url` is read again
    onEnd(sys.listen('popstate', () => X.app?.go?.({ to: sys.href(), kind: 'traverse', source: 'popstate' }) || (X.pop ?? read)(sys.href())));
    hist?.(PAGE, $url, read, path);
  }
  lazy?.(PAGE);
  return PAGE;
}

/** a page's lets that wait for a lazy helper module: `$w`, `$z`; `lm` the functions that load each */
export const lazy = (lm) => ($) => {
  const mods = [];
  $.$w = (f) => { try { return f(); } catch (e) { if (e !== WAIT) throw e; } };
  $.$z = (i, name) => {
    const m = mods[i];
    if (m && typeof m == 'object') return m[name];
    if (m == null) {
      mods[i] = 1;
      // a failed load takes the unhandled-error path, once (sinter's lets.ts)
      hold(Promise.resolve().then(() => lm[i](null)).then((v) => { mods[i] = v ?? {}; markAt('$lz.' + i); }, async (e) => { mods[i] = 2; unhandled(await loadError(e, null), null); }));
    }
    throw WAIT;
  };
};

/**
 * `$url` writes (`$u`, `$l` for a list parameter) and Back within the page: sinter's location.ts and typing.ts. A
 * turn's writes commit once, after the effects ran, as the strongest kind asked (the compiler's, else a push for a
 * user's event that is not `input`, a replace for anything else); only the parameters written change, in their
 * places. What other modules read of it (the pager, same-page links: `X.loc`) is location.ts's `app.ext.location`
 */
export const history = (typing, evs) => ($, $url, reread, path) => {
  // the outermost event being dispatched, of the types the page binds (`evs`, the IR's): sinter's `app.ev`
  if (evs) for (const t of evs) listen(document, t, (e) => { if (!OUT?.eventPhase) { OUT = e; if (SYNTH) NOUSER.add(e); } }, true);
  // the parameters the path patterns carry (`:slug`) stay in the path
  const segs = path.flatMap((p) => p.split('/')), changed = new Set();
  /** the strongest kind asked since the last commit; whether the changes follow Back (or a same-page link); that link's URL */
  let kind = 0, due = false, back = false, at = '';
  /** the page's URL: a same-page navigation's until the address bar shows it */
  const href = () => { const h = sys.href(); return at && h != at ? at : (at = '', h); };
  /** a value as the URL holds it: a string, or null for none (`false`, `null`, `''`, an object) */
  const one = (v) => (Object(v) === v || v == null || v === false || v === '' ? null : v === true ? '1' : '' + v);
  const write = (k) => {
    const u = new URL(href()), q = new URLSearchParams();
    // a parameter's values (none, one, a list), unless they are there: where its first key was, else at the end
    const put = (n) => { if (!q.has(n)) for (const x of [$url[n] ?? []].flat()) q.append(n, x); };
    for (const [n, v] of u.searchParams) changed.has(n) ? put(n) : q.append(n, v);
    changed.forEach(put);
    changed.clear();
    if ('' + q == '' + u.searchParams) return false;
    u.search = '' + q;
    const to = u.pathname + u.search + u.hash;
    // browsers refuse history calls made too often (Safari throws): `$url` keeps the value
    try { k == PUSH ? sys.pushState(to) : sys.replaceState(to); } catch (e) { globalThis.__snNo_dev || warn(26, to, e); }
    return true;
  };
  const ty = typing?.(write, () => kind);
  const later = () => { if (!due) { due = true; queueMicrotask(settle); } };
  const settle = () => {
    const k = kind;
    due = SOFT = back = false;
    kind = 0;
    if (k == PUSH) { ty?.stop(); write(PUSH); }
    else if (k == TYPED || k == BURST) ty ? ty.flush(k) : write(REPLACE);
    else if (k == REPLACE && !ty?.waits()) write(REPLACE);
  };
  const note = (name, k) => {
    // (marked here, before the commit is queued: the flush that loads what it changes runs first, while the turn's
    // typing is known)
    mark(PS.x['$url.' + name] ?? PS.x.$url);
    if (!segs.includes(':' + name)) changed.add(name);
    const e = cause();
    kind = Math.max(kind, k || (e && sys.trusted(e) && e.type != 'input' && !NOUSER.has(e) ? PUSH : REPLACE));
    // (a text field's `change` ends its typing run: typing.ts)
    if (ty && (k == TYPED || k == BURST)) { SOFT = true; k == TYPED && ty.typed(e?.target); }
    later();
  };
  /** `$url` read again from `h` (Back, a same-page link): nothing it causes is written */
  const read = (h) => {
    changed.clear();
    kind = 0;
    back = true;
    reread(h);
    later();
  };
  X.pop = (h) => { ty?.stop(); at = ''; read(h); };
  X.loc = {
    get back() { return back; },
    get kind() { return kind; },
    commit: write,
    href,
    push: (u) => sys.pushState(u),
    arrive: (h) => read((at = h)),
    set: (name, v, k) => { v == null ? delete $url[name] : ($url[name] = v); note(name, k); },
  };
  X.ty = ty;
  // `$url` in memory is what a reload reads: strings, none for an empty value; a list written to one value keeps its last item
  if (!globalThis.__snNo_uw) $.$u = (name, v, k) => {
    const x = one([$url[name]].flat().pop());
    x == null ? delete $url[name] : ($url[name] = x);
    note(name, k);
    return v;
  };
  // a list parameter: always a list, one value written to it wrapped
  if (!globalThis.__snNo_ul) $.$l = (name, v, k) => {
    $url[name] = [$url[name]].flat().map(one).filter((y) => y != null);
    note(name, k);
    return v;
  };
};


// ---- what the expression functions call

/** after the document is parsed */
export const parsed = () => document.readyState == 'loading' && new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
export const rendered = parsed;
/** `navigate(url)`: to another page. With the Navigation API this is a `navigate` event, which the swap (if the page has it) intercepts */
export const navigate = (u, o) => F_navigate(null)(u, o);
/** signs out as `signOut()` in a handler does, for app code (an island) */
export const signOut = () => F_signOut()();

// ---- components with a script

/** the base of a component's script (sinter's `Component`): `props`, `state`, `refs`, `root`, `emit` */
export class Component {
  emit(name, detail) { return this.root.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, cancelable: true })); }
}

const refsOf = new WeakMap();
const refs = (st) => refsOf.get(st) ?? (refsOf.set(st, {}), refsOf.get(st));

/**
 * `cmp`: `f()` gives `[class, props, state keys]`: the script's object for the root `el`, with its state `st`; it
 * hears `connected`, `propsChanged`, `disconnected`. A ref gives `[the root's state, name]`: `el` is that ref
 */
export function component(el, S, d, f, err, w) {
  let o, p;
  const st = err ? S[err] : undefined;
  effect(() => {
    const v = f(S);
    if (v.length < 3 || !v[2]) return void (refs(v[0])[v[1]] = el);
    const C = v[0], props = { ...v[1] };
    if (!o) {
      p = props;
      o = {};
      // the root's state, each field written through: an assignment marks that field (`w`: its path, by the order of the keys)
      const state = {}, obj = st ?? {};
      v[2].forEach((k, j) => Object.defineProperty(state, k, { enumerable: true, get: () => obj[k], set: (x) => { obj[k] = x; mark(w?.[j]); } }));
      const start = (K) => {
        o = new K();
        Object.defineProperties(o, { props: { get: () => p }, root: { value: el }, state: { value: state }, refs: { value: refs(obj) } });
        // (a script that throws: the error to the console, the rest of the page renders)
        queueMicrotask(() => { try { o.connected?.(); } catch (e) { console.error(e); } });
      };
      // a script that loads with a lazy package (`.l`): it starts once it has arrived
      C.l ? C().then((K) => el.isConnected && start(K), (e) => console.error(e)) : start(C);
    } else if (Object.keys(props).some((k) => !Object.is(props[k], p[k]))) {
      p = props;
      queueMicrotask(() => { try { o.propsChanged?.(); } catch (e) { console.error(e); } });
    }
  }, d, S);
  onEnd(() => o?.disconnected?.());
}
