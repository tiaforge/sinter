// @vitest-environment node
// A swap (next: rt/swap.ts) brings the next page's own head nodes, and the next page's code renders a kept element again.
// - The head: a layout's `<slot name="head">` filled by one page only (a `data-sn-if` template: an anchor in the head)
//   is a root of that page's code. The swap took only the title and the data scripts, so the anchor was missing: if.ts
//   threw in the mount and the rest of the page stayed unbound (e2e/permanent "link to B swaps", CI at fdc2d211).
// - A kept element (`data-sn-permanent`) that binds: the page shown's anchors kept their state (if.ts `sni`, list.ts
//   `snl`, marked wired), so the next page's code took them as its own and bound nothing (a row added stayed out).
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-head-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const LAYOUT = `<!doctype html>
<html lang="en" data-sn-props="{ title: string; kind: string }">
<head><meta charset="utf-8"><title data-sn-text="title"></title><slot name="head"></slot></head>
<body>
  <a id="to-a" href="/">a</a> <a id="to-b" href="/b/">b</a>
  <section id="kept" data-sn-permanent="kept" data-sn-state="{ ns: [1, 2], open: true }">
    <button id="more" data-sn-on-click="ns = [...ns, ns.length + 1]">more</button>
    <ul><template data-sn-for="n in ns" data-sn-key="n"><li data-sn-text="'row ' + n"></li></template></ul>
    <span id="kind" data-sn-text="kind"></span><template data-sn-if="kind == 'b'"><em id="only-b">b</em></template>
  </section>
  <main><slot></slot></main>
</body>
</html>
`;

test.skipIf(!chromium)('the next page\'s head anchors and a kept element are bound by its code after the swap', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('src/layouts/two-layout.html', LAYOUT);
  put('index.html', `<two-layout data-sn-with="{ title: 'A', kind: 'a' }"><p id="a" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'A ' + c"></p></two-layout>\n`);
  put('b.html', `<two-layout data-sn-with="{ title: 'B ' + n, kind: 'b' }" data-sn-state="{ n: 1 }">
  <template slot="head" data-sn-if="n > 0"><meta name="robots" content="noindex"></template>
  <p id="b" data-sn-on-click="n++" data-sn-text="'B ' + n"></p>
</two-layout>\n`);
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
  // (the anchor is in B's head, not in A's)
  const head = (f: string) => /<head>[\s\S]*<\/head>/.exec(readFileSync(join(out, f), 'utf8'))![0];
  expect(head('b/index.html')).toMatch(/<!--sn \d+-->/);
  expect(head('index.html')).not.toMatch(/<!--sn \d+-->/);
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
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
    await p.goto(base + '/');
    await p.waitForFunction(() => document.title === 'A');
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    await p.click('#to-b', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/b/' && document.title === 'B 1');
    await p.click('#b');
    await p.click('#more');
    const read = () => p.evaluate(() => ({
      title: document.title, b: document.getElementById('b')?.textContent, robots: document.head.querySelectorAll('meta[name=robots]').length,
      anchors: [...document.head.childNodes].filter((n) => n.nodeType == 8 && /^sn \d+$/.test((n as Comment).data)).length,
      rows: [...document.querySelectorAll('#kept li')].map((x) => x.textContent), kind: document.getElementById('kind')?.textContent, onlyB: !!document.getElementById('only-b'),
    }));
    await p.waitForFunction(() => document.getElementById('b')?.textContent === 'B 2', null, { timeout: 3000 }).catch(() => {});
    // a swap (no document loaded): B's head anchor rendered and bound; B's code bound its own elements and the kept one
    expect(docs).toEqual([]);
    expect(await read()).toEqual({ title: 'B 2', b: 'B 2', robots: 1, anchors: 1, rows: ['row 1', 'row 2', 'row 3'], kind: 'b', onlyB: true });
    // and back: A's head has no anchor; the kept element is A's code's
    await p.click('#to-a', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/' && document.title === 'A');
    await p.click('#more');
    await p.waitForFunction(() => document.querySelectorAll('#kept li').length === 3, null, { timeout: 3000 }).catch(() => {});
    expect(docs).toEqual([]);
    const a = await read();
    expect({ robots: a.robots, anchors: a.anchors, rows: a.rows.length, kind: a.kind, onlyB: a.onlyB }).toEqual({ robots: 0, anchors: 0, rows: 3, kind: 'a', onlyB: false });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
