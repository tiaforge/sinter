// @vitest-environment node
// A swap between two pages that declare the same stream (docs/proposals/stream-handover.md), in a built app in Chromium:
// one connection for both pages, each API request sent once, and the events sent while the swap goes on (its page's
// `<sn-event>`s and a name only app code listens to, `instance(document).on('ping', …)`) reach the next page once, in
// order, before the live ones.
import { createServer, type ServerResponse, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-stream-swap-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;

test.skipIf(!chromium)('a swap between two pages with one stream keeps its connection; what came meanwhile reaches the next page once, in order', async () => {
  const root = dir;
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  // app code that listens to a name no `<sn-event>` maps
  put('src/components/ping-log.html', '<template data-sn-props="">\n  <span hidden></span>\n</template>\n');
  put('src/components/ping-log.ts', `import { instance } from '@tiaforge-ui/sinter';
import { PingLogComponent } from './ping-log.html';
export class PingLog extends PingLogComponent {
  connected() { instance(document).on('ping', (p) => { const g = globalThis as unknown as { pings?: string[] }; (g.pings ??= []).push(location.pathname + ':' + (p as { n: number }).n); }); }
}
`);
  put('index.html', page(`<sn-resource name="items" src="/api/a" select="items" key="id"></sn-resource>
<sn-sync src="/events"><sn-event name="item" resource="items" op="upsert"></sn-event></sn-sync>
<ping-log></ping-log>
<ul id="a"><template data-sn-for="x in items"><li data-sn-text="x.id"></li></template></ul>
<a id="go" href="/b/">b</a>`));
  put('b.html', page(`<main data-sn-state="{ got: '' }">
<sn-resource name="other" src="/api/b" select="items" key="id"></sn-resource>
<sn-sync src="/events"><sn-event name="note" then="got = got + $event.t"></sn-event><sn-event name="item" resource="other" op="upsert"></sn-event></sn-sync>
<ping-log></ping-log>
<p id="got" data-sn-text="got"></p>
<ul id="b"><template data-sn-for="x in other"><li data-sn-text="x.id"></li></template></ul>
<a id="on" href="/c/">c</a>
</main>`));
  put('c.html', page('<p id="c" data-sn-state="{ n: 1 }" data-sn-text="n" data-sn-on-click="n++"></p>'));
  const out = join(root, 'dist');
  await build({ root, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(root, 'index.html'), b: join(root, 'b.html'), c: join(root, 'c.html') } } } });

  const requests: string[] = [], streams: ServerResponse[] = [], closed: ServerResponse[] = [];
  // the next page's data answers when the test says so: until then the page has not settled, its stream not taken over
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path.startsWith('/api/') || path === '/events') requests.push(path);
    if (path === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write(': hi\n\n');
      streams.push(res);
      req.on('close', () => closed.push(res));
      return;
    }
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json');
      const body = JSON.stringify({ items: path === '/api/a' ? [{ id: 1 }] : [{ id: 10 }] });
      // (`/api/a` in flight as the stream connects: no first-open reload)
      if (path === '/api/b') void held.then(() => res.end(body)); else setTimeout(() => res.end(body), 300);
      return;
    }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const send = (name: string, data: unknown) => { for (const s of streams) if (!s.writableEnded) s.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`); };
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(base + '/');
    await p.waitForFunction(() => document.querySelector('#a li')?.textContent === '1');
    // the page's stream connected, its rest module and the nav file run
    await new Promise((r) => setTimeout(r, 800));
    send('ping', { n: 0 });
    await p.waitForFunction(() => (globalThis as { pings?: string[] }).pings?.length === 1);
    expect(streams).toHaveLength(1);
    await p.click('#go', { noWaitAfter: true });
    // swapped: the next page shown, its data not in yet (its stream not taken over on the next back end)
    await p.waitForSelector('#got', { state: 'attached', timeout: 5000 }).catch(async (e) => {
      throw new Error(`${e.message}: ${p.url()} ${JSON.stringify(errors)} ${JSON.stringify(requests)}`);
    });
    expect(new URL(p.url()).pathname).toBe('/b/');
    send('note', { t: '1' });
    send('ping', { n: 1 });
    send('item', { id: 11 });
    send('note', { t: '2' });
    await new Promise((r) => setTimeout(r, 200));
    release();
    await p.waitForFunction(() => document.querySelector('#got')?.textContent === '12', null, { timeout: 5000 }).catch(async (e) => {
      throw new Error(`${e.message}: ${await p.evaluate(() => JSON.stringify({ got: document.querySelector('#got')?.textContent, pings: (globalThis as { pings?: string[] }).pings }))}`);
    });
    await p.waitForFunction(() => [...document.querySelectorAll('#b li')].map((l) => l.textContent).join() === '10,11');
    send('note', { t: '3' });
    send('ping', { n: 2 });
    await p.waitForFunction(() => document.querySelector('#got')?.textContent === '123');
    await new Promise((r) => setTimeout(r, 300));
    expect(await p.evaluate(() => (globalThis as { pings?: string[] }).pings)).toEqual(['/:0', '/b/:1', '/b/:2']);
    expect(await p.evaluate(() => document.querySelector('#got')?.textContent)).toBe('123');
    // one connection, each API request once
    expect(requests.filter((r) => r === '/events')).toHaveLength(1);
    expect(requests.filter((r) => r === '/api/a')).toHaveLength(1);
    expect(requests.filter((r) => r === '/api/b')).toHaveLength(1);
    // a page that declares no stream: the swap closes it once that page has mounted
    await p.click('#on', { noWaitAfter: true });
    await p.waitForSelector('#c');
    for (let i = 0; i < 50 && !closed.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(closed).toHaveLength(1);
    expect(requests.filter((r) => r === '/events')).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    for (const s of streams) s.end();
    server.close();
  }
}, 120_000);
