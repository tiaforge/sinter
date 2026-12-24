// A row's item as the first pass's worklist hands it to the row (`frozenData`, docs/proposals/redesign-notes/floor.md):
// frozen at every depth, sharing what is frozen already rather than copying it again at every level of a tree, and a
// copy where sharing could be seen (a helper's result, which a helper call takes by reference; an array with holes;
// an object reached twice).
import { describe, expect, test } from 'vitest';
import { compile, type CompileOptions } from '../../src/compiler/index.js';
import { DEEP_FROZEN, frozenData, frozenPlain, frozenTree, plainData } from '../../src/compiler/plain-data.js';

const frozenEverywhere = (v: unknown): boolean => !v || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(frozenEverywhere));

describe('frozenData', () => {
  test('a copy frozen at every depth, equal to structuredClone\'s', () => {
    const v = { a: [1, { b: 'x', c: null, d: undefined }], e: -0, f: { g: [[]] } };
    const out = frozenData(v);
    expect(out).not.toBe(v);
    expect(out).toStrictEqual(structuredClone(v));
    expect(Object.is((out as { e: number }).e, -0)).toBe(true);
    expect(frozenEverywhere(out)).toBe(true);
    expect(Object.isFrozen(v)).toBe(false);
  });

  test('what it froze is shared, whole or as a part of something new', () => {
    const once = frozenData({ children: [{ type: 'text', value: 'a' }, { type: 'text', value: 'b' }] }) as { children: object[] };
    expect(frozenData(once)).toBe(once);
    expect(frozenData(once.children[1])).toBe(once.children[1]);
    const props = frozenData({ node: once.children[0], tight: true }) as { node: object };
    expect(props.node).toBe(once.children[0]);
    expect(frozenEverywhere(props)).toBe(true);
  });

  test('a helper\'s result is copied, as is everything new around it', () => {
    const result = frozenData({ type: 'root', children: [] }) as object;
    const fresh = (x: object) => x === result;
    const a = frozenData(result, fresh);
    expect(a).not.toBe(result);
    expect(a).toStrictEqual(result);
    const b = frozenData({ doc: result }, fresh) as { doc: object };
    expect(b.doc).not.toBe(result);
    expect(b.doc).toStrictEqual(result);
  });

  test('holes, keys besides the indexes and an object reached twice: copied as structuredClone copies them', () => {
    const holes = [1, , 3];
    expect(frozenData(holes)).toStrictEqual(structuredClone(holes));
    expect(1 in (frozenData(holes) as unknown[])).toBe(false);
    const extra = Object.assign([1, 2], { index: 4 });
    expect((frozenData(extra) as { index?: number }).index).toBe(4);
    const shared = { x: 1 };
    const twice = frozenData({ a: shared, b: shared }) as { a: object; b: object };
    expect(twice.a).toBe(twice.b);
    expect(frozenEverywhere(twice)).toBe(true);
  });
});

describe('plainData with the heights of frozen data', () => {
  const deep = (n: number, leaf: unknown = 'x'): unknown => { let t = leaf; for (let i = 0; i < n; i++) t = { a: t }; return t; };
  test('the same answers as without, a part measured before included, at the bound too', () => {
    const heights = new Map<object, number>();
    const tree = frozenData(deep(1000)) as object;
    expect(plainData(tree, heights)).toBe(true);
    // (its height is known where it was frozen, `DEEP_FROZEN`, or measured into the evaluation's map: 999 either way)
    expect(heights.get(tree) ?? 999).toBe(999);
    // the part measured is 999 deep: under 24 more levels it is within the bound, under 26 past it
    for (const n of [24, 25, 26, 40]) {
      const v = deep(n, tree);
      expect(plainData(v, heights)).toBe(plainData(v));
    }
    expect(plainData(deep(24, tree), heights)).toBe(true);
    expect(plainData(deep(26, tree), heights)).toBe(false);
  });

  test('what is not plain data, and a cycle, are as without', () => {
    const heights = new Map<object, number>();
    const cyc: Record<string, unknown> = { n: 1 };
    cyc.self = cyc;
    for (const v of [{ d: new Date(0) }, [() => 1], cyc, { m: new Map() }, [Symbol('s')]]) expect(plainData(v, heights)).toBe(plainData(v));
  });
});

describe('frozenTree: a frozen tree checked in one loop', () => {
  /** the recursive walk's answer: what holds an object twice is not taken by the loop, and it comes to that before `v`'s parts */
  const walked = (v: object) => { const two = Object.freeze({}); return frozenPlain(Object.freeze([v, two, two])); };
  /** a value and its twin, the same by structure, of frozen and other things, by the numbers `next` gives */
  const twins = (next: (n: number) => number) => {
    const odd: Array<() => unknown> = [
      () => Object.freeze(new Date(0)), () => Object.freeze(new Map()), () => () => 1, () => Symbol('s'), () => 10n, () => ({ open: 1 }), () => [1],
      () => Object.freeze([1, , 3]), () => Object.freeze(Object.assign([1], { more: 1 })), () => Object.freeze(Object.create(null)), () => Object.freeze({ get a() { return 1; } }),
      () => Object.freeze({ [Symbol('k')]: 1 }), () => Object.freeze(Object.defineProperty({}, 'hidden', { value: 1 })), () => Object.freeze(new (class A { x = 1; })()),
    ];
    const plain: unknown[] = ['', 'text', 0, -0, 1.5, true, null, undefined, NaN];
    const make = (depth: number): [unknown, unknown] => {
      if (next(40) === 0) { const f = odd[next(odd.length)]!; return [f(), f()]; }
      if (depth === 0 || next(3) === 0) { const x = plain[next(plain.length)]; return [x, x]; }
      const parts = Array.from({ length: next(4) }, () => make(depth - 1));
      if (next(2)) return [Object.freeze(parts.map((x) => x[0])), Object.freeze(parts.map((x) => x[1]))];
      const of = (i: 0 | 1) => Object.freeze(Object.fromEntries(parts.map((x, k) => [`k${k}`, x[i]])));
      return [of(0), of(1)];
    };
    return make(6);
  };
  const objects = (v: unknown): object[] => (v && typeof v === 'object' ? [v, ...Object.values(v).flatMap(objects)] : []);

  test('says what the recursive walk says, and marks the same heights', () => {
    let seed = 7, yes = 0, no = 0;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 4000; i++) {
      const [a, b] = twins(next);
      if (!a || typeof a !== 'object') continue;
      const tree = frozenTree(a), old = walked(b as object);
      expect(tree, JSON.stringify([i, tree, old])).toBe(old);
      if (tree) { yes++; expect(objects(a).map((x) => DEEP_FROZEN.get(x))).toEqual(objects(b).map((x) => DEEP_FROZEN.get(x))); } else no++;
    }
    expect([yes > 500, no > 200]).toEqual([true, true]);
  });

  test('an object reached twice and a cycle are the recursive walk\'s to judge; nothing is marked', () => {
    const two = Object.freeze({ x: 1 }), twice = Object.freeze({ a: two, b: two }), cyc: Record<string, unknown> = { n: 1 };
    cyc.self = cyc;
    Object.freeze(cyc);
    for (const v of [twice, cyc]) { expect(frozenTree(v)).toBe(null); expect(DEEP_FROZEN.has(v)).toBe(false); }
    expect(DEEP_FROZEN.has(two)).toBe(false);
    expect([frozenPlain(twice), frozenPlain(cyc)]).toEqual([true, false]);
  });

  test('a tree deeper than the stack', () => {
    let t: object = Object.freeze({});
    for (let i = 0; i < 50_000; i++) t = Object.freeze({ a: t });
    expect(frozenTree(t)).toBe(true);
    expect(DEEP_FROZEN.get(t)).toBe(50_000);
    // (past the bound of what is embedded)
    expect(plainData(t)).toBe(false);
  });
});

const options = (extra: Partial<CompileOptions> = {}): CompileOptions => ({
  file: '/p/index.html', root: '/p', dev: false, prerender: true,
  helpers: { module: '/h.js', names: [], namespaces: {} },
  readFile: () => { throw new Error('missing'); },
  ...extra,
});
const bodyOf = (html: string) => /<body>([\s\S]*)<\/body>/.exec(html)![1]!;

describe('row items in the worklist', () => {
  test('a row cannot change its item, or the item of the row above, for the rows after it', () => {
    const out = compile('<!doctype html><html><head></head><body><div data-sn-state="{ t: [{ kids: [{ n: 1 }] }] }"><template data-sn-for="a in t"><template data-sn-for="b in a.kids"><i data-sn-text="(a.kids.push(b), b.n)"></i><b data-sn-text="a.kids.length"></b></template></template></div></body></html>', options());
    // (the push throws on the frozen item: that binding is the second pass's, which compiles it over a copy of its own)
    expect(bodyOf(out.html)).toBe('<div><i>1</i><b>1</b></div>');
  });

  test('nested rows over one constant tree read their parts as written', () => {
    const tree = "{ children: [{ v: 'a', children: [{ v: 'b', children: [] }] }, { v: 'c', children: [] }] }";
    const out = compile(`<!doctype html><html><head></head><body><div data-sn-state="{ t: ${tree} }"><template data-sn-for="x in t.children"><p data-sn-text="x.v"></p><template data-sn-for="y in x.children"><q data-sn-text="x.v + y.v"></q></template></template></div></body></html>`, options());
    expect(bodyOf(out.html)).toBe('<div><p>a</p><q>ab</q><p>c</p></div>');
  });
});
