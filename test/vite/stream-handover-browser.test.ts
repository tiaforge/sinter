// @vitest-environment node
// Streams across a swap in Chromium, on a real build with a local event server (src/lean/rt-sse.ts, docs/spec.md,
// Swaps): A and B declare the same stream, C none, D another. The server sends numbered events every 2 ms across a
// swap, and one more from inside the commit (the next page's markup going in, after the old page's leave): every
// event the browser received reaches the old page's mapping or the next page's, once, in order (a server that does
// not replay: none sends ids); the server sees one connection across swaps between A and B, Back included; a swap to
// C or D closes it.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer, type Plugin } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 90_000 });
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-stream-handover-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const doc = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><x-gap></x-gap>${body}
<nav><a id="toA" href="/">A</a> <a id="toB" href="/b/">B</a> <a id="toC" href="/c/">C</a> <a id="toD" href="/d/">D</a></nav></body></html>`;
const streamPage = (tag: string, url: string) => doc(`<main data-sn-state="{ got: [] }">
<sn-resource name="items" src="/api/items" select="items" key="id"></sn-resource>
<sn-sync src="${url}"><sn-event name="item" resource="items" op="upsert"></sn-event><sn-event name="note" then="got = [...got, '${tag}:' + $event.text]"></sn-event></sn-sync>
<p id="got" data-sn-text="got.join(',')"></p><p id="live" data-sn-text="$meta.items.live"></p></main>`);

/** the event server: its open responses by path, and how many connections each path has had */
const open: Record<string, Set<ServerResponse>> = { '/events': new Set(), '/other': new Set() };
const made: Record<string, number> = { '/events': 0, '/other': 0 };
const send = (path: string, name: string, text: string) => { for (const r of open[path]!) r.write(`event: ${name}\ndata: ${JSON.stringify({ text })}\n\n`); };
const events: Plugin = {
  name: 'events',
  configurePreviewServer(s) {
    s.middlewares.use((req, res, next) => {
      const u = new URL(req.url!, 'http://x');
      if (u.pathname in open) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write(':\n\n');
        open[u.pathname]!.add(res);
        made[u.pathname]!++;
        req.on('close', () => open[u.pathname]!.delete(res));
        return;
      }
      // (the page's synchronous request, from its `sn-page`: the event goes out before the swap's window closes)
      if (u.pathname == '/send') { send(u.searchParams.get('p')!, 'note', u.searchParams.get('t')!); res.end('ok'); return; }
      // numbered events every 2 ms, `n` of them
      if (u.pathname == '/burst') { let i = 0; const n = +u.searchParams.get('n')!; const t = setInterval(() => { send('/events', 'note', 'n' + i++); if (i >= n) clearInterval(t); }, 2); res.end('ok'); return; }
      if (u.pathname == '/api/items') { res.setHeader('content-type', 'application/json'); res.end('{"items":[]}'); return; }
      next();
    });
  },
};

test.skipIf(!chromium)('a stream two pages declare stays open across their swaps; an event sent during the swap reaches the next page once', async () => {
  const dir = join(root, 'site'), out = join(dir, 'dist');
  mkdirSync(dir, { recursive: true });
  const files = { index: streamPage('A', '/events'), b: streamPage('B', '/events'), c: doc('<p id="c">no stream</p>'), d: streamPage('D', '/other') };
  for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, k + '.html'), v);
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: Object.fromEntries(Object.keys(files).map((k) => [k, join(dir, k + '.html')])) } } });
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root: dir, logLevel: 'silent', plugins: [events], build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    // every `note` the browser receives, in order (a listener before the page's own), and, from inside the commit
    // (`<x-gap>` going in with the next page's markup: the old page has left, its streams are parked): how many had
    // reached the old page (`parkAt`), an event sent now, and how many had arrived a task later (`closeAt`)
    await tab.addInitScript(() => {
      const g = window as unknown as { log: string[]; gap?: string; parkAt?: number; closeAt?: number };
      g.log = [];
      const ES = window.EventSource;
      window.EventSource = class extends ES {
        constructor(u: string | URL, o?: EventSourceInit) { super(u, o); this.addEventListener('note', (e) => g.log.push(JSON.parse((e as MessageEvent).data).text)); }
      };
      customElements.define('x-gap', class extends HTMLElement {
        connectedCallback() {
          if (!g.gap) return;
          g.parkAt = g.log.length;
          const x = new XMLHttpRequest();
          x.open('GET', '/send?' + g.gap, false);
          x.send();
          g.gap = undefined;
          const t = Date.now();
          while (Date.now() - t < 100) { /* the event's bytes arrive meanwhile */ }
          setTimeout(() => { g.closeAt = g.log.length; });
        }
      });
    });
    /** after a swap between pages with the stream: the next page got exactly what the browser received after the park */
    const once = async (tag: string) => {
      const [log, parkAt] = await tab.evaluate(() => { const g = window as unknown as { log: string[]; parkAt: number }; return [g.log, g.parkAt] as const; });
      await until(() => text('got'), log.slice(parkAt).map((x) => tag + ':' + x).join(','));
      return log.length - parkAt;
    };
    const burst = (n: number) => fetch(url + 'burst?n=' + n);
    const text = (id: string) => tab.evaluate((id) => document.getElementById(id)?.textContent ?? null, id);
    const until = async (f: () => Promise<unknown>, want: unknown) => { for (let i = 0; i < 200; i++) { if (JSON.stringify(await f()) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 25)); } expect(await f()).toEqual(want); };
    const gap = (p: string, t: string) => tab.evaluate((q) => { (window as unknown as { gap: string }).gap = q; }, `p=${p}&t=${t}`);
    // (a swap keeps the window: the mark set after the load stays)
    const swapped = () => tab.evaluate(() => (window as unknown as { mark?: number }).mark === 1);

    await tab.goto(url);
    await until(() => text('live'), 'open');
    await tab.evaluate(() => { (window as unknown as { mark: number }).mark = 1; });
    expect(made['/events']).toBe(1);
    send('/events', 'note', '1');
    await until(() => text('got'), 'A:1');

    // A -> B during a burst: what the browser received after the park reaches B once, in order; one connection
    await gap('/events', 'gap1');
    await burst(150);
    await new Promise((r) => setTimeout(r, 40));
    await tab.click('#toB');
    await new Promise((r) => setTimeout(r, 400));
    expect(await once('B')).toBeGreaterThan(0);
    // (STREAM_HELD_LOG=<file>: the indexes, for a report: events between parkAt and closeAt went through the hold)
    if (process.env.STREAM_HELD_LOG) appendFileSync(process.env.STREAM_HELD_LOG, 'A->B ' + JSON.stringify(await tab.evaluate(() => { const g = window as unknown as { log: string[]; parkAt: number; closeAt: number }; return [g.parkAt, g.closeAt, g.log.length]; })) + '\n');
    expect(await text('got')).toContain('B:gap1');
    expect(await swapped()).toBe(true);
    const before = await text('got');
    send('/events', 'note', '2');
    await until(() => text('got'), before + ',B:2');
    expect(await text('live')).toBe('open');
    expect(made['/events']).toBe(1);
    expect(open['/events']!.size).toBe(1);

    // Back to A: a traversal swap; the connection passes again, the event sent meanwhile arrives once
    await gap('/events', 'gap2');
    await burst(150);
    await new Promise((r) => setTimeout(r, 40));
    await tab.goBack();
    await new Promise((r) => setTimeout(r, 400));
    await once('A');
    expect(await text('got')).toContain('A:gap2');
    expect(await swapped()).toBe(true);
    expect(made['/events']).toBe(1);

    // A -> C (no stream): the event sent during the swap goes to nobody, the connection closes
    await gap('/events', 'gap3');
    await tab.click('#toC');
    await until(() => text('c'), 'no stream');
    await until(async () => open['/events']!.size, 0);
    expect(made['/events']).toBe(1);
    expect(await swapped()).toBe(true);

    // C -> B: a page with the stream after one without (a page without a script: a load here): connects anew
    await tab.click('#toB');
    await until(() => text('live'), 'open');
    await tab.evaluate(() => { (window as unknown as { mark: number }).mark = 1; });
    expect(made['/events']).toBe(2);

    // B -> D (another URL): /events closes, /other opens; the event sent on /events during the swap reaches nobody
    await gap('/events', 'gap4');
    await tab.click('#toD');
    // (D's connection first: `live` reads "open" on B already, and the server can see /events close before /other's
    // request arrives)
    await until(async () => made['/other'], 1);
    await until(() => text('live'), 'open');
    await until(async () => open['/events']!.size, 0);
    expect(made['/other']).toBe(1);
    expect(await text('got')).toBe('');
    expect(await swapped()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    for (const s of Object.values(open)) for (const r of s) r.end();
    await server?.close();
  }
});
