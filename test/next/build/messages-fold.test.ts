// @vitest-environment node
// The next back end's per-page builds and the built-in messages its app modules call (vite.ts `nextFold`,
// next/build/plugin.ts `NextDeps.fold`): on a site in two languages with draw modules (SINTER_NEXT_DRAW=1), each page's
// draw (the first-render file held back) and its runtime show what the messages module gives in the page's language:
// a call's text, a parameter filled, `getLocale()` (also as a value), and a message referenced without a call (left
// as written: the proxy's own behaviour, its entry registered where the messages module reads it, since a next page
// has no dictionary element for its app modules). A page whose app modules only call messages has no messages module
// in its draw file; a draw module's `memo()` keeps nothing (the function called through), with the same results.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Browser } from 'playwright';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const src = resolve(__dirname, '../../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(messages(?:\/\w+)?|memo|content)$/, replacement: `${src}/$1.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-next-fold-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(tmp, { recursive: true, force: true }); });

const messages = (lang: 'en' | 'de') => ({ plain: lang === 'en' ? 'Plain' : 'Schlicht', hello: lang === 'en' ? 'Hello {name}!' : 'Hallo {name}!', call: lang === 'en' ? 'Call' : 'Anrufen' });
const HELPERS = `import { m, getLocale } from '@tiaforge-ui/sinter/messages';
import { memo } from '@tiaforge-ui/sinter/memo';
export const calls = (n: number): string => m.hello({ name: n }) + '|' + m.plain() + '|' + getLocale() + '|' + m.call();
export const refs = (n: number): string => String(m.plain) + '|' + m.plain() + '|' + [m.hello][0]!({ name: n });
export const loc = (n: number): string => getLocale.call(null) + n;
const square = memo((n: number) => ({ v: 'sq' + n * n + m.plain() }));
export const sq = (n: number): string => square(n).v + '|' + typeof square.clear;
`;
const PAGES: Record<string, string> = { calls: 'calls(n)', refs: 'refs(n)', loc: 'loc(n)', memo: 'sq(n)' };
const page = (expr: string, more = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body data-sn-state="{ n: 0, l: '' }"><b id="e" data-sn-text="${expr}"></b>${more}</body></html>\n`;
// a module the page loads with import() (an action's): a lazy chunk, one build for every page and language
const LATE = `import { m } from '@tiaforge-ui/sinter/messages';
export const late = (n: number): string => m.plain() + '|' + m.hello({ name: n }) + '|' + [m.call][0]!();
`;
const ACTIONS = `export async function go(n: number): Promise<string> { const { late } = await import('./lib/late.ts'); return late(n); }\n`;
const FILES: Record<string, string> = {
  'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en', 'de'] }),
  'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
  'messages/en.json': JSON.stringify(messages('en')),
  'messages/de.json': JSON.stringify(messages('de')),
  'src/sinter.helpers.ts': HELPERS,
  'src/lib/late.ts': LATE,
  'src/sinter.actions.ts': ACTIONS,
  ...Object.fromEntries(Object.keys(PAGES).map((name) => [`${name}.html`, page(PAGES[name]!)])),
  'lazy.html': page('calls(n)', '<button id="go" data-sn-call="go(n)" data-sn-then="l = $result">go</button><i id="l" data-sn-text="l"></i>'),
};
const LAZY: Record<string, string> = { en: 'Plain|Hello 0!|Call', de: 'Schlicht|Hallo 0!|Anrufen' };
// what the messages module and memo() give (the proxy of a reference: `String(m.plain)` is its `toString` message's key)
const RIGHT: Record<string, Record<string, string>> = {
  en: { calls: 'Hello 0!|Plain|en|Call', refs: 'plain.toString|Plain|Hello 0!', loc: 'en0', memo: 'sq0Plain|function' },
  de: { calls: 'Hallo 0!|Schlicht|de|Anrufen', refs: 'plain.toString|Schlicht|Hallo 0!', loc: 'de0', memo: 'sq0Schlicht|function' },
};
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

describe.skipIf(!chromium)('the built-in messages in a next page\'s app modules, drawn and rendered', () => {
  let out = '', server: Server, origin = '', browser: Browser;
  beforeAll(async () => {
    for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[k];
    const root = join(tmp, 'site');
    out = join(root, 'dist');
    for (const [f, text] of Object.entries(FILES)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
    const env = process.env.SINTER_NEXT_DRAW;
    process.env.SINTER_NEXT_DRAW = '1';
    try {
      await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ backend: 'next', localePrefix: true, site: 'https://example.com', typecheck: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: [...Object.keys(PAGES), 'lazy'].map((f) => join(root, `${f}.html`)) } } });
    } finally { if (env === undefined) delete process.env.SINTER_NEXT_DRAW; else process.env.SINTER_NEXT_DRAW = env; }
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
  afterAll(async () => { await browser?.close(); if (server) await new Promise((ok) => server.close(ok)); });

  /** the page's draw file (its source) */
  const drawOf = (lang: string, name: string) => {
    const html = readFileSync(join(out, lang, name, 'index.html'), 'utf8');
    const f = /<script async src="\/(assets\/[\w-]+-draw-[\w-]{8}\.js)">/.exec(html)?.[1];
    expect(f, `${lang}/${name} has a draw script`).toBeDefined();
    return readFileSync(join(out, f!), 'utf8');
  };

  for (const lang of ['en', 'de']) for (const name of Object.keys(PAGES)) {
    test(`/${lang}/${name}/: drawn and rendered as the messages module gives it (${RIGHT[lang]![name]})`, async () => {
      const context = await browser.newContext(), errors: string[] = [];
      try {
        // the draw alone: every script but the draw file held back
        const p = await context.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route(/\/assets\/.*\.js$/, (r) => (/-draw-/.test(r.request().url()) ? r.continue() : r.abort()));
        await p.goto(`${origin}/${lang}/${name}/`);
        await p.waitForFunction(() => !!document.querySelector('#e')?.textContent, null, { timeout: 10_000 });
        const drawn = await p.textContent('#e');
        // the runtime: the page as it is
        const q = await context.newPage();
        q.on('pageerror', (e) => errors.push(e.message));
        await q.goto(`${origin}/${lang}/${name}/`);
        await q.waitForFunction(() => (self as { sn$q?: unknown }).sn$q === undefined || document.readyState === 'complete', null, { timeout: 10_000 });
        await q.waitForTimeout(300);
        expect({ drawn, rendered: await q.textContent('#e'), errors }).toEqual({ drawn: RIGHT[lang]![name], rendered: RIGHT[lang]![name], errors: [] });
      } finally { await context.close(); }
    }, 30_000);
  }

  // a lazy chunk is built once for every page and language: the messages it calls read the page's entries, which the
  // page's first-render file registers (the keys of the lazy chunks it loads, in its language)
  for (const lang of ['en', 'de']) test(`/${lang}/lazy/: a message a lazy chunk calls is the page language's text (${LAZY[lang]})`, async () => {
    const context = await browser.newContext(), errors: string[] = [];
    try {
      const p = await context.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${origin}/${lang}/lazy/`);
      await p.waitForFunction(() => (self as { sn$q?: unknown }).sn$q === undefined || document.readyState === 'complete', null, { timeout: 10_000 });
      await p.waitForTimeout(300);
      await p.click('#go');
      await p.waitForFunction(() => !!document.querySelector('#l')?.textContent, null, { timeout: 10_000 });
      expect({ lazy: await p.textContent('#l'), page: await p.textContent('#e'), errors }).toEqual({ lazy: LAZY[lang], page: RIGHT[lang]!.calls, errors: [] });
    } finally { await context.close(); }
  }, 30_000);

  test('a draw file whose app modules only call messages has no messages module; a draw module\'s memo() keeps nothing', () => {
    for (const lang of ['en', 'de']) {
      for (const name of ['calls', 'loc', 'memo']) expect(drawOf(lang, name)).not.toContain('sinter.i18n');
      // (memo()'s cache: its 4 MiB bound and its keys)
      expect(drawOf(lang, 'memo')).not.toMatch(/4194304|4\s*\*\s*1024/);
      // (a reference left as written: the module, and the entry where it reads it)
      expect(drawOf(lang, 'refs')).toContain('sinter.i18n');
    }
    // the first-render files keep memo()'s cache
    const assets = readdirSync(join(out, 'assets')).filter((f) => /^en-memo-[\w-]{8}\.js$/.test(f) && !f.includes('-draw-'));
    expect(assets.length).toBe(1);
    expect(readFileSync(join(out, 'assets', assets[0]!), 'utf8')).toMatch(/4194304|4\s*\*\s*1024/);
  });
});
