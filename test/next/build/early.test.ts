// @vitest-environment node
// The early code in a built app (task 1.15, docs/proposals/next-backend.md §3.1; the head file, CONTRACT.md "Draw pass"
// 12), served and opened in Chromium: the request whose URL reads `$url` goes out from <head> once, and the page takes it (rt/handover.ts, the
// signature its own request has); one the page does not take is aborted at `load`; a middleware that changes the
// request although the app declared it does not (`configure({ early: { safe: true } })`) makes a second request, the
// early one aborted. A constant URL is a preload link.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-early-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<sn-resource name="items" src="/api/items?q={$url.q}" key="id"></sn-resource>
<sn-resource name="tags" src="/api/tags"></sn-resource>
<ul id="res"><template data-sn-for="it in items" data-sn-key="it.id"><li data-sn-text="it.name"></li></template></ul>
<p id="tags" data-sn-text="tags.join()"></p>
</body></html>
`;
const CONFIG = {
  // the config module runs before the page's code: `?moved` changes the URL the page reads
  plain: "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ origins: [] });\nif (location.search.includes('moved')) history.replaceState(null, '', '/?q=other');\n",
  // declared safe, but it adds a header: the page's request is not the early one
  header: "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ early: { safe: true }, request: [(r, next) => { r.headers.set('x-mw', '1'); return next(r); }] });\n",
};

/** The app built with `config` as its config module: its output directory. */
async function built(name: keyof typeof CONFIG): Promise<string> {
  const root = join(dir, name), out = join(dir, `${name}-out`);
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  put('index.html', PAGE);
  put('src/sinter.config.js', CONFIG[name]);
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
  return out;
}

/** A static server for `out` whose API answers after `delay` ms (`?q=slow`: 3 s); the API requests it saw. */
async function serve(out: string): Promise<{ url: string; seen: string[]; close(): void }> {
  const seen: string[] = [];
  const server: Server = httpServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname.startsWith('/api/')) {
      seen.push(u.pathname + u.search + (req.headers['x-mw'] ? ' x-mw' : ''));
      const body = u.pathname == '/api/tags' ? ['a', 'b'] : [{ id: 1, name: `q=${u.searchParams.get('q')}` }];
      setTimeout(() => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); }, u.searchParams.get('q') == 'a' ? 300 : 20).unref();
      return;
    }
    const file = join(out, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen, close: () => server.close() };
}

/** `path` opened in Chromium: what the list shows, the requests that failed (aborted), the map left after `load`. */
async function open(url: string, text: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage(), failed: string[] = [], errors: string[] = [];
    p.on('requestfailed', (r) => failed.push(new URL(r.url()).search + ' ' + r.failure()?.errorText));
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(url, { waitUntil: 'load' });

    await p.waitForFunction((t) => document.querySelector('#res')?.textContent == t && document.querySelector('#tags')?.textContent == 'a,b', text, { timeout: 10_000 });
    await p.waitForTimeout(400);
    const left = await p.evaluate(() => [...((globalThis as any)[Symbol.for('sinter.er')] as Map<string, unknown>).keys()]);
    return { failed, errors, left };
  } finally {
    await browser.close();
  }
}

describe.skipIf(!chromium)('the early code in a built app', () => {
  const out: Partial<Record<keyof typeof CONFIG, string>> = {};
  beforeAll(async () => { for (const k of Object.keys(CONFIG) as Array<keyof typeof CONFIG>) out[k] = await built(k); }, 60_000);

  test('in <head>: the `$url` request in the head file, the constant one a preload link; no inline script', () => {
    const html = readFileSync(join(out.plain!, 'index.html'), 'utf8'), head = html.slice(0, html.indexOf('</head>'));
    const src = /<script src="\/(assets\/app-head-[\w-]{8}\.js)" data-sn-head="0"><\/script>/.exec(head)?.[1];
    const script = readFileSync(join(out.plain!, src!), 'utf8');
    expect(script).toContain('F("/api/items"+(a!=null?"?q="+(a=="."?"%2E":a==".."?"%2E%2E":encodeURIComponent(a)):""))');
    expect(script).not.toContain('/api/tags');
    expect(head).not.toMatch(/<script>/);
    expect(head).toContain('<link rel="preload" as="fetch" crossorigin href="/api/tags">');
  });

  test('one request per URL: the page takes the early one', async () => {
    const s = await serve(out.plain!);
    try {
      const r = await open(s.url + '/?q=a', 'q=a');
      expect(s.seen.sort()).toEqual(['/api/items?q=a', '/api/tags']);
      expect(r.failed).toEqual([]);
      expect(r.left).toEqual([]);
      expect(r.errors).toEqual([]);
    } finally { s.close(); }
  }, 30_000);

  test('the page asks for another URL: the early request is aborted at load', async () => {
    const s = await serve(out.plain!);
    try {
      const r = await open(s.url + '/?q=a&moved', 'q=other');
      expect(s.seen.sort()).toEqual(['/api/items?q=a', '/api/items?q=other', '/api/tags']);
      expect(r.failed).toEqual(['?q=a net::ERR_ABORTED']);
      expect(r.left).toEqual([]);
      expect(r.errors).toEqual([]);
    } finally { s.close(); }
  }, 30_000);

  test('a middleware that changes the request: a second request, the early one aborted', async () => {
    const s = await serve(out.header!);
    try {
      const r = await open(s.url + '/?q=a', 'q=a');
      // (the preload link's response is the browser's to match: Chromium takes it for the page's request with the
      // header too, so a middleware declared safe must be)
      expect(s.seen.sort()).toEqual(['/api/items?q=a', '/api/items?q=a x-mw', '/api/tags']);
      expect(r.failed.filter((f) => f.startsWith('?q=a'))).toEqual(['?q=a net::ERR_ABORTED']);
      expect(r.left).toEqual([]);
      expect(r.errors).toEqual([]);
    } finally { s.close(); }
  }, 30_000);
});
