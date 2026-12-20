// @vitest-environment node
// A swap while a kept element's list is still loading (main's test/behaviour/kept-reserve.test.ts, its second case,
// deleted in phase 5 commit 9; docs/first-paint.md#reserved-space): the list's placeholder is numbered in the kept
// element's range, so the next page's code finds it in the element the swap keeps. The next page's own nodes (bound
// before the kept element, numbered from where the first page's placeholder once was) are its own and bound at once;
// the placeholder goes once the rows arrive. (A page's nav file loads once its rest module has run, after its first
// render settled: a click on a page whose own data is still loading is a load. So the page whose kept list loads is
// itself swapped in, from a page without the kept element.)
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-kept-loading-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const LAYOUT = `<!doctype html>
<html lang="en" data-sn-props="{ name: string }">
<head><meta charset="utf-8"><title data-sn-text="name"></title><link rel="stylesheet" href="/src/app.css"></head>
<body>
<sn-resource name="people" src="/api/people" select="people" key="id" paginate="{ numbered: true, size: 3 }"></sn-resource>
<main><slot></slot><a id="to-b" href="/b/">b</a></main>
<aside data-sn-permanent="side"><ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul></aside>
</body>
</html>
`;

test.skipIf(!chromium)('a swap while the kept list loads: the next page\'s own nodes are bound at once, the placeholder goes once the rows are there', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('src/app.css', 'ul { margin: 0; padding: 0 } li { height: 20px }\n');
  put('src/layouts/side-layout.html', LAYOUT);
  put('start/index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>start</title></head><body><p id="s" data-sn-state="{ n: 0 }" data-sn-on-click="n++" data-sn-text="n"></p><a id="to-a" href="/">a</a></body></html>\n`);
  put('index.html', `<side-layout data-sn-with="{ name: 'A' }"><p id="a">A</p></side-layout>\n`);
  // bound nodes before the kept element
  put('b/index.html', `<side-layout data-sn-with="{ name: 'B' }"><p data-sn-state="{ n: 1 }"><button id="inc" data-sn-on-click="n++">+</button><b id="n" data-sn-text="n"></b><i id="m" data-sn-text="n + 1"></i></p></side-layout>\n`);
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { start: join(dir, 'start/index.html'), index: join(dir, 'index.html'), b: join(dir, 'b/index.html') } } } });
  // the placeholder is in both pages' HTML, in the kept element
  const html = (f: string) => readFileSync(join(out, f), 'utf8');
  for (const f of ['index.html', 'b/index.html']) expect(html(f)).toMatch(/<aside[^>]*>[^]*sn-reserve[^]*<\/aside>/);

  // the people answer when the test says so
  const held: ServerResponse[] = [];
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/api/people') {
      requests.push(path);
      res.setHeader('Content-Type', 'application/json');
      held.push(res);
      return;
    }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : extname(file) === '.css' ? 'text/css' : 'text/html');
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
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(base + '/start/');
    await p.waitForFunction(() => document.getElementById('s')?.textContent === '0');
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    // swapped to the page with the kept list: its rows loading, its space held
    await p.click('#to-a', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/' && document.getElementById('a') && document.querySelector('aside .sn-reserve'));
    await new Promise((r) => setTimeout(r, 300));
    expect(held.length).toBeGreaterThan(0);
    expect(docs).toEqual([]);
    await p.evaluate(() => { (window as any).__aside = document.querySelector('aside'); });
    await p.click('#to-b', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/b/' && document.getElementById('n'));
    await new Promise((r) => setTimeout(r, 300));
    expect(docs).toEqual([]);
    // the kept element is the same, still holding its space; the next page's own nodes are bound
    expect(await p.evaluate(() => ({ same: document.querySelector('aside') === (window as any).__aside, held: !!document.querySelector('aside .sn-reserve'), n: document.getElementById('n')!.textContent, m: document.getElementById('m')!.textContent }))).toEqual({ same: true, held: true, n: '1', m: '2' });
    await p.click('#inc');
    await p.waitForFunction(() => document.getElementById('n')!.textContent === '2', null, { timeout: 3000 }).catch(() => {});
    expect(await p.evaluate(() => [document.getElementById('n')!.textContent, document.getElementById('m')!.textContent])).toEqual(['2', '3']);
    expect(await p.evaluate(() => !!document.querySelector('aside .sn-reserve'))).toBe(true);
    // the rows arrive: the placeholder goes
    for (const r of held.splice(0)) r.end(JSON.stringify({ people: [{ id: 1, name: 'P1' }] }));
    await p.waitForFunction(() => !document.querySelector('aside .sn-reserve'), null, { timeout: 5000 }).catch(() => {});
    for (const r of held.splice(0)) r.end(JSON.stringify({ people: [{ id: 1, name: 'P1' }] }));
    await p.waitForFunction(() => !document.querySelector('aside .sn-reserve') && document.querySelectorAll('aside li').length === 1, null, { timeout: 5000 }).catch(() => {});
    expect(await p.evaluate(() => ({ held: !!document.querySelector('aside .sn-reserve'), rows: [...document.querySelectorAll('aside li')].map((l) => l.textContent) }))).toEqual({ held: false, rows: ['P1'] });
    // still the next page's: its own nodes bound
    await p.click('#inc');
    await p.waitForFunction(() => document.getElementById('n')!.textContent === '3', null, { timeout: 3000 }).catch(() => {});
    expect(await p.evaluate(() => document.getElementById('n')!.textContent)).toBe('3');
    expect(docs).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    for (const r of held) r.end('{"people":[]}');
    server.close();
  }
}, 120_000);
