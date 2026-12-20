// The split on the next back end (task 1.12, docs/proposals/next-backend.md §2.1): the page's rest module (handlers,
// templates only an interaction or an error opens, plan.ts) apart from its first render. render()'s `split: 'late'`
// holds the rest module until the test delivers it (`rest()`): what happens before it arrives (events queued and
// replayed, a form or a handled link held, a plain link left alone, a branch whose template is the rest's waiting).
import { afterEach, describe, expect, test } from 'vitest';
import { cfg } from '../../src/next/rt/api.js';
import { memoryStorage, mockRequests, render } from '../../src/testing/index.js';
import { generatePage, type GenOpts } from '../../src/next/gen/index.js';
import { compileParts } from '../../src/compiler/index.js';
import type { TestApp } from '../../src/testing/next.js';

const late = { split: 'late' } as const;
const app = (r: { app: unknown }) => r.app as unknown as TestApp;
const text = (r: { root: ParentNode }, s: string) => r.root.querySelector(s)?.textContent ?? null;

afterEach(() => { cfg.request = []; });

describe('the split: before the rest module arrives', () => {
  test('a click on an element with handlers is queued, then replayed once, in order, as the rest module runs', async () => {
    const r = await render(`<main data-sn-state="{ n: 1, log: '' }"><button data-sn-on-click="n++; log = log + 'a'">+</button>
      <i data-sn-on-click="log = log + 'b'">b</i><p data-sn-text="n + log"></p></main>`, late);
    const b = r.root.querySelector('button')!;
    b.click();
    r.root.querySelector('i')!.click();
    b.click();
    await r.flush();
    expect(text(r, 'p')).toBe('1');
    app(r).rest();
    await r.flush();
    expect(text(r, 'p')).toBe('3aba');
    // after it: as usual
    b.click();
    await r.flush();
    expect(text(r, 'p')).toBe('4abaa');
  });

  test('a form sent before it: held, the handler replayed; sent after unless the handler prevents it', async () => {
    const r = await render(`<main data-sn-state="{ s: 0 }"><form id="a" data-sn-on-submit="$event.preventDefault(); s++"><button>go</button></form>
      <form id="b" data-sn-on-submit="s = s + 10"><button>go</button></form><p data-sn-text="s"></p></main>`, late);
    const a = r.root.querySelector<HTMLFormElement>('#a')!, b = r.root.querySelector<HTMLFormElement>('#b')!;
    const sent: string[] = [];
    a.submit = () => { sent.push('a'); };
    b.submit = () => { sent.push('b'); };
    const ea = new Event('submit', { bubbles: true, cancelable: true }), eb = new Event('submit', { bubbles: true, cancelable: true });
    a.dispatchEvent(ea);
    b.dispatchEvent(eb);
    expect([ea.defaultPrevented, eb.defaultPrevented]).toEqual([true, true]);
    app(r).rest();
    await r.flush();
    expect(text(r, 'p')).toBe('11');
    expect(sent).toEqual(['b']);
  });

  test('a link with handlers: a plain click is held and followed after the replay; a plain link is left alone', async () => {
    const r = await render(`<main data-sn-state="{ n: 0 }"><a id="h" href="/next" data-sn-on-click="n++">h</a>
      <a id="p" href="/plain">p</a><a id="s" href="/stay" data-sn-on-click="$event.preventDefault(); n = n + 10">s</a>
      <p data-sn-text="n"></p></main>`, late);
    const click = (id: string, o: MouseEventInit = {}) => {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, ...o });
      r.root.querySelector(id)!.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(click('#p')).toBe(false);
    expect(click('#h')).toBe(true);
    expect(click('#s')).toBe(true);
    // with a modifier key the browser opens it elsewhere: not held; the handler is replayed
    expect(click('#h', { ctrlKey: true })).toBe(false);
    app(r).rest();
    await r.flush();
    expect(text(r, 'p')).toBe('12');
    expect(r.navigations).toEqual([new URL('/next', document.baseURI).href]);
  });

  test('a same-page link clicked before it ran: held, then followed in the page once it ran, not loaded (split.ts `hold`)', async () => {
    // (WebKit in CI: the first click on such a link, after the first paint, before the rest module ran, loaded the page;
    // main's navigation was there from its mount)
    const r = await render(`<p data-sn-text="$url.page ?? '1'"></p><a id="p2" href="?page=2">2</a><a id="p3" href="?page=3">3</a>
      <a id="away" href="/other?page=2">away</a><a id="same" href="?">same</a><a id="new" href="?page=4" target="_blank">new</a>
      <a id="h" href="?page=5" data-sn-on-click="$event.preventDefault()">h</a>`, { ...late, url: 'http://localhost/' });
    const click = (id: string, o: MouseEventInit = {}) => {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, ...o });
      // (what the page leaves is stopped at the window: happy-dom would follow it)
      const stop = (x: Event) => x.preventDefault();
      let held = false;
      const w = document.defaultView!, rec = (x: Event) => { held = x.defaultPrevented; stop(x); };
      w.addEventListener('click', rec, { once: true });
      r.root.querySelector(id)!.dispatchEvent(e);
      w.removeEventListener('click', rec);
      return held;
    };
    // the browser's: another path, the same query, a target, a modifier key
    expect([click('#away'), click('#same'), click('#new'), click('#p2', { ctrlKey: true })]).toEqual([false, false, false, false]);
    // held, each followed in order; a link with handlers is held by the queue, as before (its handler prevents it)
    expect([click('#p2'), click('#p3'), click('#h')]).toEqual([true, true, true]);
    await r.flush();
    expect(r.url()).toBe('http://localhost/');
    expect(text(r, 'p')).toBe('1');
    app(r).rest();
    // (clicked again in a task after it ran)
    await r.advance(0);
    await r.settle();
    expect(r.navigations).toEqual([]);
    expect(r.url()).toBe('http://localhost/?page=3');
    expect(r.history()).toEqual(['http://localhost/', 'http://localhost/?page=2', 'http://localhost/?page=3']);
    expect(text(r, 'p')).toBe('3');
    // after it: same-page links as usual, nothing held
    expect(click('#p2')).toBe(true);
    await r.settle();
    expect(r.url()).toBe('http://localhost/?page=2');
  });

  test('navigate() to this page from a resource\'s `then`: in the page before the rest module ran, and after it (Caley mail)', async () => {
    // (Caley mail: the lists' `then` put the view in the URL with navigate(…, { replace: true }) before the rest module
    // ran; the browser loaded the page again, and every request of the first load was made twice)
    const requests = mockRequests({ 'GET /api/a': { v: 2 }, 'GET /api/b': { v: 3 } });
    const r = await render(`<sn-resource name="a" src="/api/a" then="navigate('?v=' + $result.v, { replace: true })"></sn-resource>
      <sn-resource name="b" src="/api/b" then="navigate('/other?v=' + $result.v)"></sn-resource>
      <p data-sn-text="$url.v"></p><button data-sn-on-click="navigate('?v=9')">x</button>`, { ...late, requests, url: 'http://localhost/' });
    await r.settle();
    // elsewhere: the browser's; this page: in the page (the first render has the same-page links: a \`then\` calls navigate())
    expect(r.navigations).toEqual(['http://localhost/other?v=3']);
    expect(r.url()).toBe('http://localhost/?v=2');
    expect(text(r, 'p')).toBe('2');
    // the rest module's handlers set the store functions anew: navigate() stays in the page
    app(r).rest();
    await r.flush();
    r.root.querySelector('button')!.click();
    await r.settle();
    expect(r.navigations).toEqual(['http://localhost/other?v=3']);
    expect(r.url()).toBe('http://localhost/?v=9');
    expect(text(r, 'p')).toBe('9');
  });

  test('…and from the paint pass (data the page has at once: `cache`), split or built whole: in the page', async () => {
    const html = `<sn-resource name="a" src="/api/a" cache then="navigate('?v=' + a.v, { replace: true })"></sn-resource>
      <p data-sn-text="$url.v"></p><button data-sn-on-click="navigate('?v=9')">x</button>`;
    const session = memoryStorage();
    const first = await render(html, { session, requests: mockRequests({ 'GET /api/a': { v: 1 } }), url: 'http://localhost/' });
    await first.settle();
    for (const o of [late, {}]) {
      const requests = mockRequests({ 'GET /api/a': { v: 1 } });
      const r = await render(html, { ...o, session, requests, url: 'http://localhost/' });
      await r.settle();
      expect(r.url()).toBe('http://localhost/?v=1');
      if (o == late) { app(r).rest(); await r.settle(); }
      r.root.querySelector('button')!.click();
      await r.settle();
      expect(r.navigations).toEqual([]);
      expect(r.url()).toBe('http://localhost/?v=9');
      expect(text(r, 'p')).toBe('9');
    }
  });

  test('a branch on state only handlers write opens from a queued click; its template is the rest module\'s', async () => {
    const html = `<main data-sn-state="{ open: false }"><button data-sn-on-click="open = !open">t</button>
      <template data-sn-if="open"><section><b data-sn-text="'shown'"></b></section></template></main>`;
    const r = await render(html, late);
    r.root.querySelector('button')!.click();
    await r.flush();
    expect(r.root.querySelector('section')).toBeNull();
    app(r).rest();
    await r.flush();
    expect(text(r, 'b')).toBe('shown');
  });

  test('queued input events are replayed with the value each had: typed, Enter, typed again (RealWorld e2e: the editor\'s tags)', async () => {
    const r = await render(`<main data-sn-state="{ tag: '', tags: [] }"><input data-sn-model="tag"
      data-sn-on-keydown-enter="tags = [...tags, tag]; tag = ''"><p data-sn-text="tags.join(',') + '|' + tag"></p></main>`, late);
    const i = r.root.querySelector('input')!;
    const type = (v: string) => { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    const enter = () => i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    type('test'); enter(); type('playwright'); enter(); type('x');
    app(r).rest();
    await r.flush();
    expect(text(r, 'p')).toBe('test,playwright|x');
    expect(i.value).toBe('x');
  });

  test('an error branch: a failed load asks for the rest module; the branch shows once it is there', async () => {
    const requests = mockRequests({ 'GET /api/a': { status: 500, body: { message: 'down' } } });
    const r = await render(`<sn-resource name="a" src="/api/a"></sn-resource><p data-sn-text="$meta.a.loading ? 'l' : 'd'"></p>
      <template data-sn-if="$meta.a.error"><em data-sn-text="'failed: ' + $meta.a.error.status"></em></template>`, { ...late, requests, errors: 'collect' } as never);
    await r.settle().catch(() => undefined);
    expect(text(r, 'p')).toBe('d');
    expect(r.root.querySelector('em')).toBeNull();
    app(r).rest();
    await r.flush();
    expect(text(r, 'em')).toBe('failed: 500');
  });
});

describe('rows of row code: handler marks made at the first event that reaches a row (events.ts `marks`)', () => {
  const rowsHtml = `<main data-sn-state="{ d: [{ id: 1 }, { id: 2 }, { id: 3 }], sel: 0, n: 0 }"><ul><template data-sn-for="x in d">
    <li data-sn-class="{ on: x.id === sel }"><a class="s" data-sn-on-click="sel = x.id" data-sn-text="x.id"></a><b class="r" data-sn-on-click="d.splice(d.indexOf(x), 1)">x</b></li></template></ul>
    <button id="sw" data-sn-on-click="d = [d[2], d[1], d[0]]">swap</button><p data-sn-text="sel + ':' + d.map((x) => x.id).join()"></p></main>`;
  /** the handler marks events.ts `on()` gives an element (jsdom keeps symbols of its own on elements) */
  const props = (el: Element) => ['snh', 'sns'].filter((k) => Object.hasOwn(el, k));
  const row = (r: { root: ParentNode }, id: number) => [...r.root.querySelectorAll('li')].find((l) => l.querySelector('a')!.textContent == '' + id)!;

  test('a made row has no property on its elements with handlers; one event marks only the row it reaches', async () => {
    const r = await render(rowsHtml);
    const els = [...r.root.querySelectorAll('li a, li b')];
    expect(els).toHaveLength(6);
    expect(els.flatMap(props)).toEqual([]);
    row(r, 2).querySelector('a')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('2:1,2,3');
    expect(props(row(r, 2).querySelector('a')!).length).toBeGreaterThan(0);
    expect([...row(r, 1).querySelectorAll('a, b'), ...row(r, 3).querySelectorAll('a, b')].flatMap(props)).toEqual([]);
  });

  test('after a reorder each row\'s handlers run in its own scope (a row reached before the move and one not)', async () => {
    const r = await render(rowsHtml);
    row(r, 1).querySelector('a')!.click();
    await r.flush();
    r.root.querySelector<HTMLElement>('#sw')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('1:3,2,1');
    row(r, 3).querySelector('a')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('3:3,2,1');
    expect(row(r, 3).className).toBe('on');
    row(r, 1).querySelector('a')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('1:3,2,1');
    row(r, 2).querySelector('b')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('1:3,1');
  });

  test('a click on a row before the rest module arrives is queued and replayed in that row\'s scope', async () => {
    const r = await render(rowsHtml, late);
    row(r, 3).querySelector('b')!.click();
    row(r, 2).querySelector('a')!.click();
    await r.flush();
    expect(text(r, 'p')).toBe('0:1,2,3');
    app(r).rest();
    await r.flush();
    expect(text(r, 'p')).toBe('2:1,2');
  });
});

describe('the split in generated code', () => {
  const gen = (html: string, split: boolean | string = '"/r.js"', o: GenOpts = {}) => {
    const parts = compileParts(`<html><head></head><body>${html}</body></html>`, {
      file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js',
      helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
    });
    return generatePage(parts, { split, todo: 'skip', ...o });
  };

  test('handlers and a closed branch go to the rest module; the first module calls split(page(…), url)', () => {
    const g = gen(`<main data-sn-state="{ open: false }"><button data-sn-on-click="open = !open">t</button>
      <template data-sn-if="open"><section>S</section></template></main>`);
    expect(g.code).toMatch(/split\(page\(PS, T, /);
    expect(g.code).toContain('"/r.js")');
    // (the rest module's template as rt/tree.ts data, not in the page's HTML; Trusted Types: no HTML from a string)
    expect(g.code).not.toContain('section');
    expect(g.html).not.toContain('<section>');
    expect(g.code).not.toMatch(/handlers/);
    expect(g.rest).toContain('tree(pg.T, { 0: [["section",["S"]]] });');
    expect(g.rest).toMatch(/import \{[^}]*handlers[^}]*\} from "@tiaforge-ui\/sinter\/next\/handlers"/);
    expect(g.rest).toMatch(/^export default \(pg\) => \{/m);
  });

  test('a page built whole (its rest file too small to split, a build): the templates its HTML leaves out (`dataT`) as rt/tree.ts data in its one module', () => {
    const html = `<main data-sn-state="{ open: false }"><button data-sn-on-click="open = !open">t</button>
      <template data-sn-if="open"><section>S</section></template></main>`;
    const g = gen(html);
    expect(g.dataT).toEqual([0]);
    const whole = gen(html, false, { dataT: g.dataT });
    expect(whole.code).toMatch(/import \{ tree \} from "@tiaforge-ui\/sinter\/next\/tree";/);
    expect(whole.code).toContain('const T = [];\ntree(T, { 0: [["section",["S"]]] });');
    expect(whole.rest).toBeUndefined();
  });

  test('a branch the first render may open stays in the first module; no split option, one module', () => {
    const html = `<main data-sn-state="{ open: true }"><button data-sn-on-click="open = !open">t</button>
      <template data-sn-if="open"><section>S</section></template></main>`;
    const g = gen(html);
    // (in the page's HTML, the first module's `T` 1 for it)
    expect(g.html).toMatch(/<template id="sn-t-0"><section>S<\/section><\/template>/);
    expect(g.rest).not.toContain('section');
    const one = gen(html, false);
    expect(one.rest).toBeUndefined();
    expect(one.code).toMatch(/handlers/);
    expect(one.code).not.toMatch(/split/);
  });

  test('plan: an inner state read from a persisted one, a resource `then` that sets a literal, an error branch', () => {
    const g = gen(`<div data-sn-state="{ saved: '' }" data-sn-persist="k"><main data-sn-state="{ q: saved, open: -1 }">
      <sn-resource name="w" src="/api/w" then="open = -1"></sn-resource>
      <button data-sn-on-click="open = 0">t</button>
      <template data-sn-if="open === 0"><section>S</section></template>
      <template data-sn-if="open === -1"><aside>A</aside></template>
      <template data-sn-if="$meta.w.error"><em>E</em></template></main></div>`);
    expect(g.rest).toContain('["section",["S"]]');
    expect(g.rest).toContain('["em",["E"]]');
    expect(g.html).toContain('<aside>A</aside>');
  });
});
