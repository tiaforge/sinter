// @vitest-environment node
// An island's store handle in a built page (docs/islands.md#instance-api): `instance(document).resource(name)` reads
// and writes the data there as in a test, where the testing module's environment is not folded away.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-islands-'));
const out = join(root, 'dist');
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };

beforeAll(async () => {
  put('index.html', `<!doctype html><html><head><title>t</title><script type="module" src="./island.js"></script></head><body>
<main>
  <sn-resource name="items" src="/api/items" key="id"></sn-resource>
  <ul><template data-sn-for="it in items"><li data-sn-text="it.name"></li></template></ul>
</main>
</body></html>`);
  put('island.js', `import { instance } from '@tiaforge-ui/sinter';\nwindow.__items = () => instance(document).resource('items');\nwindow.__app = () => instance(document);\n`);
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true } });
}, 60_000);

test.skipIf(!chromium)('the store handle reads and writes the data in a built page, and request() goes through the request layer', async () => {
  const server = await preview({ root, logLevel: 'silent', preview: { port: 0 }, build: { outDir: out } });
  const browser = await chromium!.launch();
  try {
    const tab = await browser.newPage();
    await tab.route('**/api/items', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]) }));
    await tab.goto(server.resolvedUrls!.local[0]!);
    await tab.waitForFunction(() => document.querySelectorAll('li').length === 2);
    const got = await tab.evaluate(() => {
      const h = (window as any).__items();
      const read = { key: h.key, list: h.isCollection, has: [h.has(1), h.has(9)], name: h.get(2).name, keyOf: h.keyOf({ id: 5 }) };
      h.merge(1, { name: 'A' });
      h.upsert({ id: 3, name: 'c' });
      h.remove(2);
      return { read, all: h.all().map((x: any) => x.name), loaded: h.meta.loadedAt != null };
    });
    expect(got).toEqual({ read: { key: ['id'], list: true, has: [true, false], name: 'b', keyOf: '5' }, all: ['A', 'c'], loaded: true });
    await tab.waitForFunction(() => [...document.querySelectorAll('li')].map((l) => l.textContent).join() === 'A,c');
    // a request through the request layer: the parsed body
    expect(await tab.evaluate(() => (window as any).__app().request('/api/items'))).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
  } finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
  }
}, 60_000);
