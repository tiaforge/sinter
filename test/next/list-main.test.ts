// The next back end's keyed lists against main's recorded output (test/next/fixtures/list-main.json): the same list of
// items, step by step, rendered by next/rt/list.ts (a hand-written make function standing for the generator's) must
// show the rows main's interpreter showed, in the same order, and keep the same elements: each row element after a
// step is the same one, or as new, as it was on main. Main's output was recorded at e0b01f90, the last commit where
// main ran (render() with `backend: 'main'`), from the steps of ./list-steps.ts; this replaces the differential test
// (test/next/list-differential.test.ts) that rendered both sides.
// Each sequence runs on the generic path (`ListDef.d`), as row code (`ListDef.r`) and, for lists without a key, as
// row code with the quick reconcile (`ListDef.q`). In this suite the build's flags are not defined, so the quick
// reconcile and the selection path are in (`__SN_QR__`, `__SN_SEL__`: list.ts `QR`, `SEL`).
import { afterEach, describe, expect, test } from 'vitest';
import { root, setText, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { list, type ListDef } from '../../src/next/rt/list.js';
import { change, mountOn } from './rt-page.js';
import { dup, itemsText, steps, type Kind } from './list-steps.js';
import recorded from './fixtures/list-main.json' with { type: 'json' };

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

const words = (s: string) => (s ? s.split(' ') : []);

/** The rows of `ul` now: their text, and each element's index in `before` (-1: new). */
const shot = (ul: Element, before: Element[]) => [...ul.children].map((e) => [e.textContent, before.indexOf(e)] as const);

/** `rc`: the template as row code, else the generic path (its rows' dependency node in `d`); `q`: with the quick reconcile */
function next(kind: Kind, seq: unknown[][], rc: boolean, q: boolean) {
  const s = { items: [] as unknown[] };
  const text = ($: any) => (kind == 'primitive' ? $.r : $.r.t);
  const def: ListDef = { i: 'r', ii: '$i0', k: kind == 'key' ? ($) => $.r.id : kind == 'fields' ? ['id'] : undefined, ...(rc ? { r: [(n) => [n], [[setText, text]], { 1: 1 }] } : { d: [1] }), ...(q ? { q: 1 } : {}) };
  const { pg, box } = mountOn('<ul><!--sn 1--><!--/sn--></ul>', ['<li></li>'], () => {
    tpl(0, (n) => txt(n, text, [1]));
    list(root(1)!, 0, () => s.items, [0], def);
  });
  const ul = box.querySelector('ul')!, out: Array<ReturnType<typeof shot>> = [];
  for (const items of seq) {
    const before = [...ul.children];
    s.items = items;
    change(pg, 0, 1);
    out.push(shot(ul, before));
  }
  return out;
}

const cases = recorded.cases as Array<{ kind: Kind; seed: number; steps: Array<[string, string]> }>;

test('the fixture: every kind, 6 seeds, 40 steps each', () => {
  expect(cases.map((c) => `${c.kind} ${c.seed} ${c.steps.length}`)).toEqual(
    (['key', 'fields', 'identity', 'primitive', 'runs'] as const).flatMap((k) => [1, 2, 3, 4, 5, 6].map((s) => `${k} ${s} 40`)));
});

describe('next/rt list.ts against main\'s recorded rows, random steps', () => {
  for (const { kind, seed, steps: want } of cases) for (const path of ['generic', 'row code', 'quick reconcile'] as const) {
    if (path == 'quick reconcile' && kind != 'identity' && kind != 'runs') continue;
    test(`${kind}, ${path}, seed ${seed}`, () => {
      const seq = steps(seed, kind);
      // the steps are the ones main rendered: main showed each step's items, in order
      expect(seq.map(itemsText).map((t, i) => [i, kind == 'primitive' ? words(t).map((x) => String(JSON.parse(x))).join(' ') : words(t).map((x) => x.slice(x.indexOf(':') + 1)).join(' ')]))
        .toEqual(want.map(([rows], i) => [i, rows]));
      // next changes the items in place as it goes: its own copy of the steps
      const got = next(kind, steps(seed, kind), path != 'generic', path == 'quick reconcile');
      expect(got.length).toBe(want.length);
      want.forEach(([rows, kept], i) => {
        // the text and order of every step
        expect([i, got[i]!.map((x) => x[0]).join(' ')]).toEqual([i, rows]);
        // the elements kept, where no object repeats (main keyed a repeated object by content there: content only)
        if (!dup(seq[i]!, kind) && !(i && dup(seq[i - 1]!, kind))) expect([i, got[i]!.map((x) => x[1]).join(' ')]).toEqual([i, kept]);
      });
    });
  }
});
