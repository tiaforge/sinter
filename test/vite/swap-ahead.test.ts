// @vitest-environment node
// A page that swaps, requested when its link is about to be followed (docs/navigation.md#swaps): its HTML and its
// modules are fetched on the hover and nothing of it runs; the click swaps to it without asking again.
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import type { Page } from 'playwright';
import sinter from '../../src/vite.js';
import { namedModules } from '../../src/swap-build.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-swap-ahead-'));
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const page = (body: string, attrs = '') => `<!doctype html><html lang="en"${attrs}><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>\n`;
const FILES: Record<string, string> = {
  // (the module's top level counts its runs)
  'src/sinter.helpers.ts': "export * as mark from './mark.ts';\n",
  'src/mark.ts': "(globalThis as { ran?: number }).ran = ((globalThis as { ran?: number }).ran ?? 0) + 1;\nexport const up = (s: string) => s.toUpperCase();\n",
  'index.html': page(`<main data-sn-state="{ n: 0 }"><a id="b" href="/b/#here">b</a> <a id="off" href="/b/" data-sn-swap="off">off</a> <a id="c" href="/c/">c</a>
    <button id="post" data-sn-post="/api/x" data-sn-then="n = n + 1">post</button><i id="n" data-sn-text="n"></i></main>`),
  'b.html': page(`<main data-sn-state="{ s: 'bee' }"><h1 id="t" data-sn-on-click="s = mark.up(s)" data-sn-text="s"></h1><p id="here">here</p></main>`),
  'c.html': page('<main><h1 id="t">sea</h1></main>', ' data-sn-prefetch="off"'),
};

let sites = 0;
async function site(options: Parameters<typeof sinter>[0], fn: (p: Page, seen: string[]) => Promise<void>) {
  const root = join(tmp, String(sites++)), out = join(root, 'dist'), seen: string[] = [];
  for (const [f, text] of Object.entries(FILES)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ swap: true, typecheck: false, ...options })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: ['index.html', 'b.html', 'c.html'].map((f) => join(root, f)) } } });
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    seen.push(`${req.method} ${path}`);
    if (path === '/api/x') { res.setHeader('Content-Type', 'application/json'); res.end('{}'); return; }
    let file = join(out, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage(), errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { waitUntil: 'networkidle' });
    seen.length = 0;
    await fn(p, seen);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}
const rest = async (p: Page, sel: string) => { await p.hover(sel); await p.waitForTimeout(300); await p.waitForLoadState('networkidle'); };
const count = (seen: string[], what: RegExp) => seen.filter((x) => what.test(x)).length;

test.skipIf(!chromium)('a hover fetches the page and its module, runs nothing, and the click asks for neither again', async () => {
  await site({}, async (p, seen) => {
    const head = await p.evaluate(() => document.title);
    // the module is asked for beside the HTML, which is held back here: the page names it
    let html!: () => void;
    const held = new Promise<void>((r) => { html = r; });
    await p.route('**/b/', async (r) => { await held; await r.continue(); });
    await p.hover('#b');
    await expect.poll(() => count(seen, /^GET \/assets\/b-.*\.js$/)).toBe(1);
    html();
    await rest(p, '#b');
    expect(count(seen, /^GET \/b\/$/)).toBe(1);
    expect(count(seen, /^GET \/assets\/b-.*\.js$/)).toBe(1);
    expect(await p.evaluate(() => [(globalThis as { ran?: number }).ran, location.pathname, document.title])).toEqual([undefined, '/', head]);
    seen.length = 0;
    await p.click('#b');
    await p.waitForFunction(() => document.getElementById('t')?.textContent === 'bee');
    expect(count(seen, /^GET (\/b\/|.*\/b-.*\.js)$/)).toBe(0);
    expect(await p.evaluate(() => [(globalThis as { ran?: number }).ran, location.pathname + location.hash])).toEqual([1, '/b/#here']);
    // the page it became works, and the links the hover put in the head are gone
    await p.click('#t');
    expect(await p.textContent('#t')).toBe('BEE');
    expect(await p.evaluate(() => [...document.head.querySelectorAll('link[rel=modulepreload]:not([as])')].some((l) => /\/b-/.test((l as HTMLLinkElement).href)))).toBe(false);
  });
}, 90_000);

test.skipIf(!chromium)('a mutation after the hover: the page may predate it and is asked for again; a link that is not followed swaps nothing', async () => {
  await site({}, async (p, seen) => {
    await rest(p, '#b');
    await p.click('#post');
    await p.waitForFunction(() => document.getElementById('n')?.textContent === '1');
    seen.length = 0;
    // (pressed without a rest: the mutation dropped what the hover fetched)
    await p.evaluate(() => document.getElementById('b')!.click());
    await p.waitForFunction(() => document.getElementById('t')?.textContent === 'bee');
    expect(count(seen, /^GET \/b\/$/)).toBe(1);
  });
}, 90_000);

test.skipIf(!chromium)('not for a link that opts out, a page with `data-sn-prefetch="off"`, or with `prefetch: { html: false }`', async () => {
  await site({}, async (p, seen) => {
    await rest(p, '#off');
    await rest(p, '#c');
    expect(seen).toEqual([]);
  });
  await site({ prefetch: { html: false } }, async (p, seen) => {
    await rest(p, '#b');
    expect(seen).toEqual([]);
    await p.click('#b');
    await p.waitForFunction(() => document.getElementById('t')?.textContent === 'bee');
    expect(count(seen, /^GET \/b\/$/)).toBe(1);
  });
}, 90_000);

test('what a page names of the others: their modules in the list\'s order, without those it loads; nothing on a site of many pages', () => {
  const html = (...urls: string[]) => `<head>${urls.map((u, i) => (i ? `<link data-sn-shared rel="modulepreload" crossorigin href="${u}">` : `<script type="module" crossorigin src="${u}"></script>`)).join('')}</head><script src="/x.js"></script>`;
  const a = html('/a.js', '/core.js'), b = html('/b.js', '/core.js', '/md.js'), away = html('https://cdn.example/w.js', '//cdn.example/v.js');
  expect(namedModules([a, b, null, away])(a)).toContain('<meta name="sn-pages" content="- /b.js,/md.js - -">\n</head>');
  expect(namedModules([a, null])(a)).toBe(a);
  // (another language: a swap to it is a load)
  expect(namedModules([`<html lang="en">${a}`, `<html lang="de">${b}`])(`<html lang="en">${a}`)).toContain('content="- !"');
  expect(namedModules(Array.from({ length: 41 }, () => b))(a)).toBe(a);
});
