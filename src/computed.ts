// Helpers the server runs (`sinter({ compute })`, docs/compute.md): a waiting let's call of one, over embedded data,
// compiles to `$.$q(index, name, () => [args])`. It looks for its result in the page's compute placeholders (`ir.cp`), by
// helper and the key of the arguments it has now: a hit is that value (the same object at every read, deep-frozen as
// `memo()` freezes a result, so a component cannot tell it from the helper's own), and nothing loads; a miss is `$z`'s
// (lets.ts), as without a server (the module's function, or the let waits). A module of its own, imported only by the
// pages with such a call (compiler/index.ts): the key's hash and the lookup stay out of the runtime every page with a
// waiting let shares.
import type { App, Feature } from './runtime/app.js';
import { results, type ComputeSlots } from './compute-key.js';

/** a parsed JSON value, frozen at every depth (without recursion: a deep tree does not overflow the stack) */
function freeze(v: unknown): unknown {
  const todo = [v];
  while (todo.length) {
    const x = todo.pop();
    if (x && typeof x == 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const k in x) todo.push((x as any)[k]); }
  }
  return v;
}

const feature: Feature = {
  name: 'computed',
  install(app: App) {
    const page = app.page as any, doc = (app.root.ownerDocument ?? app.root) as Document;
    // (the placeholder read last: the one a bad result is in, which dev warning 39 names by its call)
    let id = 0;
    const r = results(app.ir.cp as ComputeSlots, (i) => doc.querySelector(`head > script[data-sn="${(id = i)}"]`)?.textContent, () => app.warn(39, id));
    page.$q = (i: number, name: string, a: () => unknown[]) => {
      // no result in the page for this helper: exactly `$z`'s call (the module, else the let waits before its arguments)
      if (!r.has(i, name)) return page.$z(i, name)(...a());
      let args: unknown[];
      // (arguments that throw: as `$z`'s call, which waits first while the module is on its way)
      try { args = a(); } catch (e) { page.$z(i, name); throw e; }
      const hit = r.hit(i, name, args);
      return hit ? freeze(hit.v) : page.$z(i, name)(...args);
    };
  },
};
export default feature;
