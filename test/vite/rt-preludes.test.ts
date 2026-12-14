// @vitest-environment node
// What vite.ts puts before the scripts' code, once per build where it can. The lazy scripts' loader (`__snLd`, LOADER):
// with a shared runtime it is in the runtime alone, also where the runtime loads no lazy script itself and only the
// pages' scripts do; the pages' scripts read its global. Without a shared runtime (`shared: false`) each page's script
// holds it. In Chromium, under Trusted Types, from a page in a folder, with each head mode and a relative `base`: the
// lazy package loads, with no error. The opt-in to transitions between the build's pages (VT): in the shared runtime,
// else in each page's script; a navigation from one page to the next is a view transition, with one such sheet.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, statSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import lean from '../../src/lean/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-lazy-loader-'));
afterAll(() => { if (!process.env.KEEP) rmSync(root, { recursive: true, force: true }); else console.log(root); });
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
const CSP = "script-src 'self'; style-src 'self'; require-trusted-types-for 'script'; trusted-types sinter";
const page = (title: string) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>${title}</title></head><body>
<main data-sn-import="fakepkg" data-sn-state="{ n: 1 }"><p id="n" data-sn-text="n"></p><button id="inc" data-sn-on-click="n = n + 1">inc</button></main>
</body></html>`;

const BUILDS = {
  block: {},
  async: { head: 'async' },
  unshared: { shared: false },
  relative: { base: './' },
} as Record<string, Record<string, unknown>>;
const outOf = (k: string) => join(root, 'dist-' + k);

beforeAll(async () => {
  put('node_modules/fakepkg/package.json', JSON.stringify({ name: 'fakepkg', version: '1.0.0', type: 'module', main: 'index.js' }));
  put('node_modules/fakepkg/index.js', `globalThis.__pkgRan = (globalThis.__pkgRan ?? 0) + 1;\nexport const v = 'FAKEPKG_' + 'BODY'.repeat(100);\n`);
  put('index.html', page('index'));
  put('blog/post.html', page('post'));
  put('plain.html', `<!doctype html><html><head><meta charset="utf-8"><title>plain</title></head><body><p data-sn-state="{ s: 'plain' }" data-sn-text="s"></p></body></html>`);
  const input = { index: join(root, 'index.html'), post: join(root, 'blog/post.html'), plain: join(root, 'plain.html') };
  for (const [k, o] of Object.entries(BUILDS)) {
    const { base, shared, ...opts } = o;
    // (`shared`: the lean back end's own option, its plugins in place of the ones sinter() adds, as nav-script.test.ts)
    const sn = sinter({ lazy: ['fakepkg'], typecheck: false, ...opts } as never) as unknown as { name?: string }[];
    const plugins = shared === undefined ? [sn] : [sn.flat().filter((p) => !/^sinter-(direct|lean)/.test(p?.name ?? '')), lean({ shared } as never)];
    await build({ root, base: (base as string) ?? '/', logLevel: 'silent', plugins: plugins as never, resolve: { alias }, build: { outDir: outOf(k), emptyOutDir: true, rollupOptions: { input } } });
  }
}, 180_000);

const assets = (k: string) => readdirSync(join(outOf(k), 'assets')).filter((f) => f.endsWith('.js'));
const read = (k: string, f: string) => readFileSync(join(outOf(k), 'assets', f), 'utf8');
const html = (k: string, f: string) => readFileSync(join(outOf(k), f), 'utf8');
const tagOf = (h: string, attr: string) => new RegExp(`<script src="[^"]*?([^"/]+)"[^>]*\\s${attr}>`).exec(h)?.[1];
const loads = (code: string) => [...code.matchAll(/__snLd\(\[["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);
// (the build writes a page as its folder's index)
const PAGES = ['index.html', 'blog/post/index.html'];

test('with a shared runtime: the loader is in the runtime alone (which loads no lazy script itself), before the pages\' scripts', () => {
  for (const k of ['block', 'async', 'relative']) {
    for (const f of PAGES) {
      const h = html(k, f), rt = tagOf(h, 'data-sn-rt')!, pg = tagOf(h, 'data-sn-page')!;
      expect(rt, k).toBeTruthy();
      expect(read(k, rt)).toContain('__snLdB');
      expect(loads(read(k, rt))).toEqual([]);
      expect(read(k, pg)).not.toContain('__snLdB');
      expect(loads(read(k, pg)).length).toBeGreaterThan(0);
      expect(h.indexOf('data-sn-rt')).toBeLessThan(h.indexOf('data-sn-page'));
    }
  }
});

test('without a shared runtime: each page\'s script that loads a lazy script holds the loader', () => {
  for (const f of PAGES) {
    const h = html('unshared', f), pg = tagOf(h, 'data-sn-page')!;
    expect(tagOf(h, 'data-sn-rt')).toBeUndefined();
    expect(read('unshared', pg)).toContain('__snLdB');
  }
  expect(assets('unshared').filter((f) => read('unshared', f).includes('__snLdB')).length).toBe(PAGES.length);
});

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
/** the build's folder served under `/site/` (a relative base's pages under an unknown path) and at the root */
const serve = async (dir: string) => {
  const s: Server = http((req, res) => {
    let p = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    // (an absolute base's scripts: `/assets/…`)
    p = p.replace(/^\/site\//, '/').slice(1) || 'index.html';
    let f = join(dir, p);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
    res.end(readFileSync(f));
  });
  const port = await new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));
  return { url: `http://127.0.0.1:${port}/site/`, close: () => new Promise((r) => s.close(r)) };
};

test.skipIf(!chromium)('in Chromium, under Trusted Types: each build\'s pages load the lazy package once, and run', async () => {
  const browser = await chromium!.launch();
  try {
    for (const k of Object.keys(BUILDS)) {
      const srv = await serve(outOf(k));
      try {
        for (const f of PAGES) {
          const tab = await browser.newPage(), errors: string[] = [];
          tab.on('pageerror', (e) => errors.push(e.message));
          tab.on('console', (m) => { if (m.type() == 'error') errors.push(m.text()); });
          await tab.goto(srv.url + f.replace(/index\.html$/, ''));
          await tab.waitForFunction(() => (globalThis as { __pkgRan?: number }).__pkgRan == 1, null, { timeout: 10_000 });
          await tab.click('#inc');
          await tab.waitForFunction(() => document.querySelector('#n')!.textContent == '2');
          expect(errors, `${k} ${f}`).toEqual([]);
          await tab.close();
        }
      } finally { await srv.close(); }
    }
  } finally {
    await browser.close();
  }
}, 240_000);

test.skipIf(!chromium)('in Chromium: a navigation between the build\'s pages is a view transition, with one opt-in sheet in the document', async () => {
  for (const k of Object.keys(BUILDS)) {
    const rt = tagOf(html(k, 'index.html'), 'data-sn-rt'), pg = tagOf(html(k, 'index.html'), 'data-sn-page')!;
    expect(read(k, pg).includes('@view-transition'), k).toBe(!rt);
    if (rt) expect(read(k, rt)).toContain('@view-transition');
  }
  const browser = await chromium!.launch();
  try {
    for (const k of Object.keys(BUILDS)) {
      const srv = await serve(outOf(k));
      try {
        const tab = await browser.newPage();
        await tab.addInitScript(() => addEventListener('pagereveal', (e) => { (globalThis as { __vt?: boolean }).__vt = !!(e as Event & { viewTransition?: unknown }).viewTransition; }));
        const sheets = () => tab.evaluate(() => document.adoptedStyleSheets.filter((s) => [...s.cssRules].some((r) => r.cssText.includes('view-transition'))).length);
        await tab.goto(srv.url);
        await tab.waitForFunction(() => (globalThis as { __pkgRan?: number }).__pkgRan == 1);
        expect(await sheets(), k).toBe(1);
        await tab.evaluate(() => { location.href = 'blog/post/'; });
        await tab.waitForURL(/blog\/post\/$/);
        await tab.waitForFunction(() => (globalThis as { __pkgRan?: number }).__pkgRan == 1);
        // (not with `head: 'async'`, before this change too: there the page's scripts run after its first render, which
        // decides on the transition)
        if (k != 'async') expect(await tab.evaluate(() => (globalThis as { __vt?: boolean }).__vt), k).toBe(true);
        expect(await sheets(), k).toBe(1);
        await tab.close();
      } finally { await srv.close(); }
    }
  } finally {
    await browser.close();
  }
}, 240_000);
