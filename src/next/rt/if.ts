// `data-sn-if` / else and choice anchors (docs/proposals/next-backend.md §1.1, §1.2). SIGNATURES ONLY: implemented by
// task 1.2. See CONTRACT.md.
//
// An anchor is a start comment (`<!--sn 4-->` at the page level, `<!--sn-->` in a template) and its end, the first
// `<!--/sn-->` that closes no anchor nested in between; a branch's nodes are between them. In the paint pass the
// branch the condition picks is cloned (dom.ts `clone`), inserted and its make function run (writing values only); in
// the wire pass the anchor's effect finds the painted branch between the comments, runs the same make function on
// those nodes under the branch's own owner (core.ts `under`), and re-renders when the condition changes: the old
// branch's owner is dropped (core.ts `drop`), its nodes removed. A template whose make function is not registered
// yet (rest module) renders when it is (§2.1). A throwing condition keeps the branch shown.
import type { Fn } from './core.js';

const todo = (what: string): never => { throw new Error(`sinter: next/if ${what} is not implemented yet (task 1.2)`); };

/**
 * `data-sn-if`: template `t` while `f` is truthy, else template `z` (`data-sn-else`, `Binding.z`) or nothing. `f` is
 * the condition (main's `fns` entry), `d` its dependency nodes. Branch content runs in the anchor's scope.
 */
export function when(anchor: Node, t: number, f: Fn, d: number[], z?: number): void { todo('when'); }

/**
 * Choice (`<sn-component use>`, `Binding.k` `ch`): `f` returns `[case, props]` or null; template `c[case]` renders,
 * its scope a child of the anchor's with the props. A new case replaces the branch; the same case with new props
 * keeps it (its bindings read the props).
 */
export function choice(anchor: Node, c: number[], f: Fn, d: number[]): void { todo('choice'); }
