// @vitest-environment node
// CSS branches on RealWorld's home page (task 1.16; docs/proposals/next-backend.md §3.2): built with the next back end,
// opened cold on a throttled connection and CPU (the HTML's first paint can come before the draw script), signed out and signed in (a stored token, `GET /user` answered later). Every painted frame shows exactly one
// variant of each early branch (the navbar's items, the banner, "Loading articles…") and nothing moves: CLS ≤ 0.001.
// Needs Chromium and the example's install (`npm ci --prefix examples/realworld`, which links this repository).
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const repo = resolve(__dirname, '../../..'), rw = join(repo, 'examples/realworld'), mock = join(repo, 'bench/gate/mock');
const installed = existsSync(join(rw, 'node_modules/@tiaforge-ui/sinter')) && existsSync(join(rw, 'node_modules/@fontsource'));
const out = mkdtempSync(join(tmpdir(), 'sinter-next-branches-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(out, { recursive: true, force: true }); });

let server: Server, url = '';
const USER = { user: { username: 'readerwithaname', email: 'r@example.com', token: 't', bio: null, image: null } };

/** Each painted frame: the navbar's shown items, the banner, the feed's first block, the variants left; and the shifts. */
function recorder() {
  const g = ((window as any).__f = { frames: [] as string[], shifts: [] as Array<[number, string]> });
  const shown = (e: Element) => e.getClientRects().length > 0;
  const tick = () => {
    if (document.body) {
      const nav = [...document.querySelectorAll('nav.navbar ul.navbar-nav > li')].filter(shown)
        .map((l) => (getComputedStyle(l).visibility == 'hidden' ? '(hidden)' : (l.textContent ?? '').trim().replace(/\s+/g, ' ')));
      const banner = [...document.querySelectorAll('.banner')].filter(shown).length;
      const feed = [...document.querySelectorAll('.col-md-9 .article-preview')].filter(shown).length;
      const s = `nav=${nav.join('|')} banner=${banner} feed=${feed ? 'yes' : 'no'}`;
      if (g.frames.at(-1) != s) g.frames.push(s);
    }
    if (performance.now() < 6000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) g.shifts.push([e.value, e.sources.map((s: any) => s.node?.nodeName).join(' ')]);
  }).observe({ type: 'layout-shift', buffered: true });
}

describe.skipIf(!chromium || !installed)('RealWorld home on the next back end, cold and throttled', () => {
  beforeAll(async () => {
    const { apis } = await import(join(rw, 'apis.js'));
    const env = process.env.SINTER_BACKEND;
    process.env.SINTER_BACKEND = 'next';
    try {
      await build({
        root: rw, configFile: false, logLevel: 'silent', define: { __CONDUIT_SESSION__: 'false' },
        plugins: [sinter({ apis, libraries: ['@tiaforge-ui/sinter-markdown'], strict: true, typecheck: false })],
        resolve: { dedupe: ['@tiaforge-ui/sinter'] },
        build: { outDir: out, emptyOutDir: true },
      });
    } finally { if (env === undefined) delete process.env.SINTER_BACKEND; else process.env.SINTER_BACKEND = env; }
    server = createServer((req, res) => {
      const p = new URL(req.url!, 'http://x').pathname, file = join(out, p.endsWith('/') ? p + 'index.html' : p);
      if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[extname(file)] ?? 'application/octet-stream');
      res.end(readFileSync(file));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  }, 120_000);
  afterAll(() => server?.close());

  /** The home page loaded cold under the slow-phone profile; the API answered from the gate's recorded responses. */
  async function load(token: boolean) {
    const browser = await chromium!.launch();
    try {
      const ctx = await browser.newContext({ viewport: { width: 412, height: 823 } });
      const p = await ctx.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      if (token) await ctx.addInitScript(() => localStorage.setItem('jwtToken', 't'));
      await ctx.addInitScript(recorder);
      await p.route(/^https:\/\/api\.realworld\.show\/api\//, async (r) => {
        const path = new URL(r.request().url()).pathname;
        const body = path == '/api/user' ? USER : path == '/api/tags' ? JSON.parse(readFileSync(join(mock, 'tags.json'), 'utf8'))
          : path == '/api/articles' ? JSON.parse(readFileSync(join(mock, 'articles.json'), 'utf8')) : null;
        await new Promise((ok) => setTimeout(ok, path == '/api/user' ? 700 : 400));
        await r.fulfill({ status: body ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body ?? {}) });
      });
      await p.route(/^https:\/\/raw\.githubusercontent\.com\//, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('Network.enable');
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 });
      await p.goto(url, { waitUntil: 'load' });
      await p.waitForFunction(() => document.querySelectorAll('.tag-list a').length > 0 && document.querySelectorAll('.article-preview h1').length > 0, null, { timeout: 20_000 });
      await new Promise((ok) => setTimeout(ok, 2500));
      const f = await p.evaluate(() => (window as any).__f);
      return { frames: f.frames as string[], cls: (f.shifts as Array<[number, string]>).reduce((s, [v]) => s + v, 0), shifts: f.shifts, errors, variants: await p.$$eval('[data-sn-v]', (l) => l.length) };
    } finally {
      await browser.close();
    }
  }

  test('the HTML carries the variants, the head file the facts, a <style> after it the rules; no inline script', () => {
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    // (the facts set by the early code, before its requests, task 1.15; in the head file, CONTRACT.md "Draw pass" 12)
    const head = /<head><meta charset="utf-8">.*<script src="\/(assets\/app-head-[\w-]{8}\.js)" data-sn-head="(\d+)"><\/script><style>[^<]*data-sn-f0[^<]*<\/style>/s.exec(html);
    expect(head).not.toBe(null);
    expect(readFileSync(join(out, head![1]!), 'utf8')).toMatch(/\[b,j,a\]\.map\(\(v,n\)=>v&&document\.documentElement\.setAttribute\("data-sn-f"\+n,""\)\);/);
    expect(html.replace(/<script[^>]*\ssrc=[^>]*><\/script>|<script type="speculationrules">[\s\S]*?<\/script>/g, '')).not.toMatch(/<script/);
    expect(html).toMatch(/<li data-sn-v="!f0" class="nav-item"><a class="nav-link" href="\/login">Sign in<\/a><\/li>/);
    expect(html).toMatch(/<div data-sn-v="!f0" class="banner">/);
    expect(html).toMatch(/<li data-sn-v="f0" data-sn-h="\d+" aria-hidden="true" class="nav-item"><a class="nav-link" href="\/\?feed=following">Your Feed<\/a><\/li>/);
  });

  test('signed out: from the first frame, the sign-in links and the banner; one variant each; no shift', async () => {
    const r = await load(false);
    expect(r.errors).toEqual([]);
    expect(r.variants).toBe(0);
    for (const f of r.frames) expect(f).toMatch(/^nav=Home\|Sign in\|Sign up banner=1 feed=yes$/);
    expect(r.cls, JSON.stringify(r.shifts)).toBeLessThanOrEqual(0.001);
  }, 60_000);

  test('signed in: the navbar\'s room for the user\'s items, no banner, from the first frame to the user\'s answer; no shift', async () => {
    const r = await load(true);
    expect(r.errors).toEqual([]);
    expect(r.variants).toBe(0);
    for (const f of r.frames) expect(f).toMatch(/^nav=Home\|(\(hidden\)\|\(hidden\)\|\(hidden\)|New Article\|Settings\|readerwithaname) banner=0 feed=yes$/);
    expect(r.frames.at(-1)).toContain('readerwithaname');
    expect(r.cls, JSON.stringify(r.shifts)).toBeLessThanOrEqual(0.001);
  }, 60_000);
});
