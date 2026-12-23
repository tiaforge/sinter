// @vitest-environment node
// src/html-search.ts: Vite's HTML step finds each page's chunk in an index instead of searching the whole bundle. What it
// writes is the same with and without it: static pages, pages with their own code, shared code, stylesheets, nested pages.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, afterEach, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-html-search-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => { delete process.env.SN_HTML_SEARCH; });
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

const page = (title: string, body: string, head = '') => `<!doctype html><html lang="en"><head><title>${title}</title><link rel="stylesheet" href="/site.css">${head}</head><body>${body}</body></html>`;
const files: Record<string, string> = {
  'site.css': 'body { margin: 0 }',
  'own.css': '.own { color: red }',
  'extra.js': 'import "./shared.js"; console.log("extra");',
  'shared.js': 'console.log("shared");',
  'index.html': page('Home', '<h1>Home</h1>'),
  'about.html': page('About', '<p class="own">About</p>', '<link rel="stylesheet" href="/own.css">'),
  'counter.html': page('Counter', '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div>'),
  'blog/one.html': page('One', '<p>One</p>', '<script type="module" src="/extra.js"></script>'),
  'blog/two.html': page('Two', '<div data-sn-state="{ n: 1 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div>', '<script type="module" src="/shared.js"></script>'),
};

async function out(indexed: boolean) {
  if (!indexed) process.env.SN_HTML_SEARCH = '0';
  const outDir = join(tmp, indexed ? 'indexed' : 'searched');
  let step: { generateBundle?: unknown } | undefined;
  await build({
    root: tmp, configFile: false, logLevel: 'silent', resolve: { alias },
    plugins: [sinter({ typecheck: false }), { name: 'see', configResolved(c) { step = c.plugins.find((x) => x.name === 'vite:build-html'); } }],
    build: { outDir, emptyOutDir: true, rollupOptions: { input: Object.keys(files).filter((f) => f.endsWith('.html')).map((f) => join(tmp, f)) } },
  });
  delete process.env.SN_HTML_SEARCH;
  const hook = step!.generateBundle as { handler: unknown } | undefined;
  return { own: String(hook?.handler ?? hook).includes('Object.values(bundle).find('), files: Object.fromEntries(walk(outDir).map((f) => [relative(outDir, f), readFileSync(f, 'utf8')])) };
}

test('the output is the same as with the search of the whole bundle', async () => {
  for (const [f, s] of Object.entries(files)) { mkdirSync(dirname(join(tmp, f)), { recursive: true }); writeFileSync(join(tmp, f), s); }
  const indexed = await out(true), searched = await out(false);
  expect(Object.keys(indexed.files)).toEqual(expect.arrayContaining(['index.html', 'about/index.html', 'counter/index.html', 'blog/one/index.html', 'blog/two/index.html']));
  // (Vite's step is replaced only in the first; when Vite no longer searches, src/html-search.ts can go)
  expect([indexed.own, searched.own]).toEqual([false, true]);
  expect(indexed.files).toEqual(searched.files);
});
