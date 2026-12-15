// The key memo() gives a call's arguments (src/memo.ts), and the key of a helper call the server runs
// (src/shared/compute-key.ts), so that both key exactly the same: one module both back ends' code imports.

const prim = (v: unknown): string | null => {
  switch (typeof v) {
    case 'undefined': return 'u';
    case 'boolean': return v ? 't' : 'f';
    case 'number': return `n${Object.is(v, -0) ? '-0' : String(v)};`;
    case 'bigint': return `b${String(v)};`;
    case 'string': return `s${v.length}:${v}`;
    case 'object': return v === null ? 'z' : null;
    default: return null;
  }
};

/** an own enumerable data property's value, or a marker that there is none */
const NONE = {};
const own = (o: object, k: PropertyKey): unknown => {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return d && 'value' in d && d.enumerable ? d.value : NONE;
};

/**
 * an argument's key, one to one, or null for one that calls through uncached. Internal: also the key of a helper
 * call the server runs (compute-key.ts), so that it keys exactly what memo() keys
 */
export function keyOf(v: unknown): string | null {
  const p = prim(v);
  if (p !== null || v === null || typeof v !== 'object') return p;
  const proto = Object.getPrototypeOf(v);
  const keys = Reflect.ownKeys(v);
  if (Array.isArray(v)) {
    if (proto !== Array.prototype) return null;
    // indexes and `length` only: an array with other properties (holes or not) calls through
    for (const k of keys) if (k !== 'length' && (typeof k !== 'string' || String(+k >>> 0) !== k || +k >= v.length)) return null;
    let out = `[${v.length}:`;
    for (let i = 0; i < v.length; i++) {
      if (!Object.hasOwn(v, i)) { out += 'h'; continue; }
      const x = own(v, i), k = x === NONE ? null : prim(x);
      if (k === null) return null;
      out += k;
    }
    return out + ']';
  }
  if (proto !== Object.prototype && proto !== null) return null;
  let out = proto === null ? '{0' : '{';
  for (const k of keys) {
    if (typeof k !== 'string') return null;
    const x = own(v, k), xk = x === NONE ? null : prim(x);
    if (xk === null) return null;
    out += `${k.length}:${k}${xk}`;
  }
  return out + '}';
}
