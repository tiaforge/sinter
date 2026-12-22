// @vitest-environment node
// What a visitor does before the page is ready (docs/first-paint.md#taps-before-the-page-is-ready), in builds: kept by the
// head script, done as the page mounts, with the page module held back by the server meanwhile.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-taps-')), root = join(dir, 'app'), out = join(dir, 'dist');
const page = (body: string, more = '') => `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Taps</title><link rel="icon" href="data:,">${more}</head>\n<body>${body}</body>\n</html>\n`;

beforeAll(async () => {
  mkdirSync(root, { recursive: true });
  // (a page with an early script: the greeting depends on what is stored; and another site's script, which the policy blocks)
  writeFileSync(join(root, 'index.html'), page(`
  <div data-sn-state="{ email: '', password: '', n: 0, on: false, picked: 'a', log: '', name: 'you' }" data-sn-persist="taps">
    <template data-sn-if="name != 'you'"><p data-sn-text="name"></p></template>
    <form id="login" data-sn-post="/api/login" data-sn-body="{ email, password }" data-sn-then="log += 'sent;'">
      <input id="email" data-sn-model="email"><input id="password" type="password" data-sn-model="password"><button id="go">Sign in</button>
    </form>
    <button id="add" type="button" data-sn-on-click="n++">Add</button><output id="n" data-sn-text="n"></output>
    <input id="on" type="checkbox" data-sn-model="on"><output id="is-on" data-sn-text="on"></output>
    <select id="pick" data-sn-model="picked"><option>a</option><option>b</option></select><output id="picked" data-sn-text="picked"></output>
    <a id="stay" href="/other/" data-sn-on-click="$event.preventDefault(); log += 'stay;'">Stay</a>
    <a id="leave" href="/other/" data-sn-on-click="log += 'leave;'">Leave</a>
    <a id="plain" href="/other/">Plain</a>
    <form action="/other/"><button id="native" name="q" value="1">Search</button></form>
    <form id="asks" action="/other/" data-sn-on-submit="log += 'asked;'"><button id="own" name="q" value="2">Go</button><button id="act" data-sn-on-click="$event.preventDefault(); log += 'act;'">Act</button></form>
    <output id="log" data-sn-text="log"></output>
  </div>`, '<script type="module" src="https://analytics.invalid/a.js"></script>'));
  // (one with nothing to do early)
  writeFileSync(join(root, 'plain.html'), page('<form id="login" data-sn-post="/api/login"><input id="email" name="email"><button id="go">Go</button></form>'));
  // (fields that take Enter themselves: one by the key's filter, one in a handler of every key; and a page's shortcut)
  writeFileSync(join(root, 'enter.html'), page(`<main data-sn-state="{ title: '', tag: '', tags: [], lines: '', log: '' }" data-sn-on-keydown-j="log += 'j;'">
    <form data-sn-post="/api/login" data-sn-body="{ title, tags }" data-sn-then="log += 'sent;'">
      <input id="title" data-sn-model="title"><input id="tag" data-sn-model="tag" data-sn-on-keydown-enter="tags = [...tags, tag]; tag = ''">
      <input id="any" data-sn-on-keydown="$event.key === 'Enter' && title === 'keep' && $event.preventDefault(); log += $event.key + ';'">
      <button id="go" data-sn-on-click="log += 'click;'">Publish</button>
    </form>
    <textarea id="chat" data-sn-model="lines" data-sn-on-keydown-enter="log += lines + ';'; lines = ''"></textarea>
    <form action="/other/"><input id="one" name="q" data-sn-on-keydown="log += 'one;'"></form>
    <output id="tags" data-sn-text="tags.join()"></output><output id="log" data-sn-text="log"></output></main>`));
  writeFileSync(join(root, 'other.html'), page('<h1>Other</h1>'));
  await build({ root, logLevel: 'silent', plugins: [sinter({ prefetch: { html: false } })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: ['index', 'plain', 'enter', 'other'].map((x) => join(root, `${x}.html`)) } } });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** the build under a strict policy; the page modules wait until `open()`, or fail with `broken` */
async function serve(broken = false) {
  const asked: string[] = [], sent: string[] = [];
  let open = () => {};
  const gate = new Promise<void>((r) => { open = r; });
  const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; require-trusted-types-for 'script'";
  const site: Server = http(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    asked.push(`${req.method} ${req.url}`);
    if (path === '/api/login') { let b = ''; for await (const c of req) b += c; sent.push(b); res.setHeader('Content-Type', 'application/json'); return res.end('{}'); }
    if (path.endsWith('.js') && !/-(head|ask|draw)-|sinter-taps/.test(path)) { await gate; if (broken) { res.statusCode = 404; return res.end(); } }
    try {
      const body = readFileSync(join(out, path.endsWith('/') ? `${path}index.html` : path));
      res.writeHead(200, /\/$|\.html$/.test(path) ? { 'Content-Type': 'text/html', 'Content-Security-Policy': policy } : { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/css' });
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await new Promise<number>((r) => site.listen(0, '127.0.0.1', () => r((site.address() as { port: number }).port)));
  return { asked, sent, open: () => open(), at: `http://127.0.0.1:${port}`, close: () => { open(); site.close(); site.closeAllConnections(); } };
}

test('the head script is there on every page with handlers, and on no other', () => {
  expect(readFileSync(join(out, 'index.html'), 'utf8')).toMatch(/sinter-head-[\w-]+\.js/);
  expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toContain('sinter-taps');
  expect(readFileSync(join(out, 'plain/index.html'), 'utf8')).toMatch(/<script src="\/assets\/sinter-taps-[\w-]+\.js"><\/script>/);
  expect(readFileSync(join(out, 'other/index.html'), 'utf8')).not.toContain('<script');
  expect(readdirSync(join(out, 'assets')).filter((x) => x.startsWith('sinter-taps'))).toHaveLength(1);
});

for (const { name, type, executablePath } of await engines()) {
  const visit = async (path: string, broken: boolean, run: (p: import('playwright').Page, s: Awaited<ReturnType<typeof serve>>) => Promise<void>) => {
    const s = await serve(broken), b = await type.launch({ executablePath });
    try {
      const p = await b.newPage(), errors: string[] = [];
      p.setDefaultTimeout(5000);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(s.at + path, { waitUntil: 'commit' });
      await p.waitForFunction(() => document.readyState !== 'loading');
      await run(p, s);
      expect(errors).toEqual([]);
    } finally { await b.close(); s.close(); }
  };
  const ready = (p: import('playwright').Page, q: string, text: string) => p.waitForFunction(([q, t]) => document.querySelector(q!)?.textContent === t, [q, text]);

  test(`${name}: a form typed into and sent early is sent once by the page, and never by the browser`, () => visit('/', false, async (p, s) => {
    await p.locator('#email').pressSequentially('a@b.c');
    await p.locator('#password').pressSequentially('secret');
    await p.locator('#go').click();
    await p.waitForTimeout(100);
    expect(s.asked.filter((x) => x.includes('secret') || x.startsWith('POST'))).toEqual([]);
    s.open();
    await ready(p, '#log', 'sent;');
    expect(s.sent).toEqual(['{"email":"a@b.c","password":"secret"}']);
    expect(await p.locator('#email').inputValue()).toBe('a@b.c');
    expect(new URL(p.url()).search).toBe('');
  }), 30_000);

  test(`${name}: taps, a checkbox and a select chosen early, each once and in order; later ones as ever`, () => visit('/', false, async (p, s) => {
    for (const q of ['#add', '#add', '#on', '#stay', '#act']) await p.locator(q).click();
    await p.locator('#pick').selectOption('b');
    expect(await p.locator('#on').isChecked()).toBe(true);
    s.open();
    await ready(p, '#log', 'stay;act;');
    expect(await p.locator('#n').textContent()).toBe('2');
    expect(await p.locator('#is-on').textContent()).toBe('true');
    expect(await p.locator('#on').isChecked()).toBe(true);
    expect(await p.locator('#picked').textContent()).toBe('b');
    await p.locator('#add').click();
    await ready(p, '#n', '3');
    expect(new URL(p.url()).pathname).toBe('/');
  }), 30_000);

  test(`${name}: a link or a form whose handler does not prevent it goes on, after the handler`, async () => {
    await visit('/', false, async (p, s) => {
      await p.locator('#leave').click();
      await p.waitForTimeout(100);
      expect(new URL(p.url()).pathname).toBe('/');
      s.open();
      await p.waitForURL('**/other/');
    });
    await visit('/', false, async (p, s) => {
      await p.locator('#own').click();
      await p.waitForTimeout(100);
      expect(new URL(p.url()).pathname).toBe('/');
      s.open();
      await p.waitForURL('**/other/?q=2');
    });
  }, 30_000);

  test(`${name}: what sinter does not handle does not wait`, async () => {
    await visit('/', false, async (p) => { await p.locator('#plain').click(); await p.waitForURL('**/other/'); });
    await visit('/', false, async (p) => { await p.locator('#native').click(); await p.waitForURL('**/other/?q=1'); });
  }, 30_000);

  test(`${name}: the page module fails to load: a link held is followed, the next one does not wait`, async () => {
    await visit('/', true, async (p, s) => { await p.locator('#leave').click(); s.open(); await p.waitForURL('**/other/'); });
    await visit('/', true, async (p, s) => {
      s.open();
      await p.waitForLoadState('load');
      await p.locator('#stay').click();
      await p.waitForURL('**/other/');
    });
  }, 30_000);

  test(`${name}: an early Enter in a field that handles it runs the handler, in order, and sends no form`, () => visit('/enter/', false, async (p, s) => {
    await p.locator('#title').pressSequentially('Hi');
    for (const tag of ['css', 'html']) { await p.locator('#tag').fill(tag); await p.keyboard.press('Enter'); }
    await p.locator('#chat').pressSequentially('hey');
    await p.keyboard.press('Enter');
    // (a page's shortcut is not kept)
    await p.locator('#go').focus();
    await p.keyboard.press('j');
    await p.waitForTimeout(100);
    s.open();
    await ready(p, '#tags', 'css,html');
    await ready(p, '#log', 'hey;');
    expect(await p.locator('#tag').inputValue()).toBe('');
    expect(await p.locator('#chat').inputValue()).toBe('');
    expect(s.sent).toEqual([]);
    // later ones as ever
    await p.locator('#tag').fill('js');
    await p.keyboard.press('Enter');
    await ready(p, '#tags', 'css,html,js');
    await p.locator('#go').click();
    await expect.poll(() => s.sent).toEqual(['{"title":"Hi","tags":["css","html","js"]}']);
    expect(new URL(p.url()).pathname).toBe('/enter/');
  }), 30_000);

  test(`${name}: an early Enter that the field's handler lets through sends the form after it, as the browser does`, async () => {
    await visit('/enter/', false, async (p, s) => {
      await p.locator('#title').fill('Hi');
      await p.locator('#any').press('Enter');
      await p.waitForTimeout(100);
      expect(s.sent).toEqual([]);
      s.open();
      await ready(p, '#log', 'Enter;click;sent;');
      expect(s.sent).toEqual(['{"title":"Hi","tags":[]}']);
    });
    await visit('/enter/', false, async (p, s) => {
      await p.locator('#title').fill('keep');
      await p.locator('#any').press('Enter');
      s.open();
      await ready(p, '#log', 'Enter;');
      await p.waitForTimeout(100);
      expect(s.sent).toEqual([]);
    });
    // (no button, one field)
    await visit('/enter/', false, async (p, s) => {
      await p.locator('#one').fill('x');
      await p.keyboard.press('Enter');
      await p.waitForTimeout(100);
      expect(new URL(p.url()).pathname).toBe('/enter/');
      s.open();
      await p.waitForURL('**/other/?q=x');
    });
  }, 30_000);

  test(`${name}: a page with nothing else to do early`, () => visit('/plain/', false, async (p, s) => {
    await p.locator('#email').pressSequentially('a@b.c');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(100);
    s.open();
    await expect.poll(() => s.sent).toEqual(['{"email":"a@b.c"}']);
    expect(new URL(p.url()).pathname).toBe('/plain/');
  }), 30_000);
}
