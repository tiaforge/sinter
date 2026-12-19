// @vitest-environment node
// App modules across swaps on the next back end (phase 4, CONTRACT.md "Swaps"): a module that exports nothing (an
// island, the config module) runs once per document, as a page load runs it, so what it adds to the document (a
// listener) is not added again on each swap; unless a module it imports keeps state each page has its own copy of
// (SN549's second form), where it stays per page. A module with exports stays per page, and its top-level code is
// SN549 (builds and the dev server). An island's `configure()` configures each page's runtime.
import { createServer as httpServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';
import { resolvedBackend } from '../../src/next/backend.js';

const NEXT = resolvedBackend() == 'next';
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dirs: string[] = [];
afterAll(() => { if (!process.env.SN_KEEP) for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;
const count = (name: string) => `self.${name} = (self.${name} ?? 0) + 1;`;
const FILES: Record<string, string> = {
  'index.html': page('<sn-resource name="d" src="/api/d" type="any"></sn-resource><h1 id="t" data-sn-text="\'A \' + d.n"></h1><a id="go" href="/b.html">b</a>'),
  'b.html': page('<sn-resource name="d" src="/api/d" type="any"></sn-resource><h1 id="t" data-sn-text="\'B \' + d.n"></h1><a id="go" href="/">a</a>'),
  'src/sinter.config.js': "import { configure } from '@tiaforge-ui/sinter';\nimport './islands.js';\nimport './setup.js';\nimport './store-island.js';\nimport './common.js';\nconfigure({ fieldErrors: () => null });\n",
  // (an island: once per document; it counts the swaps by `sn-page`, one listener)
  'src/islands.js': `import { label } from './util.js';\n${count('islandRuns')}\ndocument.addEventListener('sn-page', () => { ${count('pagesSeen')} self.lastLabel = label(); });\n`,
  'src/util.js': "const PREFIX = 'page';\nexport function label() { return PREFIX + ' ' + location.pathname; }\n",
  // (an island whose configure() each page's runtime must take: its middleware sees every page's requests)
  'src/setup.js': `import { configure } from '@tiaforge-ui/sinter';\n${count('setupRuns')}\nconfigure({ request: [(req, next) => { ${count('mw')} return next(req); }] });\n`,
  // (exports and a top-level effect: per page, SN549)
  'src/common.js': `export function shortcut() {}\n${count('commonRuns')}\n`,
  // (exports nothing, imports state each page has: per page, SN549's second form)
  'src/store-island.js': `import { seen } from './store.js';\n${count('storeRuns')}\nseen.add(location.pathname);\n`,
  'src/store.js': 'export const seen = new Set();\n',
};

function app(files = FILES) {
  const root = mkdtempSync(join(tmpdir(), 'sinter-swap-once-'));
  dirs.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}

const logger = (logs: string[]) => ({ info() {}, warn: (m: string) => logs.push(m), warnOnce: (m: string) => logs.push(m), error: (m: string) => logs.push(m), clearScreen() {}, hasErrorLogged: () => false, hasWarned: false });

async function built(root: string, swap: boolean) {
  const logs: string[] = [], out = join(root, swap ? 'dist' : 'dist-noswap');
  await build({ root, logLevel: 'info', customLogger: logger(logs), plugins: [sinter({ swap, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(root, 'index.html'), b: join(root, 'b.html') } } } });
  return { out, logs: logs.filter((l) => l.includes('SN549')) };
}

test.skipIf(!chromium || !NEXT)('swaps: an island runs once per document, a module with exports or a stateful import per page; an island\'s configure() reaches each page', async () => {
  const root = app(), { out } = await built(root, true);
  let api = 0;
  const server: Server = httpServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/api/d') { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ n: ++api })); return; }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : path;
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html');
      res.end(readFileSync(join(out, file)));
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(base + '/');
    await p.waitForFunction(() => /^A \d/.test(document.getElementById('t')?.textContent ?? ''));
    for (const to of ['B', 'A', 'B']) {
      await p.waitForFunction(() => (self as { sn$N?: number }).sn$N === 1);
      await p.click('#go');
      await p.waitForFunction((x) => new RegExp(`^${x} \\d`).test(document.getElementById('t')?.textContent ?? ''), to);
    }
    // one document: three swaps
    expect(await p.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).name)).toBe(base + '/');
    const got = await p.evaluate(() => { const s = self as any; return { islandRuns: s.islandRuns, pagesSeen: s.pagesSeen, lastLabel: s.lastLabel, setupRuns: s.setupRuns, commonRuns: s.commonRuns, storeRuns: s.storeRuns, mw: s.mw }; });
    expect(got).toEqual({
      // once: its `sn-page` listener once per swap (and the nav file's first one)
      islandRuns: 1, pagesSeen: 4, lastLabel: 'page /b/', setupRuns: 1,
      // per page, as before
      commonRuns: 4, storeRuns: 4,
      // the island's middleware, configured once, on each page's runtime: every page's request
      mw: api,
    });
    expect(api).toBe(4);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);

test.skipIf(!NEXT)('SN549: a module with exports whose top level does something, and an island that imports state; none without swaps', async () => {
  const root = app();
  const on = (await built(root, true)).logs;
  expect(on.filter((l) => l.includes('src/common.js runs again on each page a link swaps in'))).toHaveLength(1);
  expect(on.join('\n')).toContain('it exports `shortcut`, so each page has its own copy of it, and its top-level code runs again with it (`self.commonRuns = (self.commonRuns ?? 0) + 1;`)');
  expect(on.filter((l) => l.includes('src/store-island.js exports nothing, but runs again on each page a link swaps in'))).toHaveLength(1);
  expect(on.join('\n')).toContain('it imports src/store.js, which keeps state each page has its own copy of (`export const seen = new Set();`)');
  // (the island, the config module and the setup island run once; util.js keeps nothing)
  expect(on.join('\n')).not.toMatch(/islands\.js|sinter\.config\.js|setup\.js|util\.js/);
  expect(on).toHaveLength(2);
  expect((await built(root, false)).logs).toEqual([]);
}, 120_000);

test.skipIf(!NEXT)('SN549 in dev, swaps on: the first form as the module is served; nothing for an island', async () => {
  const root = app();
  for (const swap of [true, false]) {
    const logs: string[] = [];
    const server = await createServer({ root, logLevel: 'info', customLogger: logger(logs), resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ swap })] });
    try {
      await server.transformRequest('/src/common.js');
      await server.transformRequest('/src/islands.js');
      await server.transformRequest('/src/store-island.js');
    } finally {
      await server.close();
    }
    const w = logs.filter((l) => l.includes('SN549'));
    if (swap) {
      expect(w).toHaveLength(1);
      expect(w[0]).toContain('src/common.js runs again on each page a link swaps in');
    } else expect(w).toEqual([]);
  }
}, 60_000);
