// @ts-nocheck -- the lean runtime, typed in a later pass
// The direct runtime's store layers (sinter's store.ts): imported only by pages with an optimistic action or a stream.
// It fills in the core's hooks (`X`):
// - an optimistic change is recorded as operations (upsert, merge, remove), one layer per resource it changes, shown
//   over what the server last confirmed (the base); a success commits the layer into the base once the older ones
//   settled, a failure drops it. A server write goes into the base, the layers are applied again over it.
// - a load replays the writes made while it ran on its (older) response.
import { X, defs, keyOf, raw, pageNow, sorted } from './rt.js';

/** per resource: `b` the base while there are layers, `l` the layers, `t` the confirmed total, `j` the journal while loads run */
let S = new Map(), REC = null, ids = 0;
const of = (n) => S.get(n) ?? (S.set(n, { b: undefined, l: [], t: null, j: null, n: 0 }), S.get(n));

/** `cur` with `op` applied, its items never changed in place */
function apply(d, cur, op) {
  if (!d?.list) return op.o == 'u' ? op.v : op.o == 'r' ? null : cur && { ...cur, ...op.v };
  cur = Array.isArray(cur) ? cur : [];
  const i = cur.findIndex((x) => (op.k != null ? keyOf(d, x) === op.k : x === op.x));
  if (op.o == 'r') return i < 0 ? cur : cur.filter((_, j) => j != i);
  if (op.o == 'm' && i < 0) return cur;
  const out = cur.slice();
  if (op.o == 'm') out[i] = { ...out[i], ...op.v };
  else if (i < 0) out.push(op.v);
  else out[i] = op.v;
  return sorted(out, d.order);
}

/** what readers see: the base with the layers over it, and the total less what they removed */
function view(n) {
  const s = of(n), d = defs[n], $ = pageNow();
  let v = s.b, gone = 0;
  for (const l of s.l) for (const op of l.ops) {
    const w = apply(d, v, op);
    if (!globalThis.__snNo_total && op.o == 'r' && (d?.list ? w.length < v.length : v != null)) gone++;
    v = w;
  }
  $.$r[n] = v;
  if (!globalThis.__snNo_total && (s.t != null || gone)) $.$meta[n].total = s.t == null ? null : Math.max(0, s.t - gone);
  if (!s.l.length) s.b = undefined;
}

/** the confirmed layers at the bottom go into the base; a running load replays them on its response */
function fold(n) {
  const s = of(n), d = defs[n];
  while (s.l[0]?.ok) for (const op of s.l.shift().ops) {
    s.j?.push(op);
    // an item the server confirms gone leaves the total too, as the layer counted it
    if (!globalThis.__snNo_total && op.o == 'r' && s.t != null && apply(d, s.b, op) !== s.b) s.t--;
    s.b = apply(d, s.b, op);
  }
  view(n);
}

export function layers() {
  S = new Map();
  REC = null;
  /** a write to resource `n`: recorded (an optimistic change), or into the base under the layers; false: the core writes it */
  X.w = (n, op) => {
    if (REC) return REC.push([n, op]), true;
    const s = of(n);
    // a server write wins over a confirmed layer still waiting for an older one
    for (const l of s.l) if (l.ok) l.ops = l.ops.filter((x) => defs[n]?.list && x.k !== op.k);
    s.j?.push(op);
    if (!s.l.length) return false;
    s.b = apply(defs[n], s.b, op);
    view(n);
    return true;
  };
  /** a load's data `v` and total `t`; false: the core stores them (no layers) */
  X.st = (n, v, t) => {
    const s = of(n);
    s.t = t;
    if (!s.l.length) return false;
    s.b = v;
    view(n);
    return true;
  };
  /** a load starts: its mark in the journal */
  X.sl = (n) => {
    const s = of(n);
    s.n++;
    s.j ??= [];
    return s.j.length;
  };
  /** a load ends (`ok`: it stored its response): the writes made meanwhile, again over it */
  X.el = (n, mark, ok) => {
    // (a load a swap's unmount left behind: its count went with it)
    const s = of(n);
    if (!s.n) return;
    const ops = s.j.slice(mark), d = defs[n];
    if (!--s.n) s.j = null;
    if (!ok || !ops.length) return;
    if (s.l.length) { for (const op of ops) s.b = apply(d, s.b, op); view(n); }
    else pageNow().$r[n] = ops.reduce((v, op) => apply(d, v, op), raw(pageNow().$r[n]));
  };
  /** records `change` as layers; the function returned settles them: committed when `ok`, else rolled back */
  X.rec = (change) => {
    REC = [];
    let rec;
    try { change(); } finally { rec = REC; REC = null; }
    const made = [];
    for (const n of new Set(rec.map(([n]) => n))) {
      const s = of(n), id = ++ids;
      if (!s.l.length) s.b = raw(pageNow().$r[n]);
      s.l.push({ id, ops: rec.filter(([m]) => m == n).map(([, op]) => op) });
      made.push([n, id]);
      view(n);
    }
    return (ok) => {
      for (const [n, id] of made.splice(0)) {
        const s = of(n), l = s.l.find((x) => x.id == id);
        if (!l) continue;
        if (ok) l.ok = 1; else s.l = s.l.filter((x) => x !== l);
        fold(n);
      }
    };
  };
  /** the layers whose request has not settled (the testing module's `waiting()`) */
  if (!globalThis.__snNo_env) X.wait = (n) => S.get(n)?.l.filter((l) => !l.ok).length ?? 0;
  /** what the server last confirmed: the data and the total */
  X.base = (n) => { const s = S.get(n); return s?.l.length ? [s.b, s.t] : [raw(pageNow().$r[n]), s?.t ?? pageNow().$meta[n]?.total ?? null]; };
}
