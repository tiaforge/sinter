// @vitest-environment node
// A page's own module script (`<script type="module" src>` in its HTML) that calls the built-in messages, in a build
// with `localePrefix`: the entries it calls, in the page's language, are in the page's head dictionary (`data-sn-ns`),
// where the messages module reads them; there is no dictionary file. Was broken on the next back end: a large
// dictionary went into a file nothing loaded (the page showed the keys), and a small one failed the build (the head
// mark it was placed at is gone by then, next/build/html.ts `withScripts`). Checked in Chromium on the built site.
import { createServer as http, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Browser } from 'playwright';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-own-script-messages-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const key = (i: number) => `msg_${String(i).padStart(2, '0')}`;
const text = (lang: string, i: number) => `${lang === 'en' ? 'Text number' : 'Text Nummer'} ${i}, long enough to count`;
/** `n` entries the script calls, and one more no code calls */
const messages = (lang: string, n: number) => JSON.stringify(Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => [key(i), text(lang, i)])));

async function site(name: string, n: number) {
  const root = join(tmp, name), out = join(root, 'dist');
  const calls = Array.from({ length: n }, (_, i) => `m.${key(i)}()`).join(', ');
  const files: Record<string, string> = {
    'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en', 'de'] }),
    'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
    'messages/en.json': messages('en', n), 'messages/de.json': messages('de', n),
    'src/own.ts': `import { m } from '@tiaforge-ui/sinter/messages';\ndocument.getElementById('out')!.textContent = [${calls}].join('|');\n`,
    'index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title><script type="module" src="/src/own.ts"></script></head><body><div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div><p id="out"></p></body></html>\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), t); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ localePrefix: true })], build: { outDir: out, emptyOutDir: true } });
  return out;
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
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

// 40 entries: more than a dictionary file once took (1 KB of JSON); 3: fewer
const SITES = [['large', 40], ['small', 3]] as const;
const outs: Record<string, string> = {};
beforeAll(async () => { for (const [name, n] of SITES) outs[name] = await site(name, n); }, 120_000);

describe('the build', () => {
  test.each(SITES)('%s: the head dictionary holds the entries the script calls, in the page\'s language, before its scripts; no file of its own', (name, n) => {
    const out = outs[name]!;
    for (const lang of ['en', 'de']) {
      const html = readFileSync(join(out, lang, 'index.html'), 'utf8');
      const json = /<script type="application\/json" data-sn-ns="m"[^>]*>(.*?)<\/script>/s.exec(html)?.[1];
      expect(json).toBeDefined();
      const dict = JSON.parse(json!) as Record<string, string>;
      expect(Object.keys(dict).sort()).toEqual(Array.from({ length: n }, (_, i) => key(i)));
      expect(dict[key(0)]).toBe(text(lang, 0));
      expect(html.indexOf('data-sn-ns="m"')).toBeLessThan(html.indexOf('<script type="module"'));
    }
    expect(readdirSync(join(out, 'assets')).filter((f) => /(^|-)m-[\w-]{8}\.js$/.test(f))).toEqual([]);
  });
});

describe.skipIf(!chromium)('in Chromium, on the built site', () => {
  let browser: Browser;
  beforeAll(async () => {
    // (the test's own server, on localhost: no proxy)
    for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[k];
    browser = await chromium!.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); });

  test.each(SITES)('%s: the script shows each message\'s text, in each language', async (name, n) => {
    const s = await serve(outs[name]!);
    try {
      for (const lang of ['en', 'de']) {
        const p = await browser.newPage(), errors: string[] = [];
        p.on('pageerror', (e) => errors.push(String(e)));
        p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        await p.goto(`${s.origin}/${lang}/`, { waitUntil: 'load' });
        await p.waitForFunction(() => !!document.getElementById('out')?.textContent);
        expect((await p.textContent('#out'))!.split('|')).toEqual(Array.from({ length: n }, (_, i) => text(lang, i)));
        expect(errors).toEqual([]);
        await p.close();
      }
    } finally { await s.close(); }
  });
});
