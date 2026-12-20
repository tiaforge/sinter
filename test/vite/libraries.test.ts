// @vitest-environment node
// A component library through the Vite plugin (docs/libraries.md): `@fixture/ui` linked into the app's
// node_modules from outside its root, as a workspace links it. Its scoped styles are in `@layer
// sinter-lib`, declared before the app's stylesheets so the app's layers and unlayered CSS win; a page
// uses its tree with a fill, its card's script runs, its helpers come through the app's namespace.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer, preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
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

// A library in `lazy` is source the app compiles wherever its folder is: linked into node_modules (a workspace, as
// this repository's examples have theirs) or installed there (from npm). What is lazy of it is what the build loads by
// its name; a plain helper, an early renderer and a component script are not "the package in the page".
const installed = (lroot: string, more?: (lib: string) => void) => () => {
  const lib = join(lroot, 'node_modules/@fixture/ui');
  cpSync(UI, lib, { recursive: true });
  more?.(lib);
};

test('the library in `lazy`, installed or linked: SN325 when another package brings one of its entry points into a page\'s bundle', async () => {
  // what an import of the library by its name loads must stay out of the page, whether or not the app loads it lazily
  // somewhere (`stub`: an action that calls the library through its stubs, which gives it a loader)
  const cases = [
    { name: 'entry', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: false, exports: null },
    { name: 'entry-stub', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: true, exports: null },
    { name: 'subpath', wrap: "import { outline } from '@fixture/ui/outline';\nexport const labels = (items) => outline(items);\n", stub: false, exports: { '.': './sinter/index.ts', './outline': './sinter/outline.ts' } },
    // the entry as a browser build resolves it, not as Node would
    { name: 'conditions', wrap: "import { outline } from '@fixture/ui';\nexport const labels = (items) => outline(items);\n", stub: false, exports: { '.': { node: './sinter/sinter.types.ts', default: './sinter/index.ts' } } },
  ];
  for (const how of ['linked', 'installed'] as const) for (const c of cases) {
    // (other `exports` are written into the copy's package.json: the linked fixture has its own)
    if (c.exports && how === 'linked') continue;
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
    writeFileSync(join(lroot, 'src/sinter.actions.ts'), `${c.stub ? "import { initials } from '@fixture/ui';\n" : ''}import { labels } from 'wrap';\nexport async function go() { return ${c.stub ? "(await initials('Ada Lovelace')) + " : ''}labels([]).length; }\n`);
    writeFileSync(join(lroot, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><button data-sn-call="go()">x</button></body></html>');
    const err = await build({ root: lroot, logLevel: 'silent', plugins: [sinter({ libraries: ['@fixture/ui'], lazy: ['@fixture/ui'] })], resolve: { alias }, build: { outDir: join(lroot, 'dist'), emptyOutDir: true } }).then(() => null, (e: Error) => e.message);
    expect(err, at).toContain('SN325 index.html: the page bundle contains @fixture/ui, which `sinter({ lazy })` loads lazily: index.html → src/sinter.actions.ts → node_modules/wrap/index.js → @fixture/ui. A package imports it');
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

