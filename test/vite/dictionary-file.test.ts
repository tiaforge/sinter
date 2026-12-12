// @vitest-environment node
// A page's dictionary (docs/messages.md#the-pages-dictionary): a build writes the entries of the messages a page's
// modules call, per page and language, into the page's script, which sets them before its modules run; the page
// keeps none in its head, but a small dictionary stays there whole. Checked on built files, and in Chromium on the
// built site: a message called at a module's top level, and a swap to a page with other entries and Back.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build } from 'vite';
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

async function site(name: string, files: Record<string, string> = {}, options: Parameters<typeof sinter>[0] = {}) {
  const root = join(tmp, name), out = join(root, 'dist');
  for (const [f, text] of Object.entries({ ...FILES, ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ localePrefix: true, swap: true, site: 'https://example.com', ...options })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: ['index.html', 'b.html', 'small.html'].map((f) => join(root, f)) } } });
  const read = (f: string) => readFileSync(join(out, f), 'utf8');
  /** a page's parts: its HTML, the entries its head keeps, its script and that script's code */
  const of = (file: string) => {
    const html = read(file);
    const inline = /<script type="application\/json" data-sn-ns="m"[^>]*>(.*?)<\/script>/s.exec(html)?.[1];
    const entry = /<script src="\/(assets\/[^"]+)"[^>]*\sdata-sn-page>/.exec(html)?.[1] ?? '';
    return { html, inline: inline === undefined ? null : Object.keys(JSON.parse(inline) as object), entry, code: entry ? read(entry) : '' };
  };
  return { root, out, read, of };
}
/** an entry in a script's dictionary (minified: an unquoted key, either quote) */
const entry = (k: string, text?: string) => new RegExp(`[{,]"?${k}"?:${text ? `[\`"]${text.replace(/[$.*+?^()|[\]\\]/g, '\\$&')}[\`"]` : ''}`);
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

describe('the build', () => {
  test('the page\'s script has every entry the page\'s modules call, in the page\'s language; no page loads a dictionary file', () => {
    const en = main.of('en/index.html'), de = main.of('de/index.html'), b = main.of('en/b/index.html');
    for (const k of [fill(0), fill(N - 1), 'early_label', 'top']) expect(en.code).toMatch(entry(k));
    expect(en.code).toMatch(entry('early_label', 'Shown early'));
    expect(en.code).not.toContain('only_b');
    expect(en.code).toMatch(/Symbol\.for\([`"]sinter\.i18n[`"]\)/);
    expect(de.code).toMatch(entry('early_label', 'Früh gezeigt'));
    expect(de.code).not.toContain('Shown early');
    expect(b.code).toMatch(entry('only_b', 'Only on the second page'));
    // (the second page's modules: the helpers', the config module's, and its own)
    expect(b.code).toMatch(entry(fill(7)));
    for (const p of [en, de, b]) expect(p.html + p.code).not.toMatch(/(^|[/-])m-[\w-]{8}\.js/);
  });

  test('the page keeps no entry, and no dictionary element', () => {
    for (const f of ['en/index.html', 'de/index.html', 'en/b/index.html', 'de/b/index.html']) {
      const p = main.of(f);
      expect(p.inline, f).toBeNull();
      expect(p.html, f).not.toContain('data-sn-ns');
    }
  });

  test('a small dictionary (under 1,024 bytes of JSON) stays in the page, whole: not in its script', () => {
    const s = main.of('en/small/index.html');
    expect(s.inline).toEqual(['fill_00', 'top']);
    expect(s.code).not.toMatch(entry('fill_00'));
    expect(s.html).not.toMatch(/\/(en-)?m-[\w-]{8}\.js/);
  });

  test('a change of one text: the page\'s script gets a new name, in that language alone', async () => {
    const en = { ...messages('en'), [fill(3)]: 'Another text for number three, as long as the others' };
    const next = await site('text', { 'messages/en.json': JSON.stringify(en) });
    for (const p of ['index.html', 'b/index.html']) {
      expect(next.of(`en/${p}`).entry).not.toBe(main.of(`en/${p}`).entry);
      expect(next.of(`en/${p}`).code).toMatch(entry(fill(3), 'Another text for number three, as long as the others'));
      expect(next.of(`de/${p}`).entry).toBe(main.of(`de/${p}`).entry);
    }
    // the page with the small dictionary: its HTML changes, its script does not
    expect(next.of('en/small/index.html').entry).toBe(main.of('en/small/index.html').entry);
    // and the same sources give the same names
    const again = await site('again');
    expect(again.of('en/index.html').entry).toBe(main.of('en/index.html').entry);
  }, 120_000);

  test('a package that reaches the messages in a way the build does not read (`t(key)`): the entry the app\'s modules call is in the script', async () => {
    // (in app code that is SN350; a package's modules are not read)
    const helpers = HELPERS.replace('export const early = (): string => m.early_label();', "export { early } from 'early-lib';");
    const odd = await site('odd', {
      'src/sinter.helpers.ts': helpers + 'export const keep = (): string => m.early_label();\n',
      'node_modules/early-lib/package.json': JSON.stringify({ name: 'early-lib', type: 'module', main: 'index.js' }),
      'node_modules/early-lib/index.js': "import { t } from '@tiaforge-ui/sinter/messages';\nexport const early = () => t('early_' + 'label');\n",
    });
    const en = odd.of('en/index.html');
    expect(en.code).toMatch(entry('early_label', 'Shown early'));
    for (const k of [fill(0), fill(N - 1), 'top']) expect(en.code).toMatch(entry(k));
    expect(en.inline).toBeNull();
  }, 120_000);

  test('a module with another binding named `m` (`catch (m)`): the page\'s script still has the entries', async () => {
    const bound = await site('bound', { 'src/sinter.helpers.ts': HELPERS.replace('export const early = (): string => m.early_label();', "export const early = (): string => { try { return m.early_label(); } catch (m) { return ''; } };") });
    const en = bound.of('en/index.html');
    for (const k of [fill(0), fill(N - 1), 'early_label', 'top']) expect(en.code).toMatch(entry(k));
  }, 120_000);

  test('without `localePrefix` (one language), the HTML left as written and compile hints on: the same, in the base language', async () => {
    const one = await site('one', {}, { localePrefix: false, minifyHtml: false, compileHints: true });
    const p = one.of('index.html'), b = one.of('b/index.html');
    expect(p.inline).toBeNull();
    expect(p.code).toMatch(entry('early_label', 'Shown early'));
    expect(b.code).toMatch(entry('only_b', 'Only on the second page'));
    expect(b.entry).not.toBe(p.entry);
    // the hint first, as on any page script
    expect(p.code.startsWith('//# allFunctionsCalledOnLoad\n')).toBe(true);
  }, 120_000);
});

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
    // (a swap: the document was requested once; the config module ran once)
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

  test('a page loaded first that keeps its dictionary in its head, then a swap to one whose script has it: its texts are there', async () => {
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
