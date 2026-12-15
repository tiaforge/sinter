// Keyed lists (docs/proposals/next-backend.md §1.4, §2.3). SIGNATURES ONLY: implemented by task 1.3 (reconcile) and
// task 1.21 (paint functions, lazy wiring). See CONTRACT.md.
import type { Fn } from './core.js';

const todo = (what: string): never => { throw new Error(`sinter: next/list ${what} is not implemented yet (task 1.3)`); };

/**
 * Row code of a simple template (value bindings and handlers only, one element, ≤ 32 values; §1.4): one watcher per
 * list, no effect per row.
 * - `make(rec, el)`: finds the row element's bound nodes and keeps them in `rec` (from a fresh clone, or from a row
 *   the paint pass drew);
 * - `update(rec, $, mask)`: writes the values whose bits are in `mask` (all bits: every value), in row scope `$`;
 * - `masks`: dependency node id → the bits of the values that read it;
 * - `h`: the handler ids of the template (the delegated listener finds them from the row);
 * - `paint(el, $)`: the paint pass's version (§2.3): writes every value into a fresh clone, keeps nothing.
 */
export type RowCode = [
  make: (rec: any[], el: Element) => void,
  update: (rec: any[], $: any, mask: number) => void,
  masks: Record<number, number>,
  h?: number[],
  paint?: (el: Element, $: any) => void,
];

/** What a list needs of its template (main's `TemplateDef` fields of a `for`). */
export interface ListDef {
  /** the item's name in the row scope, the index's name (absent: none), the internal index name (`$i<t>`) */
  i: string;
  x?: string;
  ii?: string;
  /** the key: a key function (`TemplateDef.key`, `$k`-escaped by the compiler's code) or the resource's key fields */
  k?: Fn | string[];
  /** row code for a simple template; absent: the generic path (the template's make function, one effect per binding) */
  r?: RowCode;
  /** the list is computed, not a path (`TemplateDef.dv`): kept rows render again when it is evaluated again */
  dv?: 1;
  /** a row binding reads the index (`TemplateDef.ri`): a row that only moved writes those again */
  ri?: 1;
}

/**
 * `data-sn-for`: one row of template `t` per item of `f`'s value (`d`: its dependency nodes), between the anchor's
 * comments, keyed by `def.k`. Rows run in a child scope of the anchor's with the item, index and `$i<t>`. Sets the
 * page's `mk` (core.ts: a row written through `$.$m`) and `$.$m` on the page scope. Reconciliation as §1.4.
 */
export function list(anchor: Node, t: number, f: Fn, d: number[], def: ListDef): void { todo('list'); }
