// @vitest-environment node
// A swap that cannot take its page loads it instead (rt/swap.ts `fail`). Before the URL committed (a link, its
// `precommitHandler`), the load starts at once and aborts the swap's navigation; the swap does not reject it with
// an error of its own. Firefox reported that rejection as the page's uncaught error when the page was still there to
// report it: CI, e2e/swap-csp in Firefox, "errors: [\"sinter: loaded instead\"]" after "a page without its own nonce
// is loaded". Chromium does not report it; here it plays Firefox: any error a navigation fails with that is not an
// abort is the page's error (`navigateerror`).
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-load-instead-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;

test.skipIf(!chromium)('a swap that loads its page instead fails with no error of its own', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('index.html', page('<p id="a" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="\'A \' + c"></p><a id="go" href="/b/">b</a>'));
  put('b.html', page('<p id="b" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="\'B \' + c"></p><a id="back" href="/">a</a>'));
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
  // (the next answer for /b/ an error: the swap cannot take it, the load after it is answered)
  let failB = false;
  const docs: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/b/' && failB) { failB = false; res.statusCode = 500; res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html><title>error</title>'); }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) docs.push(new URL(r.url()).pathname); });
    // (Firefox: a navigation's failure that is not an abort is reported as the page's uncaught error)
    await p.addInitScript(() => {
      (navigation as unknown as EventTarget).addEventListener('navigateerror', (e) => {
        const x = (e as ErrorEvent).error as { name?: string } | undefined;
        if (x?.name != 'AbortError') reportError(x ?? Error((e as ErrorEvent).message));
      });
    });
    await p.goto(base + '/');
    await p.waitForFunction(() => (self as { sn$N?: number }).sn$N);
    const n0 = await p.evaluate(() => history.length);
    await p.evaluate(() => { (window as any).__m = 1; });
    failB = true;
    docs.length = 0;
    await Promise.all([p.waitForEvent('load', { timeout: 5000 }), p.click('#go', { noWaitAfter: true })]);
    await p.waitForFunction(() => location.pathname === '/b/' && document.getElementById('b'), null, { timeout: 5000 });
    // (the page of the load: what the error page's turn would report comes in this time)
    await p.waitForTimeout(300);
    expect(await p.evaluate((n) => ({ path: location.pathname, m: (window as any).__m ?? null, entries: history.length - n }), n0)).toEqual({ path: '/b/', m: null, entries: 1 });
    // one load of /b/: the browser's (the swap's own request for it is not a navigation)
    expect(docs).toEqual(['/b/']);
    await p.click('#b');
    await p.waitForFunction(() => document.getElementById('b')?.textContent === 'B 1', null, { timeout: 3000 }).catch(() => {});
    expect(await p.textContent('#b')).toBe('B 1');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
