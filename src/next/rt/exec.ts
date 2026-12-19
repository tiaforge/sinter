// The code a handler, an action's `then` / `catch` and a resource's `then` run (docs/proposals/next-backend.md §1.6;
// size lever 3): `exec` (a child scope with `$el`, `$f`, then the marks), the event whose handlers run (`as`, url.ts
// `U.e`), and a resource's `then` (`after`, `afterOwn`). Apart from handlers.ts (the dispatcher, key filters,
// debounce), act.ts and fns.ts (the store functions) so that a page whose first render runs a resource's `then` keeps
// those in its rest module (task 1.12): this module is all the first render needs of them (`afterOwn`: not even
// `fns`). No state of its own (the split's bridge may copy `exec` into the rest module, build/plugin.ts `COPY`).
import { C, mark, type Fn } from './core.js';
import { fns } from './fns.js';
import type { Pg } from './handlers.js';
import type { Res, ResExt } from './res.js';
import { U } from './url.js';

/** Runs `f` with `u` as the event whose handlers run (url.ts `U.e`), then restores the one before. */
export function as(u: Event | null, f: () => void): void {
  const w = U.e;
  U.e = u;
  try { f(); } finally { U.e = w; }
}

/**
 * Runs code `f` for element `el` in a child of scope `s` with `$el`, `$f` and `x` (`$event`, `$result`, `$error`), then
 * marks the paths `w` it may have written. A throw is the page's error (`pg.err`); the marks still go.
 */
export function exec(pg: Pg, f: Fn, s: any, w: number[] | undefined, el: Element | null, x?: object): void {
  run(pg, f, Object.assign(Object.create(s), { $el: el, $f: fns(pg, el) }, x), w);
}

/** Runs code `f` in scope `c` (a throw: the page's error), then marks the paths `w` it may have written. */
function run(pg: Pg, f: Fn, c: any, w: number[] | undefined): void {
  try { f(c); } catch (e) { pg.err?.(e); }
  for (const n of w ?? []) mark(pg, n, c);
}

/** A resource's `then` that runs `x` (the page, the resource's scope, the data the load stored) after each load. */
const then = (x: (pg: Pg, s: any, d: unknown) => void): ResExt => (r: Res, pg) => {
  const s = C.s ?? pg.$;
  // (`$meta.loading` false as it runs, as main's; res.ts marks it after. An `each` resource's: res-each.ts sets it again
  // after its sources' `then`)
  r.ok.push((_, d) => { if (d !== void 0) r.meta.loading = false, as(null, () => x(pg, s, d)); });
};

/**
 * A resource's `then` (`ResourceDef.then`), an extension named `after` (an export `then` would make the module a
 * thenable: `await import()` of it would never settle): `f` runs after each load that stored a response, in the
 * scope the resource was made in, with `$result` the data that load stored (a page of a paginated one), then marks
 * the paths `w` it writes. No user event causes a load: its `$url` writes replace. Not for data a cache showed.
 */
export const after = (f: Fn, w?: number[]): ResExt => then((pg, s, d) => exec(pg, f, s, w, null, { $result: d }));

/**
 * `after()` for a `then` whose code calls no store function (no `$f`: the generator's choice), without them (`fns`
 * and what it pulls in stay out of a first render that runs such a `then`).
 */
export const afterOwn = (f: Fn, w?: number[]): ResExt => then((pg, s, d) => run(pg, f, Object.assign(Object.create(s), { $el: null, $result: d }), w));
