// `<sn-resource call="ns.fn(args)">` (docs/actions.md; main's src/call.ts and `createLoader`): a resource an action
// function feeds instead of a URL. The generator passes the arguments' function as the resource's URL function, and
// this extension makes each load the function's call: the identity of a load is its arguments' JSON (`call:[…]`; with
// none, the same values as the last arguments keep its identity, other ones get a fresh one), so the same arguments
// load nothing again and new ones abort the call they supersede (its context's `signal`). The arguments are passed as
// they are (a `File` too), not their JSON. What the function throws is the resource's `$meta.<name>.error` as main's: a
// `SinterError` as it is, anything else with status null.
import { SinterError, isAbort, send } from './req.js';
import type { ResExt } from './res.js';

/** The last argument of an action function (main's `CallContext`; `el`: none for a resource). */
export interface CallContext {
  signal: AbortSignal;
  request: typeof send;
  el: Element | null;
}

/** The extension (first in `o.x`: it changes what `r.w()` gives the others): `run` is the compiled call, `($a, $c) => fn(...$a, $c)`. */
export const call = (run: (args: any, c: CallContext) => unknown): ResExt => (r) => {
  const w = r.w;
  // `a`: the arguments of the URL made last, `i` its identity; `n`: fresh identities for arguments with no JSON
  let a: any, i = '', n = 0;
  r.w = () => {
    const v: any = w();
    if (v == null) return null;
    try { i = 'call:' + JSON.stringify(v); } catch {
      if (!(a?.length == v.length && v.every((x: unknown, j: number) => x === a[j]))) i = 'call:#' + ++n;
    }
    a = v;
    return i;
  };
  r.f = async (_, o) => {
    try { return await run(a, { signal: o.signal!, request: send, el: null }); } catch (e) {
      if (e instanceof SinterError || isAbort(e)) throw e;
      const d = (e instanceof Error ? e.message : typeof e == 'string' ? e : '') || null;
      throw new SinterError(null, e, d ?? String(e), d);
    }
  };
};
