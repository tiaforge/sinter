// @vitest-environment node
// test/vite/swap-live-scripts.test.ts with a relative base (`base: './'`): each page's head `<template id="sn-s">` lists
// the swap list's first-render and rest files relative to the page (plugin.ts, as its other URLs), and the swap runs
// the one that resolves to the next page's file from the page shown (rt/swap.ts `live`; `code` checks that the next
// page's URL, where the rest file runs, resolves it alike). Chromium plays Gecko again (the
// XMLHttpRequest document's template scripts made inert): without a list, the swap waited for the next page's own
// clone forever. A page deeper than the page loaded is a load (the list's URLs, relative to the page loaded, do not
// reach its files from there; `code` made it a load before too), whose list the swaps then use; a shallower one swaps
// (a `../` past the root stays there: a site at its origin's root, as here).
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
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-relative-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>\n${body}\n</body></html>\n`;
const nav = '<nav><a id="to-a" href="/">a</a> <a id="to-b" href="/b/">b</a> <a id="to-e" href="/e/">e</a> <a id="to-c" href="/d/c/">c</a> <a id="to-f" href="/d/f/">f</a></nav>';
const counter = (id: string) => `<button id="${id}" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'${id} ' + c"></button>`;

test.skipIf(!chromium)('a relative base: the swap list relative to each page, the scripts a swap runs from the page loaded', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  // (three folder depths: `/`; `/b/`, `/e/`; `/d/c/`, `/d/f/`)
  const src: Record<string, string> = { index: 'index.html', b: 'b.html', e: 'e.html', c: 'd/c.html', f: 'd/f.html' };
  put('index.html', page(counter('a') + nav));
  for (const k of ['b', 'e', 'c', 'f']) put(src[k]!, page(counter(k) + nav));
  const out = join(dir, 'dist');
  await build({ root: dir, base: './', logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: Object.fromEntries(Object.entries(src).map(([k, f]) => [k, join(dir, f)])) } } });
  const html = (f: string) => readFileSync(join(out, f), 'utf8');
  const lib = (f: string) => [.../<template id="sn-s">(.*?)<\/template>/.exec(html(f))?.[1]?.matchAll(/src="([^"]+)"/g) ?? []].map((m) => m[1]!);
  const first = (f: string) => /<template id="sn-f"><script async src="([^"]+)"/.exec(html(f))?.[1] ?? /<script async src="([^"]+)"><\/script>\n?<\/body>/.exec(html(f))?.[1];
  const files = { '': 'index.html', '../': 'b/index.html', '../../': 'd/c/index.html' };
  // each page's list: every page's files, relative to it, as its own first-render file
  for (const [up, f] of Object.entries(files)) {
    expect(lib(f)).toHaveLength(10);
    for (const u of lib(f)) expect(u).toMatch(new RegExp(`^${up ? up.replace(/\./g, '\\.') : '\\./'}assets/`));
    expect(lib(f)).toEqual(lib('index.html').map((u) => u.replace(/^\.\//, up || './')));
    for (const g of Object.values(files)) expect(lib(f).map((u) => u.replace(/^(\.\.?\/)+/, ''))).toContain(first(g)!.replace(/^(\.\.?\/)+/, ''));
  }
  expect(lib('b/index.html')).toEqual(lib('e/index.html'));
  expect(lib('d/c/index.html')).toEqual(lib('d/f/index.html'));
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    try {
      const file = path.endsWith('/') ? path + 'index.html' : path;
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
    const errors: string[] = [], missing: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('response', (r) => { if (r.status() == 404) missing.push(new URL(r.url()).pathname); });
    // (Gecko's behaviour: the scripts XMLHttpRequest's parser made never run, a clone of them neither)
    await p.addInitScript(() => {
      const d = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseXML')!;
      Object.defineProperty(XMLHttpRequest.prototype, 'responseXML', { get() {
        const x = d.get!.call(this) as Document | null;
        if (x) for (const t of x.querySelectorAll('template')) for (const s of (t as HTMLTemplateElement).content.querySelectorAll('script')) s.setAttribute('type', 'x-inert');
        return x;
      } });
    });
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(new URL(r.url()).pathname); });
    const at: Record<string, string> = { a: '/', b: '/b/', e: '/e/', c: '/d/c/', f: '/d/f/' };
    const go = async (k: string) => {
      await p.click(`#to-${k}`, { noWaitAfter: true });
      await p.waitForFunction(([path, id]) => location.pathname === path && document.getElementById(id), [at[k]!, k] as const, { timeout: 5000 });
      await p.waitForFunction(() => (self as { sn$N?: number }).sn$N);
      // (its first-render and rest files ran: its handler works)
      await p.click(`#${k}`);
      await p.waitForFunction(([id, t]) => document.getElementById(id)?.textContent === t, [k, `${k} 1`] as const, { timeout: 3000 }).catch(() => {});
      expect(await p.textContent(`#${k}`)).toBe(`${k} 1`);
    };
    await p.goto(base + '/b/');
    await p.waitForFunction(() => (self as { sn$N?: number }).sn$N);
    // (depth 1: swaps both ways, twice; then depth 2, a load; from then on (a list from depth 2) swaps to every page:
    // a `../` past the root stays at the root, so the list resolves to the files from a shallower page too)
    for (const k of ['e', 'b', 'e', 'b', 'c', 'f', 'c', 'f', 'a', 'b', 'e', 'a', 'c']) await go(k);
    expect(docs.filter((u) => u != '/b/')).toEqual(['/d/c/']);
    // every file found
    expect(missing).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
