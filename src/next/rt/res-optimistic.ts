// Optimistic changes (`data-sn-optimistic`, islands' `app.optimistic()`; main's src/optimistic.ts and the store's
// layers, src/runtime/store.ts). The change's code runs at once with the store functions recording their writes
// (items.ts `Op`s) instead of applying them; each resource it wrote gets them as one layer. Readers see the base (what
// the server last confirmed, and every other write) with the layers applied in order. The returned `settle(ok)`: a
// success commits the layer, which joins the base once the older layers have settled (a newer change that succeeded
// waits for an older one, so the newest stays on top); a failure drops it. A write that is not recorded (a load, a
// `then`, write-through, app code) goes to the base, the layers applied again over it; it wins over a succeeded layer
// still waiting for an older one, for the items it writes (main's rule).
//
// Not here (phase 3, with streams): main's journal, which replays writes made while a load ran on top of its response.
//
// Imported by pages with an optimistic action (act.ts `opt`) and by api.ts's `optimistic()`. Nothing runs as it loads:
// it hooks into items.ts (`O.w`) at the first optimistic change.
import { mark, type Page } from './core.js';
import { O, put, run, type Op } from './items.js';
import type { Res } from './res.js';

/** A layer: its writes, and `ok` once its request succeeded (it waits for the older layers). */
interface Layer { o: Op[]; ok?: 1 }
/** A resource with layers: its base data and total, the layers, its page and its own `set` (loads write the base through it). */
export interface Layered { b: any; t: any; l: Layer[]; p: Page; s: Res['set'] }
type LRes = Res & { L?: Layered };

/** The writes of the optimistic change that runs (null: none runs). */
let rec: Op[] | null = null;

/** What readers see: the base with each layer's writes, written as the resource's data (`$r.<name>` marked). */
function show(r: LRes): void {
  const L = r.L!;
  let d = L.b, t = L.t;
  for (const l of L.l) for (const op of l.o) [d, t] = run(d, t, op);
  r.data = d;
  mark(L.p, L.p.ps.x['$r.' + r.name] ?? -1);
  // (a removal in a layer counts: `$meta.<name>.total` one less while it waits)
  if (r.o.t && r.meta.total !== t) { r.meta.total = t; mark(L.p, L.p.ps.x['$meta.' + r.name] ?? -1); }
}

/** Moves the succeeded layers at the bottom into the base, then shows the rest over it. */
function fold(r: LRes): void {
  const L = r.L!;
  while (L.l[0]?.ok) for (const op of L.l.shift()!.o) [L.b, L.t] = run(L.b, L.t, op);
  show(r);
}

/** The hook of items.ts `put`: recorded while a change runs, else a write of the base (under the layers, if any). */
function write(op: Op): void {
  if (rec) return void rec.push(op);
  const r: LRes = op[0], L = r.L;
  if (!L?.l.length) {
    O.w = void 0;
    try { put(op); } finally { O.w = write; }
    return;
  }
  // a write from the server (or the page) wins over a succeeded layer waiting for an older one, for that item
  if (op[1] != null) for (const l of L.l) if (l.ok) l.o = l.o.filter((x) => x[1] != op[1]);
  [L.b, L.t] = run(L.b, L.t, op);
  show(r);
}

/** Resource `r` of page `pg` with layers: loads and other `set`s write its base from now on. */
function layered(r: LRes, pg: Page): Layered {
  if (r.L) return r.L;
  const set = r.set, L: Layered = (r.L = { b: r.data, t: r.meta.total, l: [], p: pg, s: set });
  // (an extension's `set`, a pager's appended page, makes the data: what it made is the base)
  r.set = (d, t) => {
    set(d, t);
    L.b = r.data;
    L.t = r.meta.total;
    if (L.l.length) show(r);
  };
  return L;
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
