// @vitest-environment node
// The draw of a page that calls a package's helper (docs/first-paint.md#the-draw): what needs no package as soon as the
// data is there, the rest once the package is, and nothing seen moves.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium, engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-draw-package-')), root = join(dir, 'app'), out = join(dir, 'dist');

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@tiaforge-ui'), { recursive: true });
  symlinkSync(resolve(__dirname, '../../packages/sinter-markdown'), join(root, 'node_modules/@tiaforge-ui/sinter-markdown'), 'dir');
  writeFileSync(join(root, 'src/sinter.helpers.ts'), "export * as md from '@tiaforge-ui/sinter-markdown';\n");
  writeFileSync(join(root, 'src/app.css'), 'h1 { color: rgb(1, 2, 3) } .red { color: red }\n');
  writeFileSync(join(root, 'index.html'), `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Item</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/src/app.css"></head>\n<body>
  <sn-resource name="item" src="/api/item?q={$url.q}" select="item" type="any"></sn-resource>
  <sn-resource name="notes" src="/api/notes?q={$url.q}" select="notes" type="any"></sn-resource>
  <main><template data-sn-if="item"><section>
    <h1 data-sn-text="item.title"></h1>
    <div><p id="body" data-sn-text="md.parse(item.body).children.length + ' blocks'"></p><p id="tag" class="red" data-sn-text="item.tag"></p></div>
    <hr>
    <ul id="notes"><template data-sn-for="n in notes"><li data-sn-text="n"></li></template></ul>
    <ol><template data-sn-for="n in notes"><li data-sn-text="n + ' ' + md.parse(n).children.length"></li></template></ol>
  </section></template></main>
  <footer data-sn-text="item.tag + '!'"></footer></body>\n</html>\n`);
  await build({ root, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], prefetch: { html: false } })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir: out, emptyOutDir: true, minify: false } });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** the build under a strict policy, with an API; `hold`: a request whose path it matches waits until `open()` */
async function serve(hold: RegExp) {
  const asked: string[] = [];
  let open = () => {};
  const gate = new Promise<void>((r) => { open = r; });
  // (no Speculation Rules: WebKit knows no `'inline-speculation-rules'` and reports them)
  const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; require-trusted-types-for 'script'";
  const site: Server = http(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    asked.push(path);
    if (hold.test(path)) await gate;
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(path === '/api/item' ? { item: { title: 'One', body: 'a\n\nb', tag: 'x' } } : { notes: ['n1', 'n2'] }));
    }
    try {
      const body = readFileSync(join(out, path === '/' ? 'index.html' : path));
      res.writeHead(200, path === '/' ? { 'Content-Type': 'text/html', 'Content-Security-Policy': policy } : { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/css' });
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await new Promise<number>((r) => site.listen(0, '127.0.0.1', () => r((site.address() as { port: number }).port)));
  return { asked, open: () => open(), at: `http://127.0.0.1:${port}`, close: () => { open(); site.close(); site.closeAllConnections(); } };
}

const PAGE_MODULE = /\/assets\/index-(?!ask|head|draw)[\w-]+\.js$/, HELD = /\/assets\/(drawn-|index-(?!ask|head|draw))[\w-]+\.js$/;
/** what a visitor sees: the text of each part, with a `-` before what is there but covered */
const seen = () => {
  const vis = (q: string) => { const e = document.querySelector(q); return e ? `${getComputedStyle(e).visibility === 'visible' ? '' : '-'}${e.textContent}` : null; };
  return { h1: vis('h1'), body: vis('#body'), tag: vis('#tag'), hr: vis('hr'), notes: vis('#notes'), ol: vis('ol'), footer: vis('footer') };
};
const DONE = { h1: 'One', body: '2 blocks', tag: 'x', hr: '', notes: 'n1n2', ol: 'n1 1n2 1', footer: 'x!' };

test('in every engine: what needs no package is drawn while the package is on its way, what comes after it keeps its place unseen; then all of it, before the page module', async () => {
  for (const engine of await engines()) {
    const name = engine.name, s = await serve(HELD), browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await tab.goto(s.at + '/', { waitUntil: 'commit' });
      await tab.waitForFunction(() => document.querySelector('h1')?.textContent === 'One');
      await tab.waitForTimeout(150);
      // the title is there, the text that calls the parser not, and what follows it is covered; the list that calls it is not
      // rendered, nor what the page showed already written (`footer`)
      expect(await tab.evaluate(seen), name).toMatchObject({ h1: 'One', body: '', tag: '-x', hr: '-', ol: '-', footer: '' });
      await tab.evaluate(() => { (document.querySelector('h1') as any).drawn = true; });
      s.open();
      await tab.waitForFunction(() => document.querySelector('#body')?.textContent === '2 blocks');
      expect(await tab.evaluate(seen), name).toEqual(DONE);
      await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
      await tab.waitForTimeout(100);
      expect(await tab.evaluate(seen), name).toEqual(DONE);
      expect(await tab.evaluate(() => [(document.querySelector('h1') as any).drawn, document.querySelectorAll('[style]').length]), name).toEqual([true, 0]);
      // each request once
      for (const re of [/^\/api\/item/, /^\/api\/notes/, /drawn-/, PAGE_MODULE]) expect(s.asked.filter((x) => re.test(x)).length, `${name} ${re}`).toBe(1);
      expect(errors, name).toEqual([]);
    } finally { await browser.close(); s.close(); }
  }
}, 120_000);

// (`late`: the data arrives once the package has failed)
test.each([false, true])('a package that does not load: nothing stays covered (late data: %s)', async (late) => {
  const s = await serve(PAGE_MODULE), browser = await chromium!.launch();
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
