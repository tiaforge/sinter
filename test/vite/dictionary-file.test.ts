// @vitest-environment node
// A page's dictionary in a file of its own (docs/messages.md#the-pages-dictionary): a build writes the entries of the
// messages a page's modules call into `assets/<language>-m-<hash>.js`, per page and language, which the page's entry chunk
// imports first; the page keeps in its head only the entries its head scripts read. Checked in Chromium on the
// built site: a message called at a module's top level, the first paint with the page module held
// back, a swap to a page with other entries and Back, and a dictionary file that arrives late.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Browser, BrowserContext } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-dictionary-file-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// thirty messages only the page module shows (a handler calls for them), one the head script shows (behind a stored
// choice), one called at a module's top level (the config module, which every page has), one only the second page's
// own module calls; the third page calls no helper, so its dictionary is the config module's two entries
const N = 30, fill = (i: number) => `fill_${String(i).padStart(2, '0')}`;
const messages = (lang: 'en' | 'de') => ({
  ...Object.fromEntries(Array.from({ length: N }, (_, i) => [fill(i), lang === 'en' ? `Text number ${i} of the page, long enough to count` : `Text Nummer ${i} der Seite, lang genug um zu zählen`])),
  early_label: lang === 'en' ? 'Shown early' : 'Früh gezeigt',
  top: lang === 'en' ? 'Called at the top' : 'Ganz oben gerufen',
  only_b: lang === 'en' ? 'Only on the second page' : 'Nur auf der zweiten Seite',
  price: 'for $& and $1',
});
const HELPERS = `import { m } from '@tiaforge-ui/sinter/messages';
export const early = (): string => m.early_label();
export const texts = (n: number): string => [${Array.from({ length: N }, (_, i) => `m.${fill(i)}()`).join(', ')}].slice(n).join('|');
export * as second from './lib/second.ts';
`;
const SECOND = `import { m } from '@tiaforge-ui/sinter/messages';
export const label = (n: number): string => m.only_b() + ' ' + n + ' ' + m.price();
`;
const CONFIG = `import { m } from '@tiaforge-ui/sinter/messages';
// a message called as the module is evaluated: the dictionary file has run by then
(globalThis as { __top?: string[] }).__top = [...((globalThis as { __top?: string[] }).__top ?? []), m.top(), m.fill_00()];
`;
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head>${body}</html>\n`;
const FILES: Record<string, string> = {
  'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en', 'de'] }),
  'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
  'messages/en.json': JSON.stringify(messages('en')),
  'messages/de.json': JSON.stringify(messages('de')),
  'src/sinter.helpers.ts': HELPERS,
  'src/lib/second.ts': SECOND,
  'src/sinter.config.ts': CONFIG,
  'index.html': page(`<body data-sn-state="{ n: 0, on: false, all: '' }"><input id="on" type="checkbox" data-sn-model="on" data-sn-persist="on"><button id="more" data-sn-on-click="all = texts(n); n = n + 1">more</button>
    <b id="e" data-sn-text="on ? early() : ''"></b><p id="all" data-sn-text="all"></p><a id="to-b" data-sn-href="/b">b</a></body>`),
  'b.html': page(`<body data-sn-state="{ n: 0, b: '', all: '' }"><button id="more" data-sn-on-click="b = second.label(n); all = texts(n); n = n + 1">more</button><p id="b" data-sn-text="b"></p><p id="all" data-sn-text="all"></p><a id="to-a" data-sn-href="/">a</a></body>`),
  'small.html': page(`<body data-sn-state="{ n: 0 }"><button id="more" data-sn-on-click="n = n + 1">more</button><p id="s" data-sn-text="'clicked ' + n"></p></body>`),
};

async function site(name: string, files: Record<string, string> = {}, options: Parameters<typeof sinter>[0] = {}, sourcemap: boolean | 'inline' = false, extra: Plugin[] = [], logs?: string[]) {
  const root = join(tmp, name), out = join(root, 'dist');
  for (const [f, text] of Object.entries({ ...FILES, ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  const logger = logs && { info: (x: string) => void logs.push(x), warn: (x: string) => void logs.push(x), warnOnce: (x: string) => void logs.push(x), error: (x: string) => void logs.push(x), clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
  await build({ root, logLevel: logs ? 'info' : 'silent', ...(logger ? { customLogger: logger } : {}), resolve: { alias }, plugins: [sinter({ localePrefix: true, swap: true, site: 'https://example.com', ...options }), ...extra], build: { outDir: out, emptyOutDir: true, sourcemap, rollupOptions: { input: ['index.html', 'b.html', 'small.html'].map((f) => join(root, f)) } } });
  const read = (f: string) => readFileSync(join(out, f), 'utf8');
  const assets = readdirSync(join(out, 'assets'));
  /** a page's parts: its HTML, the entries its head keeps, its entry chunk, the dictionary file that chunk imports first */
  const of = (file: string) => {
    const html = read(file);
    const inline = /<script type="application\/json" data-sn-ns="m"[^>]*>(.*?)<\/script>/s.exec(html)?.[1];
    const entry = /<script type="module"[^>]*\ssrc="\/(assets\/[^"]+)"/.exec(html)?.[1] ?? '';
    const code = entry ? read(entry) : '';
    // (the first line of the chunk; with `compileHints`, the hint's comment is above it)
    const dict = /^(?:\/\/#[^\n]*\n)?import"\.\/([^"]+)";\n/.exec(code)?.[1] ?? null;
    return { html, inline: inline === undefined ? null : Object.keys(JSON.parse(inline) as object), entry, dict, text: dict && /(^|-)m-[\w-]{8}\.js$/.test(dict) ? read(`assets/${dict}`) : null };
  };
  return { root, out, read, assets, of };
}
type Site = Awaited<ReturnType<typeof site>>;

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
/** the built site over HTTP (a directory is its index.html) */
function serve(dir: string): Promise<{ origin: string; close(): Promise<void> }> {
  const srv: Server = http((req, res) => {
    let file = join(dir, decodeURIComponent(new URL(req.url!, 'http://x').pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ origin: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, close: () => new Promise((done) => srv.close(() => done())) })));
}

let main: Site;
beforeAll(async () => { main = await site('main'); }, 120_000);

describe.skipIf(!chromium)('in Chromium, on the built site', () => {
  let browser: Browser, context: BrowserContext, server: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[k];
    server = await serve(main.out);
    browser = await chromium!.launch();
    context = await browser.newContext();
  }, 60_000);
  afterAll(async () => { await browser?.close(); await server?.close(); });
  const fresh = async (stored: Record<string, string> = {}) => {
    const p = await context.newPage(), errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, stored);
    return { p, errors };
  };
  const text = (p: Awaited<ReturnType<typeof fresh>>['p'], id: string) => p.evaluate((i) => document.getElementById(i)?.textContent ?? null, id);
  const top = (p: Awaited<ReturnType<typeof fresh>>['p']) => p.evaluate(() => (globalThis as { __top?: string[] }).__top ?? null);

  test('a message called at a module\'s top level has its text, in each language; the page shows every message', async () => {
    for (const [lang, called, first] of [['en', 'Called at the top', 'Text number 0 of the page'], ['de', 'Ganz oben gerufen', 'Text Nummer 0 der Seite']] as const) {
      const { p, errors } = await fresh();
      await p.goto(`${server.origin}/${lang}/`, { waitUntil: 'networkidle' });
      expect(await top(p)).toEqual([called, expect.stringContaining(first)]);
      await p.click('#more');
      await p.waitForFunction(() => document.getElementById('all')?.textContent !== '');
      const all = (await text(p, 'all'))!.split('|');
      expect(all).toHaveLength(N);
      expect(all.every((t) => t.startsWith(first.slice(0, 11)))).toBe(true);
      expect(errors).toEqual([]);
      await p.close();
    }
  }, 60_000);

  test('the first paint, the page module and the dictionary file held back: the head script shows its message from the page', async () => {
    const { p, errors } = await fresh({ 'sn:on': 'true' });
    await p.route('**/assets/*.js', (r) => (/-head-|-draw-/.test(r.request().url()) ? r.continue() : r.abort()));
    await p.goto(`${server.origin}/de/`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(300);
    expect(await text(p, 'e')).toBe('Früh gezeigt');
    expect(await top(p)).toBeNull();
    expect(errors.filter((e) => !/Failed to load resource|ERR_FAILED/.test(e))).toEqual([]);
    await p.close();
  }, 60_000);

  test('a swap to a page with other entries, Back, and Forward: each page\'s messages have their texts', async () => {
    const { p, errors } = await fresh({ 'sn:on': 'true' });
    const documents: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') documents.push(new URL(r.url()).pathname); });
    await p.goto(`${server.origin}/en/`, { waitUntil: 'networkidle' });
    expect(await text(p, 'e')).toBe('Shown early');
    await p.click('#to-b');
    await p.waitForFunction(() => !!document.getElementById('b'));
    await p.click('#more');
    await p.waitForFunction(() => document.getElementById('b')?.textContent !== '');
    expect(await text(p, 'b')).toBe('Only on the second page 0 for $& and $1');
    expect((await text(p, 'all'))!.split('|')).toHaveLength(N);
    // (a swap: the document was requested once; the config module ran once, on the next back end too, where each page's
    // script bundles it: it exports nothing, so its body runs once per document, CONTRACT.md "Swaps")
    expect(documents).toEqual(['/en/']);
    expect(await top(p)).toHaveLength(2);
    await p.goBack();
    await p.waitForFunction(() => document.getElementById('e')?.textContent === 'Shown early' && !document.getElementById('b'));
    await p.click('#more');
    await p.waitForFunction(() => document.getElementById('all')?.textContent?.split('|').length === 30);
    expect((await text(p, 'all'))!.split('|')[0]).toContain('Text number 0');
    await p.goForward();
    await p.waitForFunction(() => !!document.getElementById('b'));
    await p.click('#more');
    await p.waitForFunction(() => document.getElementById('b')?.textContent?.startsWith('Only on the second page'));
    expect(documents).toEqual(['/en/']);
    expect(errors).toEqual([]);
    await p.close();
  }, 60_000);

  test('a page loaded first that has no dictionary file, then a swap to one that has: its texts are there', async () => {
    const { p, errors } = await fresh();
    await p.goto(`${server.origin}/en/small/`, { waitUntil: 'networkidle' });
    expect(await text(p, 's')).toBe('clicked 0');
    expect(await top(p)).toEqual(['Called at the top', expect.stringContaining('Text number 0')]);
    const documents: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') documents.push(new URL(r.url()).pathname); });
    await p.evaluate(() => { const a = document.createElement('a'); a.href = '/en/b/'; a.id = 'go'; a.textContent = 'second'; document.body.append(a); });
    await p.click('#go');
    await p.waitForFunction(() => !!document.getElementById('b'));
    await p.click('#more');
    await p.waitForFunction(() => document.getElementById('b')?.textContent !== '');
    expect(await text(p, 'b')).toBe('Only on the second page 0 for $& and $1');
    expect((await text(p, 'all'))!.split('|').every((t) => t.startsWith('Text number'))).toBe(true);
    expect(documents).toEqual([]);
    expect(errors).toEqual([]);
    await p.close();
  }, 60_000);

});
