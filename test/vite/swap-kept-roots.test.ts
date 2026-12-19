// @vitest-environment node
// A swap keeps an element both pages name (`data-sn-permanent`): the next page's code binds it and its own elements.
// With `embed`, each page's head has its resources' data scripts (`<script type="application/json" data-sn="<id>">`):
// the next page's replace the page shown's, whose ids would otherwise be the next page's elements' too (Caley's
// contacts -> mail: an element found twice is bound to nothing).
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-kept-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;
const RAIL = `<nav data-sn-permanent="rail" data-sn-state="{ n: 0 }"><b id="rail" data-sn-text="'rail ' + n"></b><button id="inc" data-sn-on-click="n++">+</button>
  <ul><template data-sn-for="i in [1, 2]"><li data-sn-text="i"></li></template></ul></nav>`;

test.skipIf(!chromium)('the kept element and the next page\'s own elements are bound after the swap', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  // (a kept element that binds: one markup, a component's)
  put('src/components/side-rail.html', `<template data-sn-props="">\n  ${RAIL}\n</template>\n`);
  put('index.html', page(`<sn-resource name="items" src="/api/items"></sn-resource><side-rail></side-rail><p id="a1" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'A ' + c"></p><a id="go" href="/b/">b</a>`));
  put('b.html', page(`<sn-resource name="other" src="/api/other"></sn-resource><p id="o" data-sn-text="other?.n"></p>
<button id="b0" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'B0 ' + c"></button>
<button id="b1" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'B1 ' + c"></button>
<side-rail></side-rail><button id="b2" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'B2 ' + c"></button>`));
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false, embed: true })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ n: path })); return; }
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
    await p.click('#inc');
    await p.waitForFunction(() => document.querySelector('#rail')?.textContent === 'rail 1');
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    await p.click('#go', { noWaitAfter: true });
    await p.waitForSelector('#b2');
    await new Promise((r) => setTimeout(r, 800));
    // a swap (no document loaded); the kept element as it was
    expect(docs).toEqual([]);
    for (const id of ['b0', 'b1', 'b2']) await p.click('#' + id);
    await p.click('#inc');
    const text = () => p.evaluate(() => ['b0', 'b1', 'b2', 'rail'].map((i) => document.getElementById(i)?.textContent).concat(String(document.querySelectorAll('nav li').length)));
    await p.waitForFunction(() => document.getElementById('b2')?.textContent === 'B2 1', null, { timeout: 3000 }).catch(() => {});
    expect(await text()).toEqual(['B0 1', 'B1 1', 'B2 1', 'rail 1', '2']);
    expect(await p.textContent('#o')).toBe('/api/other');
    // the head's data scripts: the next page's
    const ids = (html: string) => [...html.matchAll(/<script type="application\/json"[^>]*data-sn="(\d+)"/g)].map((m) => m[1]).sort();
    expect(await p.evaluate(() => [...document.head.querySelectorAll('script[data-sn]')].map((s) => s.getAttribute('data-sn')!).sort())).toEqual(ids(/<head>[\s\S]*<\/head>/.exec(readFileSync(join(out, 'b/index.html'), 'utf8'))![0]));
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
