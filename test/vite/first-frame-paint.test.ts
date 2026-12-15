// @vitest-environment node
// The first frame is there at the first paint (docs/spec.md, "The first frame"; src/lean/ff.ts; lean-direct.md §8zl): a
// page whose first render reads a signed-in visitor's resource (a token stored: loading, its room reserved) gets a
// first frame, and the first frame draws each root as the parser passes it (its templates in the head), so that no
// frame the browser paints shows the markup without it. The HTML here stops for a while after the navbar (as a slow
// network or a busy parser can), the runtime and the page's script held back: in that pause the navbar already shows
// the signed-in room, or the signed-out links, and no layout shift is recorded over the load. Before, a first frame
// drew only when the parser was done: RealWorld's navbar grew by its second row after the first paint, signed in, on
// its settings page (CLS 0.23).
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-ff-paint-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// where the server pauses the HTML: after the navbar, before the rest of the body
const PAUSE = '<main id="main">';
const FILES: Record<string, string> = {
  'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head>
<body><sn-resource cache name="me" src="auth:/me" type="any"></sn-resource>
<nav id="nav"><a href="/">home</a><template data-sn-if="me"><a id="me" href="/" style="display: block; height: 40px" data-sn-text="me.name"></a></template><template data-sn-if="!me && !$meta.me.loadedAt && !$meta.me.error"><span id="wait" style="display: block; height: 40px">checking</span></template><template data-sn-if="$meta.me.loadedAt && !me"><a id="signin" href="/">Sign in</a></template></nav><hr id="after-nav">
${PAUSE}<p>${'Some text below. '.repeat(40)}</p><p id="who" data-sn-text="me ? 'hello ' + me.name : $meta.me.loadedAt ? 'signed out' : '…'"></p></main>
</body></html>
`,
};
// a page whose first render also reads a list that a link in its head preloads (a fixed URL, no token): that request
// leaves before any script runs, as an early request does, so the page gets a first frame too
FILES['list.html'] = FILES['index.html']!.replace('<sn-resource cache name="me"', '<sn-resource name="items" src="/api/items" select="items" type="any"></sn-resource>\n<sn-resource cache name="me"')
  .replace(PAUSE, PAUSE + '<ul><template data-sn-for="i in items"><li data-sn-text="i"></li></template></ul>');
const APIS = { api: { base: '', default: true, operations: { 'GET /api/items': {} } }, auth: { base: '/auth', operations: { 'GET /me': {} }, token: { storage: 'local:tk', scheme: 'Bearer' } } };

let site = '';
beforeAll(async () => {
  const root = join(tmp, 'app'), out = join(root, 'dist');
  for (const [f, s] of Object.entries(FILES)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head: 'async', typecheck: false, apis: APIS } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(root, 'index.html'), list: join(root, 'list.html') } } } });
  site = out;
}, 180_000);

const scripts = (h: string) => [...h.matchAll(/<script src="\/assets\/([^"]+)"([^>]*)>/g)].map((m) => m[1]!.replace(/-[\w-]{8}\.js$/, ''));

test('the page gets a first frame, its templates before the body', () => {
  const h = readFileSync(join(site, 'index.html'), 'utf8');
  expect(scripts(h)).toEqual(['index-er', 'sn-ff-c', 'index-ff', 'sn-rt-c', 'index-c']);
  expect(h.indexOf('<template id="sn-t-')).toBeLessThan(h.indexOf('</head>'));
});

test('a page whose list a link preloads gets a first frame', () => {
  const h = readFileSync(join(site, 'list/index.html'), 'utf8');
  expect(h).toMatch(/<link rel="preload" as="fetch"[^>]*href="\/api\/items"/);
  expect(scripts(h)).toEqual(['list-er', 'sn-ff-c', 'list-ff', 'sn-rt-c', 'list-c']);
});

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let server: Server | null = null, base = '';
afterAll(async () => { if (server) await new Promise<void>((r) => server!.close(() => r())); });

test.skipIf(!chromium)('in Chromium: the first frame is drawn as the parser passes each root, signed in and out, and nothing shifts', async () => {
  let resume = () => {};
  server = http((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname == '/auth/me') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ name: 'Ada' })); }
    let f = join(site, u.pathname);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
    if (!f.endsWith('.html')) return res.end(readFileSync(f));
    // the HTML up to the pause now, the rest once the test has looked at the page
    const h = readFileSync(f, 'utf8'), at = h.indexOf(PAUSE);
    res.write(h.slice(0, at));
    resume = () => res.end(h.slice(at));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server!.address() as { port: number }).port}`;
  expect(readdirSync(join(site, 'assets')).some((f) => /^index-ff-/.test(f))).toBe(true);
  const browser = await chromium!.launch();
  try {
    for (const signedIn of [true, false]) {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      // (the runtime and the page's script wait until the HTML is all there: what shows before is the first frame's)
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      await p.route(/\/assets\/(sn-rt-c|index-c)-[\w-]+\.js$/, async (r) => { await held; await r.continue(); });
      await p.addInitScript((tk) => {
        if (tk) localStorage.setItem('tk', 'secret'); else localStorage.removeItem('tk');
        (window as any).__shifts = [];
        new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__shifts.push((e as any).value); }).observe({ type: 'layout-shift', buffered: true });
      }, signedIn);
      await p.goto(base + '/', { waitUntil: 'commit' });
      await p.waitForFunction(() => !!document.getElementById('after-nav'));
      // in the pause: the parser is in the page, past the navbar; the frame about to be painted has the navbar as the
      // page's first render draws it
      const seen = await p.evaluate(() => new Promise<[string, boolean, boolean, boolean]>((r) => requestAnimationFrame(() => r([document.readyState, !!document.getElementById('wait'), !!document.getElementById('signin'), !!document.getElementById('main')]))));
      expect(seen).toEqual(['loading', signedIn, !signedIn, false]);
      resume();
      release();
      await p.waitForFunction((t) => document.getElementById('who')?.textContent == t, signedIn ? 'hello Ada' : 'signed out');
      await p.waitForFunction((s) => !!document.getElementById(s), signedIn ? 'me' : 'signin');
      await p.waitForTimeout(100);
      expect(await p.evaluate(() => (window as any).__shifts)).toEqual([]);
      expect(errors).toEqual([]);
      await p.close();
    }
  } finally {
    await browser.close();
  }
}, 60_000);
