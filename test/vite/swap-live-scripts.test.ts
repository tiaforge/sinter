// @vitest-environment node
// A swap runs the next page's first-render and rest files from scripts the parser of the page loaded made: the head's
// `<template id="sn-s">` (html.ts `lib`, rt/swap.ts `live`), not the next page's own `<template>` scripts, which
// XMLHttpRequest's parser made. Gecko marks those "already started" (a clone keeps the flag): a clone of them never ran
// and the swap waited for its file forever (Firefox, CI at fdc2d211). Here Chromium plays Gecko: the next page's
// template scripts are made inert as XMLHttpRequest hands its document over.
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-live-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;

test.skipIf(!chromium)('the scripts a swap runs come from the page loaded, not from the HTML XMLHttpRequest parsed', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('index.html', page('<p id="a" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="\'A \' + c"></p><a id="go" href="/b/">b</a>'));
  put('b.html', page('<p id="b" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="\'B \' + c"></p><a id="back" href="/">a</a>'));
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
  // each page's head lists both pages' first-render files
  const lib = (f: string) => [.../<template id="sn-s">(.*?)<\/template>/.exec(readFileSync(join(out, f), 'utf8'))?.[1]?.matchAll(/src="([^"]+)"/g) ?? []].map((m) => m[1]);
  const first = (f: string) => /<template id="sn-f"><script async src="([^"]+)"/.exec(readFileSync(join(out, f), 'utf8'))?.[1] ?? /<script async src="([^"]+)"><\/script><\/body>/.exec(readFileSync(join(out, f), 'utf8'))?.[1];
  expect(lib('index.html')).toEqual(lib('b/index.html'));
  for (const f of ['index.html', 'b/index.html']) expect(lib('index.html')).toContain(first(f));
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
    // (Gecko's behaviour: the scripts XMLHttpRequest's parser made never run, a clone of them neither)
    await p.addInitScript(() => {
      const d = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseXML')!;
      Object.defineProperty(XMLHttpRequest.prototype, 'responseXML', { get() {
        const x = d.get!.call(this) as Document | null;
        if (x) for (const t of x.querySelectorAll('template')) for (const s of (t as HTMLTemplateElement).content.querySelectorAll('script')) s.setAttribute('type', 'x-inert');
        return x;
      } });
    });
    await p.goto(base + '/');
    await p.waitForFunction(() => (self as { sn$N?: number }).sn$N);
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    for (let i = 0; i < 2; i++) {
      await p.click('#go', { noWaitAfter: true });
      await p.waitForFunction(() => location.pathname === '/b/' && document.getElementById('b'), null, { timeout: 5000 });
      await p.click('#b');
      await p.waitForFunction(() => document.getElementById('b')?.textContent === 'B 1', null, { timeout: 3000 }).catch(() => {});
      expect(await p.textContent('#b')).toBe('B 1');
      await p.click('#back', { noWaitAfter: true });
      await p.waitForFunction(() => location.pathname === '/' && document.getElementById('a'), null, { timeout: 5000 });
      await p.click('#a');
      await p.waitForFunction(() => document.getElementById('a')?.textContent === 'A 1', null, { timeout: 3000 }).catch(() => {});
      expect(await p.textContent('#a')).toBe('A 1');
    }
    // swaps only
    expect(docs).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
