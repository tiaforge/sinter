// @vitest-environment node
// Preloaded data (docs/first-paint.md#requests-start-early) in every engine: each URL is requested once, and a later load
// or `refresh()` shows the server's new answer. WebKit keeps a preload's response for every later request of the tab,
// `no-store` or not, or does not use it at all (the page's own origin): the link's `media` keeps it from preloading
// (compiler/bindings.ts `PRELOAD_MEDIA`). A WebKit that knows those media features, and still does either, fails here.
import { createServer as http, type RequestListener } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-preload-once-'));
/** requests so far, by path, and when the page's module may arrive */
const asked: string[] = [];
let hold: Promise<void> | null = null;
/** each answer is the number of requests for its URL */
const api: RequestListener = (q, r) => {
  const path = q.url!.split('?')[0]!;
  if (q.method === 'GET') asked.push(path);
  r.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': q.headers.origin ?? '*', 'Access-Control-Allow-Headers': '*' });
  r.end(JSON.stringify([{ id: 1, t: `${path} ${asked.filter((x) => x === path).length}` }]));
};
const listen = (h: RequestListener) => new Promise<{ port: number; close(): void }>((ok) => { const s = http(h); s.listen(0, '127.0.0.1', () => ok({ port: (s.address() as { port: number }).port, close: () => s.close() })); });
let other: Awaited<ReturnType<typeof listen>>;

/** with the draw, whose file asks first, and without it, where the page module does */
const SITES = ['draw', 'page'];
beforeAll(async () => {
  other = await listen(api);
  const far = `http://127.0.0.1:${other.port}`;
  for (const name of SITES) {
    const root = join(dir, name);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Items</title></head>
<body>
<sn-resource name="near" src="/api/near?a=1&amp;b=2" key="id" type="any"></sn-resource>
<sn-resource name="far" src="${far}/far" key="id" type="any"></sn-resource>
<ul><template data-sn-for="i in near"><li data-sn-text="i.t"></li></template></ul>
<ul><template data-sn-for="i in far"><li data-sn-text="i.t"></li></template></ul>
<button data-sn-on-click="refresh(near); refresh(far)">Again</button>
</body></html>`);
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: join(root, 'dist') }, plugins: [sinter({ typecheck: false, firstPaint: { draw: name === 'draw' }, origins: [far] })] });
  }
}, 120_000);
afterAll(() => { other.close(); rmSync(dir, { recursive: true, force: true }); });

for (const { name, type, executablePath } of await engines()) for (const site of SITES) test(`in ${name}, ${site}: preloaded data is requested once, and is new on a refresh and on each later load`, async () => {
  const own = await listen(async (q, r) => {
    const path = q.url!.split('?')[0]!;
    if (path.startsWith('/api/')) return api(q, r);
    const f = path === '/' ? '/index.html' : path;
    if (f.endsWith('.js')) await hold;
    try { const text = readFileSync(join(dir, site, 'dist', f)); r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); r.end(text); } catch { r.writeHead(404); r.end(); }
  });
  const browser = await type.launch(executablePath ? { executablePath } : {});
  try {
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    const shown = (n: number) => expect.poll(() => tab.$$eval('li', (l) => l.map((x) => x.textContent)), { timeout: 5000 }).toEqual([`/api/near ${n}`, `/far ${n}`]);
    asked.length = 0;
    let go = () => {};
    hold = new Promise((r) => { go = r; });
    await tab.goto(`http://127.0.0.1:${own.port}/`, { waitUntil: 'commit' });
    // before any script is there: preloaded, but in WebKit
    if (name === 'webkit') { await tab.waitForTimeout(200); expect(asked).toEqual([]); } else await expect.poll(() => [...asked].sort()).toEqual(['/api/near', '/far']);
    go();
    await shown(1);
    await tab.waitForLoadState('networkidle');
    expect([...asked].sort()).toEqual(['/api/near', '/far']);
    await tab.click('button');
    await shown(2);
    await tab.reload();
    await shown(3);
    await tab.goto('about:blank');
    await tab.goto(`http://127.0.0.1:${own.port}/`);
    await shown(4);
    await tab.waitForLoadState('networkidle');
    expect(asked.length).toBe(8);
    expect(errors).toEqual([]);
  } finally { await browser.close(); own.close(); }
}, 60_000);
