// The runtime's half of numbered dependency paths (src/paths.ts numbers them at build time): a reach entry decoded,
// whether a dirty path is inside a state scope, and the checks it leaves to the runtime. Pure, shared by both back ends (src/paths.ts re-exports it).
import type { PathTable } from '../ir.js';

/**
 * A runtime check of one reach entry:
 * - `[0, k, lit]`: the written path's `k`th `{…}` value equals `lit` (a segment the dependency names);
 * - `[1, name, k]`: with a scope, the reader's `name` (a loop index) loosely equals the `k`th value;
 * - `[2, name, lit]`: with a scope, the reader's `name` loosely equals `lit` (a segment the write names);
 * - `[3, t]`: the row's own element of template `t` was marked (written through a callback).
 */
export type Cond = [0, number, string] | [1, string, number] | [2, string, string] | [3, number];

/**
 * A reach entry as the table stores it: a dependency node reached without checks, or
 * `[node, flags, ...conditions]` (flags 1: a `**` ended the match) for one reached with checks.
 */
export type Entry = number | [number, 0 | 1, ...Cond[]];

/** Whether dirty path `d` (a node, -1 for none) is a change inside state scope `sid`: its top segment is `$s<sid>`. */
export const inState = (ps: PathTable, d: { w: number }, sid: number) => {
  let n = d.w;
  while (n >= 0 && ps.p[n]! >= 0) n = ps.p[n]!;
  return n >= 0 && n == ps.p[ps.x[`$s${sid}.**`]!];
};

/** A reach entry for the runtime: the dependency node, whether a `**` ended the match, and the checks left. */
export interface Reach { d: number; all: boolean; conds: Cond[] }
const NONE: Cond[] = [];
export const decode = (e: Entry): Reach => (typeof e == 'number' ? { d: e, all: false, conds: NONE } : { d: e[0], all: e[1] == 1, conds: e.slice(2) as Cond[] });

/** The checks that need no scope: a segment the dependency names, written as a scope value, is that value. */
export const passes = (e: Reach, v: string[]) => !e.conds.some((c) => c[0] == 0 && v[c[1]] !== c[2]);

/**
 * How a dirty path with values `v` reaches a dependency through entry `e` (whose scope-free checks
 * passed), the dependency's `{name}` segments read from scope `s` (any scope when absent): 0 not,
 * 1 only through a marked element (`~`) of the row, 2 it does. `marked(t, s)`: whether the row element
 * of template `t` in scope `s` was marked.
 */
export function level(e: Reach, v: string[], s: any, marked: (t: number, s: any) => boolean): number {
  if (!s) return e.all || !e.conds.some((c) => c[0] == 3) ? 2 : 1;
  for (const c of e.conds) {
    if (c[0] == 1 ? s[c[1]] != v[c[2]] : c[0] == 2 ? s[c[1]] != c[2] : c[0] == 3 && !marked(c[1], s)) return 0;
  }
  return 2;
}
