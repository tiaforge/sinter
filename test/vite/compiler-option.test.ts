// @vitest-environment node
// `sinter({ compiler })`: the pages are compiled by the compiler given, in builds and in dev, and a build with sinter's own
// `compile()` given that way writes the files it writes without the option.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createServer, type Plugin } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import { compile } from '../../src/compiler/index.js';
import { hashOf } from '../../src/fold-cross.js';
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
async function run(out: string, options: SinterOptions, plugins: Plugin[] = []) {
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, ...options }), plugins], build: { outDir: join(tmp, out), emptyOutDir: true } });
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

// a server that notes what it was given, and a compiler that logs its helper calls as made there
test('a compiler\'s helpers in a thread of their own: it is given them there, and its calls are checked', async () => {
  const module = join(tmp, 'serve.mjs'), note = join(tmp, 'served.json');
  writeFileSync(module, `import { writeFileSync } from 'node:fs';\nexport const serve = (h, id, hashOf) => writeFileSync(${JSON.stringify(note)}, JSON.stringify([id, h.slug('A B'), hashOf('x')]));\n`);
  process.env.SN_CROSS_LATE = '1';
  process.env.SN_THREADS = '2';
  try {
    const own = await run('own', {}), asked = new Set<number | undefined>();
    // (a build this small can be over before the thread has loaded the helpers)
    const served = () => vi.waitFor(() => { if (!existsSync(note)) throw new Error('the helpers are not served'); }, { timeout: 30_000 });
    const compiler = (hash: (r: string) => string): PageCompiler => ({
      name: 'threads', sinter: version, compile, helperThread: pathToFileURL(module).href,
      compileAsync: async (html, o, helpers) => { asked.add(helpers); if (helpers) await served(); return compile(html, { ...o, foldLog: (key, args, r, id) => o.foldLog!(key, args, `#${hash(r)}`, id) }); },
    });
    expect(await run('threads', { compiler: compiler(hashOf) })).toEqual(own);
    const [id, slug, hash] = JSON.parse(readFileSync(note, 'utf8')) as [number, string, string];
    expect([...asked]).toEqual([id]);
    expect([slug, hash]).toEqual(['a-b', hashOf('x')]);
    await expect(run('wrong', { compiler: compiler(() => 'other') })).rejects.toThrow(/slug/);
    // few pages: no thread for them
    asked.clear();
    process.env.SN_THREADS = '0';
    await run('few', { compiler: compiler(hashOf) });
    expect([...asked]).toEqual([undefined]);
  } finally { delete process.env.SN_CROSS_LATE; delete process.env.SN_THREADS; }
}, 60_000);

test('a template\'s list read for the build\'s config is kept, unless a file changed or came since', async () => {
  const lists = async (out: string, between = () => {}) => {
    let n = 0;
    const compiler: PageCompiler = { name: 'lists', sinter: version, compile: (html, o) => { if (o.describeOnly && o.file.endsWith('post.html')) n++; return compile(html, o); } };
    await run(out, { compiler }, [{ name: 'between', options: { order: 'pre', handler() { between(); return null; } } }]);
    return n;
  };
  await new Promise((ok) => setTimeout(ok, 2100));
  const kept = await lists('kept');
  const changed = await lists('changed', () => writeFileSync(join(root, 'posts/a.md'), '---\ntitle: Changed\n---\nText\n'));
  expect(changed).toBe(kept + 1);
  await new Promise((ok) => setTimeout(ok, 2100));
  let once = false;
  const added = await lists('added', () => { if (!once) writeFileSync(join(root, 'posts/c.md'), '---\ntitle: Post c\n---\nText\n'); once = true; });
  expect(added).toBe(kept + 1);
  rmSync(join(root, 'posts/c.md'));
}, 60_000);

test('hooks that a build has no use for are left out, and are there for one that has', async () => {
  const held = async (options: SinterOptions, files: Record<string, string> = {}) => {
    const at = join(tmp, `hooks-${Object.keys(files).length}`);
    for (const [f, s] of Object.entries({ 'index.html': page('<p>text</p>'), ...files })) { mkdirSync(join(at, f, '..'), { recursive: true }); writeFileSync(join(at, f), s); }
    const plugins = sinter({ typecheck: false, ...options });
    await build({ root: at, logLevel: 'silent', resolve: { alias }, plugins, build: { outDir: join(tmp, 'hooks-out'), emptyOutDir: true } });
    return (plugins as Plugin[]).flatMap((p) => (['renderChunk', 'augmentChunkHash', 'writeBundle'] as const).filter((h) => p[h]));
  };
  expect(await held({})).toEqual([]);
  expect(await held({ incremental: true })).toEqual(['writeBundle']);
  expect(await held({}, { 'src/sinter.content.js': "import { namespace } from '@tiaforge-ui/sinter/content';\nexport const msg = namespace({ name: 'msg', format: '/src/format.js', load: () => [{ id: 'hi', text: 'Hi' }] });\n", 'src/format.js': 'export const format = (entry) => entry.text;\n' })).toEqual(['renderChunk', 'augmentChunkHash']);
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
