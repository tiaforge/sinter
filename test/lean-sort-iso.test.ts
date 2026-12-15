// src/lean/share.ts `sortBy`: two timestamps of the same accepted shape (`YYYY-MM-DD`, `YYYY-MM-DDTHH:MM:SSZ`,
// `YYYY-MM-DDTHH:MM:SS.sssZ`) are compared by code unit, without a collator: the order must be the numeric collation's
// in every locale. Anything else (another length, another shape) still goes to the collator.
import { expect, test } from 'vitest';
import { sortBy } from '../src/lean/share.js';

const LOCALES = [undefined, 'en', 'de', 'sv', 'th', 'ja', 'ar', 'zh', 'tr', 'fi', 'hi', 'fa', 'en-u-ka-shifted', 'de-u-co-phonebk', 'ar-u-nu-arab'];
const SHAPES = ['dddd-dd-dd', 'dddd-dd-ddTdd:dd:ddZ', 'dddd-dd-ddTdd:dd:dd.dddZ'];

// a deterministic generator, so a failure repeats
let seed = 12345;
const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
const fill = (shape: string) => shape.replace(/d/g, () => String(rnd(10)));
/** a pair of one shape: often sharing a prefix, so that they differ late, or equal */
const pair = (shape: string): [string, string] => {
  const a = fill(shape);
  const k = rnd(4) == 0 ? a.length : rnd(a.length + 1);
  return [a, a.slice(0, k) + fill(shape).slice(k)];
};
/** sortBy over the two values: -1, 0 or 1 by the order it gives (stable: equal stays [a, b]) and whether it made a collator */
const viaSort = (a: string, b: string, locale: string | undefined) => {
  let made = 0;
  const make = (l: string) => { made++; return new Intl.Collator(l || undefined, { numeric: true }); };
  const asc = sortBy([{ t: a }, { t: b }], 't', () => locale, make).map((r) => r.t);
  const desc = sortBy([{ t: a }, { t: b }], '-t', () => locale, make).map((r) => r.t);
  const sign = a === b ? 0 : asc[0] === a ? (desc[0] === b ? -1 : 0) : 1;
  return { sign, made };
};

test('same-shape timestamps sort as the numeric collation does, in every locale, without a collator', () => {
  for (const locale of LOCALES) {
    const coll = new Intl.Collator(locale, { numeric: true });
    for (const shape of SHAPES) for (let i = 0; i < 3000; i++) {
      const [a, b] = pair(shape);
      const want = Math.sign(coll.compare(a, b));
      const got = viaSort(a, b, locale);
      if (got.sign !== want || got.made) expect({ locale, a, b, got }).toEqual({ locale, a, b, got: { sign: want, made: 0 } });
    }
  }
});

test('anything else still goes to the collator', () => {
  const near = [
    ['2026-11-05T01:00:00.000Z', '2026-11-05T01:00:00Z'], // two accepted shapes, different lengths
    ['2026-11-05', '2026-11-05T01:00:00Z'],
    ['2026-11-05 01:00:00Z', '2026-11-05 02:00:00Z'], // a space for `T`
    ['2026-11-05T01:00:00+01:00', '2026-11-05T02:00:00+01:00'], // an offset for `Z`
    ['2026-11-05T01:00:00.000z', '2026-11-05T02:00:00.000z'],
    ['2026-11-05T01:00:00.00Z', '2026-11-05T02:00:00.00Z'], // two fraction digits
    ['2026-11-05T01:00:00.123456Z', '2026-11-05T02:00:00.123456Z'],
    ['20261105', '20261106'],
    ['2026/11/05', '2026/11/06'],
    ['+02026-11-05', '+02026-11-06'],
    ['２０２６-11-05', '２０２６-11-06'], // full-width digits
    ['2026-11-05\n', '2026-11-06\n'],
    ['b', 'a'],
  ];
  for (const [a, b] of near) {
    const coll = new Intl.Collator('en', { numeric: true });
    const got = viaSort(a, b, 'en');
    expect({ a, b, made: got.made, sign: got.sign }).toEqual({ a, b, made: 2, sign: Math.sign(coll.compare(a, b)) });
  }
});

test('a list mixing both still sorts by the collation (fast pairs agree with it)', () => {
  const coll = new Intl.Collator('sv', { numeric: true });
  const vals = ['2026-11-05', 'x10', '2026-11-05T01:00:00Z', 'x9', '2025-01-01T00:00:00.000Z', '2026-11-04', 'X1', '2024-12-31T23:59:59Z', '2026-11-05T01:00:00.001Z'];
  const got = sortBy(vals.map((t) => ({ t })), 't', () => 'sv').map((r) => r.t);
  expect(got).toEqual([...vals].sort(coll.compare));
});
