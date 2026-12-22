// @vitest-environment node
// A page's stylesheets joined (docs/first-paint.md#a-pages-stylesheets-joined): one file for the ones nearly every page links, one for the
// page's others, in the order they were linked; and what may not be joined, or not be removed.
import { createServer as http } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type BundleFile, mergeSheets } from '../../src/merge-sheets.js';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

describe('mergeSheets', () => {
  const link = (name: string, more = '') => `<link rel="stylesheet"${more} href="${name.includes('//') ? name : `/assets/${name}`}">`;
  /** a bundle of pages (their heads' lines) and stylesheets (`a.css` holds `a{}`), joined; each page's links and `<style>`s, with what a file made here holds */
  function run(pages: Record<string, string[]>, o: { css?: Record<string, string>; chunks?: BundleFile[]; keep?: boolean } = {}) {
    const bundle: Record<string, BundleFile> = {};
    const add = (f: BundleFile) => { bundle[f.fileName] = f; };
    for (const [name, head] of Object.entries(pages)) add({ type: 'asset', fileName: name, source: `<!doctype html><html><head>\n  ${head.join('\n  ')}\n</head><body>${link('body.css')}</body></html>` });
    for (const name of new Set(['body.css', ...Object.values(pages).flat().flatMap((l) => [...l.matchAll(/\/assets\/([\w-]+\.css)/g)].map((m) => m[1]!))])) add({ type: 'asset', fileName: `assets/${name}`, source: o.css?.[name] ?? `${name.replace('.css', '')}{}` });
    for (const c of o.chunks ?? []) add(c);
    mergeSheets(bundle, { base: () => '/', emit: (fileName, source) => add({ type: 'asset', fileName, source }), keep: !!o.keep });
    const seen = (name: string) => [...String(bundle[name]!.source).split('</head>')[0]!.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<style>|<link[^>]*href="([^"]+)"/g)].map((m) => {
      if (!m[1]) return '<style>';
      const f = m[1].slice(1);
      return /\/page-/.test(f) ? String(bundle[f]!.source).split('\n').join(' ') : m[1].replace('/assets/', '');
    });
    return { bundle, seen, files: Object.keys(bundle).filter((f) => f.endsWith('.css') && !f.includes('/page-')).map((f) => f.replace('assets/', '')).sort() };
  }

  test('the leading ones nearly every page links in one file, the page\'s others in a second, in their order; the joined files are gone', () => {
    const { seen, files, bundle } = run({
      'index.html': [link('base.css'), link('app.css'), link('b.css'), link('a.css')],
      'two.html': [link('base.css'), link('app.css'), link('a.css'), link('b.css')],
      'three.html': [link('base.css'), link('app.css'), link('c.css')],
      // (a page with styles of its own alone does not undo the others' shared file)
      '404.html': [link('gone.css')],
    });
    expect(seen('index.html')).toEqual(['base{} app{}', 'b{} a{}']);
    expect(seen('two.html')).toEqual(['base{} app{}', 'a{} b{}']);
    expect(seen('three.html')).toEqual(['base{} app{}', 'c.css']);
    expect(seen('404.html')).toEqual(['gone.css']);
    // the shared file is one file; the links left are as they were
    expect(Object.keys(bundle).filter((f) => f.includes('/page-'))).toHaveLength(3);
    expect(String(bundle['three.html']!.source)).toMatch(/<head>\n {2}<link rel="stylesheet" href="\/assets\/page-[\w-]{8}\.css">\n {2}<link rel="stylesheet" href="\/assets\/c\.css">\n<\/head><body><link rel="stylesheet" href="\/assets\/body\.css">/);
    expect(files).toEqual(['body.css', 'c.css', 'gone.css']);
  });

  test('the ones nearly every page links are joined apart from the others where they come last too; between two others, with them', () => {
    const { seen } = run({ 'index.html': [link('a.css'), link('b.css'), link('base.css'), link('app.css')], 'two.html': [link('c.css'), link('base.css'), link('app.css')], 'three.html': [link('d.css'), link('base.css'), link('app.css'), link('e.css')], 'four.html': [link('base.css'), link('app.css')] });
    expect(seen('index.html')).toEqual(['a{} b{}', 'base{} app{}']);
    expect(seen('four.html')).toEqual(['base{} app{}']);
    expect(seen('two.html')).toEqual(['c.css', 'base{} app{}']);
    expect(seen('three.html')).toEqual(['d{} base{} app{} e{}']);
  });

  test('one that nearly every page links, but each after others of its own, is joined with those', () => {
    const { seen } = run({ 'index.html': [link('base.css'), link('app.css')], 'two.html': [link('base.css'), link('a.css'), link('app.css'), link('b.css')], 'three.html': [link('base.css'), link('app.css'), link('c.css')], 'four.html': [link('base.css'), link('d.css'), link('app.css'), link('e.css')] });
    expect(seen('index.html')).toEqual(['base.css', 'app.css']);
    expect(seen('two.html')).toEqual(['base.css', 'a{} app{} b{}']);
    expect(seen('three.html')).toEqual(['base.css', 'app{} c{}']);
  });

  test('one page: all of them in one file', () => expect(run({ 'index.html': [link('a.css'), link('b.css'), link('c.css')] }).seen('index.html')).toEqual(['a{} b{} c{}']));

  test('not across a <style>, another origin\'s stylesheet, or other attributes; a script between two is no matter', () => {
    const { seen } = run({ 'index.html': [link('a.css'), '<style>p{}</style>', link('b.css'), '<script src="/x.js"></script>', link('c.css'), link('https://cdn.example/x.css'), link('d.css'), link('e.css', ' media="print"'), link('f.css', ' media="print"')] });
    expect(seen('index.html')).toEqual(['a.css', '<style>', 'b{} c{}', 'https://cdn.example/x.css', 'd.css', 'e{} f{}']);
  });

  test('a link in a comment, a <noscript> or a <template> is not the page\'s', () => {
    const html = [link('a.css'), `<!-- ${link('old.css')} -->`, `<template>${link('t.css')}</template>`, link('b.css'), `<noscript>${link('n.css')}</noscript>`, link('c.css')];
    const { bundle } = run({ 'index.html': html });
    const out = String(bundle['index.html']!.source);
    for (const same of [html[1]!, html[2]!, html[4]!, html[5]!]) expect(out).toContain(same);
    expect(out).not.toMatch(/\/[ab]\.css/);
  });

  test('a stylesheet with a rule that must come first starts a file', () =>
    expect(run({ 'index.html': [link('a.css'), link('b.css'), link('c.css')] }, { css: { 'b.css': '@import "x.css";b{}' } }).seen('index.html')).toEqual(['a.css', '@import "x.css";b{} c{}']));

  test('the stylesheet of a chunk loaded on demand stays a file of its own, one its imports bring too', () => {
    const chunk = (fileName: string, more: Partial<BundleFile>): BundleFile => ({ type: 'chunk', fileName, code: '', ...more });
    const { seen, files } = run({ 'index.html': [link('a.css'), link('b.css'), link('lazy.css'), link('c.css'), link('d.css')] }, {
      chunks: [chunk('entry.js', { dynamicImports: ['dialog.js'] }), chunk('dialog.js', { imports: ['shared.js'] }), chunk('shared.js', { viteMetadata: { importedCss: new Set(['assets/lazy.css']) } })],
    });
    expect(seen('index.html')).toEqual(['a{} b{}', 'lazy.css', 'c{} d{}']);
    expect(files).toEqual(['body.css', 'lazy.css']);
  });

  test('a joined file that a manifest or the bundle still names stays', () => {
    const pages = { 'index.html': [link('a.css'), link('b.css')] };
    expect(run(pages, { keep: true }).files).toEqual(['a.css', 'b.css', 'body.css']);
    expect(run(pages, { chunks: [{ type: 'chunk', fileName: 'x.js', code: 'fetch("/assets/b.css")' }] }).files).toEqual(['b.css', 'body.css']);
  });
});

describe('in a build', () => {
  const src = resolve(__dirname, '../../src');
  const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
  const dir = mkdtempSync(join(tmpdir(), 'sinter-merge-sheets-')), root = join(dir, 'app'), out = join(dir, 'dist');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  beforeAll(async () => {
    const put = (f: string, s: string) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), s); };
    const page = (own: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${own}</title><link rel="stylesheet" href="/src/base.css"><link rel="stylesheet" href="/src/${own}.css"></head><body>${body}</body></html>`;
    put('src/base.css', 'p { color: rgb(1, 1, 1); margin: 0 }\n');
    put('src/one.css', 'body p { color: rgb(2, 2, 2) }\n');
    put('src/two.css', 'body p { color: rgb(3, 3, 3) }\n');
    put('src/components/box-a.html', '<template><p id="in">In a box</p></template>\n<style>#in { color: rgb(5, 5, 5) }</style>');
    put('index.html', page('one', '<main data-sn-state="{ n: 1 }"><p id="p" data-sn-text="n"></p><button data-sn-on-click="n += 10">+</button></main><a href="/two/">Two</a><box-a></box-a>'));
    put('two.html', page('two', '<main data-sn-state="{ n: 2 }"><p id="p" data-sn-text="n"></p><button data-sn-on-click="n += 10">+</button></main><a href="/">One</a>'));
    put('three.html', page('two', '<p id="p">3</p>'));
    await build({ root, logLevel: 'silent', plugins: [sinter({ swap: true })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: ['index.html', 'two.html', 'three.html'].map((f) => join(root, f)) } } });
  }, 60_000);

  const PAGES = ['index.html', 'two/index.html', 'three/index.html'];
  const head = (f: string) => [...readFileSync(join(out, f), 'utf8').split('</head>')[0]!.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);

  test('every stylesheet a page links is there, no file of the build is without one, and the list for swaps names them', () => {
    const files = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.css')).map((f) => `/assets/${f}`).sort(), linked = [...new Set(PAGES.flatMap(head))].sort();
    expect(files).toEqual(linked);
    for (const f of PAGES) expect(head(f).length, f).toBe(1);
    const list = readFileSync(join(out, 'assets', readdirSync(join(out, 'assets')).find((f) => /^pages-.*\.json$/.test(f))!), 'utf8');
    for (const f of linked) expect(list).toContain(f);
  });

  test('in a browser: each page\'s styles, on a load and after a swap', async () => {
    const site = http((req, res) => {
      try {
        const path = req.url!.replace(/\/$/, '/index.html'), body = readFileSync(join(out, path));
        res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.json') ? 'application/json' : 'text/html');
        res.end(body);
      } catch { res.statusCode = 404; res.end(); }
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    const browser = await chromium!.launch();
    try {
      const tab = await browser.newPage(), base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
      const color = (s: string) => tab.evaluate((x) => getComputedStyle(document.querySelector(x)!).color, s);
      await tab.goto(base + '/');
      expect(await color('#p')).toBe('rgb(2, 2, 2)');
      expect(await color('#in')).toBe('rgb(5, 5, 5)');
      await tab.evaluate(() => { (window as any).same = true; });
      await tab.click('a');
      await tab.waitForFunction(() => document.querySelector('#p')?.textContent === '2');
      expect(await color('#p')).toBe('rgb(3, 3, 3)');
      await tab.click('a');
      await tab.waitForFunction(() => document.querySelector('#p')?.textContent === '1');
      expect(await color('#p')).toBe('rgb(2, 2, 2)');
      expect(await color('#in')).toBe('rgb(5, 5, 5)');
      expect(await tab.evaluate(() => (window as any).same)).toBe(true);
    } finally { await browser.close(); site.close(); }
  }, 30_000);
});
