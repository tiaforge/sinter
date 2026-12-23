// @vitest-environment node
// `sinter({ compiler })`: the pages are compiled by the compiler given, in builds and in dev, and a build with sinter's own
// `compile()` given that way writes the files it writes without the option.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';
import sinter, { type PageCompiler, type SinterOptions } from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const { version } = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { version: string };
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-compiler-option-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

const root = join(tmp, 'app');
mkdirSync(join(root, 'src'), { recursive: true });
mkdirSync(join(root, 'posts'));
writeFileSync(join(root, 'src/sinter.helpers.js'), "export const slug = (s) => s.toLowerCase().replace(/ /g, '-');\n");
for (const n of ['a', 'b']) writeFileSync(join(root, `posts/${n}.md`), `---\ntitle: Post ${n}\n---\nText\n`);
const page = (body: string, on = '') => `<!doctype html><html lang="en"${on}><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
writeFileSync(join(root, 'index.html'), page('<main data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button><p data-sn-text="slug(\'Hello World\')"></p><a href="/items.html">Items</a></main>'));
writeFileSync(join(root, 'items.html'), page('<sn-resource name="items" src="/api/items" type="any"></sn-resource><template data-sn-for="x in items" data-sn-key="x.id"><p data-sn-text="x.name"></p></template><a href="/">Home</a>'));
writeFileSync(join(root, 'post.html'), page('<sn-resource name="posts" src="file:/posts/*.md" type="any"></sn-resource><h1 data-sn-text="post.title"></h1>', ' data-sn-path="/post/:slug" data-sn-for="post in posts"'));

const counted = () => {
  const pages: string[] = [];
  const compiler: PageCompiler = { name: 'counted', sinter: version, compile: (html, o) => { if (!o.describeOnly) pages.push(relative(root, o.file)); return compile(html, o); } };
  return { pages, compiler };
};
async function run(out: string, options: SinterOptions) {
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, ...options })], build: { outDir: join(tmp, out), emptyOutDir: true } });
  return Object.fromEntries(walk(join(tmp, out)).map((f) => [relative(join(tmp, out), f), readFileSync(f, 'utf8')]));
}

test('a build compiles every page with it, into the same files', async () => {
  const c = counted();
  const own = await run('own', {}), given = await run('given', { compiler: c.compiler });
  expect(c.pages.sort()).toEqual(['index.html', 'items.html', 'post.html', 'post.html']);
  expect(own['index.html']).toContain('<p>hello-world</p>');
  expect(Object.keys(own)).toContain('post/a.html');
  expect(given).toEqual(own);
}, 60_000);

test('the dev server compiles with it', async () => {
  const c = counted();
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, compiler: c.compiler })], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'mpa', optimizeDeps: { noDiscovery: true } });
  try { await server.transformIndexHtml('/index.html', readFileSync(join(root, 'index.html'), 'utf8')); } finally { await server.close(); }
  expect(c.pages).toContain('index.html');
}, 60_000);

test('refused: what is no compiler, and one of another version', () => {
  expect(() => sinter({ compiler: 'rust' as never })).toThrow(/takes a compiler, `\{ name, sinter, compile \}`/);
  expect(() => sinter({ compiler: { name: 'old', sinter: '0.1.0', compile } })).toThrow(`\`old\` compiles as sinter 0.1.0, and this is sinter ${version}`);
});
