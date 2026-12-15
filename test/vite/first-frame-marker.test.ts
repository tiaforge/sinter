// @vitest-environment node
// The first frame removes the marker a list over late data leaves after it (src/compiler/space.ts `goneWithRows`, its
// static form) exactly where the page's first render removes it (docs/spec.md, "The first frame"; src/lean/ff.ts
// `gone`): with the list's rows in the page-load cache, the marker is gone at the first frame and what follows the box
// shows, so the first frame and the first render are the same. Before, the first frame left the marker to the page's
// script, and a rule over it hid what follows the box until that script ran (RealWorld's home, its tags cached).
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-ff-marker-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const FILES: Record<string, string> = {
  'a.css': '.row { display: flex; flex-wrap: wrap }',
  'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/a.css"></head>
<body><sn-resource cache name="tags" src="/api/tags" select="tags" type="any"></sn-resource>
<div class="row"><div class="tags"><template data-sn-for="t in tags"><a class="tag" data-sn-text="t"></a></template></div><aside id="after">after</aside></div>
</body></html>
`,
};
const APIS = { api: { base: '', default: true, operations: { 'GET /api/tags': {} } } };

let site = '';
beforeAll(async () => {
  const root = join(tmp, 'app'), out = join(root, 'dist');
  for (const [f, s] of Object.entries(FILES)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head: 'async', typecheck: false, apis: APIS } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(root, 'index.html') } } } });
  site = out;
}, 180_000);

test('the page has the static marker after its list, and a first frame', () => {
  const h = readFileSync(join(site, 'index.html'), 'utf8');
  expect(h).toMatch(/<!--\/sn--><i class="snw[a-z0-9]+m" hidden(="")? data-sn="\d+"><\/i><\/div><aside/);
  expect(h).toMatch(/index-ff-/);
});

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let server: Server | null = null;
afterAll(async () => { if (server) await new Promise<void>((r) => server!.close(() => r())); });

test.skipIf(!chromium)('in Chromium: its rows in the page-load cache, the first frame removes the marker as the first render does', async () => {
  server = http((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname == '/api/tags') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ tags: ['one', 'two'] })); }
    let f = join(site, u.pathname);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
    res.end(readFileSync(f));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server!.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    // the first visit: the page's script loads the tags and keeps them in the page-load cache
    await p.goto(base + '/');
    await p.waitForFunction(() => document.querySelectorAll('.tag').length == 2 && !document.querySelector('i[hidden]'));
    // the second: the runtime and the page's script held back; the body noted at the first frame and after the first render
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await p.route(/\/assets\/(sn-rt-c|index-c)-[\w-]+\.js$/, async (r) => { await held; await r.continue(); });
    await p.addInitScript(() => {
      const w = window as any;
      let f: unknown = null;
      Object.defineProperty((globalThis as any)[Symbol.for('sinter')] ??= {}, 'ff', { configurable: true, get: () => f, set(v) {
        if (typeof v != 'function') { f = v; return; }
        w.__first = document.body.innerHTML;
        f = () => { const k = v(); return () => { k(); w.__then = document.body.innerHTML; }; };
      } });
    });
    await p.goto(base + '/', { waitUntil: 'commit' });
    await p.waitForFunction(() => (window as any).__first != null);
    // at the first frame: the rows drawn, the marker gone, what follows the box shown
    expect(await p.evaluate(() => [document.querySelectorAll('.tag').length, !!document.querySelector('i[hidden]'), getComputedStyle(document.getElementById('after')!).visibility])).toEqual([2, false, 'visible']);
    release();
    await p.waitForFunction(() => (window as any).__then != null);
    const [first, then] = await p.evaluate(() => [(window as any).__first, (window as any).__then]);
    expect(first).toBe(then);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 60_000);
