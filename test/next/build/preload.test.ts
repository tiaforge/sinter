// @vitest-environment node
// `data-sn-preload` on the next back end (task 1.19; docs/proposals/next-backend.md §3.4, D4): the lazy package's chunk
// is not a modulepreload in <head> (it would compete with the first render) but an inert `<link data-sn-late>`, which
// the page's first-render script (rt/preload.ts) turns into a low-priority modulepreload once the window has loaded.
// For a package the app's own module imports and for one a page's helper imports (task 1.18's lazy chunks; no SN520).
// Opened in Chromium: no modulepreload before `load`, the chunk requested after it, the package working when called,
// no CSP violation.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build, type Logger } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-preload-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

/**
 * Two apps that call the lazy package `subpkg` after a click: `own`, from the app's own module script (main's lazy stub,
 * a chunk of the app's build); `helper`, from a helper a page's let calls (a lazy chunk the first-render script
 * imports, task 1.18), through the subpath `subpkg/parser`.
 */
const FIXTURES = {
  own: {
    files: {
      'src/extra.js': "import { tokenize } from 'subpkg';\ndocument.addEventListener('click', async (e) => { if (e.target.id == 'go') document.querySelector('#out').textContent = await tokenize('x'); });\n",
    },
    head: '<script type="module" src="/src/extra.js"></script>',
    body: '<button id="go">go</button><p id="out"></p>',
  },
  helper: {
    files: { 'src/sinter.helpers.ts': "import { tokenize } from 'subpkg/parser';\nexport function words(s: string) { return tokenize(s); }\n" },
    head: '',
    body: `<button id="go" data-sn-on-click="s = 'x'">go</button><template data-sn-if="s"><p id="out" data-sn-let="{ w: words(s) }" data-sn-text="w"></p></template>`,
  },
};
type Name = keyof typeof FIXTURES;

/** The app built: its output directory and the package's chunk. */
async function built(name: Name): Promise<{ out: string; chunk: string }> {
  const root = join(dir, name), out = join(root, 'dist'), f = FIXTURES[name];
  const put = (file: string, s: string) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), s); };
  put('node_modules/subpkg/package.json', JSON.stringify({ name: 'subpkg', version: '1.0.0', type: 'module', exports: { '.': './index.js', './parser': './parser.js' } }));
  put('node_modules/subpkg/index.js', 'export function tokenize(s) { return "SUBPKG:" + s; }\n');
  put('node_modules/subpkg/parser.js', 'export function tokenize(s) { return "SUBPKG:" + s; }\n');
  for (const [file, s] of Object.entries(f.files)) put(file, s);
  put('index.html', `<!doctype html><html><head><meta charset="utf-8"><title>p</title>${f.head}</head><body>
<main data-sn-state="{ n: 1, s: '' }" data-sn-preload="subpkg"><p id="n" data-sn-text="'n=' + n"></p><ul><template data-sn-for="x in [n]"><li data-sn-text="x"></li></template></ul><button id="inc" data-sn-on-click="n = n + 1">+</button>${f.body}</main>
</body></html>
`);
  const warnings: string[] = [];
  const logger = { info() {}, warn: (m: string) => { warnings.push(m); }, warnOnce: (m: string) => { warnings.push(m); }, error() {}, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false } as unknown as Logger;
  await build({ root, logLevel: 'info', customLogger: logger, plugins: [sinter({ backend: 'next', lazy: ['subpkg'], typecheck: false })], build: { outDir: out, emptyOutDir: true } });
  // (the package's chunk: the one with its code)
  const chunk = readdirSync(join(out, 'assets')).find((x) => x.endsWith('.js') && readFileSync(join(out, 'assets', x), 'utf8').includes('SUBPKG:'))!;
  expect(warnings.filter((w) => /SN520/.test(w))).toEqual([]);
  return { out, chunk };
}

const builds = {} as Record<Name, { out: string; chunk: string }>;
beforeAll(async () => { for (const n of Object.keys(FIXTURES) as Name[]) builds[n] = await built(n); }, 120_000);

test.each(Object.keys(FIXTURES) as Name[])('%s: the chunk is an inert link, not a modulepreload in <head>; the page\'s rest module imports rt/preload.ts', (name) => {
  const { out, chunk } = builds[name];
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  expect(chunk).toBeTruthy();
  expect(html).toContain(`<link data-sn-late href="/assets/${chunk}">`);
  expect(html).not.toContain('rel="modulepreload"');
  // (rt/preload.ts: the page's rest module's, task 1.12; the first-render script's on a page that is not split)
  // (the first-render and rest files: the scripts of the page's `<template id="sn-f">` and `<template id="sn-r">`)
  expect(html).toMatch(/<script async src="\/assets\/index-draw-[\w-]{8}\.js"><\/script>/);
  const first = readFileSync(join(out, /<template id="sn-f"><script async src="\/(assets\/[\w-]+\.js)"><\/script><\/template>/.exec(html)![1]!), 'utf8');
  const rest = /<template id="sn-r"><script async fetchpriority="low" src="(\/assets\/index-rest-[\w-]+\.js)"><\/script><\/template>/.exec(html)?.[1];
  expect(first.includes('link[data-sn-late]') || (!!rest && readFileSync(join(out, rest), 'utf8').includes('link[data-sn-late]'))).toBe(true);
  expect(!!rest && first.includes('link[data-sn-late]')).toBe(false);
  // (no inline script, no CSP <meta>: build/csp.ts)
  expect(html.replace(/<script[^>]*\ssrc=[^>]*><\/script>|<script type="speculationrules">[\s\S]*?<\/script>/g, '')).not.toMatch(/<script/);
  expect(html).not.toContain('Content-Security-Policy');
});

describe.skipIf(!chromium).each(Object.keys(FIXTURES) as Name[])('%s, in Chromium', (name) => {
  let server: Server, url = '', out = '', chunk = '';
  beforeAll(async () => {
    ({ out, chunk } = builds[name]);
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
      await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__v ??= []).push(`${e.violatedDirective} ${e.blockedURI}`)));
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
      await p.waitForFunction(() => document.querySelector('#out')?.textContent === 'SUBPKG:x', null, { timeout: 5000 });
      expect(errors).toEqual([]);
      expect(await p.evaluate(() => (window as any).__v ?? [])).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
