// @vitest-environment node
// The first paint's files in the page (`firstPaint: { inline: true }`, docs/first-paint.md#inlined), and the draw of a page that calls a
// package's helper: what needs no package as soon as the data is there, the rest once the package is, and nothing seen moves.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium, engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-inline-')), root = join(dir, 'app'), out = join(dir, 'dist'), files = join(dir, 'files');
const page = (title: string, body: string, head = '') => `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8">${head}<title>${title}</title><link rel="stylesheet" href="/src/app.css"></head>\n<body>${body}</body>\n</html>\n`;

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@tiaforge-ui'), { recursive: true });
  symlinkSync(resolve(__dirname, '../../packages/sinter-markdown'), join(root, 'node_modules/@tiaforge-ui/sinter-markdown'), 'dir');
  writeFileSync(join(root, 'src/sinter.helpers.ts'), "export * as md from '@tiaforge-ui/sinter-markdown';\n");
  writeFileSync(join(root, 'src/app.css'), 'h1 { color: rgb(1, 2, 3) }\n');
  writeFileSync(join(root, 'index.html'), page('Item', `
  <nav><a id="go" href="/about/">About</a></nav>
  <sn-resource name="item" src="/api/item" select="item" type="any"></sn-resource>
  <sn-resource name="notes" src="/api/notes?q={$url.q}" select="notes" type="any"></sn-resource>
  <main><template data-sn-if="item"><section>
    <h1 data-sn-text="item.title"></h1>
    <div><p id="body" data-sn-text="md.parse(item.body).children.length + ' blocks'"></p><p id="tag" style="color: red" data-sn-text="item.tag"></p></div>
    <hr>
    <ul id="notes"><template data-sn-for="n in notes"><li data-sn-text="n"></li></template></ul>
    <ol><template data-sn-for="n in notes"><li data-sn-text="n + ' ' + md.parse(n).children.length"></li></template></ol>
  </section></template></main>
  <footer data-sn-text="item.tag + '!'"></footer>`));
  writeFileSync(join(root, 'about.html'), page('About', '<h1 id="about">About</h1><a id="back" href="/">Back</a><button data-sn-state="{ n: 0 }" data-sn-on-click="n = n + 1" data-sn-text="n"></button>'));
  writeFileSync(join(root, 'strict.html'), page('Strict', '<h1 data-sn-state="{ n: 1 }" data-sn-text="n"></h1>', `<meta http-equiv="Content-Security-Policy" content="script-src 'self'; style-src 'self'">`));
  writeFileSync(join(root, 'fixed.html'), page('Fixed', '<sn-resource name="item" src="/api/item" select="item" type="any"></sn-resource><h1 data-sn-text="item.title"></h1>'));
  const config = (outDir: string, inline: boolean) => ({ root, logLevel: 'silent' as const, plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], swap: true, firstPaint: { inline } })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir, emptyOutDir: true, minify: false, rollupOptions: { input: ['index', 'about', 'strict', 'fixed'].map((p) => join(root, `${p}.html`)) } } });
  await build(config(out, true));
  await build(config(files, false));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const read = (d: string, f: string) => readFileSync(join(d, f), 'utf8');
/** the build `d`, with an API; `hold`: a request whose path it matches waits until `open()` */
async function serve(d: string, hold: RegExp | null) {
  const asked: string[] = [];
  let open = () => {};
  const gate = new Promise<void>((r) => { open = r; });
  const site: Server = http(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    asked.push(path);
    if (hold?.test(path)) await gate;
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(path === '/api/item' ? { item: { title: 'One', body: 'a\n\nb', tag: 'x' } } : { notes: ['n1', 'n2'] }));
    }
    try {
      const body = readFileSync(join(d, path.endsWith('/') ? path + 'index.html' : path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.txt') ? 'text/plain' : path.endsWith('.json') ? 'application/json' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await new Promise<number>((r) => site.listen(0, '127.0.0.1', () => r((site.address() as { port: number }).port)));
  return { asked, open: () => open(), at: `http://127.0.0.1:${port}`, close: () => { open(); site.close(); site.closeAllConnections(); } };
}

test('the build: nothing the first paint waits for is a file; a page with a policy in it keeps its files; off by default', () => {
  const html = read(out, 'index.html');
  expect(html.replace(/<noscript[\s\S]*?<\/noscript>/g, '')).not.toMatch(/<link rel="stylesheet"|<script (?!type="module")[^>]*src=/);
  expect(html).toMatch(/<style data-sn-href="\/assets\/[\w-]+\.css">h1/);
  // the parser first, by the draw and by the page; the page module's own imports with the data
  expect(html).toMatch(/<meta charset="utf-8"><link data-sn-shared rel="modulepreload" crossorigin href="\/assets\/drawn-[\w-]+\.js">/);
  expect(html).toMatch(/<template data-sn-later>(<link rel="preload" as="script" crossorigin[^>]*>)+<\/template>/);
  expect(html).toMatch(/import\("\/assets\/drawn-[\w-]+\.js"\)/);
  expect(read(out, 'strict/index.html')).toMatch(/<link rel="stylesheet"/);
  expect(read(out, 'strict/index.html')).not.toContain('data-sn-href');
  expect(read(files, 'index.html')).not.toMatch(/data-sn-href|data-sn-later/);
  // a page whose only request is one its HTML preloads: a draw in the page, where it needs no files; no scripts for it otherwise
  expect(read(out, 'fixed/index.html')).toMatch(/"dr":|dr:\s*\{/);
  expect(read(files, 'fixed/index.html')).not.toMatch(/data-sn-draw|-(ask|head)-/);
  // what a swap takes: a copy of each inlined page as it was, named in the swaps' list
  const list = JSON.parse(read(out, /data-sn-pages href="\/(assets\/pages-[\w-]+\.json)"/.exec(html)![1]!)) as { h: Array<string | 0> };
  const lean = list.h.filter((x) => x !== 0);
  expect(lean.length).toBe(3);
  for (const f of lean) expect(read(out, `assets/${f}`)).toMatch(/<link rel="stylesheet"/);
  expect(readdirSync(join(files, 'assets')).filter((f) => f.endsWith('.txt'))).toEqual([]);
});

/** what a visitor sees: the text of what is not covered, and whether anything has an inline style of ours */
const seen = () => {
  const vis = (q: string) => { const e = document.querySelector(q); return e ? `${getComputedStyle(e).visibility === 'visible' ? '' : '-'}${e.textContent}` : null; };
  return { h1: vis('h1'), body: vis('#body'), tag: vis('#tag'), hr: vis('hr'), notes: vis('#notes'), ol: vis('ol'), footer: vis('footer') };
};
const DONE = { h1: 'One', body: '2 blocks', tag: 'x', hr: '', notes: 'n1n2', ol: 'n1 1n2 1', footer: 'x!' };

test('in every engine: what needs no package is drawn while the package is on its way, what comes after it keeps its place unseen; then all of it, before the page module', async () => {
  for (const d of [out, files]) for (const engine of await engines()) {
    const name = `${engine.name} ${d === out ? 'inline' : 'files'}`, s = await serve(d, /\/assets\/(drawn-|vendor-)/), browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      await tab.goto(s.at + '/', { waitUntil: 'commit' });
      await tab.waitForFunction(() => document.querySelector('h1')?.textContent === 'One');
      await tab.waitForTimeout(150);
      // the title is there, the text that calls the parser not, and what follows it is covered; the list that calls it is not rendered, nor
      // what the page showed already written (`footer`)
      expect(await tab.evaluate(seen), name).toMatchObject({ h1: 'One', body: '', tag: '-x', hr: '-', ol: '-', footer: '' });
      await tab.evaluate(() => { (document.querySelector('h1') as any).drawn = true; });
      s.open();
      await tab.waitForFunction(() => document.querySelector('#body')?.textContent === '2 blocks');
      expect(await tab.evaluate(seen), name).toEqual(DONE);
      await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
      await tab.waitForTimeout(100);
      expect(await tab.evaluate(seen), name).toEqual(DONE);
      expect(await tab.evaluate(() => [(document.querySelector('h1') as any).drawn, document.querySelector('hr')!.hasAttribute('style'), document.querySelector('#tag')!.getAttribute('style')]), name).toEqual([true, false, 'color: red;']);
      expect(await tab.evaluate(() => getComputedStyle(document.querySelector('h1')!).color), name).toBe('rgb(1, 2, 3)');
      const of = (re: RegExp) => s.asked.filter((x) => re.test(x));
      expect([...new Set(of(/^\/api\//))].sort(), name).toEqual(['/api/item', '/api/notes']);
      // each once (WebKit takes no `<link rel="preload" as="fetch">` for a fetch: draw.test.ts)
      if (engine.name === 'chromium') expect([of(/^\/api\//).length, of(/drawn-/).length, of(/vendor-/).length], name).toEqual([2, 1, 1]);
      if (d === out) expect(of(/\.css$|-(ask|head|draw)-/), name).toEqual([]);
      expect(errors, name).toEqual([]);
    } finally { await browser.close(); s.close(); }
  }
}, 120_000);

// (`late`: the data arrives once the package has failed)
test.each([false, true])('a package that does not load: nothing stays covered (late data: %s)', async (late) => {
  const s = await serve(out, /\/assets\/index-(?!ask|head|draw)/), browser = await chromium!.launch();
  try {
    const tab = await browser.newPage();
    if (late) await tab.route(/\/api\//, async (r) => { await new Promise((f) => setTimeout(f, 500)); await r.continue(); });
    await tab.route(/\/assets\/drawn-/, (r) => r.abort());
    await tab.goto(s.at + '/', { waitUntil: 'commit' });
    await tab.waitForFunction(() => document.querySelector('#tag') && getComputedStyle(document.querySelector('#tag')!).visibility === 'visible' && document.querySelector('h1')!.textContent === 'One');
    await tab.waitForTimeout(100);
    expect(await tab.evaluate(seen)).toMatchObject({ h1: 'One', body: '', tag: 'x', hr: '', footer: '' });
  } finally { await browser.close(); s.close(); }
}, 60_000);

test('swaps between inlined pages take the pages\' lean copies, and no stylesheet the first page brought', async () => {
  const s = await serve(out, null), browser = await chromium!.launch();
  try {
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(String(e)));
    await tab.goto(s.at + '/index.html');
    await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
    await tab.evaluate(() => { (globalThis as any).same = 1; });
    // (the list that names the copies is read once the pointer moves; a click before it is there takes the page itself)
    await tab.mouse.move(5, 300);
    await expect.poll(() => s.asked.some((x) => /\/pages-[\w-]+\.json$/.test(x)), { timeout: 10_000 }).toBe(true);
    await tab.waitForTimeout(100);
    await tab.click('#go');
    await tab.waitForSelector('#about');
    expect(await tab.evaluate(() => [(globalThis as any).same, getComputedStyle(document.querySelector('h1')!).color, document.title])).toEqual([1, 'rgb(1, 2, 3)', 'About']);
    await tab.click('button');
    await tab.waitForFunction(() => document.querySelector('button')!.textContent === '1');
    await tab.click('#back');
    await tab.waitForFunction(() => document.querySelector('#body')?.textContent === '2 blocks');
    expect(await tab.evaluate(seen)).toEqual(DONE);
    expect(await tab.evaluate(() => [(globalThis as any).same, getComputedStyle(document.querySelector('h1')!).color, document.querySelectorAll('style[data-sn-href]').length])).toEqual([1, 'rgb(1, 2, 3)', 1]);
    expect(s.asked.filter((x) => /\/$|\.html$/.test(x))).toEqual(['/index.html']);
    expect(s.asked.filter((x) => x.endsWith('.txt')).length).toBeGreaterThan(0);
    expect(s.asked.filter((x) => x.endsWith('.css'))).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await browser.close(); s.close(); }
}, 60_000);
