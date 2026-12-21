// @vitest-environment node
// The draw (docs/first-paint.md#the-draw): the early script renders what reads its early requests' data (an early request,
// a preloaded resource) once the responses are there, before the page module runs; the page module then takes that data
// at mount, with no second request, and keeps the nodes the draw rendered.
import { createServer as http, type Server } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-draw-'));
const root = join(dir, 'app'), out = join(dir, 'dist'), off = join(dir, 'off');
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  // a namespace a package provides (the markdown parser): the draw does not call it, which would bundle the package into
  // the early file
  mkdirSync(join(root, 'node_modules/@tiaforge-ui'), { recursive: true });
  symlinkSync(resolve(__dirname, '../../packages/sinter-markdown'), join(root, 'node_modules/@tiaforge-ui/sinter-markdown'), 'dir');
  writeFileSync(join(root, 'src', 'sinter.helpers.ts'), "export * as md from '@tiaforge-ui/sinter-markdown';\nexport const twice = (n: number): number => n * 2;\n");
  writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Items</title></head>
<body>
  <sn-resource name="items" src="/api/items?q={$url.q}" select="items" key="id" type="any"></sn-resource>
  <sn-resource name="tags" src="/api/tags" select="tags" type="any"></sn-resource>
  <template data-sn-if="$meta.items.loading"><p id="wait">Loading</p></template>
  <ul id="l"><template data-sn-for="i in items"><li><a data-sn-href="/items/{i.id}?q={$url.q}" data-sn-text="i.name"></a></li></template></ul>
  <template data-sn-if="items.length"><p id="both"><template data-sn-for="i in items"><b data-sn-text="i.name"></b></template><template data-sn-for="t in tags"><i data-sn-text="t"></i></template><u data-sn-text="tags ? tags.length + '' : '-'"></u></p></template>
  <p id="n" data-sn-text="items.length + ' items'"></p>
  <p id="t" data-sn-text="tags ? tags.join(', ') : ''"></p>
  <p id="d" data-sn-text="twice(items.length)"></p>
  <sn-resource name="notes" src="/api/notes" select="notes" type="any" early="off"></sn-resource>
  <p id="h" data-sn-text="md.parse(notes.text).children.length"></p>
</body>
</html>
`);
  const config = (outDir: string, draw: boolean) => ({ root, logLevel: 'silent' as const, plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], ...(draw ? {} : { firstPaint: { draw: false } }) })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir, emptyOutDir: true, minify: false } });
  await build(config(out, true));
  await build(config(off, false));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the build: a draw file for the early-requested and preloaded resources, which the request script asks for; with draw: false, none', () => {
  const { html, head, draw } = filesOf(out);
  // first the requests, then what renders; the page module after what the draw needs
  expect(html).toMatch(/<template data-sn-draw><script async fetchpriority="high" src="\/assets\/index-draw-[\w-]+\.js"><\/script><\/template>\s*<script src="\/assets\/index-ask-[\w-]+\.js"><\/script>\s*<script src="\/assets\/sinter-head-[\w-]+\.js"><\/script>\s*<script src="\/assets\/index-head-[\w-]+\.js"><\/script>/);
  expect(html).toMatch(/<script type="module" fetchpriority="low" crossorigin src="\/assets\/index-/);
  const { ask } = filesOf(out);
  expect(ask).toContain('/api/items');
  // (it names the URL's start where it looks for cached rows)
  expect(head).not.toContain('$rq(');
  expect(head).not.toContain('fetch(');
  expect(draw).toMatch(/"dr":\s*\{\s*"items":/);
  expect(draw).toMatch(/"tags":\s*\{\s*"select": "tags"\s*\}/);
  // an app helper, drawn; a package's, not; the blocking head carries none of the draw
  expect(draw).toContain('n * 2');
  expect(draw).not.toContain('inlineMode');
  expect(head).not.toContain('"dr"');
  expect(filesOf(off).draw).toBe('');
  expect(filesOf(off).html).not.toMatch(/data-sn-draw|<script type="module" fetchpriority/);
  expect(filesOf(off).ask).toContain('/api/items');
});

test('in every engine: the draw renders the data before the page module; the page module keeps its nodes and sends no request again', async () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const page = /src="(\/assets\/index-[\w-]+\.js)" async/.exec(html)![1]!;
  let block = false, hold = 0, served = false, tagsLate = 0;
  const asked: string[] = [], late: string[] = [];
  const site = http(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path.startsWith('/api/')) {
      asked.push(path);
      if (served) late.push(path);
      if (path === '/api/tags' && tagsLate) await new Promise((r) => setTimeout(r, tagsLate));
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(path === '/api/tags' ? { tags: ['a', 'b'] } : path === '/api/notes' ? { notes: { text: '# A\n\nb' } } : { items: [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }] }));
    }
    if (path === page && block) { res.statusCode = 404; return res.end(); }
    if (path === page && hold) { await new Promise((r) => setTimeout(r, hold)); served = true; }
    try {
      const body = readFileSync(join(out, path === '/' ? 'index.html' : path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await listen(site);
  try {
    for (const engine of await engines()) {
      const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
      try {
        const tab = await browser.newPage();
        // without the page module: the draw alone
        block = true;
        // (`tags` after `items`: the second response draws into a branch the first one filled)
        tagsLate = 300;
        await tab.goto(`http://127.0.0.1:${port}/?q=x`);
        await tab.waitForFunction(() => document.querySelectorAll('#l li').length === 2);
        expect(await tab.$$eval('#l li', (x) => x.map((l) => l.textContent)), engine.name).toEqual(['One', 'Two']);
        // (a link's URL template: a call of the early runtime's own, `$hv` or `$hq`, which the draw file imports)
        expect(await tab.$$eval('#l a', (x) => x.map((l) => l.getAttribute('href'))), engine.name).toEqual(['/items/1?q=x', '/items/2?q=x']);
        expect(await tab.textContent('#n'), engine.name).toBe('2 items');
        await tab.waitForFunction(() => document.querySelector('#t')?.textContent === 'a, b');
        expect(await tab.$('#wait'), engine.name).toBeNull();
        expect(await tab.innerText('#both'), engine.name).toBe('OneTwoab2');
        expect(await tab.$$eval('#both i', (x) => x.map((l) => l.textContent)), engine.name).toEqual(['a', 'b']);
        expect(await tab.textContent('#d'), engine.name).toBe('4');
        expect(await tab.textContent('#h'), engine.name).toBe('');
        // with it, later: it mounts over the drawn rows, with the drawn data
        block = false;
        tagsLate = 0;
        hold = 1500;
        asked.length = 0;
        await tab.goto(`http://127.0.0.1:${port}/?q=x`);
        await tab.waitForFunction(() => document.querySelectorAll('#l li').length === 2);
        await tab.evaluate(() => { (document.querySelector('#l li') as any).drawn = true; });
        await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
        await tab.waitForTimeout(200);
        expect(await tab.evaluate(() => (document.querySelector('#l li') as any)?.drawn), engine.name).toBe(true);
        expect(await tab.$$eval('#l li', (x) => x.map((l) => l.textContent)), engine.name).toEqual(['One', 'Two']);
        expect(await tab.textContent('#t'), engine.name).toBe('a, b');
        expect(await tab.textContent('#h'), engine.name).toBe('2');
        // the page module asks for what nothing asked for early (`notes`), and for nothing the head did
        expect(late, engine.name).toEqual(['/api/notes']);
        // each once; WebKit takes no `<link rel="preload" as="fetch">` for a fetch, so it asks for the preloaded
        // `tags` again, as it does for the page module's request without the draw
        expect([...new Set(asked)].sort(), engine.name).toEqual(['/api/items', '/api/notes', '/api/tags']);
        if (engine.name !== 'webkit') expect(asked.length, engine.name).toBe(3);
        hold = 0;
        served = false;
        late.length = 0;
      } finally {
        await browser.close();
      }
    }
  } finally {
    site.close();
  }
}, 120_000);

/** a build's page: its HTML, its head script, its draw file ('' when none) */
function filesOf(d: string) {
  const html = readFileSync(join(d, 'index.html'), 'utf8');
  const f = (re: RegExp) => { const m = re.exec(html); return m ? readFileSync(join(d, m[1]!), 'utf8') : ''; };
  return { html, head: f(/<script src="\/(assets\/index-head-[\w-]+\.js)"><\/script>/), ask: f(/<script src="\/(assets\/index-ask-[\w-]+\.js)"/), draw: f(/<template data-sn-draw><script async fetchpriority="high" src="\/(assets\/index-draw-[\w-]+\.js)"/) };
}

/** a page's head and draw files, built from a copy of the app (`edit` changes the copy) */
async function headOf(name: string, edit: (app: string) => void, draw?: boolean) {
  const app = join(dir, name + '-app');
  cpSync(root, app, { recursive: true, dereference: false });
  edit(app);
  const o = join(dir, name);
  await build({ root: app, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], ...(draw === undefined ? {} : { firstPaint: { draw } }) })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir: o, emptyOutDir: true, minify: false } });
  const { head, draw: dr } = filesOf(o);
  return head + '\n' + dr;
}

test('a package\'s helper over drawn data: no draw on the page (what it renders at mount would move what the draw rendered)', async () => {
  const head = await headOf('pkg-left', (app) => {
    const f = join(app, 'index.html');
    writeFileSync(f, readFileSync(f, 'utf8').replace('<p id="n"', `<p id="m" data-sn-text="md.parse(items.length + ' items').children.length"></p>\n  <p id="n"`));
  });
  expect(head).not.toContain('"dr"');
  expect(head).not.toContain('inlineMode');
}, 60_000);

test('a config with response middleware: no draw by default; firstPaint.draw: true draws', async () => {
  const mw = (app: string) => writeFileSync(join(app, 'src', 'sinter.config.js'), "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ request: [async (req, next) => { const res = await next(req); return res; }] });\n");
  const head = (name: string, draw?: boolean) => headOf(name, mw, draw);
  expect(await head('mw-auto')).not.toContain('"dr"');
  expect(await head('mw-on', true)).toContain('"dr"');
}, 60_000);
