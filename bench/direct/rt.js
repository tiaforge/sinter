// Prototype: the runtime a sinter page compiled to direct code imports. One export per thing markup can say; the
// generated page module imports only what its IR uses, so the bundler drops the rest. Reactivity is a proxy store:
// an expression tracks what it reads, a handler's writes (deep ones included) notify, no dependency lists ship.

let observer = null; // the effect reading now
let owner = null; // the scope what is created now belongs to
let ids = 0;
const queue = new Set();
let queued = false;

// ---- effects

function schedule(e) {
  queue.add(e);
  if (!queued) { queued = true; queueMicrotask(flush); }
}

// effects run after the writes of a turn, outer before inner (by creation), so a branch closes before its insides run
function flush() {
  while (queue.size) {
    const list = [...queue].sort((a, b) => a.id - b.id);
    queue.clear();
    for (const e of list) run(e);
  }
  queued = false;
  // what the swap waits on (a view transition's morph, swap-run.ts): after each flush
  for (const f of [...(APP?.afterFlush ?? [])]) f();
}

function node(fn) {
  const n = { id: ids++, fn, deps: [], kids: [], ends: [], dead: false };
  owner?.kids.push(n);
  return n;
}

function clean(e) {
  for (const s of e.deps) s.delete(e);
  e.deps = [];
  for (const k of e.kids.splice(0)) dispose(k);
  for (const f of e.ends.splice(0)) f();
}

function run(e) {
  if (e.dead) return;
  clean(e);
  const po = observer, pw = owner;
  observer = e; owner = e;
  try { e.fn(); } catch (err) { console.error(err); } finally { observer = po; owner = pw; }
}

export function dispose(n) {
  if (n.dead) return;
  n.dead = true;
  clean(n);
}

/** runs `fn` now and again whenever something it read changes */
export function effect(fn) {
  const e = node(fn);
  run(e);
  return e;
}

/** an owned scope for what `fn` creates, untracked */
export function scope(fn, parent = owner) {
  const pw = owner, po = observer;
  owner = parent;
  const s = node(null);
  owner = s; observer = null;
  try { fn(); } finally { owner = pw; observer = po; }
  return s;
}

export function untrack(fn) {
  const po = observer;
  observer = null;
  try { return fn(); } finally { observer = po; }
}

/** runs when the current effect runs again or its scope ends */
export const onEnd = (f) => owner?.ends.push(f);

// ---- the store

const RAW = Symbol(), KEYS = Symbol();
const proxies = new WeakMap(), subs = new WeakMap();

function track(t, k) {
  if (!observer) return;
  let m = subs.get(t);
  if (!m) subs.set(t, (m = new Map()));
  let s = m.get(k);
  if (!s) m.set(k, (s = new Set()));
  if (!s.has(observer)) { s.add(observer); observer.deps.push(s); }
}

function trigger(t, k) {
  const s = subs.get(t)?.get(k);
  if (s) for (const e of s) schedule(e);
}

const plain = (v) => {
  if (v === null || typeof v != 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === Array.prototype || p === null;
};

export const raw = (v) => (v && v[RAW]) || v;

const handler = {
  get(t, k, r) {
    if (k === RAW) return t;
    const v = Reflect.get(t, k, r);
    if (typeof k == 'symbol') return v;
    track(t, k);
    return reactive(v);
  },
  set(t, k, v, r) {
    v = raw(v);
    const had = Object.hasOwn(t, k), old = t[k], len = Array.isArray(t) && t.length;
    undo?.push([t, k, had, old]);
    Reflect.set(t, k, v, r);
    if (!had || !Object.is(old, v)) {
      trigger(t, k);
      if (!had) trigger(t, KEYS);
      if (len !== false && t.length !== len) trigger(t, 'length');
    }
    return true;
  },
  deleteProperty(t, k) {
    const had = Object.hasOwn(t, k);
    if (had) undo?.push([t, k, true, t[k]]);
    delete t[k];
    if (had) { trigger(t, k); trigger(t, KEYS); }
    return true;
  },
  has(t, k) { track(t, k); return k in t; },
  ownKeys(t) { track(t, Array.isArray(t) ? 'length' : KEYS); return Reflect.ownKeys(t); },
};

/** a plain object or array, read and written through a proxy that tracks and notifies, at any depth */
export function reactive(v) {
  if (!plain(v)) return v;
  let p = proxies.get(v);
  // (a frozen object is read as it is: nothing in it changes, and a proxy may not answer for its fields with another value)
  if (!p) { if (Object.isFrozen(v)) return v; proxies.set(v, (p = new Proxy(v, handler))); }
  return p;
}

// ---- finding nodes

let found;
/** the page's `data-sn` elements and anchors (`<!--sn id-->`), found in one walk */
const index = () => {
  if (found) return found;
  found = new Map();
  const w = document.createTreeWalker(document, 129);
  for (let n; (n = w.nextNode());) {
    if (n.nodeType == 1) { const id = n.getAttribute('data-sn'); if (id != null && !found.has(+id)) found.set(+id, n); }
    else if (n.data.startsWith('sn ')) found.set(+n.data.slice(3), n);
  }
  return found;
};
/** a root by its `data-sn` id */
export const R = (id) => index().get(id);
/** the end comment of the anchor `<!--sn id-->`, where its rows and branches go (it knows its start: `$s`) */
export const A = (id) => { const c = index().get(id), e = end(c); e.$s = c; return e; };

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
export function P(f, path, anchor) {
  let n = f.first ?? f.firstChild;
  for (let c = path[0]; c-- && n;) n = step(n);
  for (let x = 1; x < path.length && n; x++) { n = n.firstChild; for (let c = path[x]; c-- && n;) n = step(n); }
  if (!n) throw Error(`sinter direct: no node at ${path} in ${(f.first ?? f.firstElementChild)?.outerHTML?.slice(0, 120)}`);
  if (!anchor) return n;
  const e = end(n);
  e.$s = n;
  return e;
}

const tpls = [];
/** the page's templates: each its nodes `[path, (1: an anchor,) binding...]`, after a leading 1 where it has state of its own */
let TS = [];
/** a node's bindings: `[binder, argument...]` each, or a function of the node and the scope */
const bind = (el, S, n, i = n[1] === 1 ? 2 : 1) => {
  for (; i < n.length; i++) { const b = n[i]; typeof b == 'function' ? b(el, S) : b[0](el, S, b[1], b[2], b[3], b[4], b[5], b[6]); }
};
/** template `id` of `ts` rendered in scope `S` (its own, where it has state): a clone, or the early nodes `pre`, bound */
function tp(ts, id, S, pre) {
  const t = ts[id], f = pre ? { first: pre[0] } : T(id).cloneNode(true), k = t[0] === 1 ? 1 : 0, els = [];
  if (k) S = sub(S, {});
  // every node found before anything renders into the clone (a branch would move the paths after it)
  for (let i = k; i < t.length; i++) els.push(P(f, t[i][0], t[i][1] === 1));
  for (let i = k; i < t.length; i++) bind(els[i - k], S, t[i]);
  return f;
}
/** the page's roots `[data-sn id, (1: an anchor,) binding...]`, bound in the page scope */
export const roots = ($, ns) => { for (const n of ns) bind(n[1] === 1 ? A(n[0]) : R(n[0]), $, n); };
/** binding: the node's state `$s<sid>` */
export const st = (el, S, sid, f, key) => { S['$s' + sid] = state(f(S), key); };
/** binding: an import the page runs */
export const imp = (el, S, f) => untrack(() => f(S));
/** a binding whose expression reads its element (`$el`) */
export const E = (el, S, b, ...a) => b(el, sub(S, { $el: el }), ...a);
/** a head template's content */
export const T = (id) => (tpls[id] ??= document.getElementById('sn-t-' + id).content);

// ---- bindings

const str = (v) => (v == null || v === false ? '' : String(v));
export const text = (el, S, f) => {
  // `<template data-sn-text>`: a text node after it
  // (the early script's text there, else in place of the empty comment that holds its place)
  if (el.localName == 'template') {
    const n = el.nextSibling;
    if (n?.nodeType == 3) el = n;
    else { const t = new Text(); n?.nodeType == 8 && !n.data ? n.replaceWith(t) : el.after(t); el = t; }
  }
  // a value the server already rendered is not written again (no mutation, no style or layout work)
  return effect(() => { const v = str(f(S)); if (el.nodeType == 3) { if (el.data !== v) el.data = v; } else if (el.textContent !== v) el.textContent = v; });
};
export const attr = (el, S, name, f) => effect(() => {
  const v = f(S);
  if (v == null || v === false) el.removeAttribute(name);
  else { const s = v === true ? '' : String(v); if (el.getAttribute(name) !== s) el.setAttribute(name, s); }
});
export const cls = (el, S, c, f) => effect(() => { const on = !!f(S); if (el.classList.contains(c) != on) el.classList.toggle(c, on); });
export const show = (el, S, f) => effect(() => { const h = !f(S); if (el.hidden != h) el.hidden = h; });
export const prop = (el, S, name, f) => effect(() => { const v = f(S); if (el[name] !== v) el[name] = v; });
const setStyle = (el, n, v) => {
  if (v == null || v === false) { if (el.style.getPropertyValue(n) !== '') el.style.removeProperty(n); }
  else if (el.style.getPropertyValue(n) !== String(v)) el.style.setProperty(n, v);
};
/** a group of style properties: `f()` gives their values in the order of `names` */
export const styles = (el, S, names, f) => effect(() => {
  const v = f(S) ?? [];
  names.forEach((n, i) => setStyle(el, n, v[i]));
});
export const style = (el, S, name, f) => effect(() => setStyle(el, name, f(S)));

/** a two-way field: `get` its value, `set(v)` on input; `key` keeps it in localStorage */
export function model(el, S, kind, get0, set0, key) {
  const get = () => get0(S), set = (v) => set0(S, v);
  const check = el.type == 'checkbox' || el.type == 'radio';
  if (key) {
    const v = load(key);
    if (v !== undefined) set(v);
    effect(() => save(key, get()));
  }
  let last;
  const put = () => {
    const v = last;
    if (el.type == 'checkbox') el.checked = Array.isArray(v) ? v.includes(el.value) : !!v;
    else if (el.type == 'radio') el.checked = v == el.value;
    else if (el.multiple) for (const o of el.options) o.selected = [v].flat().includes(o.value);
    else if (el.value !== str(v)) el.value = str(v);
  };
  effect(() => { last = get(); put(); });
  // a select whose options render later (a list): its value again once they are there
  if (el.localName == 'select') new MutationObserver(put).observe(el, { childList: true, subtree: true });
  el.addEventListener(check || el.localName == 'select' ? 'change' : 'input', () => set(
    el.type == 'checkbox' ? (Array.isArray(raw(last)) ? (el.checked ? [...raw(last), el.value] : raw(last).filter((x) => x != el.value)) : el.checked)
      : el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.type == 'number' || el.type == 'range' ? (el.value === '' ? null : +el.value) : el.value));
}

/** a handler: `f(event)`; `q`/`m` a key filter (sinter's rules, simplified), `ms` a debounce */
export function on(el, S, type, f0, q, m = 0, ms) {
  let t;
  const f = (e) => f0(hs(S, el, e));
  el.addEventListener(type, (e) => {
    if (q != null) {
      if (e.isComposing || e.key.toLowerCase() != q.toLowerCase() && !(q.length == 1 && e.key == q)) return;
      const have = (e.ctrlKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.shiftKey ? 4 : 0) | (e.metaKey ? 8 : 0);
      if ((m & 15) != have) return;
      e.preventDefault();
    }
    // (a debounced handler runs in the context of the event that caused it, as sinter's does)
    if (ms) { const u = cause(); clearTimeout(t); t = setTimeout(() => as(u, () => f(e)), ms); } else f(e);
  });
}

// ---- structure

/** a row's or a branch's nodes, `first` to `last` and what its nested anchors rendered after `last` */
const range = (first, last) => {
  const out = [];
  if (!first) return out;
  const stop = extent(last);
  for (let n = first; n; n = n.nextSibling) { out.push(n); if (n === stop) break; }
  return out;
};
/** a rendered template: a clone's first and last node (it may have none), or the early nodes it took */
const ends = (f, pre) => (pre ? [pre[0], pre.at(-1)] : [f.firstChild, f.lastChild]);
/** what the early script rendered between the start and end comments (what this runtime does not take): gone */
const cut = (at) => { const st = at.$s; while (st && st.nextSibling && st.nextSibling !== at) st.nextSibling.remove(); };
const EARLY = Symbol.for('sinter.early'), EARLY_ROWS = Symbol.for('sinter.early.rows');
/** the early script's branch or rows at an anchor, taken off it (read once) */
const early = (at, k) => { const st = at.$s, e = st?.[k]; if (e) delete st[k]; return e; };

/**
 * `if`: branch `a` while `cond` holds, else `b` (either may be absent); each renders a clone of its template. The
 * branch the early script rendered is taken over when it is the one to show (bound in place, not rendered again)
 */
export function when(at, S, cond, a, b) {
  const parent = owner, ts = TS;
  let on, first = null, last = null, s = null, pre = early(at, EARLY), fresh = true;
  effect(() => {
    const v = !!cond(S);
    if (v === on) return;
    on = v;
    untrack(() => {
      if (s) { dispose(s); drop(range(first, last)); first = last = s = null; }
      const r = v ? a : b, take = fresh && pre && r != null && pre.br == (v ? 1 : 2) ? pre.nodes : null;
      if (fresh && !take && at.$s) cut(at);
      fresh = false;
      if (r != null) s = scope(() => {
        const f = tp(ts, r, S, take);
        [first, last] = ends(f, take);
        if (!take) at.before(f);
      }, parent);
    });
  });
  onEnd(() => { s && dispose(s); drop(range(first, last)); });
}

/**
 * `for`: a keyed list. `render(item, index, pre)` returns a row's fragment, reading the item and index through the
 * functions it is given; rows are kept, updated, moved and removed by `key(item, index)`. The rows the early script
 * rendered are taken over when there are as many as items (sinter's rule), else removed
 */
export function list(at, S, items, x, k, item, index, ii) {
  const parent = owner, ts = TS;
  // a row's key: the template's key expression, its key fields, else the item itself (an object) or its index
  const key = typeof k == 'function' ? (it, i) => k(sub(S, { [item]: it, ...(index && { [index]: i }), ...(ii && { [ii]: i }) }))
    : k ? (it) => k.reduce((a, f, i) => (i ? a + '|' + it[f] : it[f]), 0)
      : (it, i) => (it && typeof it == 'object' ? raw(it) : i);
  const render = (it, ix, pre) => tp(ts, x, row(S, item, it, ix, index, ii), pre);
  let rows = new Map(), pre = early(at, EARLY_ROWS), fresh = true;
  effect(() => {
    const all = items(S) ?? [];
    const n = all.length;
    untrack(() => {
      const take = fresh && pre && pre.rows.length == n ? pre.rows : null;
      if (fresh && !take && at.$s) cut(at);
      fresh = false;
      const next = new Map();
      for (let i = 0; i < n; i++) {
        const item = all[i];
        let k = key(item, i);
        while (next.has(k)) k = k + '\u0000';
        let r = rows.get(k);
        if (r) { rows.delete(k); r.it.v = item; r.ix.v = i; }
        else {
          r = { it: box(item), ix: box(i) };
          const p = take?.[i];
          r.s = scope(() => { const f = render(r.it.get, r.ix.get, p); [r.first, r.last] = ends(f, p); r.f = p ? null : f; }, parent);
        }
        next.set(k, r);
      }
      for (const r of rows.values()) { dispose(r.s); drop(range(r.first, r.last)); }
      // in order, from the end: a row already in place is not moved (a moved element loses focus)
      let ref = at;
      for (const r of [...next.values()].reverse()) {
        if (r.f) { ref.before(r.f); r.f = null; }
        else if (r.first && extent(r.last).nextSibling !== ref) ref.before(...range(r.first, r.last));
        ref = r.first ?? ref;
      }
      rows = next;
    });
  });
  onEnd(() => { for (const r of rows.values()) { dispose(r.s); drop(range(r.first, r.last)); } });
}

const drop = (nodes) => { for (const n of nodes) n.remove(); };

/** a value a row reads through `get`, tracked, set through `v` */
function box(v) {
  const o = reactive({ v });
  return { get: () => o.v, set v(x) { o.v = x; } };
}

/** a row's or a branch's scope: the outer one with these names on top */
export const sub = (s, o) => Object.assign(Object.create(s), o);

/** a row's scope: `item` and `index` (and the internal index name) read the row's current values */
export function row(s, item, it, ix, index, ii) {
  const r = Object.create(s);
  Object.defineProperty(r, item, { get: it });
  if (index) Object.defineProperty(r, index, { get: ix });
  if (ii) Object.defineProperty(r, ii, { get: ix });
  return r;
}

// ---- state

const load = (key) => {
  try { const v = localStorage.getItem('sn:' + key); return v == null ? undefined : JSON.parse(v); } catch { return undefined; }
};
const save = (key, v) => {
  try { localStorage.setItem('sn:' + key, JSON.stringify(v)); } catch { /* ignored */ }
};

/** a state object; `key` keeps it in localStorage (its own fields only) */
export function state(o, key) {
  const s = reactive(o);
  if (key) {
    const v = load(key);
    if (v && typeof v == 'object') for (const k of Object.keys(o)) if (Object.hasOwn(v, k)) s[k] = v[k];
    effect(() => save(key, JSON.parse(JSON.stringify(s))));
  }
  return s;
}

// ---- data: sinter's own request layer, config and token modules, unchanged (middleware, APIs, tokens, timeouts,
// origin checks, SinterError); what follows calls them

import { config, configure, $apis, $origins, SinterError, apiFor } from '../../dist/runtime/config.js';
import { createRequestLayer, tokens, toError, isAbort } from '../../dist/runtime/request.js';
import { envOf } from '../../dist/runtime/env.js';
import { readUrl } from '../../dist/runtime/url.js';
import { read as readToken, signInOf } from '../../dist/token.js';
export { configure, $apis, $origins, SinterError };
export { $tokens } from '../../dist/token.js';
export { $lang, $dates, date } from '../../dist/runtime/helpers.js';
export { apiOf, header, onUnauthorized, loginRedirect, takeReturnUrl, clearStored } from '../../dist/runtime/config.js';
export { attrAllowed, styleAllowed } from '../../dist/runtime/safe.js';
// what the expression functions call: sinter's own
export { $hv, $hq } from '../../dist/runtime/url.js';
export { $k } from '../../dist/runtime/keys.js';

let layer;
const env = () => envOf(config);
/** the request layer, made at first use (after the config module ran) */
export const http = () => (layer ??= createRequestLayer(env(), config.request));

export const pick = (v, path) => {
  if (path) for (const k of path.split('.')) v = v?.[k];
  return v;
};

/** the page scope, and each resource's loader (`load`, `page`) and definition */
let PAGE;
/** the page scope now (the optional modules read it) */
export const pageNow = () => PAGE;
/** what the optional modules (rt-*.js) put in: the page imports those its IR needs */
export const X = {};
export const loaders = {}, defs = {};

/**
 * The page's app as sinter's own code sees it (`instance(document)`): an island reads its resources and server
 * events; the swap (swap-run.ts) destroys it, waits on its resources' loading and its flushes, and installs on it
 */
let APP = null, DEFS_ALL = [];
/** where a form's state is (`[id, state]`), for sinter's fields module: it sets that state's `$error` */
export const STATE = Symbol('sinter.state');
export const instance = () => {
  if (!APP) throw Error('sinter: not mounted');
  return APP;
};
function adapter(all) {
  const ends = [];
  return {
    root: document, env: env(), ext: {}, rbs: [], afterFlush: [],
    /** the core marks what a feature module changed; here the store's writes are seen as they happen */
    mark() {},
    /** the resources' defs, as sinter's IR has them (its prefetch, swap and token modules read them) */
    ir: { resources: all },
    resource(name) {
      const $ = PAGE;
      if (!$ || !(name in $.$meta)) throw Error(`no resource ${name}`);
      return {
        meta: raw($.$meta[name]), value: () => raw($.$r[name]), refresh: () => loaders[name]?.load(),
        /** what it holds (sinter's back module stores it as the page goes) */
        base: () => ({ items: raw($.$r[name]), total: raw($.$meta[name]).total ?? null }),
        loader: { url: () => loaders[name]?.url() ?? null },
      };
    },
    /** a server event by name, from any of the page's streams; returns the unsubscribe */
    on(name, fn) {
      const l = { name, fn };
      hears.add(l);
      for (const s of streams.values()) hear(s, l);
      return () => { hears.delete(l); l.off?.(); };
    },
    request: (u, i) => http().send(u, i),
    /** sinter's request layer: prefetch sends through it and checks that no write ran meanwhile */
    get req() { return http(); },
    addCleanup(f) { ends.push(f); },
    /** the page goes (a swap): its effects, listeners, timers and streams */
    destroy() {
      if (APP === this) APP = null;
      dispose(this.s);
      for (const f of ends.splice(0).reverse()) try { f(); } catch (e) { console.error(e); }
    },
  };
}
export const hears = new Set();
export const hear = (s, l) => {
  const off = s.on(l.name, l.fn), prev = l.off;
  l.off = () => { prev?.(); off(); };
};

const sorted = (list, order) => {
  if (!order || !Array.isArray(list)) return list;
  const desc = order[0] == '-', f = desc ? order.slice(1) : order;
  return [...list].sort((a, b) => (a?.[f] < b?.[f] ? -1 : a?.[f] > b?.[f] ? 1 : 0) * (desc ? -1 : 1));
};

/** a page's embedded data for a resource (`<script type="application/json" data-sn>` in the head, filled by a server), or undefined */
function embedded(id) {
  const el = R(id);
  const t = el?.localName == 'script' && el.textContent.trim();
  if (t) try { return JSON.parse(t); } catch { /* unreadable: requested */ }
}

export const keyOf = (d, x) => (d?.key ? d.key.map((k) => x?.[k]).join('\u0000') : null);

/**
 * a resource: loads `url()` (or runs `call`, or one request per item of `each`) whenever what it reads changes and
 * `when()` holds; a new load aborts the one before. Its data goes to `$r.<name>`, its state to `$meta.<name>`:
 * `loading`, `error`, `loadedAt`, with a pager `page`, `pages`, `hasNext`, `hasPrev`, fed by a stream `live`.
 * Embedded data (`data`) is used at mount instead of a request
 */
/** every resource's `$r` and `$meta` entries, before any of them runs (one's `when` may read another's state) */
function declare($, all) {
  for (const d of all) {
    $.$meta[d.name] = { loading: false, error: null, loadedAt: null, ...(d.paginate ? { page: 1, pages: null, total: null, from: null, to: null, hasNext: false, hasPrev: false } : {}), ...(d.fed ? { live: null } : {}) };
    $.$r[d.name] = d.list ? [] : null;
  }
}

/** the page's resources, in the order of their defs; `ver` and `pager`: rt-versions.js and rt-pager.js, where the page needs them */
export function resources($, ver, pager) {
  declare($, DEFS_ALL);
  for (const d of DEFS_ALL) resource($, d, ver, pager);
}

function resource($, o, versions, pager) {
  const { name, url, when, call, select, then, list, order, total, paginate: pg, data, so, each } = o;
  defs[name] = o;
  const meta = $.$meta[name], home = owner;
  let lag = null;
  onEnd(() => clearTimeout(lag));
  const ver = call || each || !versions ? null : versions(() => JSON.stringify(raw($.$r[name])));
  // the resource as sinter's cache and back modules see it (`ext.cache`): its IR def, what it holds, its changes
  const def = o;
  const res = {
    base: () => ({ items: raw($.$r[name]), total: meta.total ?? null }),
    /** `fn` after each change of the data, at any depth (the page's effects end it) */
    subscribe(fn) {
      let first = true;
      scope(() => effect(() => { JSON.stringify($.$r[name]); if (first) first = false; else untrack(fn); }), home);
    },
  };
  let last, c, emb = data != null ? embedded(data) : undefined;
  // keyset pages: the parameters of the page shown, and its first and last item (where `prev` and `next` start)
  let ends = [null, null];
  const store = (v, body, page, dir, picked, req) => {
    if (!picked) v = pick(v, select);
    $.$r[name] = list ? sorted(Array.isArray(v) ? v : [], order) : v ?? null;
    if (pg) ends = pager.received(meta, v, body, page, dir, pg, total, picked);
    meta.error = null;
    // what the previous page prefetched (`picked`): shown, not loaded (`loadedAt` stays null, as in sinter: a guard
    // such as `$meta.user.loadedAt && !user` must not act on it); the request follows
    if (picked) return;
    if (req != null) APP?.ext.cache?.loaded(def, res, req, raw($.$r[name]), meta.total ?? null, false);
    done(v);
  };
  /** loaded: `then` runs with what the load stored */
  const done = (v) => {
    meta.loadedAt = new Date();
    meta.loading = false;
    if (then) then(sub($, { $result: v }));
  };
  let first = true;
  const load = (id, args, page, dir, quiet) => {
    c?.abort();
    const ac = (c = new AbortController());
    if (!quiet) meta.loading = true;
    untrack(async () => {
      let v;
      try {
        if (call) v = await call.run(args, { signal: ac.signal, request: (u, i) => http().send(u, { ...i, signal: ac.signal }), el: null });
        else if (each) v = { [select ?? '']: (await Promise.all(JSON.parse(id).map((u) => http().send(u, { signal: ac.signal })))).flatMap((b) => pick(b, select) ?? []) };
        else if (ver) {
          // unchanged since the data shown (rt-versions.js): nothing stored, `then` runs with what that load stored
          const r = await ver.get(id, ac.signal);
          if (ac.signal.aborted) return;
          if ('same' in r) {
            meta.error = null;
            return done(r.same);
          }
          v = r.v;
        }
        else v = await http().send(id, { signal: ac.signal });
        if (ac.signal.aborted) return;
        if (each && !select) v = v[''];
      } catch (e) {
        if (ac.signal.aborted) return;
        // a 401 with no token stored (signed out, or the token just went): the resource reads as signed out, empty
        const a = !call && !each && e instanceof SinterError && e.status == 401 && apiFor(id, location.href);
        if (!(a?.t && readToken(a.t, env()) == null)) {
          // reported (`sn-error`, `onError`) once: a reload that fails while it is failing already reports nothing new
          const known = meta.error != null, error = call ? callError(e) : toError(e);
          meta.error = error;
          meta.loading = false;
          for (const g of guards) g();
          if (!known && APP) unhandled(error, null, name);
          return;
        }
        v = null;
        store(v, v, page, dir);
        for (const g of guards) g();
        return;
      }
      store(v, v, page, dir, false, id);
      ver?.stored(id, raw($.$r[name]));
    });
  };
  /** the request of page `page` (`q`: a keyset page's own parameters) */
  const ident = (page, q) => {
    if (!when ? false : !when($)) return null;
    if (call) return JSON.stringify(call.args($));
    if (each) return JSON.stringify((each.list($) ?? []).map((it) => url(sub($, { [each.item]: it }))));
    let u = url($);
    if (pg) u = pager.request(u, pg, page, q);
    return u;
  };
  effect(() => {
    const page = pg?.model ? pager.toPage($.$url[pg.model]) : 1;
    const id = ident(page, null);
    if (id === last) return;
    last = id;
    if (id == null) { c?.abort(); meta.loading = false; APP?.ext.cache?.cleared(def); return; }
    // the server put the data in the page: used once, at mount (a signed-out answer only while no token is stored)
    if (emb !== undefined) {
      const v = emb, a = so && apiFor(id, location.href);
      emb = undefined;
      if (!(a?.t && readToken(a.t, env()) != null)) { first = false; return untrack(() => store(v, v, page, undefined, false, id)); }
    }
    // the data the previous page prefetched for this request (sinter's prefetch), else the page-load cache (sinter's
    // cache or back module, `app.ext.cache`): shown now, revalidated
    const look = first && !call && !each;
    first = false;
    if (look) {
      const hit = APP?.ext.prefetch?.take(def, id) || APP?.ext.cache?.read(def, id);
      if (hit) untrack(() => store(hit.items, hit.total, page, undefined, true));
    }
    // typing: once it pauses (sinter's `changed(soft)`); anything else loads now
    clearTimeout(lag);
    lag = null;
    if (SOFT) lag = setTimeout(() => { lag = null; load(id, call && JSON.parse(id), page); }, TYPING);
    else load(id, call && JSON.parse(id), page);
  });
  loaders[name] = {
    /** the URL it loads from (without a page's parameters), null when it loads from none */
    url: () => (last == null || call || each ? null : untrack(() => url($))),
    /** `quiet`: in the background, `loading` unchanged */
    load: (quiet) => last != null && load(last, call && JSON.parse(last), meta.page ?? 1, undefined, quiet),
    /** `page(name, target)`: a page number, or first, prev, next, last (rt-pager.js) */
    page: (target) => pg && pager.turn(target, { $, o, meta, pg, ends, ident, go: (id, n, dir) => { last = id; load(id, null, n, dir); } }),
  };
}

// ---- changes to a resource's data: by handlers (`$f`), by server events, by responses (write-through)

/** inserts or replaces `v` in a keyed list resource by its key; a single resource takes it whole */
export function upsert(name, v) {
  const $ = PAGE, d = defs[name], cur = $.$r[name];
  if (!d?.list) return void ($.$r[name] = v);
  const k = keyOf(d, v), i = raw(cur).findIndex((x) => keyOf(d, x) === k);
  if (i >= 0) cur[i] = v;
  else $.$r[name] = sorted([...raw(cur), v], d.order);
}
/** removes the item with `v`'s key (or `v` itself) from a list resource; a single resource goes to null */
export function remove(name, v) {
  const $ = PAGE, d = defs[name], cur = raw($.$r[name]);
  if (!d?.list) return void ($.$r[name] = null);
  const k = keyOf(d, v), r = raw(v);
  $.$r[name] = cur.filter((x) => !(x === r || (k != null && keyOf(d, x) === k)));
}
/** merges `fields` into the item of a list resource with `v`'s key, or into a single resource */
export function mergeInto(name, v, fields) {
  const $ = PAGE, d = defs[name], cur = $.$r[name];
  if (!cur) return;
  if (!d?.list) return void Object.assign(cur, fields);
  const k = keyOf(d, v), x = cur.find((y) => keyOf(d, y) === k);
  if (x) Object.assign(x, fields);
}

const resolve = ($, v) => {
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
const cause = () => EV ?? (OUT?.eventPhase ? OUT : window.event);
const as = (u, fn) => { const was = EV; EV = u; try { return fn(); } finally { EV = was; } };

/** an optimistic change being made now: each write it makes (`[object, key, had, old]`), undone if the request fails */
let undo = null;
const revert = (list) => { for (const [o, k, had, v] of list.reverse()) had ? (reactive(o)[k] = v) : delete reactive(o)[k]; };

// ---- nested lists (sinter's nested module): a source `comments>replies` names lists under a resource's items

/** `merge`/`remove` of an item: a nested list's (rt-nested.js, the item itself), then a row, then a nested list's by key */
export function byItem(op, names, item, set) {
  const row = () => names.some((n) => {
    if (n.includes('>')) return false;
    const d = defs[n], cur = raw(PAGE.$r[n]);
    if (d?.list && !(item && d.key?.every((f) => item[f] !== undefined) && cur?.some((x) => keyOf(d, x) === keyOf(d, item)))) return false;
    op == 'merge' ? mergeInto(n, item, set) : remove(n, item);
    return true;
  });
  return X.nested?.(op, names, item, set, true) || row() || X.nested?.(op, names, item, set, false);
}

export const $f = {
  merge(names, obj, fields) {
    if (!obj) return;
    // an object of the store: changed where it is, wherever it shows (a row, a nested list, another resource)
    if (raw(obj) !== obj) return void Object.assign(obj, fields);
    byItem('merge', [names].flat(), obj, fields);
  },
  // `upsert(['comments>replies'], c, 'replies', x)`: the item that holds the list gets it, by the resource's key
  upsert: (name, v, field, x) => (Array.isArray(name) ? X.upsert?.(name, v, field, x) : upsert(name, v)),
  remove: (name, v) => (Array.isArray(name) ? byItem('remove', name, v) : remove(name, v)),
  refresh: (...names) => { for (const n of names) loaders[n]?.load(); },
  page: (name, target) => loaders[name]?.page(target),
  navigate: (u, o) => inPage(u, o?.replace) || (o?.replace ? location.replace(u) : location.assign(u)),
  signOut() {
    tokens.on?.signOut(env());
    for (const k in loaders) loaders[k].load();
  },
};

const byId = (id) => document.getElementById(id);
/** a handler's `$f`: the page's, and those that act from its element (dialogs, popovers, events, another element's action) */
const fnsOf = (el) => ({
  ...$f,
  openDialog(id) { const d = byId(id); if (d && !d.open) { d.showModal(); opened(d); } },
  closeDialog: (id) => (id ? byId(id) : el?.closest('dialog'))?.close(),
  closePopover: (id) => (id ? byId(id) : el?.closest('[popover]'))?.hidePopover(),
  emitAt: (k) => (n, detail) => el?.dispatchEvent(Object.assign(new CustomEvent(n, { detail, bubbles: true, cancelable: true }), { snAt: k })),
  run(id) {
    const t = byId(id);
    if (!t || t.matches(':disabled') || t.closest('[inert]')) return;
    if (t.localName != 'form') return t.click();
    // (the submit this causes is no user's event, though the browser trusts it: sinter's `synth`)
    SYNTH = true;
    try { t.requestSubmit(); } finally { SYNTH = false; }
  },
});

/** a handler's scope: the event, the element, its `$f`, and what else the handler reads (`$error`) */
export const hs = (S, el, e, extra) => Object.assign(Object.create(S), { $event: e, $el: el, $f: fnsOf(el) }, extra);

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
export const assignAt = (x, p, diff) => {
  for (const k of p) { if (!isObj(x[k])) x[k] = {}; x = x[k]; }
  Object.assign(x, diff);
};
function writeThrough($, a, url, body, result, all) {
  const ap = a.ap, m = a.method, def = (n) => all.find((d) => d.name == n);
  url ??= "";
  const unwrap = (b) => (ap.rq && isObj(b) ? b[ap.rq] : b);
  const at = (v, p) => (p ? pick(v, p) : v);
  const itemOf = (t) => (t.v ? resolve($, t.v) : $.$r[t.r]);
  // the store's object for `item` in resource `n`: its row (by key, else itself) in a list, the resource otherwise
  const held = (n, item) => {
    const d = def(n), cur = $.$r[n];
    if (!d?.list) return cur;
    if (!Array.isArray(raw(cur))) return null;
    return d.key ? cur.find((x) => keyOf(d, x) === keyOf(d, item)) : cur.find((x) => raw(x) === raw(item));
  };
  const patchAt = (t, fields) => {
    const item = itemOf(t), x = isObj(item) && isObj(fields) ? held(t.r, item) : null;
    if (!isObj(x)) return;
    const diff = changedFields(x, t.p ?? [], fields);
    if (diff) assignAt(x, t.p ?? [], diff);
  };
  // the item a request's body describes (a PUT, a PATCH): its fields
  if ((m == 'PUT' || m == 'PATCH') && isObj(body)) {
    const b = unwrap(body);
    if (ap.u != null) patchAt(ap.tg[ap.u], b);
    else if (!ap.t && isObj(b)) for (const t of ap.tg) { const item = itemOf(t); if (!t.p && isObj(item) && Object.keys(b).every((k) => k in item)) patchAt(t, b); }
  }
  // objects of a named schema in the response: into the items the request was about, and the rows of that schema
  for (const e of ap.rs ?? []) {
    const v = at(result, e.p);
    for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) {
      if (!isObj(o)) continue;
      for (const t of ap.tg) if (t.s == e.s) patchAt(t, o);
      for (const d of all) {
        if (d.sch != e.s || !d.key?.every((k) => k in o)) continue;
        const x = held(d.name, o), diff = x && changedFields(x, [], o);
        if (diff) Object.assign(x, diff);
      }
    }
  }
  // a POST to a keyed list's own URL (from a spec): what it made goes into the list, else the list loads again
  if (m == 'POST' && ap.t) for (const d of all) {
    if (!d.key || loaders[d.name]?.url() !== url) continue;
    const e = ap.rs?.find((x) => x.s == d.sch);
    if (e) {
      const v = at(result, e.p);
      for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) if (isObj(o)) upsert(d.name, o);
      continue;
    }
    const b = unwrap(body), key = [result, ...(isObj(result) ? Object.values(result) : [])].find((c) => isObj(c) && d.key.every((k) => k in c));
    if (key && isObj(b)) upsert(d.name, { ...b, ...key });
    else loaders[d.name]?.load();
  }
  // a DELETE of a row's URL (its list's, and one more segment): the row goes
  if (m == 'DELETE') for (const t of ap.tg) {
    if (!t.v || t.p?.length) continue;
    const d = def(t.r), lu = loaders[t.r]?.url(), i = url.lastIndexOf('/'), row = itemOf(t);
    if (d?.list && lu != null && i > 0 && url.slice(0, i) == lu && isObj(row) && held(t.r, row)) remove(t.r, row);
  }
  // items in nested lists under a resource's items (rt-nested.js)
  if (ap.nt) X.through?.($, ap, m, url, body, result, itemOf, unwrap, at);
}

/**
 * an action on an element: `url` (or `call`), `body` and the handlers are the page's functions, `err` the state
 * whose `$error` shows its failure (else `sn-error` from the element, which a handler reads as `$error`)
 */
export function action(el, S, type, a) {
  const all = DEFS_ALL;
  // sinter's trigger/fire/send (runtime/app.ts): one run at a time per element; `block` drops a trigger while it
  // runs, `latest` keeps only the newest waiting one, otherwise they queue
  const app = APP, st = { n: 0, q: [], w: null, r: null, off: null }, gone = () => APP !== app;
  const fire = async (e) => {
    // `then` and `catch` run in the context of what triggered the action (a user's event, or not), as in sinter: a
    // `$url` write there is a push after a user's click, though the response came later
    const u = cause();
    if (a.concurrency == 'block' && st.n) return;
    const $ = hs(S, el, e);
    let url, body;
    try {
      if (a.when && !a.when($)) return;
      if (a.call) body = a.call.args($);
      else {
        url = a.url($);
        // (`fm`: rt-form.js, which the page imports for the actions that read a form or encode a body)
        body = a.body ? a.body($) : a.form && a.method != 'DELETE' ? (a.enc ? new FormData(el) : a.fm.serialize(el)) : undefined;
        if (a.enc) body = a.fm.formBody(body);
      }
    } catch (err) { return unhandled(toError(err), el); }
    const q = a.confirm && a.confirm($);
    if (q && !(await (config.confirm ?? ((x) => window.confirm(x)))(q))) return;
    if (a.concurrency == 'block' && st.n) return;
    let undone = null, bad = null;
    if (a.optimistic) { undo = []; try { a.optimistic($); } catch (err) { bad = err; } undone = undo; undo = null; }
    const drop = (ok) => { if (!ok && undone) revert(undone); undone = null; };
    if (bad) { drop(); return unhandled(toError(bad), el); }
    const run = () => void send($, url, body, drop, u);
    if (!st.n) run();
    else if (a.concurrency == 'latest') { st.w?.drop(); st.w = { run, drop }; st.r?.abort(); }
    else st.q.push(run);
  };
  const send = async ($, url, body, drop, u) => {
    // where the element is now: an optimistic remove may take its row away before an error reports
    const up = [];
    for (let x = el.parentElement; x; x = x.parentElement) up.push(x);
    st.n++;
    // server errors on the form: sinter's fields module where the page loads it, else the nearest state's `$error`
    const own = a.call ? null : a.form ? el : el.form;
    if (own && a.err && '$error' in S[a.err]) own[STATE] ??= [a.err, S[a.err]];
    const fs = APP?.ext.fields?.sent(el, a), holder = !fs && a.err && '$error' in S[a.err] ? S[a.err] : null;
    if (holder) holder.$error = null;
    el.setAttribute('aria-busy', 'true');
    if (a.form && a.concurrency == 'block' && !st.off) {
      st.off = [...el.elements].filter((x) => !x.disabled);
      for (const x of st.off) x.disabled = true;
    }
    try {
      const o = a.retry ? { retry: a.retry, stop: (st.r = new AbortController()).signal } : {};
      const result = a.call
        ? await a.call.run(body, { signal: st.r?.signal ?? new AbortController().signal, request: (u, i) => http().send(u, { ...o, ...i }), el })
        : await http().send(url, { method: a.method, body, ...o });
      drop(true);
      // the page is gone (a swap): the write went through, but write-through and `then` belong to that page
      if (gone()) return;
      if (a.ap) writeThrough($, a, url, body, result, all);
      if (a.then) as(u, () => a.then(sub($, { $result: result })));
    } catch (err) {
      drop();
      if (isAbort(err)) return;
      const error = a.call ? callError(err) : toError(err);
      if (!gone() && fs?.(error, { url, method: a.method }) && a.catch == null) return;
      if (!gone() && a.catch) return void as(u, () => a.catch(sub($, { $error: error })));
      if (!gone() && holder) return void (holder.$error = error);
      if (!gone() && error.status == 401 && !a.call && tokens.on?.signIn(url, env())) return;
      unhandled(error, el.isConnected ? el : up.find((x) => x.isConnected) ?? null);
    } finally {
      st.r = null;
      if (!--st.n) {
        for (const x of st.off ?? []) x.disabled = false;
        st.off = null;
        const next = st.q.shift() ?? st.w?.run;
        if (next && next == st.w?.run) st.w = null;
        if (next) next(); else el.removeAttribute('aria-busy');
      }
    }
  };
  el.addEventListener(type, (e) => {
    // an action prevents only native defaults: a submit, a link, a form's button
    if (!(e instanceof CustomEvent) && (e.type == 'submit' || el.localName == 'a' || (e.type == 'click' && /^(button|input)$/.test(el.localName) && el.closest('form')))) e.preventDefault();
    fire(e);
  });
}

/** a call's failure: SinterErrors as they are, anything else with status null (sinter's call.ts) */
const callError = (e) => {
  if (e instanceof SinterError) return e;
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
const opened = (d) => {
  const w = waiting.get(d);
  if (!w) return;
  waiting.delete(d);
  for (const f of w) f();
};
if (typeof document != 'undefined') document.addEventListener('toggle', (e) => e.target.localName == 'dialog' && e.target.open && opened(e.target), true);

/** the bindings `fn` creates for `el`, made now, or (`el` in a closed dialog) when that dialog first opens */
export function dlg(el, S, bs) {
  const parent = owner, app = APP;
  // `bs` a number: the bindings are in the page's later module (its `r`), made once it is here, while the page is
  const fn = typeof bs == 'number'
    ? () => void LATER().then((m) => { if (m && APP === app) scope(() => bind(el, S, m.r[bs], 0), parent); })
    : () => bind(el, S, bs, 0);
  const d = (el.nodeType == 1 ? el : el.parentElement)?.closest('dialog');
  if (!d || d.open) return fn();
  let w = waiting.get(d);
  if (!w) waiting.set(d, (w = []));
  w.push(() => scope(fn, parent));
}

// ---- mounting: once on a load, at each swap that brings a page in

/** a listener on the document or window, removed when the page goes */
export const listen = (t, type, f, o) => { t.addEventListener(type, f, o); onEnd(() => t.removeEventListener(type, f, o)); };

/**
 * mounts the page: `run` creates its scope, resources and bindings in the page's root scope (what `destroy` ends);
 * `features` (the swap) install on its app adapter. What the previous page left in this module goes first
 */
/** the page's later module (the bindings and templates of its closed dialogs), loaded once; its templates join the page's */
let LATER = null;
/** what a user does first: the later module loads then, before a dialog is likely to open */
const SIGNS = ['pointermove', 'pointerdown', 'keydown', 'touchstart'];

export function boot(all, ts, features, run, later) {
  DEFS_ALL = all;
  APP?.destroy();
  found = null;
  tpls.length = 0;
  for (const k of Object.keys(loaders)) delete loaders[k];
  for (const k of Object.keys(defs)) delete defs[k];
  guards.length = 0;
  READS = null;
  hears.clear();
  waiting.clear();
  // the features first (sinter's order): the page's first loads read what they set up (prefetched data)
  TS = ts;
  const a = (APP = adapter(all));
  for (const f of features) f.install(a);
  if (later) {
    let p;
    LATER = () => (p ??= later().then((m) => { for (const k in m.t) ts[k] = m.t[k]; return m; }, (e) => { p = null; console.error(e); }));
    const go = () => { off(); LATER(); }, off = () => SIGNS.forEach((t) => removeEventListener(t, go, true));
    SIGNS.forEach((t) => addEventListener(t, go, { capture: true, passive: true }));
    a.addCleanup(off);
  }
  a.s = scope(run, null);
  return a;
}

// ---- the page

/** `data-sn-signed-in`: with no token stored (and its condition true), to the sign-in page */
/** re-checked after a resource failed: a 401 that took the token */
const guards = [];
export function signedIn($, si, cond) {
  let gone = false;
  tokens.out = false;
  const check = () => {
    const t = config.apis.find((a) => a.n == si.a)?.t ?? si.t;
    if (gone || tokens.out || readToken(t, env()) != null) return;
    if (cond && !cond($)) return;
    gone = true;
    location.replace(signInOf(si.i, env()));
  };
  effect(check);
  guards.push(() => untrack(check));
}

/** the `$url` parameters the page reads (sinter's query-links): a navigation that changes only those stays in the page */
let READS = null;
const REPLACE = 1, TYPED = 2, BURST = 3, PUSH = 4, TYPING = 250;
/** a `$url` write of this turn came from typing: the resources it changes load once the typing pauses */
let SOFT = false;
/**
 * a link or `navigate()` to this page that changes only parameters the page reads: a history entry (`replace`: the
 * current one) and `$url` read again, as after Back; no navigation (the swap would bring the page in again). False: not one
 */
function inPage(href, replace) {
  if (!READS) return false;
  const to = new URL(href, location.href), now = new URL(location.href);
  if (to.origin != now.origin || to.pathname != now.pathname) return false;
  const keys = new Set([...to.searchParams.keys(), ...now.searchParams.keys()]);
  if ([...keys].some((k) => to.searchParams.getAll(k).join() != now.searchParams.getAll(k).join() && !READS.includes(k))) return false;
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
  return true;
}

const WAIT = Symbol('wait');

/**
 * the page scope: `$r`, `$meta`, `$url` (its `data-sn-path` patterns `path`, list parameters `arrays`), `$now`,
 * `$f`, `$locale`; lets that wait for a lazy helper module (`$w`, `$z`, `lm` the functions that load each);
 * `$d`, a state field the build embedded; `$u`, a write to `$url`. `reads`: the `$url` parameters the page reads,
 * so a link that changes only those changes `$url` instead of loading the page
 */
export function page(path = [], arrays = [], lm = [], reads = null, typing = null, evs) {
  // the outermost event being dispatched, of the types the page binds (`evs`, the IR's): sinter's `app.ev`
  if (evs) for (const t of evs) listen(document, t, (e) => { if (!OUT?.eventPhase) { OUT = e; if (SYNTH) NOUSER.add(e); } }, true);
  const urlNow = () => {
    const u = readUrl(location.href, path), q = new URL(location.href).searchParams;
    for (const k of arrays) u[k] = q.getAll(k);
    return u;
  };
  const $url = reactive(urlNow());
  const clock = reactive({ now: new Date() }), mods = [], arrived = reactive({});
  const tick = setInterval(() => { clock.now = new Date(); }, 60_000);
  onEnd(() => clearInterval(tick));
  const pathParams = new Set(path.flatMap((p) => p.split('/').filter((s) => s[0] == ':').map((s) => s.slice(1))));
  // history, as sinter's location.ts and typing.ts write it: `$url`'s writes of a turn are committed once, after
  // the effects ran, as the strongest kind asked (the compiler's, else a push for a user's event that is not
  // `input`, a replace for anything else). Typing (rt-typing.js, on pages with a text field bound to `$url`) commits
  // at its pauses; without it a typed write is a replace
  const write = (k) => {
    const u = new URL(location.href), q = new URLSearchParams();
    for (const [n, v] of Object.entries(raw($url))) if (!pathParams.has(n)) for (const x of [v].flat()) if (x != null) q.append(n, x);
    u.search = q.toString();
    if (u.href == location.href) return false;
    history[k == PUSH ? 'pushState' : 'replaceState'](null, '', u);
    return true;
  };
  let kind = 0, due = false;
  const ty = typing?.(write, () => kind);
  const settle = () => {
    const k = kind;
    due = SOFT = false;
    kind = 0;
    if (k == PUSH) { ty?.stop(); write(PUSH); }
    else if (k == TYPED || k == BURST) ty ? ty.flush(k) : write(REPLACE);
    else if (k == REPLACE && !ty?.waits()) write(REPLACE);
  };
  const note = (k) => {
    const e = cause();
    kind = Math.max(kind, k || (e?.isTrusted && e.type != 'input' && !NOUSER.has(e) ? PUSH : REPLACE));
    if (ty && (k == TYPED || k == BURST)) { SOFT = true; ty.typed(window.event?.target); }
    if (!due) { due = true; queueMicrotask(settle); }
  };
  listen(window, 'popstate', () => {
    ty?.stop();
    kind = 0;
    const n = urlNow();
    for (const k of Object.keys(raw($url))) if (!(k in n)) delete $url[k];
    Object.assign($url, n);
  });
  READS = reads;
  if (reads) listen(document, 'click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target != '_self')) return;
    if (inPage(a.href)) e.preventDefault();
  });
  return (PAGE = {
    // (a resource's `then` has the handlers' `$f` too: `run`, the dialogs)
    $r: reactive({}), $meta: reactive({}), $url, $f: fnsOf(null),
    get $now() { return clock.now; },
    $locale: document.documentElement.lang || 'en',
    $u(name, v, kind) {
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) delete $url[name];
      else $url[name] = Array.isArray(v) ? v.map(String) : String(v);
      note(kind);
      return v;
    },
    $d(id) { try { return JSON.parse(R(id).textContent); } catch { return undefined; } },
    $w(f) { try { return f(); } catch (e) { if (e !== WAIT) throw e; } },
    $z(i, name) {
      arrived[i];
      const m = mods[i];
      if (m && typeof m == 'object') return m[name];
      if (m == null) {
        mods[i] = 1;
        Promise.resolve().then(() => lm[i](null)).then((v) => { mods[i] = v ?? {}; arrived[i] = 1; }, (e) => { mods[i] = 2; console.error(e); });
      }
      throw WAIT;
    },
  });
}

// ---- what the expression functions call

/** after the document is parsed */
export const parsed = () => document.readyState == 'loading' && new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
export const rendered = parsed;
/** `navigate(url)`: to another page. With the Navigation API this is a `navigate` event, which the swap (if the page has it) intercepts */
export const navigate = (u) => inPage(u) || location.assign(u);
export const signOut = () => $f.signOut();

// ---- components with a script

/** the base of a component's script (sinter's `Component`): `props`, `state`, `refs`, `root`, `early`, `emit` */
export class Component {
  emit(name, detail) { return this.root.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, cancelable: true })); }
}

const refsOf = new WeakMap();
const refs = (st) => refsOf.get(st) ?? (refsOf.set(st, {}), refsOf.get(st));

/**
 * `cmp`: `f()` gives `[class, props, state keys]`: the script's object for the root `el`, with its state `st`; it
 * hears `connected`, `propsChanged`, `disconnected`. A ref gives `[the root's state, name]`: `el` is that ref
 */
export function component(el, S, f, err) {
  let o, p;
  const st = err ? S[err] : undefined;
  effect(() => {
    const v = f(S);
    if (v.length < 3 || !v[2]) return void (refs(raw(v[0]))[v[1]] = el);
    const [C, props] = v;
    if (!o) {
      p = props;
      o = {};
      const start = (K) => {
        o = new K();
        Object.defineProperties(o, { props: { get: () => p }, root: { value: el }, early: { value: false }, state: { value: st ?? reactive({}) }, refs: { value: refs(raw(st ?? {})) } });
        queueMicrotask(() => o.connected?.());
      };
      // a script that loads with a lazy package (`.l`): it starts once it has arrived
      C.l ? C().then((K) => el.isConnected && start(K), (e) => console.error(e)) : start(C);
    } else if (Object.keys(props).some((k) => !Object.is(props[k], p[k]))) {
      p = props;
      queueMicrotask(() => o.propsChanged?.());
    }
  });
  onEnd(() => o?.disconnected?.());
}
