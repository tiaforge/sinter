// Components' early renderers on the next back end (CONTRACT.md "Draw pass" 13): the draw module runs a use's
// `<name>.early.ts` where it draws the use, and the instance that adopts the root keeps what it built (`this.early`).
// Only a page whose draw draws such a use bundles the renderer; a page without one gets the draw it had.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { generatePage } from '../../src/next/gen/index.js';
import { render } from '../../src/testing/index.js';

const VIEW = '<template data-sn-props="{ text?: string | null }"><div class="v"></div></template>';
/** a page whose use is inside a branch over the embedded resource (a template instance the paint pass adopts) */
const PAGE = (data: string, extra = '') => `<!doctype html><html><head><script type="application/json" data-sn-resource="c">${data}</script></head><body>
  <sn-resource name="c" src="/api/c"></sn-resource>
  <main data-sn-state="{ n: 0 }"><template data-sn-if="c"><x-view data-sn-with="{ text: c.t + n }"></x-view></template><p id="after">after</p>${extra}<button data-sn-on-click="n++">+</button></main>
</body></html>`;

let log: string[] = [];
const fill = (root: Element, p: { text?: string | null }) => { log.push(`render ${p.text}`); const b = document.createElement('b'); b.textContent = p.text ?? ''; root.replaceChildren(b); };
class XView {
  declare early: boolean; declare root: HTMLElement; declare props: { text?: string | null };
  connected() { log.push(`connected ${this.early}`); if (!this.early) fill(this.root, this.props); }
  propsChanged() { log.push('changed'); fill(this.root, this.props); }
}

beforeEach(() => { log = []; vi.stubGlobal('fetch', () => new Promise(() => {})); });
afterEach(() => { vi.unstubAllGlobals(); });

test('drawn in a branch through the renderer, adopted: the same nodes, no second render; a later prop change renders', async () => {
  let drawn: Element | null = null, early = '';
  const r = await render(PAGE('{"t":"a"}'), {
    components: { 'x-view': VIEW }, scripts: { 'x-view': XView }, earlyRenderers: { 'x-view': fill },
    firstPaint: { afterDraw: () => { const v = document.querySelector('.v')!; early = v.innerHTML; drawn = v.firstElementChild; } },
  });
  await r.settle();
  const v = r.root.querySelector('.v')!;
  expect(early).toBe('<b>a0</b>');
  expect(v.firstElementChild).toBe(drawn);
  expect(log).toEqual(['render a0', 'connected true']);
  expect((v as any).snE).toBeUndefined();
  (r.root.querySelector('button') as HTMLButtonElement).click();
  await r.settle();
  expect(v.innerHTML).toBe('<b>a1</b>');
  expect(log.slice(2)).toEqual(['changed', 'render a1']);
});

test('a renderer that returns false: nothing marked, the script renders at mount', async () => {
  const r = await render(PAGE('{"t":"a"}'), { components: { 'x-view': VIEW }, scripts: { 'x-view': XView }, earlyRenderers: { 'x-view': () => false }, firstPaint: true });
  await r.settle();
  expect(log).toEqual(['connected false', 'render a0']);
  expect(r.root.querySelector('.v')!.innerHTML).toBe('<b>a0</b>');
});

// what the generator writes
const files = (early: boolean): Record<string, string> => ({
  '/p/src/components/x-view.html': VIEW,
  '/p/src/components/x-view.ts': 'export class XView { connected() { this.root.innerHTML = "…"; } }',
  ...(early ? { '/p/src/components/x-view.early.ts': 'export default () => {};' } : {}),
});
const gen = (html: string, early: boolean) => {
  const f = files(early);
  const parts = compileParts(html, { file: '/p/page.html', root: '/p', dev: false, prerender: true, componentNames: ['x-view'], readFile: (p) => { if (!(p in f)) throw new Error('missing'); return f[p]!; }, helpers: { module: null, names: [], namespaces: {} } });
  return { parts, page: generatePage(parts, { format: 'module', draw: true, shareT: true, split: true }) };
};

test('the draw imports the renderer and runs it only while the props\' resource is not loading', () => {
  const { parts, page } = gen(PAGE('{"t":"a"}'), true);
  expect(parts.scripts.map((x) => x.early)).toEqual(['/src/components/x-view.early.ts']);
  expect(page.draw).toMatch(/import \{ default as \w+ \} from "\/src\/components\/x-view\.early\.ts";/);
  expect(page.draw).toContain('.$meta["c"]?.loading);');
  // (the class is not in the draw: the props alone)
  expect(page.draw).not.toContain('$cm$x_view');
  expect(page.drawR).toBe(true);
});

test('a page without an early renderer: the same draw as before, nothing of renderers in it', () => {
  const without = gen(PAGE('{"t":"a"}'), false);
  expect(without.parts.scripts[0]!.early).toBeUndefined();
  expect(without.page.draw).not.toMatch(/snE|early\.ts/);
  expect(without.page.drawR).toBeUndefined();
  // a renderer whose use the draw does not draw (a closed dialog's content) is not bundled: the same draw
  const closed = (early: boolean) => gen(PAGE('{"t":"a"}').replace('<template data-sn-if="c"><x-view data-sn-with="{ text: c.t + n }"></x-view></template>', '<dialog><x-view data-sn-with="{ text: c.t }"></x-view></dialog>'), early).page;
  expect(closed(true).draw).toBe(closed(false).draw);
  expect(closed(true).drawR).toBeUndefined();
});

// (a use the draw draws whose props read a resource the first frame knows is loading (not embedded, not cached, not
// requested early, its URL known): `cr` would leave its root to the runtime, so the renderer is neither called nor
// bundled; the same use over the embedded data keeps it)
test('a use whose props wait for data the draw does not have: the renderer not bundled, the draw as without it', () => {
  const page = (embedded: boolean) => PAGE('{"t":"a"}').replace(/<script type="application\/json" data-sn-resource="c">.*?<\/script>/, embedded ? '$&' : '')
    .replace('<template data-sn-if="c"><x-view data-sn-with="{ text: c.t + n }"></x-view></template>', '<x-view data-sn-with="{ text: c?.t }"></x-view>');
  const waits = (early: boolean) => gen(page(false), early).page;
  expect(waits(true).draw).toBe(waits(false).draw);
  expect(waits(true).draw).not.toMatch(/early\.ts/);
  expect(waits(true).drawR).toBeUndefined();
  // (embedded: the renderer draws the use)
  expect(gen(page(true), true).page.draw).toMatch(/import \{ default as \w+ \} from "\/src\/components\/x-view\.early\.ts";/);
  // (a token or a URL the build does not know: the draw cannot tell, the renderer stays)
  const unknown = page(false).replace('src="/api/c"', 'src="/api/c?q={$url.q}"');
  expect(gen(unknown, true).page.draw).toMatch(/x-view\.early\.ts/);
});
