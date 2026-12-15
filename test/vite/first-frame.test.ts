// @vitest-environment node
// The first frame (docs/spec.md, "The first frame"; src/lean/ff.ts): with `head: 'async'`, a page whose first render
// needs no request its script makes (its data embedded by a server, or none) gets a first-frame script, which draws that
// render before the shared runtime and the page's script (both `defer`) have run. Checked on built files (which pages
// get one, the tags, the dictionary file, `head: 'block'` unaffected) and in Chromium on the built site, a server
// filling the embedded data as sinter-axum does: the first frame is the page's first render, node for node; clicks and
// submits before the page's script, on a button, a row's button, a row's form and a link, run once after it; images in
// rows are not loaded again; swaps into and out of such a page.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Browser, Page } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-first-frame-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// thirty messages a row's helper shows: the page's dictionary goes into a file of its own, which the first frame loads
const N = 30, fill = (i: number) => `fill_${String(i).padStart(2, '0')}`;
const messages = (lang: 'en' | 'de') => Object.fromEntries(Array.from({ length: N }, (_, i) => [fill(i), `${lang} text number ${i}, long enough to count`]));
const page = (body: string, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title>${head}</head>${body}</html>\n`;
// a 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ITEMS = { items: [{ id: 'b', name: 'Beta', img: '/img/b.png', n: 3 }, { id: 'a', name: 'Alpha', img: '/img/a.png', n: 1 }, { id: 'c', name: 'Gamma', img: '/img/c.png', n: 2 }] };
const LIST = `<body data-sn-state="{ n: 0, sel: '', subs: 0, open: false, key: 'name' }">
<sn-resource name="items" src="/api/items" select="items" key="id" order="name" type="any"></sn-resource>
<sn-resource name="more" src="/api/more" when="open" type="any"></sn-resource>
<p id="n" data-sn-text="'n ' + n"></p><button id="inc" data-sn-on-click="n++">+</button>
<p id="sel" data-sn-text="'sel ' + sel"></p><p id="subs" data-sn-text="'subs ' + subs"></p>
<p id="state" data-sn-text="$meta.items.loading ? 'loading' : items.length + ' items'"></p>
<ul id="rows"><template data-sn-for="it in items"><li data-sn-class="{ on: sel == it.id }"><img data-sn-attr="{src: it.img}" alt=""><button class="pick" data-sn-on-click="sel = it.id" data-sn-text="label(it.n)"></button><span class="name" data-sn-text="it[key]"></span><form class="f" data-sn-on-submit="$event.preventDefault(); subs++"><button class="go">go</button></form><a class="to" data-sn-href="/other?id={it.id}">open</a></li></template></ul>
<template data-sn-if="open"><p id="more" data-sn-text="more"></p></template>
<a id="away" href="/other">away</a>
</body>`;
const FILES: Record<string, string> = {
  'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en', 'de'] }),
  'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
  'messages/en.json': JSON.stringify(messages('en')),
  'messages/de.json': JSON.stringify(messages('de')),
  'src/sinter.helpers.ts': `import { m } from '@tiaforge-ui/sinter/messages';\nconst all = (): string[] => [${Array.from({ length: N }, (_, i) => `m.${fill(i)}()`).join(', ')}];\nexport const label = (n: number): string => all()[n] ?? '';\n`,
  'index.html': page(LIST),
  // its data is requested by its script (out of the embedding): no first frame
  'req.html': page(`<body data-sn-state="{ n: 0 }"><sn-resource name="x" src="/api/x" early="off" type="any"></sn-resource><p id="x" data-sn-text="x ? x.a : 'loading'"></p><button data-sn-on-click="n++" data-sn-text="n"></button></body>`),
  // no data at all
  'none.html': page(`<body data-sn-state="{ n: 1 }"><p id="none" data-sn-text="'n ' + n"></p><button data-sn-on-click="n++">+</button><a href="/">home</a></body>`),
  'other.html': page(`<body data-sn-state="{ k: 0 }"><h1 id="other" data-sn-text="'other ' + ($url.id ?? '')"></h1><button id="k" data-sn-on-click="k++" data-sn-text="'k ' + k"></button><a id="home" href="/">home</a></body>`),
  // a component with a script (it adds a handler and sets its state when it connects); formatters: one a root's binding
  // and one a template's do not reach without `?d=`, `?n=`; one a template reaches is left to the page's script
  'src/components/x-range.html': `<template data-sn-props="{ start?: string | null; label: string }">
  <div class="x-range" data-sn-state="{ today: '', picks: 0 }">
    <button type="button" class="xr-b" data-sn-ref="trigger" data-sn-attr="{ 'aria-label': label + ': ' + (start ? date(start, 'medium') : 'Any time') }" data-sn-text="start ? date(start, 'medium') : 'Any time'"></button>
    <template data-sn-if="today"><span class="xr-today" data-sn-text="'today ' + today + ' ' + picks"></span></template>
  </div>
</template>
`,
  'src/components/x-range.ts': `import { XRangeComponent } from './x-range.html';
export class XRange extends XRangeComponent {
  connected() { this.state.today = 'set'; this.refs.trigger.addEventListener('click', () => { this.state.picks++; }); }
}
`,
  'fmt.html': page(`<body data-sn-state="{ k: 0 }"><div id="xr"><x-range data-sn-with="{ start: $url.start, label: 'Period' }"></x-range></div>
<p id="root-fmt" data-sn-text="$url.d ? date($url.d, 'medium') : 'no date'"></p>
<div id="t-no"><template data-sn-if="k == 0"><p data-sn-text="$url.n ? number(+$url.n) : 'plain'"></p></template></div>
<div id="t-yes"><template data-sn-if="k == 0"><p data-sn-text="number(1234.5 + k)"></p></template></div>
<button id="k" data-sn-on-click="k++" data-sn-text="'k ' + k"></button></body>`),
  // a resource of an API with a token (`auth`), the page-load cache's: with no token stored it is signed out, loaded and
  // empty at once, with no request; with one, loading, or what the page-load cache kept of it
  'tok.html': page(`<body data-sn-state="{ n: 0 }"><sn-resource cache name="me" src="auth:/me" type="any"></sn-resource>
<nav id="nav"><a href="/">home</a><template data-sn-if="me"><a id="me" href="/other" data-sn-text="me.name"></a></template><template data-sn-if="!me && !$meta.me.loadedAt && !$meta.me.error"><span id="wait">checking</span></template><template data-sn-if="$meta.me.loadedAt && !me"><a id="signin" href="/other">Sign in</a></template></nav>
<button id="tn" data-sn-on-click="n++" data-sn-text="'n ' + n"></button></body>`),
};
const APIS = { api: { base: '', default: true, operations: { 'GET /api/items': {}, 'GET /api/more': {}, 'GET /api/x': {} } }, auth: { base: '/auth', operations: { 'GET /me': {} }, token: { storage: 'local:tk', scheme: 'Bearer' } } };

const sites: Record<'async' | 'block', string> = { async: '', block: '' };
beforeAll(async () => {
  for (const head of ['async', 'block'] as const) {
    const root = join(tmp, head), out = join(root, 'dist');
    for (const [f, s] of Object.entries(FILES)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); }
    const input = Object.fromEntries(Object.keys(FILES).filter((f) => f.endsWith('.html') && !f.startsWith('src/')).map((f) => [f.replace(/\.html$/, ''), join(root, f)]));
    await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head, embed: true, swap: true, typecheck: false, apis: APIS } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
    sites[head] = out;
  }
}, 180_000);

const html = (head: 'async' | 'block', f: string) => readFileSync(join(sites[head], f), 'utf8');
const assets = (head: 'async' | 'block') => readdirSync(join(sites[head], 'assets'));
const asset = (head: 'async' | 'block', f: string) => readFileSync(join(sites[head], 'assets', f), 'utf8');
const scripts = (h: string) => [...h.matchAll(/<script src="\/assets\/([^"]+)"([^>]*)>/g)].map((m) => [m[1]!, m[2]!.trim()]);

test('which pages get a first frame, and their tags: before the stylesheets, the runtime and the page script deferred', () => {
  const ff = assets('async').find((f) => /^sn-ff-c-[\w-]{8}\.js$/.test(f))!;
  expect(ff).toBeDefined();
  expect(asset('async', ff)).toMatch(/^var __snff ?= ?\(function/);
  const idx = html('async', 'index.html'), s = scripts(idx);
  // the shared first-frame script, the page's dictionary file, its tables; then the runtime and the page's script
  expect(s.map(([f]) => f.replace(/-[\w-]{8}\.js$/, ''))).toEqual(['sn-ff-c', 'en-m', 'index-ff', 'sn-rt-c', 'index-c']);
  expect(s.slice(0, 3).map(([, a]) => a)).toEqual(['', '', '']);
  expect(s.slice(3).map(([, a]) => a.replace(/ data-sn-(rt|page)/, ''))).toEqual(['defer fetchpriority="low"', 'defer fetchpriority="low"']);
  // the page's script does not copy the dictionary file the first frame loads; the tables hold neither
  const pageScript = asset('async', s[4]![0]), tables = asset('async', s[2]![0]);
  expect(asset('async', s[1]![0])).toContain(messages('en')[fill(2)]);
  expect(pageScript).not.toContain(messages('en')[fill(2)]);
  expect(tables).not.toContain(messages('en')[fill(2)]);
  expect(tables).not.toContain('__snrt');
  // its data is requested: none (the page's script as before, `async`, high priority); no data at all: one
  const req = scripts(html('async', 'req/index.html'));
  expect(req.map(([f]) => f.replace(/-[\w-]{8}\.js$/, ''))).toEqual(['sn-rt-c', 'req-c']);
  expect(req[1]![1]).toContain('async fetchpriority="high"');
  expect(scripts(html('async', 'none/index.html')).map(([f]) => f.replace(/-[\w-]{8}\.js$/, ''))).toEqual(['sn-ff-c', 'none-ff', 'sn-rt-c', 'none-c']);
  // the hand-over is in the shared runtime of this build
  expect(asset('async', s[3]![0])).toMatch(/\.ff\b/);
});

test("head: 'block' is unaffected: no first frame, and none of its code in the runtime", () => {
  expect(assets('block').some((f) => /-ff-|^sn-ff/.test(f))).toBe(false);
  for (const f of ['index.html', 'req/index.html', 'none/index.html']) expect(html('block', f)).not.toMatch(/-ff-|defer/);
  const rt = assets('block').find((f) => /^sn-rt-c-/.test(f))!;
  expect(asset('block', rt)).not.toMatch(/\.(ff|held|link)\b/);
});

// ---- in Chromium

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
let server: Server | null = null, base = '', imgLoads = 0;
const posts: string[] = [];
/** the built site, its pages' embedded data filled from sinter-embed.json as a server would, the images, the API */
async function serve(dir: string) {
  const manifest = JSON.parse(readFileSync(join(dir, 'sinter-embed.json'), 'utf8'));
  server = http((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname.startsWith('/img/')) { imgLoads++; res.setHeader('Content-Type', 'image/png'); return res.end(PNG); }
    if (u.pathname == '/auth/me') { posts.push(u.pathname + ' ' + (req.headers.authorization ?? '')); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ name: 'Ada' })); }
    if (u.pathname.startsWith('/api/')) { posts.push(u.pathname); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(u.pathname == '/api/items' ? ITEMS : { a: 'x' })); }
    let f = join(dir, u.pathname);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f) && existsSync(f + '.html')) f = f + '.html';
    if (!existsSync(f)) { res.statusCode = 404; return res.end(); }
    let body: string | Buffer = readFileSync(f);
    if (f.endsWith('.html')) {
      const p = manifest.pages.find((x: any) => x.paths.includes(u.pathname) || x.paths.includes(u.pathname.replace(/\/$/, '')));
      body = body.toString('utf8');
      for (const d of p?.data ?? []) if (d.resource == 'items') body = body.replace(`<script type="application/json" data-sn="${d.id}"></script>`, `<script type="application/json" data-sn="${d.id}">${JSON.stringify(ITEMS)}</script>`);
    }
    res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
    res.end(body);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server!.address() as { port: number }).port}`;
}
afterAll(async () => { if (server) await new Promise<void>((r) => server!.close(() => r())); });

/** a tab whose deferred scripts (the runtime, the page's script) wait for `release()`; it notes the first frame's body and the body the page rendered in its place */
async function tab(browser: Browser, hold: boolean) {
  const p = await browser.newPage();
  const errors: string[] = [], loads: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
  p.on('load', () => loads.push(p.url()));
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await p.route(/\/assets\/(sn-rt-c|index-c|none-c|fmt-c|tok-c)-[\w-]+\.js$/, async (r) => { if (hold) await held; await r.continue(); });
  await p.addInitScript(() => {
    const w = window as any;
    let f: unknown = null;
    // (the first frame's step-down, on the object sinter's scripts hand state on: ./share.ts `handed`)
    Object.defineProperty((globalThis as any)[Symbol.for('sinter')] ??= {}, 'ff', { configurable: true, get: () => f, set(v) {
      if (typeof v != 'function') { f = v; return; }
      w.__first = document.body.innerHTML;
      f = () => { const k = v(); return () => { k(); w.__then = document.body.innerHTML; w.__imgs = [...document.querySelectorAll('#rows img')].map((i: any) => i.complete && i.naturalWidth > 0); }; };
    } });
  });
  return { p, errors, loads, release };
}
const text = (p: Page, sel: string, want: string) => p.waitForFunction(([s, w]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 4000 });

test.skipIf(!chromium)('in Chromium: the first frame is the first render; held interactions run once; images stay; swaps', async () => {
  await serve(sites.async);
  const browser = await chromium!.launch();
  try {
    // the first frame, before the page's script: the rows in order, from the embedded data, the messages, the state
    {
      const { p, errors, release } = await tab(browser, true);
      await p.goto(base + '/', { waitUntil: 'commit' });
      await p.waitForFunction(() => document.querySelectorAll('#rows li').length == 3);
      expect(await p.$$eval('#rows .name', (e) => e.map((x) => x.textContent))).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(await p.$$eval('#rows .pick', (e) => e.map((x) => x.textContent))).toEqual([messages('en')[fill(1)], messages('en')[fill(3)], messages('en')[fill(2)]]);
      expect(await p.textContent('#state')).toBe('3 items');
      expect(await p.textContent('#n')).toBe('n 0');
      expect(await p.evaluate(() => typeof (window as any).__snrt)).toBe('undefined');
      const loaded = imgLoads;
      release();
      await p.waitForFunction(() => (window as any).__then != null);
      // the page's render, in the same task, node for node the same; its images not loaded again, complete at once
      expect(await p.evaluate(() => (window as any).__then === (window as any).__first)).toBe(true);
      expect(await p.evaluate(() => (window as any).__imgs)).toEqual([true, true, true]);
      await p.waitForLoadState('load');
      expect(imgLoads).toBe(loaded);
      // the page requested nothing (its data was embedded; `more` waits for `open`)
      expect(posts).toEqual([]);
      expect(errors).toEqual([]);
      await p.close();
    }
    // before the page's script: a click on a button, on a row's button, a row's form submitted; once each after it
    {
      const { p, errors, loads, release } = await tab(browser, true);
      await p.goto(base + '/', { waitUntil: 'commit' });
      await p.waitForFunction(() => document.querySelectorAll('#rows li').length == 3);
      await p.click('#inc');
      await p.click('#rows li:nth-child(2) .pick');
      await p.click('#rows li:nth-child(1) .go');
      await p.waitForTimeout(150);
      expect(await p.evaluate(() => ['#n', '#sel', '#subs'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 0', 'sel ', 'subs 0']);
      release();
      await text(p, '#n', 'n 1');
      await text(p, '#sel', 'sel b');
      await text(p, '#subs', 'subs 1');
      await p.waitForLoadState('load');
      await p.waitForTimeout(200);
      expect(await p.evaluate(() => ['#n', '#sel', '#subs'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 1', 'sel b', 'subs 1']);
      expect(await p.getAttribute('#rows li:nth-child(2)', 'class')).toBe('on');
      // (not submitted by the browser; after it, a click runs once)
      expect(loads).toEqual([base + '/']);
      await p.click('#rows li:nth-child(3) .pick');
      await text(p, '#sel', 'sel c');
      expect(errors).toEqual([]);
      await p.close();
    }
    // a link in a row, clicked before the page's script: held, then followed once it has run, as a swap
    {
      const { p, errors, loads, release } = await tab(browser, true);
      await p.goto(base + '/', { waitUntil: 'commit' });
      await p.waitForFunction(() => document.querySelectorAll('#rows li').length == 3);
      await p.evaluate(() => { (window as any).__mark = 1; });
      await p.click('#rows li:nth-child(3) .to');
      await p.waitForTimeout(200);
      expect(p.url()).toBe(base + '/');
      release();
      await p.waitForURL(base + '/other?id=c', { timeout: 5000 });
      await text(p, '#other', 'other c');
      expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
      expect(loads.filter((u) => u.includes('other'))).toEqual([]);
      // and back into the first-frame page, by a swap: its rows from the data embedded in it, its buttons bound
      await p.click('#home');
      await p.waitForURL(base + '/');
      await p.waitForFunction(() => document.querySelectorAll('#rows li').length == 3);
      expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
      await p.click('#rows li:nth-child(1) .pick');
      await text(p, '#sel', 'sel a');
      await p.click('#inc');
      await text(p, '#n', 'n 1');
      expect(errors).toEqual([]);
      await p.close();
    }
    // a page with no data: drawn first too; a click before its script runs once
    {
      const { p, errors, release } = await tab(browser, true);
      await p.goto(base + '/none', { waitUntil: 'commit' });
      await text(p, '#none', 'n 1');
      await p.click('#none + button');
      release();
      await text(p, '#none', 'n 2');
      await p.waitForLoadState('load');
      await p.waitForTimeout(150);
      expect(await p.textContent('#none')).toBe('n 2');
      expect(errors).toEqual([]);
      await p.close();
    }
    // the runtime never comes: at `load`, what was held goes on as the browser does it (the link is followed)
    {
      const p = await browser.newPage();
      await p.route(/\/assets\/(sn-rt-c|index-c)-[\w-]+\.js$/, (r) => r.abort());
      await p.goto(base + '/', { waitUntil: 'commit' });
      await p.waitForFunction(() => document.querySelectorAll('#rows li').length == 3);
      await Promise.all([p.waitForURL(/\/other\/?$/, { timeout: 5000 }), p.click('#away')]);
      await p.close();
    }
  } finally {
    await browser.close();
  }
}, 90_000);

test.skipIf(!chromium)('in Chromium: a component with a script, formatters not reached and reached, a resource signed out, signed in, from the page-load cache', async () => {
  if (!server) await serve(sites.async);
  const browser = await chromium!.launch();
  const html = (p: Page, sel: string) => p.evaluate((s) => document.querySelector(s)?.outerHTML ?? null, sel);
  const at = (w: 'first' | 'then', sel: string) => (p: Page) => p.evaluate(([w, s]) => { const d = document.createElement('div'); d.innerHTML = (window as any)['__' + w]; return d.querySelector(s!)?.outerHTML ?? null; }, [w, sel]);
  try {
    // the component (its script not run yet) and the formatters it does not reach: drawn, as the page renders them
    {
      const { p, errors, release } = await tab(browser, true);
      await p.goto(base + '/fmt', { waitUntil: 'commit' });
      await text(p, '#xr .xr-b', 'Any time');
      expect(await p.getAttribute('#xr .xr-b', 'aria-label')).toBe('Period: Any time');
      expect(await p.textContent('#root-fmt')).toBe('no date');
      expect(await p.textContent('#t-no p')).toBe('plain');
      // a formatter reached: that template is the page script's
      expect(await p.$('#t-yes p')).toBeNull();
      expect(await p.evaluate(() => typeof (window as any).__snrt)).toBe('undefined');
      release();
      await p.waitForFunction(() => (window as any).__then != null);
      // node for node what the page renders in the same task (the component's script connects after it)
      for (const sel of ['#xr', '#root-fmt', '#t-no', '#k']) expect(await at('then', sel)(p), sel).toBe(await at('first', sel)(p));
      expect(await at('first', '#t-yes')(p)).not.toContain('<p>');
      expect(await at('then', '#t-yes')(p)).toContain('<p>1,234.5</p>');
      // then the script runs: its state and its handler
      await text(p, '#xr .xr-today', 'today set 0');
      await p.click('#xr .xr-b');
      await text(p, '#xr .xr-today', 'today set 1');
      expect(errors).toEqual([]);
      await p.close();
    }
    // with a date in the URL: the root's binding and the component's button meet the formatter, left to the page's script
    {
      const { p, errors, release } = await tab(browser, true);
      await p.goto(base + '/fmt?d=2026-01-02&start=2026-03-04', { waitUntil: 'commit' });
      await text(p, '#t-no p', 'plain');
      expect(await p.textContent('#root-fmt')).toBe('');
      expect(await p.textContent('#xr .xr-b')).toBe('');
      release();
      await text(p, '#root-fmt', 'Jan 2, 2026');
      await text(p, '#xr .xr-b', 'Mar 4, 2026');
      expect(await p.getAttribute('#xr .xr-b', 'aria-label')).toBe('Period: Mar 4, 2026');
      expect(await at('then', '#t-no')(p)).toBe(await at('first', '#t-no')(p));
      expect(errors).toEqual([]);
      await p.close();
    }
    // signed out (no token stored): the resource is loaded and empty at once; the first frame is the page's render, and
    // nothing is requested
    {
      posts.length = 0;
      const { p, errors, release } = await tab(browser, true);
      await p.goto(base + '/tok', { waitUntil: 'commit' });
      await p.waitForSelector('#signin');
      expect(await p.$('#wait')).toBeNull();
      release();
      await p.waitForFunction(() => (window as any).__then != null);
      expect(await p.evaluate(() => (window as any).__then === (window as any).__first)).toBe(true);
      await p.waitForLoadState('load');
      await p.waitForTimeout(150);
      expect(await html(p, '#nav')).toContain('id="signin"');
      expect(posts).toEqual([]);
      expect(errors).toEqual([]);
      await p.close();
    }
    // a token stored: the request goes; the first frame draws it loading (the page-load cache has no entry yet), then,
    // loaded once, from the entry the runtime kept (sessionStorage) on the next load: both the page's own first render
    {
      posts.length = 0;
      const { p, errors, release } = await tab(browser, false);
      await p.addInitScript(() => localStorage.setItem('tk', 'abc'));
      await p.goto(base + '/tok', { waitUntil: 'commit' });
      await p.waitForFunction(() => (window as any).__then != null);
      expect(await at('first', '#wait')(p)).not.toBeNull();
      expect(await p.evaluate(() => (window as any).__then === (window as any).__first)).toBe(true);
      await text(p, '#me', 'Ada');
      await p.waitForLoadState('load');
      await p.evaluate(() => { (window as any).__then = null; });
      await p.reload({ waitUntil: 'commit' });
      await p.waitForFunction(() => (window as any).__then != null);
      expect(await at('first', '#me')(p)).toMatch(/^<a id="me" href="\/other\/?">Ada<\/a>$/);
      expect(await p.evaluate(() => (window as any).__then === (window as any).__first)).toBe(true);
      await p.waitForLoadState('load');
      await p.waitForTimeout(150);
      expect(await p.textContent('#me')).toBe('Ada');
      expect(posts).toEqual(['/auth/me Bearer abc', '/auth/me Bearer abc']);
      release();
      expect(errors).toEqual([]);
      await p.close();
    }
  } finally {
    await browser.close();
  }
}, 90_000);
