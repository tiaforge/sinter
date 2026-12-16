/// <reference types="vite/client" />
// The draw pass end to end (CONTRACT.md "Draw pass"): for every fixture the draw emitter covers, the page's draw
// module draws into a container, then the page's first module, generated as a build generates it with a draw module
// (`shareT`: the templates the draw module carries are holes in its `T`, taken from `self.sn$T`), mounts on the same
// container and adopts what was drawn. The result must be what the first module alone (no draw module, its full `T`)
// renders in another container, every drawn node kept.
import { afterEach, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { generatePage, type GeneratedPage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts, FIXTURES } from './fixtures.js';

const RT = '@tiaforge-ui/sinter/next/';
const rt = import.meta.glob('../../../src/next/rt/*.ts', { eager: true }) as Record<string, object>;
const modules: Record<string, object> = Object.fromEntries(Object.entries(rt).map(([p, m]) => [RT + /([\w-]+)\.ts$/.exec(p)![1], m]));
modules['/src/lib/fmt.ts'] = { format: (x: unknown) => `<${x}>` };
modules['/src/math.ts'] = { twice: (n: number) => n * 2 };
modules['/src/crypto.ts'] = { sha256: async (s: string) => `#${s}` };
const sn$im = (s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })();
const g = globalThis as any;

const pages: core.Page[] = [];
afterEach(() => {
  for (const p of pages.splice(0)) core.destroy(p);
  document.body.innerHTML = '';
  setEnv(null);
  R.apis = [];
  g.sn$q = g.sn$T = g.sn$e = undefined;
});

const box = (gp: GeneratedPage): HTMLElement => {
  const b = document.createElement('div');
  b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(gp.html)![1]!;
  document.body.append(b);
  return b;
};
const mount = (gp: GeneratedPage, b: HTMLElement) => {
  const p = new Function('sn$im', 'sn$o', gp.code!)(sn$im, { root: b, wire: 'now', err: () => {} }) as core.Page;
  pages.push(p);
};

describe('a page drawn, then adopted by its first module (T shared)', () => {
  for (const name of Object.keys(FIXTURES)) {
    if (name == 'static') continue;
    const parts = () => compileFixture(name);
    const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts(name) };
    test(name, () => {
      const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
      if (!d.draw) return;
      setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
      const alone = generatePage(parts(), opts);
      // the templates the draw module carries are not in the first module's `T`
      if (d.drawT?.length) expect(d.code!.length).toBeLessThan(alone.code!.length);
      const a = box(alone);
      mount(alone, a);
      const b = box(d);
      (new Function('sn$im', d.draw)(sn$im) as (r: ParentNode) => unknown[])(b);
      expect(g.sn$T).toBeTruthy();
      const drawn = [...b.querySelectorAll('*')];
      mount(d, b);
      expect(g.sn$q).toBe(0);
      expect(b.innerHTML).toBe(a.innerHTML);
      // every drawn element is still the page's (adopted, or a root the draw wrote values on)
      for (const e of drawn) expect(b.contains(e)).toBe(true);
    });
  }
});

// DP-A's risk: a reserved-space placeholder (the `sn-reserve` element after a list whose data comes later) removes its
// own element when nothing will load. The draw module removes it too, before the paint pass runs. The compiler writes
// one only for a list of the page's own markup (found by `root()`, by id: no `at()` path counts it), never inside a
// template (checked here: so no template's paths can shift); at the page level, the page drawn and adopted is what the
// first module alone renders, and the nodes after it are kept.
test('a reserved-space placeholder that removes itself: none in templates; at the page level, adopted', () => {
  const css = { styles: [{ file: 'test.css', css: 'ul { margin: 0; padding: 0 } li { height: 20px }' }], paintCss: 'paint.css' } as object;
  const res = (when: string) => `<sn-resource name="people" src="/api/people" select="people" key="id" paginate="{ numbered: true, size: 3 }"${when}></sn-resource>`;
  const list = '<ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul>';
  const html = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
  FIXTURES['d-reserve'] = { html: html(`${res('')}<main data-sn-state="{ on: true }"><button data-sn-on-click="on = !on">t</button><template data-sn-if="on"><section>${list}<b data-sn-text="'after ' + on"></b></section></template></main>`) };
  const inTemplate = compileFixture('d-reserve', css);
  expect(inTemplate.html + JSON.stringify(inTemplate.ir)).not.toContain('sn-reserve');
  // at the page level, with a load that never starts (`when` false): removed at mount, by the draw and the paint pass
  FIXTURES['d-reserve'] = { html: html(`${res(` when="$url.x == 'y'"`)}<main data-sn-state="{ on: true }"><button data-sn-on-click="on = !on">t</button>${list}<b data-sn-text="'after ' + on"></b><i data-sn-attr="{ title: 'x' + on }">i</i></main>`) };
  const parts = () => compileFixture('d-reserve', css);
  expect(parts().html).toContain('sn-reserve');
  const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts('d-reserve') };
  const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
  expect(d.drawReason).toBeUndefined();
  setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
  const alone = generatePage(parts(), opts), a = box(alone);
  mount(alone, a);
  expect(a.querySelector('.sn-reserve')).toBeNull();
  const b = box(d);
  (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
  expect(b.querySelector('.sn-reserve')).toBeNull();
  const [bb, ii] = [b.querySelector('b'), b.querySelector('i')];
  mount(d, b);
  expect(b.innerHTML).toBe(a.innerHTML);
  expect([b.querySelector('b'), b.querySelector('i')]).toEqual([bb, ii]);
  expect(b.querySelector('b')!.textContent).toBe('after true');
  delete FIXTURES['d-reserve'];
});
