// @vitest-environment node
// Helpers the server runs (`sinter({ compute })`, docs/compute.md) across a swap (main's swap case of
// test/behaviour/compute.test.ts, deleted in phase 5 commit 9): the compute placeholder is among the head nodes a swap
// brings in with the page (rt/swap.ts `owned`), so the page swapped in reads its own server result, as its embedded
// data, and the let shows it without loading the helper's module. A second swap to the same page (another article)
// reads its own result; the module never loads.
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-compute-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const POSTS: Record<string, { title: string; body: string }> = { x: { title: 'X', body: 'a b c d e' }, y: { title: 'Y', body: 'f g' } };

test.skipIf(!chromium)('a page swapped in reads its server result, twice, and the helper\'s module never loads', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  // the lazy package: the server sees its module served (its mark)
  put('node_modules/fakemd/package.json', JSON.stringify({ name: 'fakemd', version: '1.0.0', type: 'module', main: 'index.js' }));
  put('node_modules/fakemd/index.js', `export function parse(s) { if (s === 'fakemd-module-mark') return null; return { words: String(s).split(' ').filter(Boolean) }; }
`);
  put('src/sinter.helpers.ts', `export * as md from './lib/md.ts';\n`);
  put('src/lib/md.ts', `import { parse as p } from 'fakemd';\nexport function parse(s: string) { return p(s); }\n`);
  put('start/index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>start</title></head><body>
<p id="s" data-sn-state="{ n: 0 }" data-sn-on-click="n++" data-sn-text="n"></p><a id="to-x" href="/a/x">x</a></body></html>\n`);
  put('article.html', `<!doctype html><html lang="en" data-sn-path="/a/:slug"><head><meta charset="utf-8"><title>a</title></head><body>
<sn-resource name="post" src="/api/post/{$url.slug}"></sn-resource>
<main data-sn-let="{ doc: md.parse(post.body) }"><h1 id="t" data-sn-text="post.title"></h1><p id="n" data-sn-text="doc ? doc.words.length : 'later'"></p></main>
<a id="to-y" href="/a/y">y</a> <a id="to-start" href="/start/">start</a></body></html>\n`);
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false, lazy: ['fakemd'], embed: true, compute: ['md.parse'] })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { start: join(dir, 'start/index.html'), article: join(dir, 'article.html') } } } });

  // the server layer: the article's data and the helper's result in their placeholders (sinter-embed.json's jobs)
  const m = JSON.parse(readFileSync(join(out, 'sinter-embed.json'), 'utf8'));
  const job = m.pages.find((p: { file: string }) => p.file === 'article.html');
  expect(job.data.map((d: { resource: string }) => d.resource)).toEqual(['post']);
  expect(job.compute).toHaveLength(1);
  const mod = await import(pathToFileURL(join(out, m.compute.module)).href) as { compute: (fn: number, data: unknown[]) => string | null };
  const article = (slug: string) => {
    const post = POSTS[slug]!;
    let html = readFileSync(join(out, 'article.html'), 'utf8');
    const fill = (id: number, text: string) => { html = html.replace(`<script type="application/json" data-sn="${id}"></script>`, `<script type="application/json" data-sn="${id}">${text}</script>`); };
    fill(job.data[0].id, JSON.stringify(post));
    for (const c of job.compute) fill(c.id, mod.compute(c.fn, [post])!);
    return html;
  };
  expect(readdirSync(join(out, 'assets')).some((f) => readFileSync(join(out, 'assets', f), 'utf8').includes('fakemd-module-mark'))).toBe(true);
  expect(article('x')).toContain('"v":{"words":["a","b","c","d","e"]}');

  const api: string[] = [], helper: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    const a = /^\/a\/(\w+)$/.exec(path);
    if (a) { res.setHeader('Content-Type', 'text/html'); res.end(article(a[1]!)); return; }
    if (path.startsWith('/api/')) { api.push(path); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(POSTS[path.split('/').pop()!] ?? {})); return; }
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      if (body.includes('fakemd-module-mark')) helper.push(path);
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
    p.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') errors.push(msg.text()); });
    // a load of the article reads its result (the reference)
    await p.goto(base + '/a/x');
    await p.waitForFunction(() => document.getElementById('n')?.textContent === '5');
    expect(helper).toEqual([]);
    await p.goto(base + '/start/');
    await p.waitForFunction(() => document.getElementById('s')?.textContent === '0');
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    await p.click('#to-x', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/a/x' && document.getElementById('t')?.textContent === 'X');
    await p.waitForFunction(() => document.getElementById('n')?.textContent === '5', null, { timeout: 3000 }).catch(() => {});
    // the compute placeholder came in with the page's head nodes
    expect(await p.evaluate(() => document.head.querySelectorAll('script[type="application/json"][data-sn]').length)).toBe(2);
    expect(await p.evaluate(() => document.getElementById('n')!.textContent)).toBe('5');
    // (the rest module and the nav file of the page swapped in)
    await new Promise((r) => setTimeout(r, 800));
    await p.click('#to-y', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/a/y' && document.getElementById('t')?.textContent === 'Y');
    await p.waitForFunction(() => document.getElementById('n')?.textContent === '2', null, { timeout: 3000 }).catch(() => {});
    expect(await p.evaluate(() => document.getElementById('n')!.textContent)).toBe('2');
    await new Promise((r) => setTimeout(r, 300));
    expect(helper).toEqual([]);
    expect(docs).toEqual([]);
    expect(api).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
