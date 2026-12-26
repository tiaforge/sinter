// Helpers the server runs (`sinter({ compute })`, docs/compute.md): the key of a call's arguments, the check of a
// result, and the browser's lookup of the results a server wrote into the page. One module for the three places that
// compute a key, so that they agree by construction: the build's compute module (`sinter-compute.mjs`, run by a
// server), a page's early file and its page module. Each bundles its own copy; only pages with such a call carry it.
//
// - An argument is keyed as memo() keys it (memo.ts `keyOf`: primitives, and plain objects and arrays of primitives,
//   one to one), and only then: any other argument has no key, and the call is the browser's, as without a server.
// - The key is short: a 64-bit hash of each argument's memo key (and a string's length), not the argument itself, so a
//   300 kB article is not in the page twice. A key that matches is the server's answer for those arguments.
// - In the browser a let is evaluated at every read: the lookup keeps, per helper and argument position, the last
//   string and its piece of the key, so an unchanged string is compared (`===`, the same string), not hashed again.
import { keyOf } from './memo.js';

/** a page's compute placeholders: its `data-sn` id, and the helper as a waiting let names it (lazy module index, export) */
export type ComputeSlots = Array<[id: number, module: number, name: string]>;

/** 64 bits of hash over `a` and then `b` (UTF-16 code units), as 16 hex digits */
function hash(a: string, b: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (const s of [a, b]) for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/** one argument's piece of the key, or null for an argument memo() does not key; a string's, without copying it */
export function argKey(v: unknown): string | null {
  if (typeof v == 'string') return hash(`s${v.length}:`, v) + ':' + v.length;
  const k = keyOf(v);
  return k === null ? null : hash(k, '');
}

/** per argument position, the last string keyed there and its piece */
export type LastStrings = Array<{ s: string; p: string } | undefined>;

/** the key of a call's arguments, or null when one of them has none; `last`: an unchanged string is not hashed again */
export function callKey(args: readonly unknown[], last?: LastStrings): string | null {
  let out = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i], l = last?.[i];
    let p: string | null;
    if (l && l.s === a) p = l.p;
    else {
      p = argKey(a);
      if (last && typeof a == 'string') last[i] = { s: a, p: p! };
    }
    if (p === null) return null;
    out += (i ? ',' : '') + p;
  }
  return out;
}

/**
 * Whether `v` is exactly what its JSON text parses back to: null, booleans, finite numbers but `-0`, strings, arrays
 * without holes or other properties, and plain objects of such values (own enumerable data properties, string keys).
 * Anything else (an `undefined` property, a Date, a Map, a function, a cycle) would come back as something else.
 */
export function plainJson(v: unknown, open = new Set<object>()): boolean {
  switch (typeof v) {
    case 'string': case 'boolean': return true;
    case 'number': return Number.isFinite(v) && !Object.is(v, -0);
    case 'object': break;
    default: return false;
  }
  if (v === null) return true;
  if (open.has(v)) return false;
  open.add(v);
  try {
    const proto = Object.getPrototypeOf(v), keys = Reflect.ownKeys(v);
    if (Array.isArray(v)) {
      if (proto !== Array.prototype || keys.length !== v.length + 1) return false;
      for (let i = 0; i < v.length; i++) if (!Object.hasOwn(v, i) || !plainJson(v[i], open)) return false;
      return true;
    }
    if (proto !== Object.prototype) return false;
    for (const k of keys) {
      const d = typeof k == 'string' ? Object.getOwnPropertyDescriptor(v, k) : undefined;
      if (!d || !d.enumerable || !('value' in d) || !plainJson(d.value, open)) return false;
    }
    return true;
  } catch {
    // (deeper than the stack: not checked, so not used)
    return false;
  } finally {
    open.delete(v);
  }
}

/**
 * The compute module's answer for one call (`sinter-compute.mjs`): the placeholder's JSON text `{"k":…,"v":…}`, or null
 * when the arguments have no key or the result is not plain JSON (`plainJson`). A helper that throws, throws.
 */
export function computeText(f: (...args: unknown[]) => unknown, args: unknown[]): string | null {
  const k = callKey(args);
  if (k === null) return null;
  const v = f(...args);
  // an async helper: no result, and its promise's rejection, later, must not end the server's process
  if (v != null && (typeof v == 'object' || typeof v == 'function')) {
    let then: unknown;
    try { then = (v as PromiseLike<unknown>).then; } catch { return null; }
    if (typeof then == 'function') { try { Promise.resolve(v).catch(() => {}); } catch { /* nothing to do */ } return null; }
  }
  return plainJson(v) ? JSON.stringify({ k, v }) : null;
}

/**
 * The browser's lookup (the early script's and the page module's): over the page's compute placeholders, read at the
 * first call (`text`: a placeholder's text, empty or null for none; it may throw, and is asked again at the next call),
 * a call's result by helper and key, or `undefined` when there is none (`hit` tells: a result may be anything JSON).
 * `bad`: a placeholder that is not JSON `{"k":…,"v":…}`.
 */
export function results(slots: ComputeSlots, text: (id: number) => string | null | undefined, bad: (name: string) => void) {
  let got: Map<string, { r: Map<string, unknown>; last: LastStrings }> | null = null;
  const read = () => {
    const m = new Map<string, { r: Map<string, unknown>; last: LastStrings }>();
    for (const [id, i, name] of slots) {
      const t = text(id)?.trim();
      // (`-`: a server wrote what is shown of it, and left the result out)
      if (!t || t == '-') continue;
      let o: any;
      try { o = JSON.parse(t); } catch { o = null; }
      if (!o || typeof o != 'object' || typeof o.k != 'string' || !('v' in o)) { bad(name); continue; }
      const h = i + ' ' + name;
      if (!m.has(h)) m.set(h, { r: new Map(), last: [] });
      m.get(h)!.r.set(o.k, o.v);
    }
    return m;
  };
  return {
    /** whether the page has any result for the helper */
    has: (i: number, name: string) => (got ??= read()).has(i + ' ' + name),
    /** the key the call's arguments have, if the page has a result under it */
    hit(i: number, name: string, args: unknown[]): { v: unknown } | null {
      const h = (got ??= read()).get(i + ' ' + name);
      const k = h && callKey(args, h.last);
      return k != null && h!.r.has(k) ? { v: h!.r.get(k) } : null;
    },
  };
}

/** how a job reads one resource's value off its JSON, as the browser has it: the `select` path, and `[]` for none of a list (`ls`) */
export type JobNeed = [select: string | null, ls: 0 | 1];

/**
 * One job of the compute module (`sinter-compute.mjs`'s `compute(fn, data)`): each resource's value as the browser reads
 * it off the same JSON (its `select` path), the call's arguments made from them (`args`, the build's code), and its
 * answer (`computeText`).
 */
export function runJob(f: (...args: unknown[]) => unknown, args: (d: unknown[]) => unknown[], needs: readonly JobNeed[], data: readonly unknown[]): string | null {
  const d = needs.map(([select, ls], i) => {
    let v: any = data[i];
    for (const k of select ? select.split('.') : []) v = v?.[k];
    return v ?? (ls ? [] : v);
  });
  return computeText(f, args(d));
}
