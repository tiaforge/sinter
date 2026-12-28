// @vitest-environment node
// The draw on a page after the first (docs/first-paint.md#the-draw): where the browser has the files the page module waits
// for in its cache, the request script does not ask for the draw, and a small page module is requested at the usual priority.
import { createServer as http } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-draw-cached-')), out = join(root, 'dist');
const page = (big = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Items</title></head><body>
  <sn-resource name="items" src="/api/items?q={$url.q}" key="id" type="any"></sn-resource>
  <ul><template data-sn-for="i in items"><li data-sn-text="i.name"></li></template></ul>
  <button data-sn-state="{ n: 0 }" data-sn-on-click="n += ${big ? 'size()' : '1'}" data-sn-text="n"></button>
</body></html>`;
const html = (n: string) => readFileSync(join(out, n, 'index.html'), 'utf8');

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  // (what only `big` calls: 60 kB in its page module)
  writeFileSync(join(root, 'src', 'sinter.helpers.ts'), `const text = ${JSON.stringify('0123456789'.repeat(6000))};\nexport const size = (): number => text.charCodeAt(Date.now() % 60000);\n`);
  for (const n of ['a', 'b']) writeFileSync(join(root, `${n}.html`), page());
  writeFileSync(join(root, 'big.html'), page('big'));
  await build({ root, logLevel: 'silent', plugins: [sinter({ prefetch: false })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: ['a', 'b', 'big'].map((n) => join(root, `${n}.html`)) } } });
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('the template lists the files the page module waits for, and the page module when it is large, which alone has a low priority', () => {
  const at = (n: string) => ({ list: /<template data-sn-draw="([^"]*)">/.exec(html(n))![1]!.split(' '), entry: /<script type="module"([^>]*?) crossorigin src="([^"]+)"/.exec(html(n))! });
  const small = at('a'), big = at('big');
  expect(small.list.some((f) => /\/vendor-/.test(f))).toBe(true);
  expect(small.list).not.toContain(small.entry[2]);
  expect(small.entry[1]).toBe('');
  expect(big.list).toContain(big.entry[2]);
  expect(big.entry[1]).toBe(' fetchpriority="low"');
});

test('the first page asks for its draw; a page after it, with the runtime in the cache, does not (WebKit does), and shows its data in every engine', async () => {
  let asked: string[] = [];
  const site = http(async (req, res) => {
    const path = req.url!.split('?')[0]!;
    asked.push(path);
    if (path.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); return res.end('[{"id":1,"name":"One"}]'); }
    // the runtime and the large page module after the request script when they are not cached; the request script after the cached runtime on the next
    await new Promise((r) => setTimeout(r, /\/(?:vendor|big)-/.test(path) ? 600 : /-ask-/.test(path) ? 200 : 0));
    try {
      const body = readFileSync(join(out, path.endsWith('/') ? path + 'index.html' : path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html');
      // (the request script asked for each time, to come after the cached runtime)
      if (path.startsWith('/assets/') && !path.includes('-ask-')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await new Promise<number>((r) => site.listen(0, '127.0.0.1', () => r((site.address() as { port: number }).port)));
  try {
    for (const engine of await engines()) {
      const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
      try {
        const tab = await browser.newPage();
        const open = async (n: string) => {
          asked = [];
          await tab.goto(`http://127.0.0.1:${port}/${n}/?q=x`);
          await tab.waitForFunction(() => document.querySelector('li')?.textContent === 'One' && (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
          return { draw: !!(await tab.$('script[src*="-draw-"]')), vendor: asked.some((p) => /vendor-/.test(p)), api: asked.filter((p) => p === '/api/items').length };
        };
        // WebKit's Resource Timing has no entry yet for a preloaded module from the cache as the request script runs: the page
        // is drawn there, as on a first visit
        const again = engine.name === 'webkit' ? expect.any(Boolean) : false;
        expect(await open('a'), engine.name).toEqual({ draw: true, vendor: true, api: 1 });
        expect(await open('b'), engine.name).toEqual({ draw: again, vendor: false, api: 1 });
        // (a large page module that is not there yet: the draw has something to show before it)
        expect(await open('big'), engine.name).toEqual({ draw: true, vendor: false, api: 1 });
        expect(await open('big'), engine.name).toEqual({ draw: again, vendor: false, api: 1 });
      } finally {
        await browser.close();
      }
    }
  } finally {
    site.close();
  }
}, 120_000);
