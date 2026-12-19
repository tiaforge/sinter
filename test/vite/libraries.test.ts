// @vitest-environment node
// A component library through the Vite plugin (docs/libraries.md): `@fixture/ui` linked into the app's
// node_modules from outside its root, as a workspace links it. Its scoped styles are in `@layer
// sinter-lib`, declared before the app's stylesheets so the app's layers and unlayered CSS win; a page
// uses its tree with a fill, its card's script runs, its helpers come through the app's namespace.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer, preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { resolvedBackend } from '../../src/next/backend.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const UI = resolve(__dirname, '../fixtures/ui');
const root = mkdtempSync(join(tmpdir(), 'sinter-library-app-'));
const out = join(root, 'dist');
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeAll(() => {
  cpSync(resolve(__dirname, '../fixtures/ui-app'), root, { recursive: true });
  mkdirSync(join(root, 'node_modules/@fixture'), { recursive: true });
  symlinkSync(UI, join(root, 'node_modules/@fixture/ui'), 'dir');
  // the app's own CSS: a layer of its own over the library's color, unlayered padding over the library's
  writeFileSync(join(root, 'src/app.css'), `@layer base, theme;
@layer theme { h2 { color: rgb(9, 9, 9); } }
.card { padding: 4px; }
`);
});

const plugins = () => [sinter({ libraries: ['@fixture/ui'] })];

test.skipIf(!chromium)('a build: the libraries\' layer is declared first, their scoped styles are in it, the app\'s CSS wins', async () => {
  await build({ root, logLevel: 'silent', plugins: plugins(), resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const links = [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
  const sheets = links.map((h) => readFileSync(join(out, h), 'utf8'));
  // the page's stylesheet starts by declaring the layer; the app's CSS comes after it
  expect(sheets[0]!.startsWith('@layer sinter-lib;\n')).toBe(true);
  const all = sheets.join('\n');
  expect(all.indexOf('@layer sinter-lib;')).toBeLessThan(all.indexOf('@layer base, theme;'));
  // the library's scoped styles, inside the layer; nothing of the app's own components in it
  expect(all).toMatch(/@layer sinter-lib \{\s*@scope \(\[data-sn-c="ui-card"\], \[data-sn-s="ui-card"\]\) to \(\[data-sn-c\], \[data-sn-s\]\)/);
  expect(all).toMatch(/@layer sinter-lib \{\s*@scope \(\[data-sn-c="ui-tree"\]/);
  const browser = await chromium!.launch();
  let server: PreviewServer | null = null;
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(url);
    await tab.waitForSelector('.card[data-ready]');
    const style = (sel: string) => tab.$eval(sel, (el) => { const s = getComputedStyle(el); return { color: s.color, pad: s.padding }; });
    // unlayered app CSS over the library's padding; the app's `theme` layer over the library's color
    expect(await style('.card')).toEqual({ color: expect.any(String), pad: '4px' });
    expect((await style('.card h2')).color).toBe('rgb(9, 9, 9)');
    // the card's script ran (it marks its root with the title), the app's helper and the namespace's
    expect(await tab.$eval('.card', (el) => (el as HTMLElement).dataset.ready)).toBe('ADA LOVELACE');
    expect(await tab.textContent('.by')).toBe('AL');
    expect(await tab.textContent('#count')).toBe('2');
    // the tree: the page's fill at every depth, with the data its placement passes
    expect(await tab.$$eval('.tree .pick', (els) => els.map((e) => e.textContent))).toEqual(['root', 'leaf']);
    await tab.click('.tree li li .pick');
    expect(await tab.textContent('#picked')).toBe('2');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 120_000);

test.skipIf(!chromium)('a package namespace by its declaring modules: the plain member is in the page, the lazy one\'s module loads with its package when the let needs it', async () => {
  const lroot = join(root, 'lazy-app');
  cpSync(resolve(__dirname, '../fixtures/ui-app'), lroot, { recursive: true });
  mkdirSync(join(lroot, 'node_modules/@fixture'), { recursive: true });
  symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir');
  writeFileSync(join(lroot, 'index.html'), `<!doctype html><html><head><title>words</title></head><body>
<div data-sn-state="{ items: [{ id: 1, label: 'root', children: [{ id: 2, label: 'leaf' }] }], s: 'one two three' }">
  <p id="o" data-sn-text="ui.outline(items).join(', ')"></p>
  <p id="w" data-sn-let="{ w: ui.words(s) }" data-sn-text="w ? w.length : 'waiting'"></p>
</div></body></html>`);
  const lout = join(lroot, 'dist');
  await build({ root: lroot, logLevel: 'silent', plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/heavy'] })], resolve: { alias }, build: { outDir: lout, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(lout, 'index.html'), 'utf8');
  const entry = html.match(/<script type="module"[^>]*src="([^"]+)"/)![1]!;
  const files = readdirSync(join(lout, 'assets')).filter((f) => f.endsWith('.js'));
  const heavy = files.filter((f) => readFileSync(join(lout, 'assets', f), 'utf8').includes('FIXTURE_HEAVY_BODY'));
  // the package is a chunk of its own, and not the page's entry; the plain member's code is in the page
  expect(heavy.length).toBe(1);
  expect(entry).not.toContain(heavy[0]!);
  const page = readFileSync(join(lout, entry), 'utf8');
  expect(page).toContain('flatMap');
  expect(page).not.toContain('FIXTURE_HEAVY_BODY');
  expect(html).not.toContain(heavy[0]!);
  const browser = await chromium!.launch();
  let server: PreviewServer | null = null;
  try {
    server = await preview({ root: lroot, logLevel: 'silent', build: { outDir: lout }, preview: { port: 0 } });
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    const loaded: string[] = [];
    tab.on('request', (r) => { if (r.url().includes(heavy[0]!)) loaded.push(r.url()); });
    await tab.goto(server.resolvedUrls!.local[0]!);
    await tab.waitForFunction(() => document.querySelector('#w')?.textContent === '3');
    expect(await tab.textContent('#o')).toBe('root, leaf');
    expect(loaded.length).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 120_000);

test.skipIf(!chromium)('the library itself in `lazy`, and a page that calls another helper of the app at run time: the helpers module\'s re-export of the library is dropped, not refused', async () => {
  // the markdown library's setup (`lazy: ['@tiaforge-ui/sinter-markdown']`) in an app whose pages also
  // call its own helpers in the browser: the page module imports the helpers module, whose
  // `export * as ui from '@fixture/ui'` re-exports a lazy package. Pages import each member from the
  // module that declares it, so the barrel's copy goes, and with it the package's eager load.
  const lroot = join(root, 'lazy-barrel-app');
  cpSync(resolve(__dirname, '../fixtures/ui-app'), lroot, { recursive: true });
  mkdirSync(join(lroot, 'node_modules/@fixture'), { recursive: true });
  symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir');
  // a helper that reads the browser (RealWorld's signedOut): it runs on the page, never at build time
  writeFileSync(join(lroot, 'src/sinter.helpers.ts'), `export * as ui from '@fixture/ui';\nexport const here = (): string => location.pathname;\n`);
  writeFileSync(join(lroot, 'index.html'), `<!doctype html><html><head><title>words</title></head><body>
<div data-sn-state="{ items: [{ id: 1, label: 'root', children: [] }], s: 'one two three' }">
  <p id="s" data-sn-text="here()"></p>
  <p id="o" data-sn-text="ui.outline(items).join(', ')"></p>
  <p id="w" data-sn-let="{ w: ui.words(s) }" data-sn-text="w ? w.length : 'waiting'"></p>
</div></body></html>`);
  const lout = join(lroot, 'dist');
  await build({ root: lroot, logLevel: 'silent', plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/ui', '@fixture/heavy'] })], resolve: { alias }, build: { outDir: lout, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(lout, 'index.html'), 'utf8');
  const entry = html.match(/<script type="module"[^>]*src="([^"]+)"/)![1]!;
  const files = readdirSync(join(lout, 'assets')).filter((f) => f.endsWith('.js'));
  const heavy = files.filter((f) => readFileSync(join(lout, 'assets', f), 'utf8').includes('FIXTURE_HEAVY_BODY'));
  expect(heavy.length).toBe(1);
  expect(readFileSync(join(lout, entry), 'utf8')).not.toContain('FIXTURE_HEAVY_BODY');
  expect(html).not.toContain(heavy[0]!);
  const browser = await chromium!.launch();
  let server: PreviewServer | null = null;
  try {
    server = await preview({ root: lroot, logLevel: 'silent', build: { outDir: lout }, preview: { port: 0 } });
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(server.resolvedUrls!.local[0]!);
    await tab.waitForFunction(() => document.querySelector('#w')?.textContent === '3');
    expect(await tab.textContent('#s')).toBe('/');
    expect(await tab.textContent('#o')).toBe('root');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 120_000);

/** a build of an app with the library in `lazy`, and a tab on it that records the script files it requests */
async function lazyLibrary(lroot: string, lib: () => void, page: string, run: (x: { tab: import('playwright').Page; requested: () => string[]; holds: (file: string, text: string) => boolean; entry: string; html: string; logged: string; warned: string }) => Promise<void>) {
  cpSync(resolve(__dirname, '../fixtures/ui-app'), lroot, { recursive: true });
  mkdirSync(join(lroot, 'node_modules/@fixture'), { recursive: true });
  lib();
  writeFileSync(join(lroot, 'index.html'), page);
  const lout = join(lroot, 'dist');
  const logged: string[] = [], warned: string[] = [];
  const logger = { info: (m: string) => logged.push(m), warn: (m: string) => warned.push(m), warnOnce: (m: string) => warned.push(m), error: () => {}, clearScreen: () => {}, hasErrorLogged: () => false, hasWarned: false };
  await build({ root: lroot, logLevel: 'silent', customLogger: logger as never, plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/ui', '@fixture/heavy'] })], resolve: { alias }, build: { outDir: lout, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(lout, 'index.html'), 'utf8');
  const entry = readFileSync(join(lout, html.match(/<script type="module"[^>]*src="([^"]+)"/)![1]!), 'utf8');
  const browser = await chromium!.launch();
  let server: PreviewServer | null = null;
  try {
    server = await preview({ root: lroot, logLevel: 'silent', build: { outDir: lout }, preview: { port: 0 } });
    const tab = await browser.newPage();
    const errors: string[] = [], files: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    tab.on('request', (r) => { const f = new URL(r.url()).pathname; if (f.endsWith('.js')) files.push(f); });
    await tab.goto(server.resolvedUrls!.local[0]!);
    await run({ tab, requested: () => [...files], holds: (f, text) => readFileSync(join(lout, f), 'utf8').includes(text), entry, html, logged: logged.join('\n'), warned: warned.join('\n') });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}

test.skipIf(!chromium)('the library in `lazy`: a component script is a chunk of its own, not in the page (it is the package, whatever it imports), and loads none of the library it does not import', async () => {
  // sinter-mail's case: `<mail-width>`'s script imports only its own HTML, and was in the page bundle, so the
  // package was too (SN325). sinter-markdown's: `<md-view>`'s script imports no parser, and must not load the
  // library's helpers (the parser) when it starts: a server may have run them (`sinter({ compute })`)
  const lroot = join(root, 'lazy-script-app');
  await lazyLibrary(lroot, () => symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir'), `<!doctype html><html><head><title>card</title></head><body>
<div data-sn-state="{ who: 'Ada', s: 'one two three', open: false }"><ui-card data-sn-with="{ title: who }"><p>body</p></ui-card>
<button data-sn-on-click="open = true">words</button>
<template data-sn-if="open"><p id="w" data-sn-let="{ w: ui.words(s) }" data-sn-text="w ? w.length : 'waiting'"></p></template></div></body></html>`, async ({ tab, requested, holds, entry, logged }) => {
    expect(logged).toMatch(/ui-card\.ts loads when its component first renders, apart from the page: it is a script of @fixture\/ui, which is in `lazy`/);
    // the card's script is a chunk of its own, not in the page module
    expect(entry).not.toContain('dataset.ready');
    // the markup is there at once; the script connects once it has loaded
    expect(await tab.textContent('.card h2')).toBe('Ada');
    await tab.waitForSelector('.card[data-ready="Ada"]');
    await tab.waitForLoadState('networkidle');
    // what the card's start loaded: its script, and neither the library's helper module nor the package that reaches
    const before = requested();
    expect(before.some((f) => holds(f, 'dataset.ready'))).toBe(true);
    expect(before.filter((f) => holds(f, 'FIXTURE_HEAVY_BODY') || holds(f, 'tokens(s)'))).toEqual([]);
    // the helper's module still loads when a let first needs it
    await tab.click('button');
    await tab.waitForFunction(() => document.querySelector('#w')?.textContent === '3');
    expect(requested().filter((f) => holds(f, 'FIXTURE_HEAVY_BODY')).length).toBe(1);
  });
}, 120_000);

test.skipIf(!chromium)('the library in `lazy`, preloaded by a page: its component scripts on the page are preloaded, without a warning that nothing imports it', async () => {
  // no script or helper of the page imports the library by name, so it has no chunk of its own to preload: the
  // card's script is what there is. The library is linked, so the bundler has the script by its real path
  const lroot = join(root, 'lazy-preload-app');
  await lazyLibrary(lroot, () => symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir'), `<!doctype html><html><head><title>card</title></head><body data-sn-preload="@fixture/ui">
<div data-sn-state="{ who: 'Ada' }"><ui-card data-sn-with="{ title: who }"><p>body</p></ui-card></div></body></html>`, async ({ tab, holds, entry, html, logged, warned }) => {
    expect(warned).not.toContain('SN520');
    const preloads = [...html.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
    expect(preloads.filter((f) => holds(f, 'dataset.ready')).length).toBe(1);
    // the page's loader knows the script's chunk (a failed load asks the server whether it is still there)
    expect(entry).toMatch(/\$cm\$ui_card = later\(.*, \[\], "\.\/ui-card-[\w-]+\.js", import\.meta\.url\);/);
    // and the page's log line counts it, by the path the app has it at
    expect(logged).toMatch(/index\.html: JavaScript .*; lazy: node_modules\/@fixture\/ui\/sinter\/components\/ui-card\.ts \d+\.\d kB gzip/);
    await tab.waitForSelector('.card[data-ready="Ada"]');
  });
}, 120_000);

test.skipIf(!chromium)('the library in `lazy`: a component script that imports the library by its name loads with it', async () => {
  const lroot = join(root, 'lazy-named-app');
  await lazyLibrary(lroot, () => {
    // a copy of the library with one more component, whose script calls a helper of the package's entry
    const lib = join(lroot, 'node_modules/@fixture/ui');
    cpSync(UI, lib, { recursive: true });
    writeFileSync(join(lib, 'sinter/components/ui-words.html'), '<template data-sn-props="{ text: string }"><b class="words"></b></template>\n');
    writeFileSync(join(lib, 'sinter/components/ui-words.ts'), `import { words } from '@fixture/ui';
import { UiWordsComponent } from './ui-words.html';
export class UiWords extends UiWordsComponent {
  connected() { this.root.textContent = String(words(this.props.text).length); }
}
`);
  }, `<!doctype html><html><head><title>words</title></head><body>
<div data-sn-state="{ s: 'one two three' }"><ui-words data-sn-with="{ text: s }"></ui-words></div></body></html>`, async ({ tab, requested, holds, entry, logged }) => {
    expect(logged).toMatch(/ui-words\.ts loads with @fixture\/ui, when its component first renders: .*ui-words\.ts → @fixture\/ui/);
    expect(entry).not.toContain('this.props.text');
    await tab.waitForFunction(() => document.querySelector('.words')?.textContent === '3');
    expect(requested().filter((f) => holds(f, 'FIXTURE_HEAVY_BODY')).length).toBe(1);
  });
}, 120_000);

// A library in `lazy` is source the app compiles wherever its folder is: linked into node_modules (a workspace, as
// this repository's examples have theirs) or installed there (from npm). What is lazy of it is what the build loads by
// its name; a plain helper, an early renderer and a component script are not "the package in the page".
const installed = (lroot: string, more?: (lib: string) => void) => () => {
  const lib = join(lroot, 'node_modules/@fixture/ui');
  cpSync(UI, lib, { recursive: true });
  more?.(lib);
};

test.skipIf(!chromium)('the library in `lazy`, installed or linked: a plain helper of it in the page is no SN325, and the log names the same parts', async () => {
  const page = `<!doctype html><html><head><title>both</title></head><body>
<div data-sn-state="{ items: [{ id: 1, label: 'root', children: [{ id: 2, label: 'leaf' }] }], s: 'one two three', who: 'Ada' }">
  <p id="o" data-sn-text="ui.outline(items).join(', ')"></p>
  <p id="w" data-sn-let="{ w: ui.words(s) }" data-sn-text="w ? w.length : 'waiting'"></p>
  <ui-card data-sn-with="{ title: who }"><p>body</p></ui-card>
</div></body></html>`;
  const lines: string[] = [];
  for (const how of ['linked', 'installed'] as const) {
    const lroot = join(root, `lazy-${how}-app`);
    await lazyLibrary(lroot, how === 'linked' ? () => symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir') : installed(lroot), page, async ({ tab, entry, logged }) => {
      // the plain helper runs with the page (below); the heavy package and the card's script are not in its module
      expect(entry).not.toContain('FIXTURE_HEAVY_BODY');
      expect(entry).not.toContain('dataset.ready');
      await tab.waitForFunction(() => document.querySelector('#w')?.textContent === '3');
      expect(await tab.textContent('#o')).toBe('root, leaf');
      await tab.waitForSelector('.card[data-ready="Ada"]');
      lines.push(/^sinter: index\.html: JavaScript .*?(; lazy: .*)$/m.exec(logged)?.[1] ?? '');
    });
  }
  // what the page defers: the package the helper's module reaches, and the card's script by the path the app has it at
  expect(lines[0]).toMatch(/^; lazy: @fixture\/heavy \d+\.\d kB gzip, node_modules\/@fixture\/ui\/sinter\/components\/ui-card\.ts \d+\.\d kB gzip$/);
  // (the sizes differ by the paths the unminified chunks print)
  const parts = (l: string) => l.replace(/ \d+\.\d kB gzip/g, '');
  expect(parts(lines[1]!)).toBe(parts(lines[0]!));
}, 120_000);

test.skipIf(!chromium)('the library in `lazy`, installed: its early renderer in a page\'s early file is no SN325', async () => {
  // sinter-markdown's `<md-view>` with `sinter({ compute })`: the early file has the renderer and its builder, which are
  // modules of the lazy library and none of what its loaders import
  const lroot = join(root, 'lazy-early-app');
  await lazyLibrary(lroot, installed(lroot, (lib) => {
    writeFileSync(join(lib, 'sinter/components/ui-early.html'), '<template data-sn-props="{ title: string }"><b class="early"></b></template>\n');
    writeFileSync(join(lib, 'sinter/components/ui-early.ts'), `import { UiEarlyComponent } from './ui-early.html';
export class UiEarly extends UiEarlyComponent {
  connected() { if (!this.early) this.root.textContent = 'late'; }
}
`);
    writeFileSync(join(lib, 'sinter/components/ui-early.early.ts'), `export default function (root: Element, props: { title: string }) { root.textContent = props.title + ', FIXTURE_EARLY'; }\n`);
  }), `<!doctype html><html><head><title>early</title></head><body>
<div data-sn-state="{ who: 'Ada' }"><ui-early data-sn-with="{ title: who }"></ui-early></div></body></html>`, async ({ tab, html, holds }) => {
    const heads = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]!).filter((f) => holds(f, 'FIXTURE_EARLY'));
    expect(heads.length).toBe(1);
    expect(await tab.textContent('.early')).toBe('Ada, FIXTURE_EARLY');
  });
}, 120_000);

test('the library in `lazy`, installed or linked: SN325 when another package brings one of its entry points into a page\'s bundle or early file', async () => {
  // what an import of the library by its name loads must stay out of the page, whether or not the app loads it lazily
  // somewhere (`stub`: an action that calls the library through its stubs, which gives it a loader)
  const cases = [
    { name: 'entry', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: false, exports: null, early: false },
    { name: 'entry-stub', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: true, exports: null, early: false },
    { name: 'subpath', wrap: "import { outline } from '@fixture/ui/outline';\nexport const labels = (items) => outline(items);\n", stub: false, exports: { '.': './sinter/index.ts', './outline': './sinter/outline.ts' }, early: false },
    // the entry as a browser build resolves it, not as Node would
    { name: 'conditions', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: false, exports: { '.': { node: './sinter/sinter.types.ts', default: './sinter/index.ts' } }, early: false },
    { name: 'early', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: false, exports: null, early: true },
  ];
  for (const how of ['linked', 'installed'] as const) for (const c of cases) {
    // (other `exports` are written into the copy's package.json: the linked fixture has its own)
    if (c.exports && how === 'linked') continue;
    // (the next back end has no early script: its first-render script is the page bundle, the other cases)
    if (c.early && resolvedBackend() == 'next') continue;
    const lroot = join(root, `lazy-325-${how}-${c.name}-app`), at = `${how} ${c.name}`;
    cpSync(resolve(__dirname, '../fixtures/ui-app'), lroot, { recursive: true });
    mkdirSync(join(lroot, 'node_modules/@fixture'), { recursive: true });
    if (how === 'linked') symlinkSync(UI, join(lroot, 'node_modules/@fixture/ui'), 'dir');
    else installed(lroot, (lib) => {
      if (!c.exports) return;
      const pkg = JSON.parse(readFileSync(join(lib, 'package.json'), 'utf8')) as { exports: unknown };
      pkg.exports = c.exports;
      writeFileSync(join(lib, 'package.json'), JSON.stringify(pkg));
    })();
    mkdirSync(join(lroot, 'node_modules/wrap'), { recursive: true });
    writeFileSync(join(lroot, 'node_modules/wrap/package.json'), JSON.stringify({ name: 'wrap', type: 'module', main: 'index.js' }));
    writeFileSync(join(lroot, 'node_modules/wrap/index.js'), c.wrap);
    writeFileSync(join(lroot, 'src/sinter.helpers.ts'), 'export const shout = (s: string): string => s.toUpperCase();\n');
    writeFileSync(join(lroot, 'src/sinter.actions.ts'), c.early
      ? 'export async function go() { return 1; }\n'
      : `${c.stub ? "import { initials } from '@fixture/ui';\n" : ''}import { labels } from 'wrap';\nexport async function go() { return ${c.stub ? "(await initials('Ada Lovelace')) + " : ''}labels([]).length; }\n`);
    if (c.early) writeFileSync(join(lroot, 'src/sinter.early.ts'), "import { labels } from 'wrap';\n(globalThis as { __n?: number }).__n = labels([]).length;\n");
    writeFileSync(join(lroot, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><button data-sn-call="go()">x</button></body></html>');
    const err = await build({ root: lroot, logLevel: 'silent', plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/ui'] })], resolve: { alias }, build: { outDir: join(lroot, 'dist'), emptyOutDir: true } }).then(() => null, (e: Error) => e.message);
    if (c.early) expect(err, at).toContain('SN325 index.html: the early script contains @fixture/ui, which `sinter({ lazy })` loads lazily');
    else expect(err, at).toContain('SN325 index.html: the page bundle contains @fixture/ui, which `sinter({ lazy })` loads lazily: index.html → src/sinter.actions.ts → node_modules/wrap/index.js → @fixture/ui. A package imports it');
  }
}, 240_000);

test('the library in `lazy`: a helper the page calls that the library\'s entry itself declares is SN325, with what to do', async () => {
  const lroot = join(root, 'lazy-325-own-app');
  cpSync(resolve(__dirname, '../fixtures/ui-app'), lroot, { recursive: true });
  mkdirSync(join(lroot, 'node_modules/@fixture'), { recursive: true });
  installed(lroot, (lib) => writeFileSync(join(lib, 'sinter/index.ts'), readFileSync(join(lib, 'sinter/index.ts'), 'utf8') + '\nexport const hi = (s: string): string => `hi ${s}`;\n'))();
  writeFileSync(join(lroot, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><div data-sn-state="{ who: \'Ada\' }"><p data-sn-text="ui.hi(who)"></p><button data-sn-on-click="who = \'Bob\'">x</button></div></body></html>');
  const err = await build({ root: lroot, logLevel: 'silent', plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/ui'] })], resolve: { alias }, build: { outDir: join(lroot, 'dist'), emptyOutDir: true } }).then(() => null, (e: Error) => e.message);
  expect(err).toContain('SN325 index.html: the page bundle contains @fixture/ui, which `sinter({ lazy })` loads lazily: index.html → @fixture/ui. index.html imports a module that is an entry point of @fixture/ui: a helper or a module the page needs at once belongs in a module of the library that is none');
}, 60_000);

test('dev: the library is left out of dependency pre-bundling, served through the link and watched', async () => {
  const server = await createServer({ root, logLevel: 'silent', plugins: plugins(), resolve: { alias }, server: { port: 0, hmr: false }, optimizeDeps: { noDiscovery: true } });
  try {
    expect(server.config.optimizeDeps.exclude).toContain('@fixture/ui');
    // its real folder, outside the root, may be served
    expect(server.config.server.fs.allow).toContain(UI);
    await server.listen();
    const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const html = await (await fetch(base + '/')).text();
    expect(html).toContain('data-sn-c="ui-card"');
    // the card's script, through node_modules, and its generated base class
    const mod = new URL(html.match(/<script type="module" src="([^"]*sinter[^"]*)"/)![1]!, base + '/').pathname;
    const page = await (await fetch(base + mod)).text();
    const script = page.match(/["']([^"']*ui-card\.ts)["']/)?.[1];
    expect(script).toBeDefined();
    const res = await fetch(base + script);
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/UiCardComponent/);
    // a library component's HTML is watched where it really is: a change reaches the next compile
    expect(server.watcher.getWatched()[resolve(UI, 'sinter/components')]).toContain('ui-card.html');
  } finally {
    await server.close();
  }
}, 120_000);

