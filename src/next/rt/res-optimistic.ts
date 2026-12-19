// Optimistic changes (`data-sn-optimistic`, islands' `app.optimistic()`; main's src/optimistic.ts and the store's
// layers, src/runtime/store.ts). The change's code runs at once with the store functions recording their writes
// (items.ts `Op`s) instead of applying them; each resource it wrote gets them as one layer. Readers see the base (what
// the server last confirmed, and every other write) with the layers applied in order. The returned `settle(ok)`: a
// success commits the layer, which joins the base once the older layers have settled (a newer change that succeeded
// waits for an older one, so the newest stays on top); a failure drops it. A write that is not recorded (a load, a
// `then`, write-through, app code) goes to the base, the layers applied again over it; it wins over a succeeded layer
// still waiting for an older one, for the items it writes (main's rule).
//
// The journal (main's, src/runtime/store.ts `startLoad` / `endLoad`): what joins the base while a load runs (a write
// from the server or the page, a succeeded layer) is replayed on that load's response, which is older. A load starts
// where res.ts sets `r.u`; its response is what `set` gets (a write of a layered resource never calls `set`). From the
// first optimistic change on; a load already running then gets the journal from that change on.
//
// Imported by pages with an optimistic action (act.ts `opt`), by api.ts's `optimistic()` and by pages with a stream
// (`journal`). Nothing runs as it loads: it hooks into items.ts (`O.w`) at the first optimistic change, or as a page's
// streams are set up.
import { mark, type Page } from './core.js';
import { O, put, run, type Op } from './items.js';
import type { Res } from './res.js';

/** A layer: its writes, and `ok` once its request succeeded (it waits for the older layers). */
interface Layer { o: Op[]; ok?: 1 }
/**
 * A resource with layers: its base data and total, the layers, its page, and the journal (null: no load runs;
 * undefined: none runs, and the last one's response had writes replayed on it, res-refresh.ts reads it).
 */
export interface Layered { b: any; t: any; l: Layer[]; p: Page; j?: Op[] | null }
type LRes = Res & { L?: Layered; so?: (d: any) => any };

/** The writes of the optimistic change that runs (null: none runs). */
let rec: Op[] | null = null;

/** Applies `op` to the base of `L`; `j`: a write that joins it, journaled while a load runs (not a replay). */
const join = (L: Layered, op: Op, j?: 1) => { j && L.j?.push(op); [L.b, L.t] = run(L.b, L.t, op); };

/** What readers see: the base with each layer's writes, written as the resource's data (`$r.<name>` marked). */
function show(r: LRes): void {
  const L = r.L!;
  let d = L.b, t = L.t;
  for (const l of L.l) for (const op of l.o) [d, t] = run(d, t, op);
  // (an ordered resource of a page that writes `$locale`: in the locale's order, locale.ts `so`)
  r.data = r.so ? r.so(d) : d;
  mark(L.p, L.p.ps.x['$r.' + r.name] ?? -1);
  // (a removal in a layer counts: `$meta.<name>.total` one less while it waits)
  if (r.o.t && r.meta.total !== t) { r.meta.total = t; mark(L.p, L.p.ps.x['$meta.' + r.name] ?? -1); }
}

/** Moves the succeeded layers at the bottom into the base, then shows the rest over it. */
function fold(r: LRes): void {
  const L = r.L!;
  while (L.l[0]?.ok) for (const op of L.l.shift()!.o) join(L, op, 1);
  show(r);
}

/** The hook of items.ts `put`: recorded while a change runs, else a write of the base (under the layers, if any). */
function write(op: Op): void {
  if (rec) return void rec.push(op);
  const r: LRes = op[0], L = r.L;
  if (!L) {
    O.w = void 0;
    try { put(op); } finally { O.w = write; }
    return;
  }
  // a write from the server (or the page) wins over a succeeded layer waiting for an older one, for that item
  if (op[1] != null) for (const l of L.l) if (l.ok) l.o = l.o.filter((x) => x[1] != op[1]);
  join(L, op, 1);
  show(r);
}

/** Resource `r` of page `pg` with layers: loads and other `set`s write its base from now on, the journal on top. */
function layered(r: LRes, pg: Page): Layered {
  if (r.L) return r.L;
  let u = r.u;
  const set = r.set, L: Layered = (r.L = { b: r.data, t: r.meta.total, l: [], p: pg, j: [] });
  // (a load starts)
  Object.defineProperty(r, 'u', { get: () => u, set(v) { u = v; L.j = []; } });
  // (an extension's `set`, a pager's appended page, makes the data: what it made is the base)
  r.set = (d, t) => {
    // (its base again: a re-sort, locale.ts, not a load's response)
    const k = d === L.b;
    set(d, t);
    L.b = r.data;
    L.t = r.meta.total;
    // (the journal replayed; then none runs, undefined if it had writes)
    k || (L.j = L.j?.map((op) => join(L, op)).length ? void 0 : null);
    show(r);
  };
  return L;
}

/**
 * A page with a stream (emit-sync.ts, before its streams connect): its resources (not one an extension loads: `call`,
 * `for`, `method="POST"`) keep the journal from now on, as main's store does, so a server event applied while a load
 * runs is replayed on its response.
 */
export function journal(pg: Page & { rs?: Record<string, Res> }): void {
  O.w = write;
  for (const r of Object.values(pg.rs ?? {})) r.f || layered(r, pg);
}

/**
 * Runs `change` with the store's writes recorded; each resource of page `pg` it wrote gets them as a layer. Returns
 * `settle(ok)`: commits the layers (`ok`) or drops them; only the first call counts. A throw in `change` records
 * nothing and is thrown.
 */
export function record(pg: Page, change: () => void): (ok?: unknown) => void {
  O.w = write;
  rec = [];
  let ops: Op[];
  try { change(); } finally { ops = rec; rec = null; }
  const mine: Array<[LRes, Layer]> = [];
  for (const op of ops) {
    let m = mine.find((x) => x[0] == op[0]);
    if (!m) {
      mine.push((m = [op[0], { o: [] }]));
      layered(op[0], pg).l.push(m[1]);
    }
    m[1].o.push(op);
  }
  for (const [r] of mine) show(r);
  let done = 0;
  return (ok) => {
    if (done++) return;
    for (const [r, l] of mine) {
      const L = r.L!;
      if (ok) l.ok = 1;
      else L.l = L.l.filter((x) => x != l);
      fold(r);
    }
  };
}

/** Islands' `app.optimistic(change, run)` on page `pg`: `change` shown at once, kept when `run()` resolves, rolled back when it throws. */
export async function optimistic<T>(pg: Page, change: () => void, run: () => Promise<T>): Promise<T> {
  const settle = record(pg, change);
  let ok = 0;
  try { const v = await run(); ok = 1; return v; } finally { settle(ok); }
}

/** The layers of resource `r` still waiting for their request (render()'s `resource(name).waiting()`), and its base. */
export const waiting = (r: Res): number => (r as LRes).L?.l.filter((l) => !l.ok).length ?? 0;
export const base = (r: Res): { items: any; total: any } => ({ items: (r as LRes).L?.b ?? r.data, total: (r as LRes).L ? (r as LRes).L!.t : r.meta.total });
