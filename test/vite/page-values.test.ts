// @vitest-environment node
// What a built page carries as text, read back as written in its first paint, on either back end: embedded data and
// values a helper computed at build time whose text holds `<script`, `</script`, `<!--`, `</head>` or a replacement
// pattern (`$&`, `$1`), and a long non-ASCII value in a page served without a charset header. Nothing sinter writes
// comes before the head's charset declaration. (Where main places its values and head scripts: early-values.test.ts.)
// The first paint is main's early script (jsdom runs the head scripts where they stand) or next's draw script
// (Chromium, the first-render script held back); on next the page with all its scripts reads the values the same.
import { createServer as httpServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { resolvedBackend } from '../../src/next/backend.js';
import { chromium } from '../browser.js';

// (jsdom ships no types: what this test uses of it)
type Dom = { window: Window & typeof globalThis };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string | Uint8Array, options: { url: string; runScripts: 'dangerously'; pretendToBeVisual: boolean; beforeParse(window: Dom['window']): void }) => Dom };

const next = resolvedBackend() == 'next';
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-page-values-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const HELPERS = 'export const titled = (s: string): string => s.replace(/\\b\\w/g, (c) => c.toUpperCase());\n';
// `title` is computed at build time (and changed by a click, so it is read where it is shown); `pinned` is a stored
// choice that shows it
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>
<main data-sn-state="{ pinned: false, title: titled('hello world') }">
  <input id="pin" type="checkbox" data-sn-model="pinned" data-sn-persist="pinned"><button data-sn-on-click="title = title + '!'">t</button>
  <template data-sn-if="pinned"><h1 data-sn-text="title"></h1></template>
</main></body></html>
`;
/** the text of a post about HTML: what a search of the page's text would take for tags */
const TRICKY = 'Write <script src="/app.js" defer></script> in the head, <link rel="stylesheet" href="/x.css"> for its styles, <!-- a note --> and $& or $1.';
/** a post's JSON as an author writes it in a data element (`</` as `<\/`, which JSON allows, so the element ends where it does) */
const postJson = (body: string) => JSON.stringify({ title: 'Loading a script', body }).replace(/<\//g, '<\\/');
/** a page with the post's data in its head, a build-computed value, and a stored choice that shows it */
const POST = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title>
<script type="application/json" data-sn-resource="post">${postJson(TRICKY)}</script></head>
<body data-sn-state="{ pinned: false, title: titled('hello world') }"><sn-resource name="post" src="/api/post" type="any"></sn-resource>
<input id="pin" type="checkbox" data-sn-model="pinned" data-sn-persist="pinned"><button data-sn-on-click="title = title + '!'">t</button>
<h1 data-sn-text="post.title"></h1><p id="body" data-sn-text="post.body"></p><template data-sn-if="pinned"><h2 data-sn-text="title"></h2></template></body></html>
`;

/** a site of one page, built: its output folder and HTML */
async function page(name: string, html: string, helpers = HELPERS) {
  const root = join(tmp, name), out = join(root, 'dist');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/sinter.helpers.ts'), helpers);
  writeFileSync(join(root, 'index.html'), html);
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter()], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(root, 'index.html') } } } });
  return { out, html: readFileSync(join(out, 'index.html'), 'utf8') };
}

interface Painted { text(selector: string): string | null; checked(selector: string): boolean; errors: string[] }

/**
 * The built page's first paint with `stored` in localStorage: main's head scripts run where they stand (jsdom, the
 * scripts' code written into their tags; the page module, a module script, does not run); next's page in Chromium,
 * served without a charset header, the first-render script held back (`all`: every script runs). `bytes`: the page
 * parsed from its bytes, the charset found in it.
 */
async function firstPaint(out: string, html: string, stored: Record<string, string>, o: { bytes?: boolean; all?: boolean } = {}): Promise<Painted> {
  if (next) return painted(out, html, stored, o.all ?? false);
  const inlined = html.replace(/<script src="(\/assets\/[^"]+)"><\/script>/g, (_, s: string) => `<script>${readFileSync(join(out, s), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`);
  expect(inlined).not.toBe(html);
  const errors: string[] = [];
  const dom = new JSDOM(o.bytes ? Buffer.from(inlined) : inlined, {
    url: 'http://localhost/', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(window) {
      for (const [k, v] of Object.entries(stored)) window.localStorage.setItem(k, v);
      window.addEventListener('error', (e) => errors.push(String(e.message)));
    },
  });
  const doc = dom.window.document;
  if (doc.readyState == 'loading') await new Promise((ok) => doc.addEventListener('DOMContentLoaded', ok));
  // (the early script's last pass is its own DOMContentLoaded listener)
  await new Promise((ok) => setTimeout(ok, 0));
  return { text: (s) => doc.querySelector(s)?.textContent ?? null, checked: (s) => !!(doc.querySelector(s) as HTMLInputElement | null)?.checked, errors };
}

/** next: the page served from `out` (no charset in its Content-Type) and opened in Chromium */
async function painted(out: string, html: string, stored: Record<string, string>, all: boolean): Promise<Painted> {
  // the first-render script: the draw script inserts it from `<template id="sn-f">`
  const first = /<template id="sn-f"><script async src="([^"]+)"/.exec(html)?.[1];
  expect(first, 'the page has a first-render script').toBeDefined();
  const server: Server = httpServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (!all && path == first) { res.statusCode = 404; res.end(); return; }
    try {
      const body = readFileSync(join(out, path == '/' ? 'index.html' : path));
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.html': 'text/html' }[extname(path) || '.html'] ?? 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium!.launch();
  try {
    const ctx = await browser.newContext();
    // (the page's own stylesheet on another host: an empty one)
    await ctx.route('https://cdn.example/**', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
    await ctx.addInitScript((s: Record<string, string>) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, stored);
    const tab = await ctx.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(String(e)));
    await tab.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { waitUntil: 'load' });
    await tab.waitForTimeout(all ? 300 : 100);
    const seen = await tab.evaluate(() => ({
      text: Object.fromEntries(['h1', 'h2', '#body'].map((s) => [s, document.querySelector(s)?.textContent ?? null])),
      pin: !!document.querySelector<HTMLInputElement>('#pin')?.checked,
      charset: document.characterSet,
    }));
    expect(seen.charset).toBe('UTF-8');
    return { text: (s) => seen.text[s] ?? null, checked: () => seen.pin, errors };
  } finally {
    await browser.close();
    server.close();
  }
}

const browserless = next && !chromium;
describe.skipIf(browserless)('values as written', () => {
  test('a value whose text has `$&` or `$1` reaches the first paint as written', async () => {
    // (the plugin puts its tags in with string slices, and with a function where it replaces: no replacement pattern is read)
    const built = await page('dollar', PAGE.replace("titled('hello world')", "priced('all')"), "export const priced = (s: string): string => s + ' for $& or $\\' and $1';\n");
    for (const all of next ? [false, true] : [false]) {
      const p = await firstPaint(built.out, built.html, { 'sn:pinned': 'true' }, { all });
      expect(p.errors).toEqual([]);
      expect(p.text('h1')).toBe("all for $& or $' and $1");
    }
  }, 120_000);

  test('embedded data that holds the text `<script`: the data is as written, and the first paint has the post', async () => {
    const { out, html } = await page('data', POST);
    const data = /<script type="application\/json" data-sn="\d+">(\{[\s\S]*?)<\/script>/.exec(html);
    expect(data, 'the page has its data element').not.toBeNull();
    expect(JSON.parse(data![1]!)).toEqual({ title: 'Loading a script', body: TRICKY });
    for (const all of next ? [false, true] : [false]) {
      const p = await firstPaint(out, html, { 'sn:pinned': 'true' }, { all });
      expect(p.errors).toEqual([]);
      expect(p.text('#body')).toBe(TRICKY);
      expect(p.text('h2')).toBe('Hello World');
    }
  }, 120_000);

  test('a value whose text holds `</script`, `<!--`, `<link rel="stylesheet"` and `$&`: read as written', async () => {
    const text = TRICKY.replace('$1', '</script><!--');
    const { out, html } = await page('tricky-value', POST, `export const titled = (s: string): string => ${JSON.stringify(text)} + s;\n`);
    expect(html.match(/<\/script/g)?.length, 'no `</script` but the elements\' own ends').toBe(html.match(/<script[\s>]/g)?.length);
    for (const all of next ? [false, true] : [false]) {
      const p = await firstPaint(out, html, { 'sn:pinned': 'true' }, { all });
      expect(p.errors).toEqual([]);
      expect(p.text('h2')).toBe(text + 'hello world');
      expect(p.text('#body')).toBe(TRICKY);
    }
  }, 120_000);

  // The review's case (round 3, on main too): embedded data in the head that holds the text `</head>`. What is added at
  // the end of the head is put before the first `</head>` in the page's text, which was inside the data. The compiler
  // writes the data's `<` as `<`, which JSON reads back the same: no text inside it looks like a tag.
  test('embedded data in the head that holds the text `</head>`: the data is as written, the first paint has it', async () => {
    const post = { title: 'The head', body: 'Close it with </head> before the <body>.' };
    const { out, html } = await page('close-head', POST.replace(postJson(TRICKY), JSON.stringify(post)));
    const data = /<script type="application\/json" data-sn="\d+">(\{[\s\S]*?)<\/script>/.exec(html);
    expect(JSON.parse(data![1]!)).toEqual(post);
    expect(data![1]).not.toContain('<');
    // what sinter adds to the head is in the head
    expect(html.indexOf('<script type="speculationrules"')).toBeLessThan(html.indexOf('</head>'));
    expect(html.indexOf('</head>')).toBe(html.lastIndexOf('</head>'));
    for (const all of next ? [false, true] : [false]) {
      const p = await firstPaint(out, html, {}, { all });
      expect(p.errors).toEqual([]);
      expect(p.text('#body')).toBe(post.body);
    }
  }, 120_000);
});

// Nothing sinter writes comes before the head's charset declaration, wherever it stands (review round 3 of main's
// head scripts): a browser looks for it in the page's first 1,024 bytes only, and a page served without a charset in
// its Content-Type is decoded by what it finds there.
describe.skipIf(browserless)('the charset declaration stays first', () => {
  const charsetAt = (html: string) => html.search(/<meta (charset|http-equiv)=/i);
  /** what sinter writes into a page's head: its scripts, data and value elements, preloads and preconnects */
  const OURS = /<script(?! type="speculationrules")[^>]*(?:src="\/assets\/|data-sn)|<link rel="(?:preload|preconnect|modulepreload)"|data-sn=/;
  test.each([
    ['first', '<meta charset="utf-8"><title>x</title>'],
    ['after the page\'s own stylesheet', '<link rel="stylesheet" href="https://cdn.example/hand.css"><meta charset="utf-8"><title>x</title>'],
    ['after a title and a script of the page\'s own (`http-equiv`)', '<title>x</title><script>window.x = 1;</script><meta http-equiv="Content-Type" content="text/html; charset=utf-8">'],
  ])('%s: nothing of sinter\'s before it', async (what, head) => {
    const { html } = await page(`charset-${what.replace(/\W+/g, '-')}`, POST.replace('<meta charset="utf-8"><title>x</title>', head));
    expect(charsetAt(html)).toBeGreaterThan(-1);
    expect(html.slice(0, charsetAt(html))).not.toMatch(OURS);
    expect(html.slice(charsetAt(html))).toMatch(OURS);
  }, 120_000);

  test('a long non-ASCII value, the page\'s own stylesheet first: decoded from the bytes, without a charset header, as written', async () => {
    const long = 'é'.repeat(1500);
    const { out, html } = await page('charset-bytes', PAGE.replace('<meta charset="utf-8">', '<link rel="stylesheet" href="https://cdn.example/hand.css"><meta charset="utf-8">'), `export const titled = (s: string): string => ${JSON.stringify(long)} + s;\n`);
    expect(Buffer.byteLength(html.slice(0, charsetAt(html)))).toBeLessThan(1024);
    for (const all of next ? [false, true] : [false]) {
      const p = await firstPaint(out, html, { 'sn:pinned': 'true' }, { bytes: true, all });
      expect(p.errors).toEqual([]);
      expect(p.text('h1')).toBe(long + 'hello world');
      expect(p.checked('#pin')).toBe(true);
    }
  }, 120_000);
});
