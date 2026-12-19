// @vitest-environment node
// A swap that does not commit (Back, another navigation) while its next page's first-render file already ran:
// the stream that file opened (sync-open.ts, before the page's mount) closes with it, unless the navigation that took
// over declares the same URL (then that page takes it: one connection); the page shown keeps its own. In a built app in
// Chromium.
import { createServer, type ServerResponse, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Browser, Page } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';
import { resolvedBackend } from '../../src/next/backend.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-abort-'));
const out = join(dir, 'dist');
/** the next back end opens a page's streams from its first-render file, which a swap runs as it prepares; main at its mount */
const NEXT = resolvedBackend() == 'next';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const page = (body: string, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>x</title>${head}</head><body>\n${body}\n</body></html>\n`;

let browser: Browser | undefined, server: Server | undefined, base = '';
/** each stream request by path, and whether its connection closed */
let streams: Array<{ path: string; res: ServerResponse; closed: boolean }> = [];
/** the slow stylesheet's responses, held: the next page's swap waits for it (its file has run) */
let held: ServerResponse[] = [];

beforeAll(async () => {
  if (!chromium) return;
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  const links = '<a id="b" href="/b/">b</a> <a id="c" href="/c/">c</a> <a id="i" href="/">home</a>';
  put('index.html', page(`<main data-sn-state="{ got: '' }">
<sn-sync src="/s0"><sn-event name="note" then="got = got + $event.t"></sn-event></sn-sync>
<p id="home" data-sn-text="got"></p>
${links}
</main>`));
  // its stylesheet answers when the test says so: the swap has run its file, and waits
  put('b.html', page(`<main data-sn-state="{ got: '' }">
<sn-sync src="/s1"><sn-event name="note" then="got = got + $event.t"></sn-event></sn-sync>
<p id="bp" data-sn-text="got"></p>
</main>`, '<link rel="stylesheet" href="/slow.css">'));
  put('c.html', page(`<main data-sn-state="{ got: '' }">
<sn-sync src="/s1"><sn-event name="note" then="got = got + $event.t"></sn-event></sn-sync>
<p id="cp" data-sn-text="got"></p>
${links}
</main>`));
  put('d.html', page(`<p id="dp" data-sn-state="{ n: 1 }" data-sn-text="n" data-sn-on-click="n++"></p>\n${links}`));
  const input = Object.fromEntries(['index', 'b', 'c', 'd'].map((n) => [n, join(dir, `${n}.html`)]));
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input } } });
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (/^\/s\d$/.test(path)) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write(': hi\n\n');
      const s = { path, res, closed: false };
      streams.push(s);
      req.on('close', () => { s.closed = true; });
      return;
    }
    if (path === '/slow.css') { res.setHeader('Content-Type', 'text/css'); held.push(res); return; }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : extname(file) === '.css' ? 'text/css' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  for (const s of streams) s.res.end();
  for (const r of held) r.end();
  server?.close();
  if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true });
});

const send = (path: string, name: string, data: unknown) => { for (const s of streams) if (s.path === path && !s.closed) s.res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`); };
const until = async (f: () => boolean, ms = 5000) => { for (let t = 0; t < ms && !f(); t += 25) await sleep(25); return f(); };
const open = (path: string) => streams.filter((s) => s.path === path && !s.closed).length;

/** A fresh page at `start`, its stream connected and the nav file run; then the swap to b started and held, its stream open. */
async function heldSwap(start: string): Promise<{ p: Page; errors: string[] }> {
  streams = []; held = [];
  const p = await browser!.newPage(), errors: string[] = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(base + start);
  await sleep(800);
  await p.click('#b', { noWaitAfter: true });
  // the swap waits for b's stylesheet; b's file ran: its stream opened (after a frame and a task)
  expect(await until(() => held.length > 0)).toBe(true);
  if (NEXT) expect(await until(() => open('/s1') === 1)).toBe(true);
  return { p, errors };
}

test.skipIf(!chromium)('a swap aborted by a navigation to the page shown: the stream the next page opened closes, the page shown keeps its own', async () => {
  const { p, errors } = await heldSwap('/');
  await p.click('#i', { noWaitAfter: true });
  expect(await until(() => open('/s1') === 0)).toBe(true);
  await sleep(500);
  expect(new URL(p.url()).pathname).toBe('/');
  // the page shown's stream: the one connection, its events still reach the page
  expect(streams.filter((s) => s.path === '/s0')).toHaveLength(1);
  expect(open('/s0')).toBe(1);
  send('/s0', 'note', { t: 'x' });
  await p.waitForFunction(() => document.querySelector('#home')?.textContent === 'x');
  expect(errors).toEqual([]);
  await p.close();
}, 60_000);

test.skipIf(!chromium)('a swap aborted by Back: the stream its next page opened closes', async () => {
  streams = []; held = [];
  const p = await browser!.newPage(), errors: string[] = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  // d, then home by a swap (an entry of this document to go back to), then the swap to b held
  await p.goto(base + '/d/');
  await sleep(800);
  await p.click('#i', { noWaitAfter: true });
  await p.waitForSelector('#home', { state: 'attached', timeout: 5000 });
  expect(await until(() => open('/s0') === 1)).toBe(true);
  await sleep(800);
  await p.click('#b', { noWaitAfter: true });
  expect(await until(() => held.length > 0)).toBe(true);
  if (NEXT) expect(await until(() => open('/s1') === 1)).toBe(true);
  await p.evaluate(() => history.back());
  await p.waitForSelector('#dp', { state: 'attached', timeout: 5000 });
  expect(await until(() => open('/s1') === 0)).toBe(true);
  expect(new URL(p.url()).pathname).toBe('/d/');
  expect(errors).toEqual([]);
  await p.close();
}, 60_000);

test.skipIf(!chromium)('a swap aborted by a navigation to a page with the same stream: that page takes it, one connection', async () => {
  const { p, errors } = await heldSwap('/');
  await p.click('#c', { noWaitAfter: true });
  await p.waitForSelector('#cp', { state: 'attached', timeout: 5000 });
  await sleep(1500);
  expect(streams.filter((s) => s.path === '/s1')).toHaveLength(1);
  expect(open('/s1')).toBe(1);
  send('/s1', 'note', { t: 'y' });
  await p.waitForFunction(() => document.querySelector('#cp')?.textContent === 'y');
  expect(errors).toEqual([]);
  await p.close();
}, 60_000);
