// @vitest-environment node
// The early script's second pass (a message referenced without a call, left in the bundle, sends the
// whole script back to be built with references as written), checked where it matters: on a built site in Chromium,
// in two languages. For each page the first paint (the early script alone, the page module held back) must show what
// the page module shows for the same call. The four shapes the unit comparison cannot settle (`String(m.plain)`,
// `m.plain + ''`, a template, a reference passed to a function at a line start), a reference in a helper module two
// pages share, a reference beside calls of the same message, and one name beside `m` from the messages module
// (`getLocale.call(null)` where a message is named `call`). Each is what main shows too.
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
const tmp = mkdtempSync(join(tmpdir(), 'sinter-early-refs-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(tmp, { recursive: true, force: true }); });

const messages = (lang: 'en' | 'de') => ({ plain: lang === 'en' ? 'Plain' : 'Schlicht', hello: lang === 'en' ? 'Hello {name}!' : 'Hallo {name}!', call: lang === 'en' ? 'Call' : 'Anrufen', other: lang === 'en' ? 'Other' : 'Anderes' });
// (no semicolons)
const HELPERS = `import { m, getLocale } from '@tiaforge-ui/sinter/messages'
const show = (x: unknown): string => String(x)
export const r1 = (n: number): string => String(m.plain) + n
export const r2 = (n: number): string => m.plain + '' + n
export const r3 = (n: number): string => \`\${m.plain}\` + n
export const r4 = (n: number): string => {
  const a = show
  (m.plain as never)
  return a + n
}
export const both = (n: number): string => m.hello({ name: n }) + '|' + String(m.hello) + '|' + m.plain()
export const loc = (n: number): string => m.call() + '/' + getLocale.call(null) + n
export * as shared from './lib/shared.ts'
`;
const SHARED = `import { m } from '@tiaforge-ui/sinter/messages';\nconst kept = m.other;\nexport const s = (n: number): string => String(kept) + '|' + kept() + '|' + m.plain() + n;\n`;
const page = (early: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body data-sn-state="{ n: 0, on: false, late: '' }"><input id="on" type="checkbox" data-sn-model="on" data-sn-persist="on"><button id="more" data-sn-on-click="late = ${early}">more</button><b id="e" data-sn-text="on ? ${early} : ''"></b><p id="late" data-sn-text="late"></p></body></html>\n`;
const PAGES: Record<string, string> = { r1: 'r1(n)', r2: 'r2(n)', r3: 'r3(n)', r4: 'r4(n)', both: 'both(n)', loc: 'loc(n)', shared1: 'shared.s(n)', shared2: "shared.s(n) + '|' + r1(n)" };
const FILES: Record<string, string> = {
  'project.inlang/settings.json': JSON.stringify({ baseLocale: 'en', locales: ['en', 'de'] }),
  'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nimport { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';\nexport const locales = languages(({ root }) => inlangLocales('project.inlang', root));\nexport const messages = inlang();\n`,
  'messages/en.json': JSON.stringify(messages('en')),
  'messages/de.json': JSON.stringify(messages('de')),
  'src/sinter.helpers.ts': HELPERS,
  'src/lib/shared.ts': SHARED,
  ...Object.fromEntries(Object.entries(PAGES).map(([name, early]) => [`${name}.html`, page(early)])),
};
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let out = '', server: Server, origin = '', browser: Browser;
beforeAll(async () => {
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[k];
  const root = join(tmp, 'site');
  out = join(root, 'dist');
  for (const [f, text] of Object.entries(FILES)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ localePrefix: true, site: 'https://example.com', typecheck: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: Object.keys(PAGES).map((f) => join(root, `${f}.html`)) } } });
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

// what the messages module gives (main shows these, at first paint and after)
const RIGHT: Record<string, Record<string, string>> = {
  en: { r1: 'plain.toString0', r2: 'plain.valueOf0', r3: 'plain.toString0', r4: 'plain.toString0', both: 'Hello 0!|hello.toString|Plain', loc: 'Call/en0', shared1: 'other.toString|Other|Plain0', shared2: 'other.toString|Other|Plain0|plain.toString0' },
  de: { r1: 'plain.toString0', r2: 'plain.valueOf0', r3: 'plain.toString0', r4: 'plain.toString0', both: 'Hallo 0!|hello.toString|Schlicht', loc: 'Anrufen/de0', shared1: 'other.toString|Anderes|Schlicht0', shared2: 'other.toString|Anderes|Schlicht0|plain.toString0' },
};
for (const lang of ['en', 'de']) for (const name of Object.keys(PAGES)) {
  test.skipIf(!chromium)(`/${lang}/${name}/: the first paint shows what the page module shows (${RIGHT[lang]![name]})`, async () => {
    const path = `/${lang}/${name}/`, context = await browser.newContext();
    const held = await context.newPage();
    await held.addInitScript(() => localStorage.setItem('sn:on', 'true'));
    await held.route('**/assets/*.js', (r) => (/-head-/.test(r.request().url()) ? r.continue() : r.abort()));
    await held.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
    await held.waitForFunction(() => !!document.getElementById('e')?.textContent);
    const early = await held.evaluate(() => document.getElementById('e')!.textContent);
    await context.close();
    const fresh = await browser.newContext(), live = await fresh.newPage();
    await live.goto(`${origin}${path}`, { waitUntil: 'networkidle' });
    await live.click('#more');
    await live.waitForFunction(() => !!document.getElementById('late')?.textContent);
    const later = await live.evaluate(() => document.getElementById('late')!.textContent);
    await fresh.close();
    expect(later).toBe(RIGHT[lang]![name]);
    expect(early).toBe(later);
  }, 60_000);
}
