// @vitest-environment node
// `data-sn-preload` on the next back end (task 1.19; docs/proposals/next-backend.md §3.4, D4): the lazy package's chunk
// is not a modulepreload in <head> (it would compete with the first render) but an inert `<link data-sn-late>`, which
// the page's first-render script (rt/preload.ts) turns into a low-priority modulepreload once the window has loaded.
// Opened in Chromium: no modulepreload before `load`, the chunk requested after it, the package working when called.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const root = mkdtempSync(join(tmpdir(), 'sinter-next-preload-')), out = join(root, 'dist');
afterAll(() => { if (!process.env.SN_KEEP) rmSync(root, { recursive: true, force: true }); });
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };

let chunk = '';
beforeAll(async () => {
  put('node_modules/subpkg/package.json', JSON.stringify({ name: 'subpkg', version: '1.0.0', type: 'module', exports: { '.': './index.js' } }));
  put('node_modules/subpkg/index.js', 'export function tokenize(s) { return "SUBPKG:" + s; }\n');
  // the app's own module: it calls the lazy package on a click (a stub until then)
  put('src/extra.js', "import { tokenize } from 'subpkg';\ndocument.addEventListener('click', async (e) => { if (e.target.id == 'go') document.querySelector('#out').textContent = await tokenize('x'); });\n");
  put('index.html', `<!doctype html><html><head><meta charset="utf-8"><title>p</title><script type="module" src="/src/extra.js"></script></head><body>
<main data-sn-state="{ n: 1 }" data-sn-preload="subpkg"><p id="n" data-sn-text="'n=' + n"></p><button id="inc" data-sn-on-click="n = n + 1">+</button><button id="go">go</button><p id="out"></p></main>
</body></html>
`);
  // (the app's own module imports the package through main's lazy stub: task 1.18 gives the next back end its own)
  const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime\/lazy$/, replacement: resolve(__dirname, '../../../src/lazy.ts') }];
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', lazy: ['subpkg'], typecheck: false })], resolve: { alias }, build: { outDir: out, emptyOutDir: true } });
  chunk = readdirSync(join(out, 'assets')).find((f) => /^subpkg-.*\.js$/.test(f))!;
}, 60_000);

test('the chunk is an inert link, not a modulepreload in <head>; the page\'s script imports rt/preload.ts', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  expect(chunk).toBeTruthy();
  expect(html).toContain(`<link data-sn-late href="/assets/${chunk}">`);
  expect(html).not.toContain('rel="modulepreload"');
  expect(html).toContain('link[data-sn-late]');
});

describe.skipIf(!chromium)('in Chromium', () => {
  let server: Server, url = '';
  beforeAll(async () => {
    server = httpServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname, file = join(out, path.endsWith('/') ? path + 'index.html' : path);
      if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
      res.end(readFileSync(file));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  });
  afterAll(() => server?.close());

  test('the modulepreload appears after `load`, at low priority; the chunk is requested after it; the package works', async () => {
    const browser = await chromium!.launch();
    try {
      const p = await browser.newPage(), errors: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      // each modulepreload link as it appears, with whether the window had loaded
      await p.addInitScript(() => {
        const g = ((window as any).__pre = { seen: [] as Array<[string, boolean, string]>, dcl: -1, loaded: false });
        addEventListener('load', () => { g.loaded = true; }, { capture: true });
        document.addEventListener('DOMContentLoaded', () => { g.dcl = document.querySelectorAll('link[rel=modulepreload]').length; });
        new MutationObserver((rs) => {
          for (const r of rs) for (const n of r.addedNodes) if (n instanceof HTMLLinkElement && n.rel === 'modulepreload') g.seen.push([new URL(n.href).pathname, g.loaded, n.fetchPriority]);
        }).observe(document, { childList: true, subtree: true });
      });
      await p.goto(url, { waitUntil: 'load' });
      await p.waitForFunction(() => (window as any).__pre.seen.length > 0, null, { timeout: 5000 });
      const r = await p.evaluate((c) => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        const res = performance.getEntriesByType('resource').find((e) => e.name.endsWith(c));
        return { pre: (window as any).__pre, start: res?.startTime ?? -1, loadStart: nav.loadEventStart, late: document.querySelectorAll('link[data-sn-late]').length };
      }, chunk);
      expect(r.pre.dcl).toBe(0);
      expect(r.pre.seen).toEqual([[`/assets/${chunk}`, true, 'low']]);
      expect(r.late).toBe(0);
      expect(r.start).toBeGreaterThanOrEqual(r.loadStart);
      await p.click('#inc');
      await p.waitForFunction(() => document.querySelector('#n')?.textContent === 'n=2');
      await p.click('#go');
      await p.waitForFunction(() => document.querySelector('#out')?.textContent === 'SUBPKG:x');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
