// @vitest-environment node
// What every page of a build imports goes into the shared runtime once (vite.ts `everyPage`), but never so that a
// module runs twice on a page or out of the pages' order:
// - one instance per module: a module whose import is left in the pages (here a JSON file) stays in the pages with it,
//   else the shared runtime and the page's script would each hold a copy of that import's state;
// - the app's early module runs before its config module: when the early module stays in the pages (it imports a
//   library), the config module does too.
// Runs in Chromium on real builds.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-rt-every-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>\n`;
const READ = `<div data-sn-state="{ out: '' }"><button id="read" data-sn-call="work.read()" data-sn-then="out = $result">read</button><output id="out" data-sn-text="out"></output></div>`;

async function site(name: string, files: Record<string, string>) {
  const root = join(tmp, name), out = join(root, 'dist');
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  const input = { index: join(root, 'index.html'), b: join(root, 'b.html') };
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
  const scripts = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'));
  return { out, scripts, read: (f: string) => readFileSync(join(out, 'assets', f), 'utf8') };
}

async function inChromium(out: string, run: (url: string, open: () => Promise<import('playwright').Page>) => Promise<void>) {
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root: dirname(out), logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    await run(url, async () => {
      const p = await browser.newPage();
      p.on('pageerror', (e) => { throw e; });
      return p;
    });
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}

test.skipIf(!chromium)('a module every page imports stays in the pages when what it imports does: one instance of its state', async () => {
  const { out, scripts, read } = await site('state', {
    // a JSON module's object is state: the config module writes it, the page's action (a module that stays in the page:
    // it imports another dynamically) reads it
    'src/lib/state.json': JSON.stringify({ n: 0, marker: 'rt-every-state-marker' }),
    'src/sinter.config.ts': `import s from './lib/state.json';\ns.n++;\n`,
    'src/sinter.actions.ts': `export * as work from './actions/work.ts';\n`,
    'src/actions/work.ts': `import s from '../lib/state.json';\nexport async function read() { await import('../lib/later.ts'); return String(s.n); }\n`,
    'src/lib/later.ts': `export const later = 1;\n`,
    'index.html': page(READ),
    'b.html': page(READ + '<p>b</p>'),
  });
  // the shared runtime holds no copy of the JSON module
  const rt = scripts.find((f) => f.startsWith('sn-rt-c-'));
  expect(rt).toBeDefined();
  expect(read(rt!)).not.toContain('rt-every-state-marker');
  await inChromium(out, async (url, open) => {
    for (const path of ['', 'b/']) {
      const p = await open();
      await p.goto(url + path, { waitUntil: 'load' });
      await p.click('#read');
      // written once (by the config module), read through the action: the same object
      await p.waitForFunction(() => document.getElementById('out')?.textContent !== '');
      expect(await p.textContent('#out')).toBe('1');
      await p.close();
    }
  });
}, 90_000);

test.skipIf(!chromium)('the app\'s early module runs before its config module, also when only the config module could move', async () => {
  const { out, scripts, read } = await site('order', {
    'node_modules/fakelib/package.json': JSON.stringify({ name: 'fakelib', version: '1.0.0', type: 'module', main: 'index.js' }),
    'node_modules/fakelib/index.js': `export const v = 'set by the early module';\n`,
    'src/sinter.early.ts': `import { v } from 'fakelib';\n(globalThis as { __early?: string }).__early = v;\n`,
    'src/sinter.config.ts': `const g = globalThis as { __early?: string; __seen?: string };\ng.__seen = g.__early ?? 'not yet';\n`,
    'index.html': page('<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n = n + 1">+</button><p data-sn-text="n"></p></div>'),
    'b.html': page('<div data-sn-state="{ n: 1 }"><button data-sn-on-click="n = n + 2">+</button><p data-sn-text="n"></p></div>'),
  });
  const rt = scripts.find((f) => f.startsWith('sn-rt-c-'));
  expect(rt).toBeDefined();
  expect(read(rt!)).not.toContain('__seen');
  await inChromium(out, async (url, open) => {
    for (const path of ['', 'b/']) {
      const p = await open();
      await p.goto(url + path, { waitUntil: 'load' });
      await p.waitForFunction(() => (globalThis as { __seen?: string }).__seen != null);
      expect(await p.evaluate(() => (globalThis as { __seen?: string }).__seen)).toBe('set by the early module');
      await p.close();
    }
  });
}, 90_000);
