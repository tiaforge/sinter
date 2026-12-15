// A URL template compiled to code (`urlCode`, compiler/url-code.ts) makes the same string as `expand` fills it with
// (runtime/url.ts), or throws where `expand` throws: the early file's requests are built by the one and the page
// module's by the other, and the early file's response is handed over by URL. Random templates (literals with `?`,
// `&`, `=`, `/`, values side by side, whole query values) over random values (null, undefined, empty, lists with
// nulls, dot segments, unicode, `&`, `#`, `?`, `=`, spaces, numbers, booleans).
import { expect, test } from 'vitest';
import { urlCode } from '../src/compiler/url-code.js';
import { $hq, $hv, expand } from '../src/runtime/url.js';
import type { UrlTemplate } from '../src/ir.js';

const SEEDS = Number(process.env.SN_FUZZ_SEEDS ?? 3000);
const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const LITERALS = ['/api/', '/a', '/', 'x', '?', '?a=', '&b=', '&', '=', 'c', '?q=', '&limit=10', '-', '/comments', '?s=1', '&t=', 'é', '%20', '&&', '?&', '#', '#c-', '&k=v#h', '#a=', '?x#y'];
const VALUES: unknown[] = [null, undefined, '', 'a', 'a b', 'é', '..', '.', '&', '#', '?', '=', '/', 0, 7, false, true, [], ['x', null, 'y'], [null], ['.', '&'], ['é'], '😀', 'a&b=c#d'];

/** what the compiled code makes, or the error it throws */
const run = (code: string, vals: unknown[]) => {
  try { return new Function('$hv', '$hq', 'v', `return ${code};`)($hv, $hq, vals); } catch (e) { return { throws: (e as Error).message }; }
};
const viaExpand = (tpl: UrlTemplate, vals: unknown[]) => {
  try { return expand(tpl, vals, vals.map((_, i) => (v: unknown[]) => v[i])); } catch (e) { return { throws: (e as Error).message }; }
};

test('the compiled URL of a template is the string expand makes of it, over random templates and values', () => {
  let compiled = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed), pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
    const tpl: UrlTemplate = [pick(['/api/', '/', '/a?x=', '/a?'])];
    let n = 0;
    for (let k = 1 + Math.floor(r() * 6); k--;) tpl.push(r() < 0.5 ? n++ : pick(LITERALS));
    const code = urlCode(tpl, Array.from({ length: n }, (_, i) => `v[${i}]`));
    if (code == null) continue;
    compiled++;
    for (let t = 0; t < 8; t++) {
      const vals = Array.from({ length: n }, () => pick(VALUES));
      expect(run(code, vals), `seed ${seed}: ${JSON.stringify(tpl)} over ${JSON.stringify(vals)} (${code})`).toEqual(viaExpand(tpl, vals));
    }
  }
  // most templates compile
  expect(compiled).toBeGreaterThan(SEEDS / 3);
});

test('the shapes pages write compile, with no helper where nothing can be left out', () => {
  expect(urlCode(['/articles/', 0, '/comments'], ['a'])).toBe('"/articles/" + $hv(a) + "/comments"');
  expect(urlCode(['/articles?tag=', 0], ['t'])).toBe('"/articles" + $hq([["tag", t]])');
  expect(urlCode(['/a?q=x', 0, '&n=1'], ['v'])).toBe('"/a?q=x" + $hv(v, 1) + "&n=1"');
  expect(urlCode(['/user'], [])).toBe('"/user"');
  expect(urlCode(['/a?x=', 0, '#h'], ['v'])).toBe('"/a" + $hq([["x", v]]) + "#h"');
  expect(urlCode(['/a#x&', 0], ['v'])).toBeNull();
});
