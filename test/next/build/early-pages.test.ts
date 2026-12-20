// @vitest-environment node
// The early code of a built app (the head file, src/next/gen/inline.ts) with the resources main's early tests cover
// (test/behaviour/early-paginated, early-requests-closed: main's early script, skipped on next), served and opened in
// Chromium. What a visitor relies on: each request goes out once and the page takes it; a paginated list's first page
// (keyset, offset with `offset-param` and `page-model`) is the one the page asks for; a `cache` list shows the last
// load's page at once and the early response replaces it; a `when` the page's state makes false is not requested
// until the state lets it. Next keeps a request whose URL or `when` reads state, a stored value or a call out of the
// head file (it loads when the page's code runs, still once); one over `$url` only goes early.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Browser, Page } from 'playwright';
import sinter from '../../../src/vite.js';
import './on-next.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-early-pages-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const LIST = `<span id="meta" data-sn-text="[$meta.mail.from, $meta.mail.to, $meta.mail.total, $meta.mail.hasPrev, $meta.mail.hasNext].join()"></span>
<button id="next" data-sn-on-click="page(mail, 'next')">next</button>
<ul id="list"><template data-sn-for="m in mail" data-sn-key="m.id"><li data-sn-text="m.id"></li></template></ul>`;
const KEYSET = `paginate="{ keyset: {after: $item.id, before: $item.id}, size: 2, jump: true, params: { size: 'limit', offset: 'offset', direction: 'dir' }, directions: {first: 'forward', prev: 'backward', next: 'forward', last: 'last'} }"`;
const page = (body: string, html = '') => `<!doctype html><html lang="en"${html}><head><meta charset="utf-8"><title>t</title></head><body>\n${body}\n</body></html>\n`;
const PAGES: Record<string, string> = {
  // keyset, `cache`: the URL reads `$url`, so the head file sends it
  'cache.html': page(`<sn-resource name="mail" src="/api/mail?box={$url.box}" select="items" total="total" key="id" ${KEYSET} cache></sn-resource>\n${LIST}`),
  // keyset with `offset-param`: the first page, whatever `?page=` says
  'keyset.html': page(`<sn-resource name="mail" src="/api/mail?box={$url.box}" select="items" total="total" key="id" ${KEYSET}></sn-resource>\n${LIST}`),
  // offset mode, `offset-param`, `page-model` over `$url.page`
  'offset.html': page(`<sn-resource name="mail" src="/api/mail" select="items" total="total" key="id" paginate="{ numbered: 'offset', size: 2, model: $url.page, params: { size: 'n', offset: 'off' } }"></sn-resource>\n<b id="page" data-sn-text="$meta.mail.page"></b>\n${LIST}`),
  // `when`s: over state the initial state makes false (`d`) or true (`t`), over a stored value (`s`), over a call
  // (`c`), over `$url` (`u`); `list`'s URL reads `$url` and has no `when`
  'when.html': page(`<sn-resource name="list" src="/api/list?u={$url.u}"></sn-resource>
<sn-resource name="d" src="/api/d?u={$url.u}" when="open"></sn-resource>
<sn-resource name="t" src="/api/t?u={$url.u}" when="shown"></sn-resource>
<sn-resource name="s" src="/api/s?u={$url.u}" when="on"></sn-resource>
<sn-resource name="c" src="/api/c?u={$url.u}" when="allowed()"></sn-resource>
<sn-resource name="u" src="/api/u?u={$url.u}" when="$url.e"></sn-resource>
<input id="on" type="checkbox" data-sn-model="on" data-sn-persist="on">
<button id="open" data-sn-on-click="open = true">open</button>
<p id="out" data-sn-text="[list?.at, d?.at, t?.at, s?.at, c?.at, u?.at].join()"></p>`, ' data-sn-state="{ open: false, shown: true, on: false }"'),
};
const HELPERS = 'export const allowed = () => true;\n';

const ALL = Array.from({ length: 5 }, (_, i) => ({ id: i + 1 }));
/** A keyset server over `items` (cursor `after`/`before`), offset pages (`off`, `n`). */
function mail(url: URL, items: Array<{ id: number }>) {
  const q = url.searchParams, n = Number(q.get('limit') ?? q.get('n'));
  if (q.has('off')) { const o = Number(q.get('off')); return { items: items.slice(o, o + n), total: items.length }; }
  const after = q.get('after');
  return { items: (after ? items.filter((m) => m.id > Number(after)) : items).slice(0, n), total: items.length };
}

let out = '';
beforeAll(async () => {
  const root = join(dir, 'app');
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  for (const [f, s] of Object.entries(PAGES)) put(f, s);
  put('src/sinter.helpers.js', HELPERS);
  out = join(dir, 'out');
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: Object.keys(PAGES).map((f) => join(root, f)) } } });
}, 60_000);

interface Site { url: string; seen: string[]; items: Array<{ id: number }>; hold: boolean; release(): void; close(): void }
/** The output served, with its API: what it was asked (path and query), the mail's items; `hold`: answers wait for `release()`. */
async function serve(): Promise<Site> {
  const waiting: Array<() => void> = [];
  const site: Site = {
    url: '', seen: [], items: [...ALL], hold: false,
    release: () => { site.hold = false; for (const w of waiting.splice(0)) w(); },
    close: () => server.close(),
  };
  const server: Server = httpServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname.startsWith('/api/')) {
      site.seen.push(u.pathname + u.search);
      const body = u.pathname == '/api/mail' ? mail(u, site.items) : { at: u.pathname.slice(5) };
      const answer = () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
      if (site.hold) waiting.push(answer); else setTimeout(answer, 20);
      return;
    }
    const path = u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname;
    const file = join(out, path);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return site;
}

let browser: Browser;
beforeAll(async () => { if (chromium) browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

/** A tab: requests that failed (aborted) and page errors noted; `stored` in localStorage before the page runs. */
async function tab(stored: Record<string, string> = {}) {
  const ctx = await browser.newContext();
  await ctx.addInitScript((s: Record<string, string>) => {
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
    // the requests the head file sends (`data-sn-head`), as it runs
    const w = window as unknown as { fetch: typeof fetch; snHeadSent: string[] }, f = w.fetch;
    w.snHeadSent = [];
    w.fetch = function (this: unknown, u: RequestInfo | URL, o?: RequestInit) {
      if ((document.currentScript as HTMLScriptElement | null)?.dataset.snHead != null) { const x = new URL(String(u), location.href); w.snHeadSent.push(x.pathname + x.search); }
      return f.call(this, u, o);
    } as typeof fetch;
  }, stored);
  const p = await ctx.newPage(), failed: string[] = [], errors: string[] = [];
  p.on('requestfailed', (r) => failed.push(new URL(r.url()).pathname + ' ' + r.failure()?.errorText));
  p.on('pageerror', (e) => errors.push(String(e)));
  return { p, failed, errors, close: () => ctx.close() };
}
/** what the head file requested */
const early = (p: Page) => p.evaluate(() => (window as unknown as { snHeadSent: string[] }).snHeadSent.slice().sort());
const text = (p: Page, sel: string) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const listed = (p: Page) => p.evaluate(() => [...document.querySelectorAll('#list li')].map((l) => l.textContent).join(','));
/** waits until `f` gives `want` (then settles: a request the page would send now has left) */
async function until(p: Page, f: () => Promise<unknown>, want: unknown) {
  for (let i = 0; i < 200 && JSON.stringify(await f()) != JSON.stringify(want); i++) await p.waitForTimeout(25);
  expect(await f()).toEqual(want);
  await p.waitForTimeout(150);
}
/** what nothing took of the head file's requests, after `load` */
const left = (p: Page) => p.evaluate(() => [...(((globalThis as any)[Symbol.for('sinter.er')] as Map<string, unknown> | undefined)?.keys() ?? [])]);

describe.skipIf(!chromium)('early requests of a built app', () => {
  test('keyset with `offset-param`: the head file asks for the first page (no cursor, whatever `?page=` says); the page takes it, no second request; paging goes on', async () => {
    const s = await serve(), t = await tab();
    try {
      await t.p.goto(s.url + '/keyset/?box=inbox&page=2', { waitUntil: 'load' });
      await until(t.p, () => listed(t.p), '1,2');
      expect(s.seen).toEqual(['/api/mail?box=inbox&limit=2&dir=forward']);
      expect(await early(t.p)).toEqual(s.seen);
      expect(await text(t.p, '#meta')).toBe('1,2,5,false,true');
      expect(await left(t.p)).toEqual([]);
      await t.p.click('#next');
      await until(t.p, () => listed(t.p), '3,4');
      expect(s.seen.slice(1)).toEqual(['/api/mail?box=inbox&after=2&before=2&limit=2&dir=forward']);
      expect([t.failed, t.errors]).toEqual([[], []]);
    } finally { await t.close(); s.close(); }
  }, 30_000);

  test('offset mode with `offset-param` and `page-model`: the head file asks for the URL\'s page as the items to skip; the page takes it and pages on from there', async () => {
    const s = await serve();
    // `?page=2`: items 3 and 4; no page, or one that is not a number: page 1
    for (const [q, want, first] of [['?page=2', '3,4', 'off=2&n=2'], ['', '1,2', 'off=0&n=2'], ['?page=abc', '1,2', 'off=0&n=2']] as const) {
      const t = await tab();
      try {
        s.seen.length = 0;
        await t.p.goto(s.url + '/offset/' + q, { waitUntil: 'load' });
        await until(t.p, () => listed(t.p), want);
        expect(s.seen, q).toEqual([`/api/mail?${first}`]);
        expect(await early(t.p)).toEqual(s.seen);
        expect(await left(t.p)).toEqual([]);
        if (q == '?page=2') {
          expect(await text(t.p, '#page')).toBe('2');
          await t.p.click('#next');
          await until(t.p, () => listed(t.p), '5');
          expect(s.seen.slice(1)).toEqual(['/api/mail?off=4&n=2']);
        }
        expect([t.failed, t.errors]).toEqual([[], []]);
      } finally { await t.close(); }
    }
    s.close();
  }, 30_000);

  test('`cache`: on the next load the cached first page shows at once, and the early response replaces it; one request per load', async () => {
    const s = await serve(), t = await tab();
    try {
      await t.p.goto(s.url + '/cache/?box=inbox', { waitUntil: 'load' });
      await until(t.p, () => listed(t.p), '1,2');
      expect(s.seen).toEqual(['/api/mail?box=inbox&limit=2&dir=forward']);
      expect(await early(t.p)).toEqual(s.seen);
      // the server's list changes; its answers wait
      s.items.unshift({ id: 0 });
      s.hold = true;
      await t.p.reload({ waitUntil: 'domcontentloaded' });
      await until(t.p, () => listed(t.p), '1,2');
      expect(await text(t.p, '#meta'), 'the last load\'s page, before any answer').toBe('1,2,5,false,true');
      expect(s.seen).toHaveLength(2);
      s.release();
      await until(t.p, () => listed(t.p), '0,1');
      expect(await text(t.p, '#meta')).toBe('1,2,6,false,true');
      expect(s.seen).toEqual(['/api/mail?box=inbox&limit=2&dir=forward', '/api/mail?box=inbox&limit=2&dir=forward']);
      expect(await early(t.p), 'the reload\'s request is the head file\'s').toEqual(['/api/mail?box=inbox&limit=2&dir=forward']);
      expect(await left(t.p)).toEqual([]);
      expect([t.failed, t.errors]).toEqual([[], []]);
    } finally { await t.close(); s.close(); }
  }, 30_000);

  test('`when`: over `$url` in the head file; over state, a stored value or a call left to the page; each request once, none while its `when` is false', async () => {
    const s = await serve();
    try {
      // nothing stored, no `?e`: `d` (state false), `s` (stored value false) and `u` are not requested
      let t = await tab();
      await t.p.goto(s.url + '/when/?u=1', { waitUntil: 'load' });
      await until(t.p, () => text(t.p, '#out'), 'list,,t,,c,');
      expect(s.seen.sort()).toEqual(['/api/c?u=1', '/api/list?u=1', '/api/t?u=1']);
      expect(await early(t.p)).toEqual(['/api/list?u=1']);
      expect(await left(t.p)).toEqual([]);
      // the state lets it: requested then, once
      await t.p.click('#open');
      await until(t.p, () => text(t.p, '#out'), 'list,d,t,,c,');
      expect(s.seen.filter((u) => u.startsWith('/api/d'))).toEqual(['/api/d?u=1']);
      expect([t.failed, t.errors]).toEqual([[], []]);
      await t.close();
      // stored `on`, and `?e`: `s` and `u` too, each once
      s.seen.length = 0;
      t = await tab({ 'sn:on': 'true' });
      await t.p.goto(s.url + '/when/?u=2&e=1', { waitUntil: 'load' });
      await until(t.p, () => text(t.p, '#out'), 'list,,t,s,c,u');
      expect(s.seen.sort()).toEqual(['/api/c?u=2', '/api/list?u=2', '/api/s?u=2', '/api/t?u=2', '/api/u?u=2']);
      // (`s`, `t` and `c` read state, a stored value or a call: the page's own requests)
      expect(await early(t.p)).toEqual(['/api/list?u=2', '/api/u?u=2']);
      expect(await left(t.p)).toEqual([]);
      expect([t.failed, t.errors]).toEqual([[], []]);
      await t.close();
    } finally { s.close(); }
  }, 30_000);
});
