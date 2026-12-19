// Helpers the server runs (`sinter({ compute })`, docs/compute.md; main's src/computed.ts, the same behaviour): a
// waiting let's call of one compiles to `$.$q(index, name, () => [args])`. Its result is looked for in the page's
// compute placeholders (`IR.cp`) by helper and the key of the arguments it has now: a hit is that value (the same
// object at every read, deep-frozen as memo() freezes a result), and nothing loads; a miss is `$z`'s (lazy.ts `lets`),
// as without a server. A module of its own, imported only by pages with such a call: the key's hash and the lookup
// stay out of pages whose lets only wait.
import type { Page } from './core.js';
import { results, type ComputeSlots } from '../../shared/compute-key.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/** a parsed JSON value, frozen at every depth (without recursion: a deep tree does not overflow the stack) */
function freeze(v: unknown): unknown {
  const todo = [v];
  while (todo.length) {
    const x = todo.pop();
    if (x && typeof x == 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const k in x) todo.push((x as any)[k]); }
  }
  return v;
}

/** `$.$q` on page `pg`, over its placeholders `cp` (a dev build's: each with the helper as markup names it, fourth) (after lazy.ts `lets`: a miss is `$z`'s call). Once per page. */
export function computed(pg: Page, cp: ComputeSlots): void {
  const $ = pg.$;
  if ($.$q) return;
  const doc = ((pg.n as Node).ownerDocument ?? pg.n) as Document;
  // (a placeholder that is not a result: no result, and dev warning 39 naming the helper as markup does, which a dev
  // build's slot has fourth: gen/emit-lazy.ts)
  const r = results(cp, (i) => doc.querySelector(`head > script[data-sn="${i}"]`)?.textContent, (n, i) => DEV && pg.dv?.w(39, (cp.find((x) => x[0] == i) as unknown[] | undefined)?.[3] ?? n));
  $.$q = (i: number, name: string, a: () => unknown[]) => {
    // no result in the page for this helper: exactly `$z`'s call (the module, else the let waits before its arguments)
    if (!r.has(i, name)) return $.$z(i, name)(...a());
    let args: unknown[];
    // (arguments that throw: as `$z`'s call, which waits first while the module is on its way)
    try { args = a(); } catch (e) { $.$z(i, name); throw e; }
    const hit = r.hit(i, name, args);
    return hit ? freeze(hit.v) : $.$z(i, name)(...args);
  };
}
