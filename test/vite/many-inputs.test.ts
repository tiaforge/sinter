// @vitest-environment node
// A site of more than 1,000 pages from a template (`data-sn-for` on `<html>`): Vite lists the names of all inputs for each page
// it reads, so while it does it is shown the app's own (vite.ts, `allInputs`). A plugin sees all of them at the end, each
// page is written as in a small site, a link with another page's name included.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, type ResolvedConfig } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-many-inputs-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function site(n: number) {
  const root = join(tmp, `s${n}`), out = join(root, 'dist'), seen = { reading: new Set<number>(), end: 0 };
  mkdirSync(join(root, 'posts'), { recursive: true });
  for (let i = 0; i < n; i++) writeFileSync(join(root, `posts/p${i}.json`), JSON.stringify({ title: `Post ${i}` }));
  writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><a href="/post/p0">First</a></body></html>');
  writeFileSync(join(root, 'post.html'), `<!doctype html><html lang="en" data-sn-path="/post/:slug" data-sn-for="post in posts"><head><meta charset="utf-8"><title data-sn-text="post.title"></title><link rel="alternate" href="post/p1"></head><body><sn-resource name="posts" src="file:./posts/*.json" type="any"></sn-resource><h1 data-sn-text="post.title"></h1></body></html>`);
  let config!: ResolvedConfig;
  const names = () => Object.keys(config.build.rolldownOptions.input as object);
  await build({
    root, logLevel: 'silent', resolve: { alias }, build: { outDir: out, rollupOptions: { input: { home: join(root, 'index.html'), post: join(root, 'post.html') } } },
    plugins: [sinter({ typecheck: false }), {
      name: 'reads-inputs', configResolved(c) { config = c; },
      transform(_code, id) { if (id.endsWith('.html')) seen.reading.add(names().length); return null; },
      generateBundle() { seen.end = names().length; },
    }],
  });
  return { out, seen };
}

test('more than 1,000 pages: Vite reads them beside the app\'s own inputs, a plugin has them all at the end; fewer: as they are', async () => {
  const [many, few] = [await site(1001), await site(3)];
  expect([[...many.seen.reading], many.seen.end]).toEqual([[2], 1002]);
  expect([[...few.seen.reading], few.seen.end]).toEqual([[4], 4]);
  expect(readdirSync(join(many.out, 'post')).length).toBe(1001);
  expect(existsSync(join(many.out, 'index.html'))).toBe(true);
  for (const i of [0, 2]) expect(readFileSync(join(many.out, `post/p${i}.html`), 'utf8')).toBe(readFileSync(join(few.out, `post/p${i}.html`), 'utf8'));
}, 120_000);
