// @vitest-environment node
// A swap on the next back end (rt/swap.ts) requests what a load of the next page requests first, at once: its early
// requests (the head file's, from its URL: the nav file's `e`) when the navigation starts, each once (the next page
// takes them: no second request), its first-render file and its HTML when a pointer rests on the link. A link the
// pointer only passed over fetches nothing.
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-ahead-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string, html = '<html>') => `<!doctype html>${html}<head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;

test.skipIf(!chromium || process.env.SINTER_BACKEND != 'next')('a swap sends the next page\'s early requests as it starts, once; the HTML and the first-render file when the pointer rests on the link', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('index.html', page('<button id="home" data-sn-state="{ n: 1 }" data-sn-text="n" data-sn-on-click="n++"></button><a id="go" href="/post/a%20b">post</a><a id="far" href="/post/c" style="display:block;margin-top:200px">far</a>'));
  put('post.html', page('<sn-resource name="post" src="/api/post/{$url.slug}" select="post" type="any"></sn-resource><h1 id="title" data-sn-text="post.title"></h1>', '<html data-sn-path="/post/:slug">'));
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), post: join(dir, 'post.html') } } } });
  const log: string[] = [];
  // (a path held until the test lets it go)
  let held: string | null = null, release: (() => void) | null = null;
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    log.push(path.startsWith('/assets/') ? path.replace(/-[\w-]{8}\.js$/, '.js') : path);
    if (path.startsWith('/api/post/')) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ post: { title: 'T ' + decodeURIComponent(path.slice(10)) } }));
      return;
    }
    if (path === held) { release = () => { held = null; server.emit('request', req, res); }; return; }
    try {
      const file = path.startsWith('/post/') ? '/post.html' : path.endsWith('/') ? path + 'index.html' : path;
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
    // the nav file is there (requested after the page settles)
    await p.waitForFunction(() => (self as { sn$N?: number }).sn$N === 1);
    log.length = 0;
    // passing over a link: nothing
    const far = (await p.locator('#far').boundingBox())!;
    await p.mouse.move(far.x + 2, far.y + 2);
    await p.mouse.move(far.x + 2, far.y + 400);
    await p.waitForTimeout(200);
    expect(log).toEqual([]);
    // resting on one: its page's HTML and first-render file
    const go = (await p.locator('#go').boundingBox())!;
    await p.mouse.move(go.x + 2, go.y + 2);
    await expect.poll(() => [...log].sort()).toEqual(['/assets/post.js', '/post/a%20b']);
    // the click: the page swapped in, its data shown; nothing twice
    await p.mouse.down();
    await p.mouse.up();
    await p.waitForFunction(() => document.getElementById('title')?.textContent === 'T a b');
    expect(await p.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).name)).toBe(base + '/');
    await p.waitForTimeout(300);
    const first = log.filter((l) => !l.includes('-rest') && !l.includes('app-nav'));
    expect(first.slice(0, 2).sort()).toEqual(['/assets/post.js', '/post/a%20b']);
    expect(first.slice(2), JSON.stringify(log)).toEqual(['/api/post/a%20b']);
    // a navigation with no pointer before it (app code's): the early request goes while the HTML is on its way
    log.length = 0;
    held = '/post/c';
    void p.evaluate(() => { (self as unknown as { navigation: { navigate(u: string): void } }).navigation.navigate('/post/c'); });
    await expect.poll(() => log.filter((l) => l.startsWith('/api/'))).toEqual(['/api/post/c']);
    expect(log).toContain('/post/c');
    expect(await p.evaluate(() => document.getElementById('title')?.textContent)).toBe('T a b');
    release!();
    await p.waitForFunction(() => document.getElementById('title')?.textContent === 'T c');
    await p.waitForTimeout(300);
    expect(log.filter((l) => l.startsWith('/api/'))).toEqual(['/api/post/c']);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);

// (next-page data on the next back end: rt/prefetch.ts and rt/res-ahead.ts, which `render()` turns on; a build does not
// wire them yet, phase 4) asked for in a build: a warning, not nothing
test.skipIf(process.env.SINTER_BACKEND != 'next')('a build asking for next-page data is told it is not wired on the next back end yet', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sinter-prefetch-data-'));
  try {
    writeFileSync(join(root, 'index.html'), page('<button data-sn-state="{ n: 1 }" data-sn-text="n" data-sn-on-click="n++"></button>'));
    const run = async (prefetch: { data: boolean }) => {
      const logs: string[] = [];
      const log = (m: string) => { logs.push(m); };
      const logger = { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
      await build({ root, customLogger: logger, logLevel: 'info', plugins: [sinter({ prefetch })], resolve: { alias }, build: { write: false } });
      return logs.join('\n');
    };
    expect(await run({ data: true })).toContain('prefetch: { data: true } is not wired on the next back end yet');
    expect(await run({ data: false })).not.toContain('is not wired');
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 120_000);
