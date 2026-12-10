// @vitest-environment node
// The key of a helper call the server runs (src/compute-key.ts, docs/compute.md) against memo()'s key (memo.ts `keyOf`):
// random argument lists of look-alike primitives, plain objects and arrays of them in other orders, with holes, a null
// prototype, and some memo() does not key. Two lists have the same key exactly when memo() keys each argument alike;
// a list memo() does not key has none; the lookup's kept strings give the key computed afresh. And what a result must
// be to be written into the page (`plainJson`, `computeText`). `SN_MEMO_SEEDS` (default 200).
import { expect, test } from 'vitest';
import { keyOf } from '../src/memo.js';
import { argKey, callKey, computeText, plainJson, results, runJob, type LastStrings } from '../src/compute-key.js';

const SEEDS = Number(process.env.SN_MEMO_SEEDS ?? 200);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const PRIMS: unknown[] = [0, -0, 1, 1.5, NaN, Infinity, -Infinity, '', '0', '-0', 'NaN', 'a', 'ab', 's1:a', 's2:ab', ':', 'u', 'z', 's', 'as', 'sb', 'n1;', '[1:n1]', '{1:a', true, false, null, undefined, 0n, 7n];

/** a random argument: primitives, plain objects or arrays of them (holes, a null prototype), now and then one memo() does not key */
function value(r: () => number): unknown {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const x = r();
  if (x < 0.4) return pick(PRIMS);
  if (x < 0.65) {
    const a: unknown[] = [];
    const n = Math.floor(r() * 4);
    for (let i = 0; i < n; i++) if (r() < 0.85) a[i] = pick(PRIMS);
    a.length = n;
    if (r() < 0.1) (a as unknown as Record<string, unknown>).tag = pick(PRIMS);
    return a;
  }
  if (x < 0.9) {
    const keys = ['a', 'b', 'a1:b', '', 'length', '__proto__'].filter(() => r() < 0.5);
    if (r() < 0.5) keys.reverse();
    const o = r() < 0.15 ? Object.create(null) : {};
    for (const k of keys) Object.defineProperty(o, k, { value: pick(PRIMS), enumerable: true, writable: true, configurable: true });
    return o;
  }
  // a long string (the article's body), and one memo() does not key
  return r() < 0.5 ? 'x'.repeat(Math.floor(r() * 3)) + 'body '.repeat(200 + Math.floor(r() * 2)) : { a: [pick(PRIMS)] };
}

test('one to one with memo()\'s key, argument by argument, list by list', () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    const lists = Array.from({ length: 24 }, () => Array.from({ length: 1 + Math.floor(r() * 3) }, () => value(r)));
    for (const a of lists) for (const b of lists) {
      const ka = a.map(keyOf), kb = b.map(keyOf);
      const memoSame = ka.length === kb.length && ka.every((k, i) => k !== null && k === kb[i]);
      const x = callKey(a), y = callKey(b);
      expect(x === null, `seed ${seed}: a list has a key iff memo() keys each argument`).toBe(ka.some((k) => k === null));
      if (x !== null && y !== null) expect(x === y, `seed ${seed}: ${String(x)} / ${String(y)}`).toBe(memoSame);
    }
    for (const v of lists.flat()) {
      const k = argKey(v);
      expect(k === null).toBe(keyOf(v) === null);
      // short: a fixed size per argument (a string's length besides), not the argument
      if (k !== null) expect(k.length).toBeLessThanOrEqual(16 + (typeof v === 'string' ? 1 + String(v.length).length : 0));
    }
  }
});

test('the lookup\'s kept strings: the same key as computed afresh, an unchanged string not hashed again', () => {
  const r = rng(7), last: LastStrings = [];
  for (let i = 0; i < 500; i++) {
    const args = [r() < 0.5 ? 'a b' : 'a  b', value(r)];
    expect(callKey(args, last)).toBe(callKey(args));
  }
  // the same string object: its piece of the key is the one kept (a changed piece would show if it were hashed again)
  const body = 'z'.repeat(300_000);
  callKey([body], last);
  last[0]!.p = 'kept';
  expect(callKey([body], last)).toBe('kept');
  expect(callKey([body + '!'], last)).not.toBe('kept');
});

test('what a result must be to go into the page: exactly what its JSON text parses back to', () => {
  for (const v of [null, true, 0, 1.5, -2, '', 'x', [], [1, 'a', [null]], { a: 1, b: [{ c: 'd' }] }, { __proto__x: 1 }]) expect(plainJson(v), JSON.stringify(v)).toBe(true);
  const holes: unknown[] = [1];
  holes.length = 3;
  const tagged = Object.assign([1], { tag: 1 }), cyc: Record<string, unknown> = {};
  cyc.self = cyc;
  for (const v of [undefined, -0, NaN, Infinity, 1n, () => 1, Symbol('s'), new Date(0), new Map(), Object.create(null), { a: undefined }, holes, tagged, cyc, { get a() { return 1; } }, [undefined]]) {
    expect(plainJson(v)).toBe(false);
  }
  // the same object twice is no cycle
  const o = { a: 1 };
  expect(plainJson({ x: o, y: [o, o] })).toBe(true);
  expect(computeText((s) => ({ s }), ['a'])).toBe(JSON.stringify({ k: callKey(['a']), v: { s: 'a' } }));
  expect(computeText(() => new Date(0), ['a'])).toBeNull();
  expect(computeText(() => 1, [{ a: [1] }])).toBeNull();
  expect(() => computeText(() => { throw new Error('boom'); }, ['a'])).toThrow('boom');
});

test('an async helper has no result, and its promise rejecting later ends nothing (no unhandled rejection)', async () => {
  const rejected: unknown[] = [], on = (e: unknown) => { rejected.push(e); };
  process.on('unhandledRejection', on);
  try {
    expect(computeText(async () => { throw new Error('later'); }, ['a'])).toBeNull();
    expect(computeText(() => new Promise((_, no) => setTimeout(() => no(new Error('later')), 5)), ['a'])).toBeNull();
    // a thenable that is not a promise, and one whose `then` throws
    expect(computeText(() => ({ then: (_: unknown, no: (e: unknown) => void) => no(new Error('later')) }), ['a'])).toBeNull();
    expect(computeText(() => ({ get then() { throw new Error('getter'); } }), ['a'])).toBeNull();
    await new Promise((ok) => setTimeout(ok, 30));
  } finally { process.off('unhandledRejection', on); }
  expect(rejected).toEqual([]);
});

test('a job reads each resource as the browser does: its `select` path, `[]` for a list with none', () => {
  const f = (...a: unknown[]) => a;
  expect(JSON.parse(runJob(f, (d) => [d[0], d[1]], [['data.items', 0], [null, 1]], [{ data: { items: [1] } }, null])!).v).toEqual([[1], []]);
  // a path the data does not have: `undefined`, as in the browser (and a result with `undefined` in it is none)
  expect(JSON.parse(runJob((x) => String(x), (d) => [(d[0] as { a?: string })?.a], [['x', 0]], [{}])!)).toEqual({ k: callKey([undefined]), v: 'undefined' });
  expect(runJob(f, (d) => [d[0]], [['x', 0]], [{}])).toBeNull();
});

test('the browser\'s lookup: by helper and key; empty is none; invalid JSON is reported and ignored; a throwing read is asked again', () => {
  const bad: string[] = [];
  let tries = 0;
  const texts: Record<number, string | null> = { 1: JSON.stringify({ k: callKey(['a']), v: { n: 1 } }), 2: '', 3: '{nope', 4: null };
  const r = results([[1, 0, 'parse'], [2, 0, 'other'], [3, 1, 'parse'], [4, 1, 'more']], (id) => { if (tries++ === 0) throw new Error('not yet'); return texts[id]; }, (n) => bad.push(n));
  expect(() => r.has(0, 'parse')).toThrow('not yet');
  expect(r.has(0, 'parse')).toBe(true);
  expect(r.has(0, 'other')).toBe(false);
  expect(r.has(1, 'parse')).toBe(false);
  expect(bad).toEqual(['parse']);
  const hit = r.hit(0, 'parse', ['a']);
  expect(hit?.v).toEqual({ n: 1 });
  // the same object at every read
  expect(r.hit(0, 'parse', ['a'])!.v).toBe(hit!.v);
  expect(r.hit(0, 'parse', ['b'])).toBeNull();
  expect(r.hit(0, 'parse', [{ a: [1] }])).toBeNull();
});
