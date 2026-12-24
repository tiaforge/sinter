// Plain (JSON-like) data at build time: what counts as plain, frozen copies that can be shared, and plain data as code.
import { proc } from './proc.js';

/**
 * How deep plain data may nest. A constant tree a component library unrolls at build time is as deep as
 * its content: an email's HTML, a document's sections (each element is two levels: the node and its
 * children's array). The bound keeps a cycle, or a structure nothing renders, from being walked forever.
 */
const PLAIN_DEPTH = 1024;

/**
 * JSON-like data: what a literal state object holds. Walked with a stack, not recursion, so a deep
 * tree does not exhaust the call stack; an object reached twice (a shared subtree) is walked once
 * unless it is reached again less deep.
 */
export function plainData(v: unknown, heights?: Heights): boolean {
  if (scalarData(v)) return true;
  // (frozen data's height is known where it was frozen)
  const at = typeof v === 'object' && heightsOn() ? DEEP_FROZEN.get(v as object) : undefined;
  if (at !== undefined && at !== UNMEASURED && at <= PLAIN_DEPTH) return true;
  // (the worklist asks this of every level of a tree, each level a part of the one above: what is frozen is measured
  // once, and a walk that cannot tell, past the bound or through a cycle, is this one)
  if (heights) {
    // (one measured already, as `plainHeight` reads it first: no walk, and no table made for one)
    const known = at !== undefined && at !== UNMEASURED ? at : heights.get(v as object);
    if (known !== undefined && known >= 0 && known <= PLAIN_DEPTH) return true;
    let h = -1; try { h = plainHeight(v as object, 0, heights, new Map()); } catch { /* the walk below */ } if (h >= 0) return true;
  }
  const seen = new Map<object, number>();
  // (the values to look at and their depths, side by side: no pair made for each)
  const stack: unknown[] = [v], depths: number[] = [0];
  while (stack.length) {
    const x = stack.pop(), depth = depths.pop()!;
    if (scalarData(x)) continue;
    if (depth > PLAIN_DEPTH || typeof x !== 'object') return false;
    const at = seen.get(x as object);
    if (at !== undefined && at <= depth) continue;
    seen.set(x as object, depth);
    if (!Array.isArray(x)) {
      const proto = Object.getPrototypeOf(x);
      if (proto !== Object.prototype && proto !== null) return false;
    }
    const cs = Array.isArray(x) ? x : Object.values(x as object);
    for (let i = 0; i < cs.length; i++) { stack.push(cs[i]); depths.push(depth + 1); }
  }
  return true;
}

/** `plainData`'s scalars: null and the primitives JSON holds, and undefined */
function scalarData(x: unknown): boolean {
  if (x === null) return true;
  const t = typeof x;
  return t === 'string' || t === 'number' || t === 'boolean' || t === 'undefined';
}

/** the heights of frozen data (`plainHeight`'s `frozen`): only of data frozen at every depth, whose height cannot change */
type Heights = Map<object, number>;
/** frozen data's heights read where it was frozen (`DEEP_FROZEN`) unless `SN_FROZEN_HEIGHTS=0` (measured by each evaluation, as before) */
let heightsFlag: boolean | undefined;
const heightsOn = () => (heightsFlag ??= proc?.env.SN_FROZEN_HEIGHTS !== '0');
/**
 * How deep plain data nests below `x` (0: no object in it) when every path through it stays within `PLAIN_DEPTH` of
 * the root `plainData` was asked about (`depth`: how deep `x` is), else -1 (not plain data, too deep, or a cycle).
 * `frozen`: the heights of data frozen at every depth (`DEEP_FROZEN`), which cannot change, kept by the caller;
 * `seen`: this walk's other objects (-2 while on the path).
 */
function plainHeight(x: object, depth: number, frozen: Heights, seen: Map<object, number>): number {
  const fh = heightsOn() ? DEEP_FROZEN.get(x) : undefined;
  const known = fh !== undefined && fh !== UNMEASURED ? fh : frozen.get(x) ?? seen.get(x);
  if (known !== undefined) return known >= 0 && depth + known <= PLAIN_DEPTH ? known : -1;
  if (depth > PLAIN_DEPTH || typeof x !== 'object') return -1;
  seen.set(x, -2);
  const array = Array.isArray(x);
  if (!array) {
    const proto = Object.getPrototypeOf(x);
    if (proto !== Object.prototype && proto !== null) return -1;
  }
  let h = 0;
  for (const c of array ? x : Object.values(x)) {
    if (c === null || c === undefined || typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') continue;
    if (typeof c !== 'object') return -1;
    const ch = plainHeight(c, depth + 1, frozen, seen);
    if (ch < 0) return -1;
    if (ch + 1 > h) h = ch + 1;
  }
  if (DEEP_FROZEN.has(x)) { frozen.set(x, h); seen.delete(x); } else seen.set(x, h);
  return h;
}

/** Plain data (`plainData`) as a JavaScript expression that makes an equal value: `undefined`, `NaN`, `-0` and a `__proto__` key included; `<` escaped, for an inline script. */
export function jsLiteral(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') return JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  if (v === null || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(jsLiteral).join(', ')}]`;
  return `{ ${Object.entries(v as object).map(([k, x]) => `${k === '__proto__' ? '["__proto__"]' : jsLiteral(k)}: ${jsLiteral(x)}`).join(', ')} }`;
}

/** whether plain data reads back from JSON as it is: no `NaN`, infinity or `-0`, and no `undefined` but a field's */
export function jsonKeeps(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
  if (v === null || typeof v !== 'object') return v !== undefined;
  return Array.isArray(v) ? v.every(jsonKeeps) : Object.values(v).every((x) => x === undefined || jsonKeeps(x));
}

/** a value with only `fields` of each entry (a list's), or of the object itself */
export function pickFields(v: unknown, fields: string[]): unknown {
  const pick = (e: unknown) => (e && typeof e === 'object' && !Array.isArray(e) ? Object.fromEntries(fields.filter((f) => f in (e as object)).map((f) => [f, (e as Record<string, unknown>)[f]])) : e);
  return Array.isArray(v) ? v.map(pick) : pick(v);
}

/** values `deepFreeze` froze at every depth: build-time constants may share them without a copy */
/**
 * Data frozen at every depth, with its height as `plainHeight` measures it (how deep objects nest below it; `UNMEASURED`
 * when not known): frozen data cannot change, so its height is known where it is frozen, and `plainData` reads it there
 * instead of walking it again (a helper's tree is a list at every level, measured by every list the walk checks)
 */
export const DEEP_FROZEN = new WeakMap<object, number>();
const UNMEASURED = -2;
/** the height of children: one more than the highest object among them, `UNMEASURED` if one is */
const above = (h: number, ch: number) => (h === UNMEASURED || ch === UNMEASURED ? UNMEASURED : Math.max(h, ch + 1));

/**
 * A folded call's argument as the build keeps it for its cross check (`foldLog`): an object copied, a string or another
 * primitive as it is (a copy of one is the same value, and the post a call reads would be kept twice until the end)
 */
export const cloneArg = (x: unknown): unknown => (x !== null && typeof x === 'object' ? structuredClone(x) : x);

/**
 * Whether `v` is what `deepFreeze(structuredClone(v))` would make of it, as it is: frozen at every depth, every object a
 * plain object or a dense array of its realm's (`Object.prototype`, `Array.prototype`), every own property a string
 * key's enumerable data property (no getter, no symbol, no hole, an array nothing but its elements), and no cycle (a copy
 * keeps one, but the purity check's `JSON.stringify` throws on it). What it walks is marked frozen at every depth
 * (`DEEP_FROZEN`), as `deepFreeze` marks its copy, once the whole of it is known to be.
 */
export function frozenPlain(v: object): boolean {
  if (DEEP_FROZEN.has(v)) return true;
  const tree = frozenTree(v);
  if (tree !== null) return tree;
  // (with each object's height, `DEEP_FROZEN`: -1 is not plain)
  const done = new Map<object, number>(), path = new Set<object>(), all: object[] = [];
  const walk = (x: object): number => {
    const known = done.get(x) ?? DEEP_FROZEN.get(x);
    if (known !== undefined) return known;
    if (path.has(x) || !Object.isFrozen(x)) return -1;
    const proto = Object.getPrototypeOf(x), array = Array.isArray(x);
    if (proto !== (array ? Array.prototype : Object.prototype)) return -1;
    path.add(x);
    const keys = Reflect.ownKeys(x);
    const len = array ? (x as unknown[]).length : 0;
    if (array && keys.length !== len + 1) return -1;
    // (an array's own keys list its indexes first, ascending, then `length`, made with it, then any other string key and
    // the symbols: with one key more than its length and that one `length`, the rest are 0 to length - 1, every index
    // there and nothing else, and the keys are not read as numbers one by one; in another order, a proxy's, they are)
    const ordered = array && keys[len] === 'length';
    let h = 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      if (typeof k !== 'string') return -1;
      if (ordered && i === len) continue;
      if (array && !ordered && k === 'length') continue;
      if (array && !ordered && (String(+k >>> 0) !== k || +k >= len)) return -1;
      const d = Object.getOwnPropertyDescriptor(x, k)!;
      if (!('value' in d) || !d.enumerable) return -1;
      const c = d.value;
      if (c !== null && typeof c === 'object') { const ch = walk(c); if (ch === -1) return -1; h = above(h, ch); }
      if (typeof c === 'function' || typeof c === 'symbol' || typeof c === 'bigint') return -1;
    }
    path.delete(x);
    done.set(x, h);
    all.push(x);
    return h;
  };
  if (walk(v) === -1) return false;
  for (const x of all) DEEP_FROZEN.set(x, done.get(x)!);
  return true;
}

/**
 * `frozenPlain` of a tree, in one loop over its objects (a memoized parse of a document: over a thousand), however deep;
 * null, with nothing marked, for data that holds an object twice, or one marked without its height: the walk there
 * tells a cycle.
 */
export function frozenTree(v: object): boolean | null {
  // (each object, the place in `objects` of the one it is in, and its height, side by side; the loop adds to them)
  const objects: object[] = [v], ins: number[] = [-1], heights: number[] = [0], seen = new Set<object>(objects);
  for (let i = 0; i < objects.length; i++) {
    const x = objects[i]!, array = Array.isArray(x);
    if (!Object.isFrozen(x) || Object.getPrototypeOf(x) !== (array ? Array.prototype : Object.prototype)) return false;
    const keys = Reflect.ownKeys(x), len = array ? (x as unknown[]).length : keys.length;
    // (an array's own keys: its indexes, ascending, then `length`, then any other; in another order, a proxy's: the walk)
    if (array && (keys.length !== len + 1 || keys[len] !== 'length')) return keys.length !== len + 1 ? false : null;
    for (let j = 0; j < len; j++) {
      const k = keys[j]!;
      if (typeof k !== 'string') return false;
      const d = Object.getOwnPropertyDescriptor(x, k)!;
      if (!('value' in d) || !d.enumerable) return false;
      const c = d.value as unknown, t = typeof c;
      if (t === 'object' && c !== null) {
        const h = DEEP_FROZEN.get(c as object);
        if (h === UNMEASURED || seen.has(c as object)) return null;
        if (h !== undefined) { if (heights[i]! <= h) heights[i] = h + 1; continue; }
        seen.add(c as object);
        objects.push(c as object); ins.push(i); heights.push(0);
      } else if (t === 'function' || t === 'symbol' || t === 'bigint') return false;
    }
  }
  // (each object comes after the one it is in: from the last, a height is known once it is read)
  for (let i = objects.length - 1; i >= 0; i--) {
    const h = heights[i]!, up = ins[i]!;
    if (up >= 0 && heights[up]! <= h) heights[up] = h + 1;
    DEEP_FROZEN.set(objects[i]!, h);
  }
  return true;
}

/**
 * A `file:` value's frozen copy (`fileConstants`), made once for each value: a file's parsed value is one object for
 * every page and pass that reads it (`fileValue` keeps it by path and text, `select` reads a part of it), and nothing
 * writes it (the compile reads it; a page embeds it as JSON). Each pass copied and froze the whole of it again: ~12 ms a
 * pass on sinter-mail's 2,012-element email. A value made for one page (`order` sorts a list anew) is a new object, and
 * copied as before. `SN_FILE_COPY=0`: a copy per pass, as before.
 */
const FROZEN_COPY = new WeakMap<object, object>();
export function frozenCopy(v: object): object {
  if (proc?.env.SN_FILE_COPY === '0') return deepFreeze(structuredClone(v) as object);
  let c = FROZEN_COPY.get(v);
  if (!c) {
    FROZEN_COPY.set(v, c = deepFreeze(structuredClone(v) as object));
  }
  return c;
}

export function deepFreeze<T extends object>(v: T): T {
  freezeDeep(v);
  return v;
}
/** `deepFreeze`, its height the result (`DEEP_FROZEN`) */
function freezeDeep(v: object): number {
  DEEP_FROZEN.set(v, UNMEASURED);
  let h = 0;
  for (const x of Object.values(v)) if (x && typeof x === 'object') h = above(h, freezeDeep(x));
  DEEP_FROZEN.set(v, h);
  Object.freeze(v);
  return h;
}

/**
 * Plain data (`plainData`) as the worklist hands it to a row: a copy frozen at every depth, as
 * `deepFreeze(structuredClone(v))` makes, except that what is frozen at every depth already (a part of a `file:`
 * value, of a state's initial value, of a helper's result, of the row above's item) is shared, not copied again.
 * A row's item is a part of the item above it, so copying it at every level cost O(depth × size). `fresh`: an
 * object that must be copied all the same (a helper's result, which a helper call takes by reference otherwise:
 * `helperCalls`' `refOf`). An array with holes or other keys, and anything shared within the copied part, is copied
 * as `structuredClone` copies it.
 */
export function frozenData(v: unknown, fresh?: (x: object) => boolean): unknown {
  if (!v || typeof v !== 'object') return v;
  if (DEEP_FROZEN.has(v) && !fresh?.(v)) return v;
  let simple = true;
  const seen = new Set<object>();
  const scan = (x: unknown): void => {
    if (!simple || !x || typeof x !== 'object') return;
    if (DEEP_FROZEN.has(x) && !fresh?.(x)) return;
    if (seen.has(x) || (fresh?.(x) ?? false) || (Array.isArray(x) && !denseArray(x))) { simple = false; return; }
    seen.add(x);
    for (const c of Object.values(x)) scan(c);
  };
  scan(v);
  if (!simple) return deepFreeze({ v: structuredClone(v) }).v;
  const copy = (x: unknown): unknown => {
    if (!x || typeof x !== 'object' || DEEP_FROZEN.has(x)) return x;
    // (as `Object.fromEntries(Object.entries(x)…)` makes it: its own keys in their order, `__proto__` an own key too)
    let out: unknown[] | Record<string, unknown>, h = 0;
    const take = (c: unknown) => { const v = copy(c); if (v && typeof v === 'object') h = above(h, DEEP_FROZEN.get(v) ?? UNMEASURED); return v; };
    if (Array.isArray(x)) out = x.map(take);
    else {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(x)) {
        const v = take((x as Record<string, unknown>)[k]);
        if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); else o[k] = v;
      }
      out = o;
    }
    DEEP_FROZEN.set(out, h);
    return Object.freeze(out);
  };
  return copy(v);
}

/** an array with an element at every index and no other own keys (`map` copies it as `structuredClone` does) */
function denseArray(x: unknown[]): boolean {
  for (let i = 0; i < x.length; i++) if (!(i in x)) return false;
  return Object.keys(x).length === x.length;
}

export const isPrimitive = (v: unknown) => { const t = typeof v; return v == null || t === 'string' || t === 'number' || t === 'boolean'; };
