// @vitest-environment node
// The first frame draws exactly what the page's first render draws (docs/spec.md, "The first frame"; src/lean/ff.ts,
// share.ts `shown`), checked in Chromium on built sites (`head: 'async'`, `embed: true`, a server filling the embedded
// data): the body at the first frame and after the runtime's first render are the same, for the constructs where the
// two once differed: a list sorted in the app's own locale (`configure({ locale })`) and in the browser's (a page that
// sets none), a signed-out resource's `then`, a `total` the data lacks. And the hand-over moves a held click only to
// the same item: where the runtime's rows differ from the first frame's, the click is dropped, not run on another row.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Browser, Page } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-ff-equal-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head>${body}</html>\n`;
const PEOPLE = [{ id: 'z', name: 'Zeta' }, { id: 'ae', name: 'Äpple' }, { id: 'a', name: 'Alpha' }];
const SORT = page(`<body data-sn-state="{ sel: '' }"><sn-resource name="people" src="/api/people" key="id" order="name" type="any"></sn-resource>
<ul id="rows"><template data-sn-for="p in people"><li><button class="pick" data-sn-on-click="sel = p.id" data-sn-text="p.name"></button></li></template></ul>
<p id="sel" data-sn-text="'sel ' + sel"></p></body>`);
const DATA: Record<string, unknown> = { people: PEOPLE, items: { items: [{ id: 1 }, { id: 2 }] } };
const APIS = { api: { base: '', default: true, operations: { 'GET /api/people': {}, 'GET /api/items': {} } }, auth: { base: '/auth', operations: { 'GET /me': {} }, token: { storage: 'local:tk', scheme: 'Bearer' } } };

const SITES: Record<'app' | 'plain', Record<string, string>> = {
  // messages (the page's language, `$lang`, is 'en') and an app's own locale source, Swedish: Ä sorts after Z
  app: {
    'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en'] }),
    'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
    'messages/en.json': JSON.stringify({ hello: 'Hello' }),
    'src/sinter.config.ts': `import { configure } from '@tiaforge-ui/sinter';\nconfigure({ locale: { get: () => 'sv', set() {} } });\n`,
    'index.html': SORT,
  },
  // no messages, no locale source: the browser's collation
  plain: {
    'index.html': SORT,
    // a signed-out resource whose `then` writes state as the page mounts
    'then.html': page(`<body data-sn-state="{ guest: false }"><sn-resource cache name="me" src="auth:/me" then="guest = true" type="any"></sn-resource>
<template data-sn-if="guest"><p id="g">guest</p></template><template data-sn-if="!guest"><p id="ng">not yet</p></template><p id="who" data-sn-text="me ? me.name : 'nobody'"></p></body>`),
    // a total the embedded data lacks
    'total.html': page(`<body><sn-resource name="items" src="/api/items" select="items" total="count" key="id" type="any"></sn-resource>
<p id="t" data-sn-text="'total ' + $meta.items.total + ' ' + typeof $meta.items.total"></p><ul><template data-sn-for="it in items"><li data-sn-text="it.id"></li></template></ul></body>`),
  },
};

const sites = { app: '', plain: '' };
beforeAll(async () => {
  for (const k of ['app', 'plain'] as const) {
    const root = join(tmp, k), out = join(root, 'dist');
    for (const [f, s] of Object.entries(SITES[k])) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); }
    const input = Object.fromEntries(Object.keys(SITES[k]).filter((f) => f.endsWith('.html') && !f.startsWith('src/')).map((f) => [f.replace(/\.html$/, ''), join(root, f)]));
    await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head: 'async', embed: true, typecheck: false, apis: APIS } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
    sites[k] = out;
  }
}, 180_000);

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const servers: Server[] = [];
afterAll(async () => { for (const s of servers) await new Promise<void>((r) => s.close(() => r())); });
/** the built site, its pages' embedded data filled from sinter-embed.json by resource name */
async function serve(dir: string) {
  const manifest = JSON.parse(readFileSync(join(dir, 'sinter-embed.json'), 'utf8'));
  const server = http((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/auth/')) { res.statusCode = 500; return res.end('{}'); }
    let f = join(dir, u.pathname);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f) && existsSync(f + '.html')) f = f + '.html';
    if (!existsSync(f)) { res.statusCode = 404; return res.end(); }
    let body: string | Buffer = readFileSync(f);
    if (f.endsWith('.html')) {
      const p = manifest.pages.find((x: any) => x.paths.includes(u.pathname) || x.paths.includes(u.pathname.replace(/\/$/, '')));
      body = body.toString('utf8');
      for (const d of p?.data ?? []) if (DATA[d.resource]) body = body.replace(`<script type="application/json" data-sn="${d.id}"></script>`, `<script type="application/json" data-sn="${d.id}">${JSON.stringify(DATA[d.resource])}</script>`);
    }
    res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
    res.end(body);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** a tab whose runtime and page script wait for `release()`; it notes the body at the first frame and after the page's first render */
async function tab(browser: Browser) {
  const p = await browser.newPage();
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // (the first frame's own log, `__snFFDebug`, of what it leaves to the page's script, is no error)
  p.on('console', (m) => m.type() == 'error' && !m.text().startsWith('sinter first frame') && errors.push(m.text()));
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await p.route(/\/assets\/(sn-rt-c|[\w]+-c)-[\w-]+\.js$/, async (r) => { await held; await r.continue(); });
  await p.addInitScript(() => {
    const w = window as any;
    w.__snFFDebug = true;
    let f: unknown = null;
    // (the first frame's step-down, on the object sinter's scripts hand state on: src/lean/share.ts `handed`)
    Object.defineProperty((globalThis as any)[Symbol.for('sinter')] ??= {}, 'ff', { configurable: true, get: () => f, set(v) {
      if (typeof v != 'function') { f = v; return; }
      w.__first = document.body.innerHTML;
      f = () => { const k = v(); return () => { k(); w.__then = document.body.innerHTML; }; };
    } });
  });
  return { p, errors, release };
}
const rows = (p: Page) => p.$$eval('#rows .pick', (e) => e.map((x) => x.textContent));
const text = (p: Page, sel: string, want: string) => p.waitForFunction(([s, w]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 4000 });

let browser: Browser | null = null;
beforeAll(async () => { if (chromium) browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

test.skipIf(!chromium)("a list sorted in the app's own locale: the first frame leaves it to the page's script, which sorts it in that locale", async () => {
  const base = await serve(sites.app);
  const { p, errors, release } = await tab(browser!);
  await p.goto(base + '/', { waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__first != null);
  // (the app's locale is unknown before its config runs: the first frame leaves the sorted list to the page's script,
  // never draws it in another locale (the page's language, 'en', had Äpple second), so no click is held on a wrong row)
  expect(await rows(p)).toEqual([]);
  release();
  await p.waitForFunction(() => (window as any).__then != null);
  expect(await rows(p)).toEqual(['Alpha', 'Zeta', 'Äpple']);
  await p.click('#rows li:nth-child(2) .pick');
  await text(p, '#sel', 'sel z');
  expect(errors).toEqual([]);
  await p.close();
}, 30_000);

test.skipIf(!chromium)("a list sorted on a page that sets no locale: the browser's collation, drawn first and the same", async () => {
  const base = await serve(sites.plain);
  const { p, errors, release } = await tab(browser!);
  await p.goto(base + '/', { waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__first != null);
  expect(await rows(p)).toEqual(['Alpha', 'Äpple', 'Zeta']);
  await p.click('#rows li:nth-child(2) .pick');
  release();
  await p.waitForFunction(() => (window as any).__then != null);
  expect(await p.evaluate(() => [(window as any).__first, (window as any).__then])).toEqual(await p.evaluate(() => [(window as any).__then, (window as any).__then]));
  await text(p, '#sel', 'sel ae');
  expect(errors).toEqual([]);
  await p.close();
}, 30_000);

test.skipIf(!chromium)("a signed-out resource with a `then`: the first frame is the page's first render (the `then`'s writes included)", async () => {
  const base = await serve(sites.plain);
  const { p, errors, release } = await tab(browser!);
  // (the page has a first frame: a visitor signed in gets one)
  expect(readFileSync(join(sites.plain, 'then/index.html'), 'utf8')).toMatch(/then-ff-/);
  await p.goto(base + '/then', { waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__first != null);
  release();
  await p.waitForFunction(() => (window as any).__then != null);
  const [first, then] = await p.evaluate(() => [(window as any).__first, (window as any).__then]);
  expect(then).toContain('<!--sn 1--><p id="g">');
  // (nothing drawn by the first frame is fine: the page's script draws it all; something else drawn is not)
  if (/<p id="(g|ng)"/.test(first.replace(/<template[\s\S]*?<\/template>/g, ''))) expect(first).toBe(then);
  expect(errors).toEqual([]);
  await p.close();
}, 30_000);

test.skipIf(!chromium)('a `total` the embedded data lacks: null in the first frame as in the runtime', async () => {
  const base = await serve(sites.plain);
  const { p, errors, release } = await tab(browser!);
  await p.goto(base + '/total', { waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__first != null);
  expect(await p.textContent('#t')).toBe('total null object');
  release();
  await p.waitForFunction(() => (window as any).__then != null);
  expect(await p.evaluate(() => (window as any).__then === (window as any).__first)).toBe(true);
  expect(errors).toEqual([]);
  await p.close();
}, 30_000);

test.skipIf(!chromium)("the hand-over: a held click whose row holds another item in the page's render is dropped, not run on that item", async () => {
  const base = await serve(sites.plain);
  const { p, errors, release } = await tab(browser!);
  const warns: string[] = [];
  p.on('console', (m) => m.type() == 'warning' && warns.push(m.text()));
  await p.goto(base + '/', { waitUntil: 'commit' });
  await p.waitForFunction(() => (window as any).__first != null);
  expect(await rows(p)).toEqual(['Alpha', 'Äpple', 'Zeta']);
  await p.click('#rows li:nth-child(2) .pick');
  // the data the runtime reads differs from what the first frame drew (another item at row 2)
  await p.evaluate(() => { const s = document.querySelector('script[data-sn]')!; s.textContent = JSON.stringify([{ id: 'b', name: 'Bravo' }, { id: 'a', name: 'Alpha' }]); });
  release();
  await p.waitForFunction(() => (window as any).__then != null);
  expect(await rows(p)).toEqual(['Alpha', 'Bravo']);
  await p.waitForLoadState('load');
  await p.waitForTimeout(150);
  expect(await p.textContent('#sel')).toBe('sel ');
  expect(warns.some((w) => w.includes('first frame'))).toBe(true);
  // and a click after it runs
  await p.click('#rows li:nth-child(2) .pick');
  await text(p, '#sel', 'sel b');
  expect(errors).toEqual([]);
  await p.close();
}, 30_000);
