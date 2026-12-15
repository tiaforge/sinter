// @vitest-environment node
// What the generator writes compactly (src/next/gen/compact.ts, size lever 2): the path table without what the next
// runtime never reads gives `mark()` the same `{name}` values for every node of every fixture page.
import { describe, expect, test } from 'vitest';
import { pathTable } from '../../../src/next/gen/compact.js';
import { compactIR, type IR, type PathTable } from '../../../src/ir.js';
import { FIXTURES, compileFixture } from './fixtures.js';

/** core.ts `mark()`'s walk: the `{name}` values above node `w`, read from scope `s`. */
function values(ps: PathTable, w: number, s: Record<string, unknown>): string[] {
  const v: string[] = [];
  for (let n = w, k: string | undefined; n >= 0; n = ps.p[n]!) if ((k = ps.k?.[n])?.[0] == '{') v.unshift('' + s[k!.slice(1, -1)]);
  return v;
}

describe('path table (compact.ts)', () => {
  test.each(Object.keys(FIXTURES).filter((n) => n != 'static'))('%s: mark() reads the same {name} values', (name) => {
    const parts = compileFixture(name);
    const ps = (parts.ir.ps ? parts.ir : compactIR(parts.ir as IR)).ps!;
    const out = new Function(`return ${pathTable(ps)}`)() as PathTable;
    expect(out.r).toEqual(ps.r);
    expect(out.x).toEqual(ps.x);
    const s = new Proxy({}, { get: (_, k) => `<${String(k)}>` });
    for (let w = -1; w < ps.p.length; w++) expect(values(out, w, s)).toEqual(values(ps, w, s));
  });

  test('keeps a parent only below a {name} node; a dev table whole', () => {
    const ps: PathTable = { p: [-1, 0, 1, 2, -1, 4], k: { 1: '{$i0}', 2: '*', 4: '**' }, r: [0, [2]], x: { $url: 0 } };
    expect(pathTable(ps)).toBe('{"p":[,,1,2],"k":{"1":"{$i0}"},"r":[0,[2]],"x":{"$url":0}}');
    expect(pathTable({ ...ps, k: { 4: '**' } })).toBe('{"p":[],"r":[0,[2]],"x":{"$url":0}}');
    const dev = { ...ps, n: ['a', 'b', 'c', 'd', 'e', 'f'] };
    expect(pathTable(dev)).toBe(JSON.stringify(dev));
  });
});
