// @vitest-environment node
// The navigation script (src/lean/rt-navs.ts): with the shared runtime (`shared: 'core'`, the default), what decides on
// navigations (swaps, `sn-navigate` guards) is a classic script of its own, `sn-nav-c-<hash>.js`, out of the shared
// runtime and the head: the pages that use it load it once they have rendered, the others not at all. sinter's swap-run
// reads it (`__snnav`). With `shared: 'all'` it stays in the shared runtime.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import lean from '../../src/lean/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const page = (body: string) => `<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`;
const GUARD = `<form data-sn-state="{ dirty: false }" data-sn-on-input="dirty = true" data-sn-on-sn-navigate="dirty && $event.preventDefault()"><input></form><a href="/plain.html">plain</a>`;
const PLAIN = `<p data-sn-state="{ n: 1 }"><b data-sn-text="n"></b><button data-sn-on-click="n = n + 1">+</button></p><a href="/">home</a>`;

/** `shared`: the lean back end's own option (not sinter's), its plugins in place of the ones sinter() adds */
async function app(options: Parameters<typeof sinter>[0], files: Record<string, string>, shared?: false | 'all') {
  const root = mkdtempSync(join(tmpdir(), 'sinter-nav-script-'));
  dirs.push(root);
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); }
  const out = join(root, 'dist');
  const input = Object.fromEntries(Object.keys(files).map((f) => [f.replace(/\.html$/, ''), join(root, f)]));
  const plugins = shared === undefined ? [sinter(options)] : [(sinter(options) as any[]).flat().filter((p) => !/^sinter-(direct|lean)/.test(p?.name ?? '')), lean({ shared })];
  await build({ root, logLevel: 'silent', plugins, resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false, rollupOptions: { input } } });
  const assets = readdirSync(join(out, 'assets'));
  const read = (f: string) => readFileSync(join(out, 'assets', f), 'utf8');
  const file = (re: RegExp) => assets.find((f) => re.test(f));
  const html = (f: string) => readFileSync(join(out, f), 'utf8');
  // (the head's script that is not the shared runtime: the page's)
  const pageScript = (h: string) => read([...h.matchAll(/<script src="\/assets\/([^"]+)"/g)].map((m) => m[1]!).find((f) => !f.startsWith('sn-rt-'))!);
  return { read, file, html, pageScript };
}

test('the guards are a script of their own, loaded by the page that has them, not by the other or the head', async () => {
  const a = await app({}, { 'index.html': page(GUARD), 'plain.html': page(PLAIN) });
  const nav = a.file(/^sn-nav-c-[\w-]{8}\.js$/)!, rt = a.file(/^sn-rt-c-[\w-]{8}\.js$/)!;
  expect(nav).toBeDefined();
  expect(a.read(nav)).toContain('sn-navigate');
  expect(a.read(nav)).toMatch(/^var __snnav ?= ?\(function/);
  expect(a.read(rt)).not.toContain('sn-navigate');
  // the head: the shared runtime and the page's script, as before
  for (const f of ['index.html', 'plain/index.html']) expect(a.html(f)).not.toContain(nav);
  expect(a.pageScript(a.html('index.html'))).toMatch(new RegExp(`__snLd\\(\\[[\`"]${nav.replace(/[.$]/g, '\\$&')}[\`"],\\s*[\`"]__snnav[\`"]`));
  expect(a.pageScript(a.html('plain/index.html'))).not.toContain('sn-nav-c-');
}, 60_000);

test('swaps: the navigation script holds them and loads swap-run, which reads it; with shared: all or false, none', async () => {
  const files = { 'index.html': page(PLAIN), 'about.html': page(PLAIN.replace('href="/"', 'href="/about.html"')) };
  const a = await app({ swap: true }, files);
  const nav = a.file(/^sn-nav-c-/)!, swapRun = a.file(/^sn-swap-c-/)!, rt = a.file(/^sn-rt-c-/)!;
  expect(a.read(nav)).toContain(swapRun);
  expect(a.read(nav)).not.toContain('sn-navigate');
  expect(a.read(rt)).not.toContain(swapRun);
  expect(a.read(swapRun)).toContain('__snnav');
  for (const f of ['index.html', 'about/index.html']) expect(a.pageScript(a.html(f))).toContain(nav);
  const all = await app({ swap: true }, files, 'all');
  expect(all.file(/^sn-nav-c-/)).toBeUndefined();
  expect(all.read(all.file(/^sn-rt-c-/)!)).toContain('sourceElement');
  // (one script per page: the swaps in it, at once)
  const none = await app({ swap: true }, files, false);
  expect(none.file(/^sn-(nav|rt)-c-/)).toBeUndefined();
  expect(none.pageScript(none.html('index.html'))).toContain('sourceElement');
}, 60_000);
