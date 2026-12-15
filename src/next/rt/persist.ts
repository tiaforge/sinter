// `data-sn-persist` (main's src/persist.ts): a state object, or a model's value, kept in localStorage under `sn:<key>`
// (stored.ts's `clearStored()` removes them). Storage failures are ignored. A module of its own, imported only by
// pages that persist (with scope.ts, whose `state()` it serves).
//
// Read at mount, in the paint pass (the first-render script runs before the first paint: the stored value is in the
// first frame, nothing shifts after it): a state object's stored fields replace those its init made (`kept`, the
// init's wrapper; only fields the init has, never `__proto__` / `constructor` / `prototype`); a model's stored value
// goes through its setter, as if typed (`model`). Written after each flush that changed them: an effect on a node the
// generator added to the path table for the state (`save`: every written path inside `$s<sid>` reaches it), or on the
// paths the model writes (the compiler made them dependencies too). Not written at mount (as main).
import { C, bind, mark, type Fn } from './core.js';
import { storage } from './env.js';
import { BAD_KEY } from '../../shared/keys.js';

const P = 'sn:';

/** The value stored under `k`, or undefined. */
const read = (k: string): unknown => {
  try {
    const v = storage()?.getItem(P + k);
    return v == null ? void 0 : JSON.parse(v);
  } catch { return void 0; }
};

/** Stores `v` under `k`. */
const write = (k: string, v: unknown) => {
  try { storage()?.setItem(P + k, JSON.stringify(v)); } catch { /* refused, or not JSON */ }
};

/** An effect on nodes `d` that stores what `v()` gives under `k`, from the first change on (not at mount). */
const keep = (k: string, d: number[], v: () => unknown) => {
  let on = 0;
  bind(d, () => on && write(k, v()));
  on = 1;
};

/** A persisted state's init (scope.ts `state`'s third argument): `init`'s object with the fields stored under `k`. */
export const kept = (init: Fn, k: string) => ($: any): object => {
  const o = init($), v = read(k) as any;
  if (v && typeof v == 'object') for (const f of Object.keys(o)) if (!BAD_KEY.test(f) && Object.hasOwn(v, f)) o[f] = v[f];
  return o;
};

/** In a persisted state's code: stores state `$s<sid>` under `k` after each flush a write inside it reached (node `n`). */
export const save = (k: string, sid: number, n: number): void => {
  const o = C.s['$s' + sid];
  keep(k, [n], () => o);
};

/** Elements whose model took its stored value (both passes run the mount; a row made again reads it again). */
const done = new WeakSet<Node>();

/**
 * A persisted model of element `el` (`data-sn-model` with `data-sn-persist="k"`): `s` its setter, `f` its value, `w`
 * the paths it writes. The stored value is set at once (its paths marked); then stored after each change.
 */
export function keepModel(el: Node, k: string, s: ($: any, v: unknown) => void, f: Fn, w: number[]): void {
  const $ = C.s, v = read(k);
  if (!done.has(el)) {
    done.add(el);
    if (v !== void 0) {
      try { s($, v); for (const n of w) mark(C.p, n, $); } catch (e) { C.p.err?.(e); }
    }
  }
  keep(k, w, () => f($));
}
