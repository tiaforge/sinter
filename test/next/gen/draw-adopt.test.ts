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

/** an element's HTML without the page's templates (`<template id="sn-…">`, placed per build) */
const bare = (e: Element): string => { const c = e.cloneNode(true) as Element; for (const t of c.querySelectorAll('template[id^="sn-"]')) t.remove(); return c.innerHTML; };

const RT = '@tiaforge-ui/sinter/next/';
const rt = import.meta.glob('../../../src/next/rt/*.ts', { eager: true }) as Record<string, object>;
const modules: Record<string, object> = Object.fromEntries(Object.entries(rt).map(([p, m]) => [RT + /([\w-]+)\.ts$/.exec(p)![1], m]));
modules['/src/lib/fmt.ts'] = { format: (x: unknown) => `<${x}>` };
modules['/src/math.ts'] = { twice: (n: number) => n * 2 };
modules['/src/crypto.ts'] = { sha256: async (s: string) => `#${s}` };
const sn$im = (s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })();
const g = globalThis as any;
// (a page with a server-event stream, `messages`: the mount opens it; nothing is sent here)
g.EventSource ??= class { readyState = 0; close() {} addEventListener() {} removeEventListener() {} };

const pages: core.Page[] = [];
afterEach(() => {
  for (const p of pages.splice(0)) core.destroy(p);
  document.body.innerHTML = '';
  setEnv(null);
  R.apis = [];
  g.sn$q = g.sn$T = g.sn$e = g.sn$t = undefined;
  localStorage.clear();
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
      // (signed in: a page that needs a session mounts)
      localStorage.setItem('jwt', 't');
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
      // (the same but for the draw build's mark on what handles `submit`, gen/index.ts `markSubmits`)
      expect(bare(b).replaceAll(' data-sn-s=""', '')).toBe(bare(a));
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
  expect(bare(b)).toBe(bare(a));
  expect([b.querySelector('b'), b.querySelector('i')]).toEqual([bb, ii]);
  expect(b.querySelector('b')!.textContent).toBe('after true');
  delete FIXTURES['d-reserve'];
});

// `data-sn-early="off"` on a component use (`NodeDef.lt`): the draw draws none of the use's values, branches or rows,
// another use of the same component as usual; the paint pass renders the left-out use and adopts the rest.
test('a component use with `data-sn-early="off"`: not drawn, its branch and rows the runtime\'s; another use drawn and adopted', () => {
  const card = '<template data-sn-props="{ n: number }"><section><b data-sn-text="n"></b><template data-sn-if="n > 0"><i data-sn-text="n * 2"></i></template><ul><template data-sn-for="x in [n, n + 1]" data-sn-key="x"><li data-sn-text="x"></li></template></ul></section></template>';
  const html = `<!doctype html><html><head><title>t</title></head><body><main data-sn-state="{ k: 1 }"><button data-sn-on-click="k++">k</button><x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card><x-card data-sn-with="{ n: k + 1 }"></x-card></main></body></html>`;
  FIXTURES['d-late'] = { html, components: { 'x-card': card } };
  try {
    const parts = () => compileFixture('d-late');
    const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts('d-late') };
    const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
    expect(d.drawReason).toBeUndefined();
    setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
    const alone = generatePage(parts(), opts), a = box(alone);
    mount(alone, a);
    const b = box(d);
    (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
    const [late, other] = b.querySelectorAll('section');
    // (its text: the build's first value, in the HTML)
    expect(late!.querySelectorAll('i, li').length).toBe(0);
    expect([other!.querySelector('b')!.textContent, other!.querySelector('i')!.textContent, [...other!.querySelectorAll('li')].map((l) => l.textContent)]).toEqual(['2', '4', ['2', '3']]);
    const drawn = [...other!.querySelectorAll('*')];
    mount(d, b);
    expect(bare(b).replaceAll(' data-sn-s=""', '')).toBe(bare(a));
    expect(late!.querySelector('b')!.textContent).toBe('1');
    for (const e of drawn) expect(b.contains(e)).toBe(true);
  } finally {
    delete FIXTURES['d-late'];
  }
});

// `$locale` (locale.ts): the page's language when the app sets no locale source (the runtime's `$lang`), drawn as such;
// with the app's source (`appLocale`) unknown before the runtime: a binding over it is the runtime's (its branch too),
// the rest drawn; a state's init over it gives no draw.
describe('`$locale` in the draw', () => {
  const L = (rt['../../../src/next/rt/helpers.ts'] as { L: { get?: () => string | undefined } }).L;
  afterEach(() => { L.get = undefined; });
  const body = '<main data-sn-state="{ n: 1 }"><button data-sn-on-click="n++">n</button><p data-sn-text="$locale + n"></p><template data-sn-if="$locale == \'de\'"><b data-sn-text="\'de\' + n"></b></template><i data-sn-text="n + 1"></i></main>';
  const run = (name: string, html: string, app: boolean, source?: () => string) => {
    FIXTURES[name] = { html };
    try {
      const parts = () => compileFixture(name, app ? { appLocale: true } : {});
      const opts = { format: 'function' as const, todo: 'skip' as const, ...(app ? { appLocale: true } : {}), ...fixtureOpts(name) };
      const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
      setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
      L.get = source;
      const alone = generatePage(parts(), opts), a = box(alone);
      mount(alone, a);
      L.get = source;
      const b = box(d);
      if (d.draw) (new Function('sn$im', d.draw)(sn$im) as (r: ParentNode) => unknown[])(b);
      const drawn = { p: b.querySelector('p')!.textContent, b: b.querySelector('b')?.textContent ?? null, i: b.querySelector('i')?.textContent ?? null };
      mount(d, b);
      expect(bare(b).replaceAll(' data-sn-s=""', '')).toBe(bare(a));
      return { d, drawn };
    } finally { delete FIXTURES[name]; }
  };
  test('`<html lang="de">`, no app source: drawn in it, as the runtime has it', () => {
    const { d, drawn } = run('d-loc', `<!doctype html><html lang="de"><head><title>t</title></head><body>${body}</body></html>`, false);
    expect(d.drawReason).toBeUndefined();
    expect(drawn).toEqual({ p: 'de1', b: 'de1', i: '2' });
  });
  test('the app\'s source: the bindings over `$locale` and their branch are the runtime\'s, the rest drawn', () => {
    const { d, drawn } = run('d-loc-app', `<!doctype html><html lang="de"><head><title>t</title></head><body>${body}</body></html>`, true, () => 'de');
    expect(d.drawReason).toBeUndefined();
    expect(d.draw).not.toContain('$locale');
    expect(drawn).toEqual({ p: '', b: null, i: '2' });
  });
  test('the app\'s source: a built-in formatter reads it too, so its binding is the runtime\'s', () => {
    const html = '<!doctype html><html lang="de"><head><title>t</title></head><body><main data-sn-state="{ n: 1234.5 }"><button data-sn-on-click="n++">n</button><p data-sn-text="number(n)"></p><i data-sn-text="n + 1"></i></main></body></html>';
    const { drawn } = run('d-loc-fmt', html, true, () => 'en');
    expect([drawn.p, drawn.i]).toEqual(['', '1235.5']);
  });
  test('no `<html lang>`, no source: the runtime\'s, as on main', () => {
    const { drawn } = run('d-loc-none', `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`, false);
    expect(drawn).toEqual({ p: '', b: null, i: '2' });
  });
  test('the app\'s source and a state\'s init over `$locale`: no draw', () => {
    const { d } = run('d-loc-init', '<!doctype html><html><head><title>t</title></head><body><main data-sn-state="{ l: $locale }"><button data-sn-on-click="l = \'x\'">n</button><p data-sn-text="l"></p></main></body></html>', true, () => 'fr');
    expect(d.draw).toBeNull();
    expect(d.drawReason).toContain('`$locale`');
  });
});

// `$meta.<name>.loadedAt` as a value over embedded data: the draw writes the drawing's time (`self.sn$t`), and the
// runtime's `now()` is that time in its paint pass (env.ts `now`): the text is adopted as drawn, not written again;
// a load after the mount has its own time. A page that only tests it (`loadedAt ? … : …`, `!loadedAt`) needs no such
// time: its draw writes none, and its first-render script has no handover (build/plugin.ts `__SN_CLOCK__`).
test('`loadedAt` as a value over embedded data: the runtime takes the drawing\'s time, the text stays', () => {
  const html = `<!doctype html><html><head><script type="application/json" data-sn-resource="c">{"c":[{"id":1}]}</script></head><body><sn-resource name="c" src="/api/c" select="c" key="id"></sn-resource><p data-sn-text="$meta.c.loadedAt ? $meta.c.loadedAt.getTime() : 'never'"></p></body></html>`;
  FIXTURES['d-at'] = { html };
  try {
    const parts = () => compileFixture('d-at');
    const d = generatePage(parts(), { format: 'function', todo: 'skip', draw: true, shareT: true, ...fixtureOpts('d-at') });
    expect(d.drawReason).toBeUndefined();
    expect(d.draw).toContain('self.sn$t = Date.now()');
    // (tested only: the browser's clock)
    FIXTURES['d-at'] = { html: html.replace("$meta.c.loadedAt ? $meta.c.loadedAt.getTime() : 'never'", "!$meta.c.loadedAt ? 'never' : $meta.c.loadedAt && $meta.c.error == null ? 'loaded' : 'failed'") };
    const tested = generatePage(parts(), { format: 'function', todo: 'skip', draw: true, shareT: true, ...fixtureOpts('d-at') });
    expect(tested.draw).toContain('loadedAt');
    expect(tested.draw).not.toContain('sn$t');
    FIXTURES['d-at'] = { html };
    // (the runtime's clock, an hour after the drawing)
    setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}), now: () => Date.now() + 3600e3 });
    // (the page's embedded data, in the document's head, where the draw and res-embed.ts read it)
    const h = document.createElement('div');
    h.innerHTML = /<head>([\s\S]*)<\/head>/.exec(d.html)![1]!;
    const data = [...h.querySelectorAll('script[data-sn]')];
    expect(data.length).toBe(1);
    document.head.append(...data);
    const b = box(d);
    (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
    const p = b.querySelector('p')!, drawn = p.textContent!, text = p.firstChild;
    expect(drawn).toMatch(/^\d+$/);
    expect(Math.abs(+drawn - Date.now())).toBeLessThan(60e3);
    mount(d, b);
    expect(p.textContent).toBe(drawn);
    expect(p.firstChild).toBe(text);
  } finally { delete FIXTURES['d-at']; for (const x of document.head.querySelectorAll('script[data-sn]')) x.remove(); }
});

// A component with a script fills its element after the paint pass, so the draw leaves it empty: drawn from the
// page-load cache, the branch around it would paint without it, and what follows it would move when the runtime fills
// it (RealWorld's article on a repeat visit: `<md-view>`, CLS 0.36). Such a page's draw does not read the cache: the
// branch is the runtime's, which renders it from the cache entry in one go. (A page without such a component draws
// from the cache: draw.test.ts, "the page-load cache: an entry".)
test('a cache entry over a component with a script: the draw leaves the branch to the runtime, which renders it whole', () => {
  const html = `<!doctype html><html><head><title>t</title></head><body><sn-resource name="doc" src="/api/doc" cache></sn-resource><main><template data-sn-if="doc"><h1 data-sn-text="doc.title"></h1><x-fill data-sn-with="{ v: doc.body }"></x-fill><p class="after">after</p></template></main></body></html>`;
  const fill = '<template data-sn-props="{ v: string }"><div class="fill"></div></template><script>export class XFill { }</script>';
  FIXTURES['d-cmp-cache'] = { html, components: { 'x-fill': fill } };
  modules['/src/components/x-fill.html.script.js'] = { XFill: class { declare root: Element; declare props: { v: string }; connected() { this.root.textContent = this.props.v; } } };
  try {
    const parts = () => compileFixture('d-cmp-cache');
    const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts('d-cmp-cache') };
    const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
    expect(d.drawReason).toBeUndefined();
    sessionStorage.setItem(`sn:c:${JSON.stringify(['/api/doc', null, null])}`, JSON.stringify({ t: Date.now(), items: { title: 'Cached', body: 'body' } }));
    setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
    const alone = generatePage(parts(), opts), a = box(alone);
    mount(alone, a);
    expect(a.querySelector('h1')!.textContent).toBe('Cached');
    const b = box(d);
    (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
    // nothing of the branch drawn: no frame with the title and `after` but not the component's content
    expect(b.querySelector('h1, .after')).toBeNull();
    mount(d, b);
    expect(bare(b)).toBe(bare(a));
  } finally {
    delete FIXTURES['d-cmp-cache'];
    delete modules['/src/components/x-fill.html.script.js'];
    sessionStorage.clear();
  }
});

// A resource's `then` runs when its data comes, embedded data included; the draw runs no `then`, so it draws such a
// resource without its embedded data (gen/index.ts `drawIR`): loading. The runtime then shows the data and runs `then`
// as without a draw, correcting what was drawn in the same task (CONTRACT.md "Draw pass" 4, 5). A cache entry is drawn
// (no `then` for data a cache showed, exec.ts): the same as the runtime's.
describe('`then` over cached or embedded data: the runtime shows the data (and runs `then` on embedded data)', () => {
  const html = (attrs: string) => `<!doctype html><html><head><title>t</title></head><body><main data-sn-state="{ n: 0 }"><button data-sn-on-click="n = 5">w</button>
<sn-resource name="accounts" src="/api/accounts" key="id" order="name"${attrs} then="n = $result ? $result.length : -1"></sn-resource>
<p data-sn-text="'n ' + n"></p><ul><template data-sn-for="a in accounts" data-sn-key="a.id"><li data-sn-text="a.name"></li></template></ul>
<template data-sn-if="$meta.accounts.loading"><p class="l">loading</p></template><p class="after">after</p></main></body></html>`;
  // (an entry is written sorted, as the data was)
  const items = [{ id: 2, name: 'b' }, { id: 1, name: 'a' }];
  for (const how of ['cache', 'embedded'] as const) test(how, () => {
    FIXTURES['d-then-x'] = { html: html(how == 'cache' ? ' cache' : '') };
    try {
      const parts = () => compileFixture('d-then-x', how == 'embedded' ? { embed: true } : {});
      const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts('d-then-x') };
      const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
      expect(d.drawReason).toBeUndefined();
      if (how == 'cache') sessionStorage.setItem(`sn:c:${JSON.stringify(['/api/accounts', null, null])}`, JSON.stringify({ t: Date.now(), items: [...items].reverse() }));
      else {
        const s = Object.assign(document.createElement('script'), { type: 'application/json', textContent: JSON.stringify(items) });
        s.setAttribute('data-sn', String(parts().ir.resources[0]!.data));
        document.head.append(s);
      }
      setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
      const alone = generatePage(parts(), opts), a = box(alone);
      mount(alone, a);
      expect(a.querySelector('ul')!.textContent).toBe('ab');
      // (`then` ran on the embedded data; the cache's entry is shown without a response: no `then`)
      expect(a.querySelector('p')!.textContent).toBe(how == 'cache' ? 'n 0' : 'n 2');
      const b = box(d);
      (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
      // embedded: drawn loading (no item, `then` not run); cached: the entry (and loading: it revalidates)
      expect(b.querySelector('ul')!.textContent).toBe(how == 'cache' ? 'ab' : '');
      expect(b.querySelector('.l')).not.toBeNull();
      expect(b.querySelector('p')!.textContent).toBe('n 0');
      const after = b.querySelector('.after');
      mount(d, b);
      expect(bare(b)).toBe(bare(a));
      expect(b.querySelector('.after')).toBe(after);
    } finally {
      delete FIXTURES['d-then-x'];
      sessionStorage.clear();
      for (const s of document.head.querySelectorAll('script[data-sn]')) s.remove();
    }
  });
});

// Next-page data (rt/prefetch.ts, rt/res-ahead.ts): a link followed after a hover, the page's data is in sessionStorage
// (`sn:p:`) and the runtime shows it at mount (and revalidates). The draw draws it too (e2e/navigation's item: its first
// paint, held for a morph, shows the prefetched title), and leaves the entry for the runtime to take.
describe('next-page data: drawn as the runtime shows it at mount', () => {
  const html = `<!doctype html><html lang="en" data-sn-path="/item/:id"><head><title>t</title></head><body>
<sn-resource name="item" src="/api/items/{$url.id}" select="item"></sn-resource>
<sn-resource name="tags" src="/api/tags" select="tags" key="id" total="count"></sn-resource>
<h1 data-sn-text="item?.title ?? ''"></h1><p class="l" data-sn-text="'loading ' + $meta.item.loading + ' ' + ($meta.item.loadedAt == null)"></p>
<ul><template data-sn-for="t in tags" data-sn-key="t.id"><li data-sn-text="t.name"></li></template></ul><b data-sn-text="$meta.tags.total"></b>
</body></html>`;
  const key = (u: string, s: string, t: string | null) => `sn:p:${JSON.stringify([u, s, t])}`;
  const cases: Array<[string, boolean, true | string[]]> = [['an entry under 30 s old', true, true], ['an entry too old: not shown', false, true], ['only `item` takes one (the build\'s list): `tags` is not drawn from its entry', true, ['item']]];
  for (const [what, fresh, ahead] of cases) {
    test(what, () => {
      FIXTURES['d-ahead'] = { html };
      try {
        const parts = () => compileFixture('d-ahead');
        const opts = { format: 'function' as const, todo: 'skip' as const, ...fixtureOpts('d-ahead'), ahead };
        const d = generatePage(parts(), { ...opts, draw: true, shareT: true });
        expect(d.drawReason).toBeUndefined();
        const t = Date.now() - (fresh ? 1000 : 31_000);
        const put = () => {
          sessionStorage.setItem(key('/api/items/2', 'item', null), JSON.stringify({ t, items: { title: 'Prefetched' }, total: null }));
          sessionStorage.setItem(key('/api/tags', 'tags', 'count'), JSON.stringify({ t, items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }], total: 7 }));
        };
        history.replaceState(null, '', '/item/2');
        setEnv({ href: () => 'http://localhost/item/2', fetch: () => new Promise<Response>(() => {}) });
        put();
        const alone = generatePage(parts(), opts), a = box(alone);
        mount(alone, a);
        expect(a.querySelector('h1')!.textContent).toBe(fresh ? 'Prefetched' : '');
        put();
        const b = box(d);
        (new Function('sn$im', d.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
        expect(b.querySelector('h1')!.textContent).toBe(fresh ? 'Prefetched' : '');
        expect(b.querySelector('b')!.textContent).toBe(fresh && ahead === true ? '7' : '');
        // (the entries are the runtime's to take)
        expect(sessionStorage.getItem(key('/api/items/2', 'item', null))).not.toBeNull();
        const nodes = [...b.querySelectorAll('*')];
        mount(d, b);
        expect(bare(b)).toBe(bare(a));
        for (const e of nodes) expect(b.contains(e)).toBe(true);
      } finally {
        delete FIXTURES['d-ahead'];
        sessionStorage.clear();
        history.replaceState(null, '', '/');
      }
    });
  }
});
