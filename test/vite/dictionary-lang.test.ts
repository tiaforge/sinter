// @vitest-environment node
// The page's dictionary file (docs/messages.md#the-pages-dictionary) holds entries as the page's dictionary element does:
// the messages module takes them under the language it finds at the first message, as it takes the element's, and the
// file reads nothing of the document itself (it used to file its entries under the language it read as it ran, which
// parted from the module's reading). In a site without `localePrefix` (one language, `<html lang>` as each page writes
// it): a swap between pages whose `<html lang>` differ only in case, the app setting `<html lang>` before or after the
// first message, and Back to a page after a swap. The same holds on main, where the entries were in the element.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Browser } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(?!next\/)(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-dictionary-lang-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(tmp, { recursive: true, force: true }); });

const N = 30, fill = (i: number) => `fill_${String(i).padStart(2, '0')}`;
const page = (lang: string, to: string) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>t</title></head><body data-sn-state="{ all: '' }"><button id="fill" data-sn-on-click="all = texts(0)">fill</button><p id="all" data-sn-text="all"></p><a id="go" href="${to}">go</a></body></html>\n`;
const FILES: Record<string, string> = {
  'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en'] }),
  'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
  'messages/en.json': JSON.stringify(Object.fromEntries(Array.from({ length: N }, (_, i) => [fill(i), `Text number ${i} of the page, long enough to count`]))),
  'src/sinter.helpers.ts': `import { m } from '@tiaforge-ui/sinter/messages';\nexport const texts = (n: number): string => [${Array.from({ length: N }, (_, i) => `m.${fill(i)}()`).join(', ')}].slice(n).join('|');\n`,
  'index.html': page('en', '/b/'),
  'b.html': page('EN', '/'),
};
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let out = '', server: Server, origin = '', browser: Browser;
beforeAll(async () => {
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[k];
  const root = join(tmp, 'site');
  out = join(root, 'dist');
  for (const [f, text] of Object.entries(FILES)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ swap: true, typecheck: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: ['index.html', 'b.html'].map((f) => join(root, f)) } } });
  server = http((req, res) => {
    let file = join(out, decodeURIComponent(new URL(req.url!, 'http://x').pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium!.launch();
}, 180_000);
afterAll(async () => { await browser?.close(); await new Promise((ok) => server?.close(ok)); });

const FIRST = 'Text number 0 of the page, long enough to count';
const first = async (p: import('playwright').Page) => { await p.click('#fill'); await p.waitForFunction(() => !!document.getElementById('all')?.textContent); return (await p.evaluate(() => document.getElementById('all')!.textContent))!.split('|')[0]; };

test.skipIf(!chromium)('each page loaded by itself shows its texts', async () => {
  for (const path of ['/', '/b/']) {
    const p = await browser.newPage();
    await p.goto(`${origin}${path}`, { waitUntil: 'networkidle' });
    expect(await first(p)).toBe(FIRST);
    await p.close();
  }
}, 60_000);

for (const [from, to] of [['/b/', '/'], ['/', '/b/']] as const) {
  test.skipIf(!chromium)(`a swap from ${from} (${from === '/' ? 'lang="en"' : 'lang="EN"'}) to ${to}, the first message called after it`, async () => {
    const p = await browser.newPage();
    await p.goto(`${origin}${from}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
    await p.click('#go');
    await p.waitForFunction((path) => location.pathname === path, to);
    await p.waitForTimeout(300);
    // (a swap, not a load: the window is the same)
    expect(await p.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
    expect(await first(p)).toBe(FIRST);
    await p.close();
  }, 60_000);
}

test.skipIf(!chromium)('the app sets <html lang> before the first message is called', async () => {
  const p = await browser.newPage();
  await p.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await p.evaluate(() => { document.documentElement.lang = 'en-GB'; });
  expect(await first(p)).toBe(FIRST);
  await p.close();
}, 60_000);

test.skipIf(!chromium)('the app sets <html lang> after the first message, then the next page and Back: every text', async () => {
  const p = await browser.newPage();
  await p.goto(`${origin}/`, { waitUntil: 'networkidle' });
  expect(await first(p)).toBe(FIRST);
  // (another language than the next page's: the navigation is a load, as a swap does not cross languages)
  await p.evaluate(() => { document.documentElement.lang = 'de'; });
  await p.click('#go');
  await p.waitForFunction(() => location.pathname === '/b/');
  await p.waitForTimeout(300);
  expect(await first(p)).toBe(FIRST);
  await p.goBack();
  await p.waitForFunction(() => location.pathname === '/');
  await p.waitForTimeout(300);
  expect(await first(p)).toBe(FIRST);
  await p.close();
}, 60_000);

test.skipIf(!chromium)('Back from the page cache, after a load of another page', async () => {
  const p = await browser.newPage();
  await p.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await p.evaluate(() => { document.documentElement.lang = 'en-GB'; });
  // (a page load, not a swap: the first page goes into the page cache)
  await p.goto(`${origin}/b/`, { waitUntil: 'networkidle' });
  await p.goBack({ waitUntil: 'load' });
  expect(await first(p)).toBe(FIRST);
  await p.close();
}, 60_000);
