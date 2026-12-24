// @vitest-environment node
// A build that compiles its pages in worker threads (src/compile-pool.ts, `SN_THREADS`) writes the files, and says the
// warnings, that it writes compiling them on its own thread: what the options' functions do (helpers, message formatting,
// images, files) is done there, and a page a worker cannot do is compiled there too.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { CompilePool, threadsFor } from '../../src/compile-pool.js';
import { compile, describedPrefetch, moduleWith } from '../../src/compiler/index.js';
import type { CompileOptions } from '../../src/compiler/types.js';
import { hashOf } from '../../src/fold-cross.js';
import { memo } from '../../src/memo.js';
import { loadHelpers } from '../../src/helpers-node.js';
import sinter, { type SinterOptions } from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-compile-pool-'));
mkdirSync(join(tmp, 'node_modules'));
symlinkSync(resolve(__dirname, '../../node_modules/typescript'), join(tmp, 'node_modules/typescript'), 'dir');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => { delete process.env.SN_THREADS; vi.restoreAllMocks(); });
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const page = (body: string, on = '', head = '') => `<!doctype html><html lang="en"${on}><head><meta charset="utf-8"><title>t</title>${head}</head><body>${body}</body></html>`;

let sites = 0;
function site(files: Record<string, string>) {
  const root = join(tmp, `site-${sites++}`);
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  for (const [f, s] of Object.entries(files)) put(f, s);
  return { root, put };
}
async function run(root: string, threads: string, options: SinterOptions = {}) {
  process.env.SN_THREADS = threads;
  const jobs = vi.spyOn(CompilePool.prototype, 'compile'), said: string[] = [];
  for (const k of ['warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((m: unknown) => { said.push(String(m)); });
  const out = join(tmp, 'out', relative(tmp, root), threads);
  let failed = '';
  try { await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, ...options })], build: { outDir: out, emptyOutDir: true } }); } catch (e) { failed = String((e as Error).message).replaceAll(out, 'OUT'); }
  const n = jobs.mock.calls.length, here = [...new Set(jobs.mock.contexts as CompilePool[])].reduce((a, p) => a + p.here, 0);
  vi.restoreAllMocks();
  return { jobs: n, here, failed, said: said.sort(), files: failed ? {} : Object.fromEntries(walk(out).map((f) => [relative(out, f), readFileSync(f, 'latin1')])) };
}
/** `here`: the pages no thread can do */
async function both(root: string, options?: () => SinterOptions, compiledHere = 0) {
  const here = await run(root, '0', options?.()), away = await run(root, '2', options?.());
  expect(here.jobs).toBe(0);
  expect(away.jobs).toBeGreaterThan(0);
  expect(away.here).toBe(compiledHere);
  // (which page fails first is not the same from one build to the next)
  const errors = (m: string) => [...new Set(m.match(/\S+ (?:error|warning) SN\d+ .*/g) ?? [m])].sort();
  expect(errors(away.failed)).toEqual(errors(here.failed));
  expect(away.files).toEqual(here.files);
  expect(away.said).toEqual(here.said);
  return away;
}

const HELPERS = `
export const up = (s) => s.toUpperCase();
export const when = (s) => new Date(s);
export const bad = (s) => { throw new TypeError('no ' + s); };
export const words = (s) => ({ list: s.split(' '), none: undefined, zero: -0 });
`;
const BLOG = {
  'src/sinter.helpers.js': HELPERS,
  'src/components/post-card.html': '<template data-sn-props="{ post: { title: string } }"><article><h2 data-sn-text="up(post.title)"></h2></article></template><style>article { color: red }</style>',
  'src/a.css': 'p { margin: 0 }\n',
  ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`posts/p${i}.md`, `---\ntitle: Post number ${i}\ntags: [a, b${i}]\n---\nText ${i} with "quotes" and <b>markup</b>\n`])),
  'index.html': page('<main data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button><p data-sn-text="bad(\'x\')"></p><p data-sn-text="when(\'2020-01-01\').getTime()"></p><template data-sn-for="w in words(\'a b c\').list"><i data-sn-text="w"></i></template></main><a href="/items/">Items</a>', '', '<link rel="stylesheet" href="/src/a.css">'),
  'items.html': page('<sn-resource name="items" src="/api/items" type="any"></sn-resource><template data-sn-for="x in items" data-sn-key="x.id"><p data-sn-text="x.name"></p></template><a href="/">Home</a>'),
  'post.html': page('<sn-resource name="posts" src="file:/posts/*.md" type="any"></sn-resource><post-card data-sn-with="{ post }"></post-card><nav><template data-sn-for="p in posts"><a data-sn-attr="{ href: `/post/${p.slug}` }" data-sn-class="{ here: p.slug === post.slug }" data-sn-text="p === post ? \'this\' : up(p.title)"></a></template></nav>', ' data-sn-path="/post/:slug" data-sn-for="post in posts"'),
};

describe('a build compiles its pages in threads', () => {
  test('pages, a template\'s entries, helpers: the same files', async () => {
    const { root } = site(BLOG);
    const r = await both(root);
    expect(r.failed).toBe('');
    expect(Object.keys(r.files).filter((f) => f.startsWith('post/'))).toHaveLength(7);
    expect(r.files['post/p3/index.html'] ?? r.files['post/p3.html']).toContain('POST NUMBER 3');
  }, 120_000);

  test('a content module\'s collections and its messages', async () => {
    const { root } = site({
      'src/sinter.content.js': "import { collection } from '@tiaforge-ui/sinter/content';\nexport const posts = collection({ key: 'id', load: () => [1, 2, 3].map((id) => ({ id: `p${id}`, title: `Post ${id}`, tags: ['x', `t${id}`] })) });\n",
      'post.html': page('<sn-resource name="posts" src="content:posts" type="any"></sn-resource><h1 data-sn-text="post.title"></h1><template data-sn-for="p in posts"><a data-sn-attr="{ href: `/post/${p.id}` }" data-sn-text="p === post ? \'this\' : p.title"></a></template>', ' data-sn-path="/post/:id" data-sn-for="post in posts"'),
      'index.html': page('<sn-resource name="posts" src="content:posts" type="any"></sn-resource><template data-sn-for="p in posts"><a data-sn-attr="{ href: `/post/${p.id}` }" data-sn-text="p.title"></a></template>'),
    });
    const r = await both(root);
    expect(r.failed).toBe('');
  }, 120_000);

  test('with typecheck on, and with a type error', async () => {
    const { root, put } = site(BLOG);
    expect((await both(root, () => ({ typecheck: true }))).failed).toBe('');
    put('src/sinter.helpers.ts', 'export const up = (s: number): string => String(s);\n');
    rmSync(join(root, 'src/sinter.helpers.js'));
    put('index.html', page('<p data-sn-text="up(\'x\')"></p>'));
    expect((await both(root, () => ({ typecheck: true }))).failed).toMatch(/type error/);
  }, 240_000);

  test('a helper whose result depends on the calls before it fails the build, as on the build\'s thread', async () => {
    const { root } = site({ ...BLOG, 'src/sinter.helpers.js': `${HELPERS}const kept = { ids: {}, n: 0 };\nexport const idOf = (s) => (kept.ids[s] ??= ++kept.n);\n`, 'post.html': page('<sn-resource name="posts" src="file:/posts/*.md" type="any"></sn-resource><b data-sn-text="idOf(post.title)"></b>', ' data-sn-path="/post/:slug" data-sn-for="post in posts"') });
    for (const threads of ['0', '2']) expect((await run(root, threads)).failed, threads).toMatch(/SN534.*idOf\(\)/);
  }, 120_000);

  test('a page that does not compile fails the build with the same words', async () => {
    const { root } = site({ ...BLOG, 'items.html': page('<p data-sn-text="a +"></p><nope-nope></nope-nope>') });
    expect((await both(root)).failed).not.toBe('');
  }, 120_000);

  test('incremental: the pages are kept, and compiled again where a file changed', async () => {
    const { root, put } = site(BLOG);
    const plain = await run(root, '0');
    expect((await run(root, '2', { incremental: true })).files).toEqual(plain.files);
    const kept = await run(root, '2', { incremental: true });
    expect(kept.files).toEqual(plain.files);
    put('posts/p3.md', '---\ntitle: Another\n---\nText\n');
    const now = await run(root, '2', { incremental: true });
    expect(now.files).toEqual((await run(root, '0')).files);
    expect(now.files).not.toEqual(plain.files);
    put('src/components/post-card.html', '<template data-sn-props="{ post: { title: string } }"><section data-sn-text="post.title"></section></template>');
    expect((await run(root, '2', { incremental: true })).files).toEqual((await run(root, '0')).files);
  }, 240_000);
});

describe('one page', () => {
  const base = (o: Partial<CompileOptions> = {}): CompileOptions => ({ file: '/app/index.html', root: '/app', readFile: (f) => { throw new Error(`ENOENT: ${f}`); }, helpers: { module: null, names: [], namespaces: {} }, dev: false, prerender: true, moduleSrc: '/m.js', ...o });
  const pools: CompilePool[] = [];
  const pool = () => { const p = new CompilePool(1, compile, 0); pools.push(p); return p; };
  afterEach(() => { for (const p of pools.splice(0)) p.stop(); });

  test('a helper that gives one frozen object is asked once for the compiler\'s two calls', async () => {
    let calls = 0;
    const tree = memo((s: string) => { calls++; return { all: [s, s] }; });
    let asked = 0;
    const o = base({ helpers: { module: '/src/h.js', names: ['tree'], namespaces: {} }, helperValues: { tree: (s: string) => { asked++; return tree(s); } }, helperFold: new Map([['tree', { fold: true }]]) as never });
    const html = page('<template data-sn-for="x in tree(\'a\').all"><i data-sn-text="x"></i></template>');
    const out = await pool().compile(html, o);
    expect(out).toEqual(compile(html, o));
    expect(out.html).toContain('<i>a</i><i>a</i>');
    expect([calls, asked]).toEqual([1, 4]);
  });

  test('its thread runs the helpers itself, from the code the build ran: modules that share one, a package of Node\'s', async () => {
    const { root } = site({
      'src/h.js': "import { a } from './a.js';\nimport { b } from './b.js';\nexport const both = (s) => ({ all: [a(s), b(s)] });\nexport const isBad = () => { throw new TypeError('no'); };\n",
      'src/a.js': "import { join } from 'node:path';\nimport { up } from './up.js';\nexport const a = (s) => up(join(s, 'a'));\n",
      'src/b.js': "import { up } from './up.js';\nexport const b = (s) => up(s + 'b');\n",
      'src/up.js': 'export const up = (s) => s.toUpperCase();\n',
    });
    const h = await loadHelpers({ root, helpersFile: join(root, 'src/h.js'), manifest: { module: '/src/h.js', names: ['both', 'isBad'], namespaces: {} }, configFile: false });
    expect(h.error).toBe(null);
    let asked = 0;
    const here = h.module as Record<string, (...a: unknown[]) => unknown>, log: unknown[] = [];
    const o = base({ helpers: { module: '/src/h.js', names: ['both', 'isBad'], namespaces: {} }, helperValues: { both: (s: string) => { asked++; return here.both!(s); }, isBad: () => { asked++; return here.isBad!(); } }, helperFold: new Map([['both', { fold: true }], ['isBad', { fold: true }]]) as never, foldLog: (...a) => { log.push(a); } });
    const html = page('<template data-sn-for="x in both(\'x\').all"><i data-sn-text="x"></i></template><p data-sn-text="isBad()"></p>'), p = pool();
    p.ownHelpers(h.code!);
    const out = await p.compile(html, o);
    expect(asked).toBe(0);
    expect(p.here).toBe(0);
    expect(out.html).toContain('<i>X/A</i><i>XB</i>');
    expect(log).toEqual([['both', [{ v: 'x' }], `#${hashOf('j{"all":["X/A","XB"]}')}`, 0]]);
    expect(out).toEqual(compile(html, o));
    // (code that does not run there: the build's thread is asked)
    asked = 0;
    const q = pool();
    q.ownHelpers({ ...h.code!, modules: [] });
    expect(await q.compile(html, o)).toEqual(out);
    expect(asked).toBeGreaterThan(0);
  });

  test('a page described from its compile, and its module written again with another `prefetch`', async () => {
    const html = page('<sn-resource name="items" src="/api/items" type="any"></sn-resource><template data-sn-for="x in items"><p data-sn-text="x.name"></p></template>'), p = pool();
    for (const prefetch of [null, '/virtual/prefetch']) {
      const o = base({ prefetchLater: true, prefetch }), out = await p.compile(html, o), own = compile(html, o);
      expect(out).toEqual(own);
      expect(p.describedPrefetch(out)).toEqual(describedPrefetch(own));
      for (const want of [null, '/virtual/prefetch']) expect(p.moduleWith(out, want)).toEqual(moduleWith(own, want));
    }
  });

  test('a few pages asked for while no thread runs are compiled here; more start the threads, and then every page is theirs', async () => {
    let here = 0;
    const p = new CompilePool(2, (h, o) => { here++; return compile(h, o); }, 3), html = page('<p data-sn-text="1 + 1"></p>'), own = compile(html, base());
    pools.push(p);
    const ask = async (n: number) => { const was = here; expect(await Promise.all(Array.from({ length: n }, () => p.compile(html, base())))).toEqual(Array.from({ length: n }, () => own)); return here - was; };
    expect([await ask(1), await ask(3), await ask(4), await ask(1)]).toEqual([1, 3, 0, 0]);
    // (stopped before any is compiled: here too, and none is left waiting)
    p.stop();
    const last = p.compile(html, base());
    p.stop();
    expect(await last).toEqual(own);
    expect(p.here).toBe(1);
  });

  test('an option that cannot be copied, a compile that throws, a stopped pool: compiled here', async () => {
    const p = pool(), html = page('<p data-sn-text="1 + 1"></p>'), odd = base({ complexity: { max: () => 1 } as never });
    expect(await p.compile(html, odd)).toEqual(compile(html, odd));
    const broken = base({ helperValues: {}, componentCss: () => { throw new Error('no sheet'); }, readFile: (f) => { if (f.endsWith('/x-y.html')) return '<template><b>x</b></template><style>b { color: red }</style>'; throw new Error('ENOENT'); } }), used = page('<x-y></x-y>');
    let own = '';
    try { compile(used, broken); } catch (e) { own = (e as Error).message; }
    if (own) await expect(p.compile(used, broken)).rejects.toThrow(own); else expect(await p.compile(used, broken)).toEqual(compile(used, broken));
    const late = p.compile(html, base());
    p.stop();
    expect((await late).html).toContain('<p>2</p>');
    expect((await p.compile(html, base())).html).toContain('<p>2</p>');
  });

  test('a file is asked for once a build, one that is not there too, and the build is told each page read it', async () => {
    const p = pool(), html = page('<x-y></x-y>'), asked: string[] = [];
    const o = base({ readFile: (f) => { asked.push(f); if (f.endsWith('/components/x-y.html')) return '<template><b>x</b></template>'; throw new Error(`ENOENT: ${f}`); } });
    const first = await p.compile(html, o), files = new Set(asked), told = new Set<string>();
    asked.length = 0;
    expect(await p.compile(html, o, (f) => { told.add(f); })).toEqual(first);
    expect(asked).toEqual([]);
    // (the component is compiled already; that no layout has its name is looked up for each page)
    expect([...told]).toEqual(['/app/src/layouts/x-y.html']);
    expect(p.here).toBe(0);
    // another build looks again
    p.begin(0, []);
    await p.compile(html, o);
    expect(new Set(asked)).toEqual(files);
  });

  test('the files a build has read are given to the threads, which do not ask for them; the build is still told', async () => {
    const p = new CompilePool(2, compile, 3), html = page('<x-y></x-y>'), asked: string[] = [], threads = () => (p as unknown as { threads: unknown[] }).threads.length;
    pools.push(p);
    const files: Record<string, string> = { '/app/src/components/x-y.html': '<template><b>x</b></template>' };
    const o = base({ readFile: (f) => { asked.push(f); if (f in files) return files[f]!; throw new Error(`ENOENT: ${f}`); } });
    // few pages: no thread is started for them
    p.begin(3, Object.entries(files));
    expect(threads()).toBe(0);
    // many: before the first of them is there
    p.begin(100, Object.entries(files));
    expect(threads()).toBe(2);
    const told = new Set<string>(), all = async () => Promise.all(Array.from({ length: 8 }, () => p.compile(html, o, (f) => { told.add(f); })));
    for (const out of await all()) expect(out.html).toContain('<b>x</b>');
    expect(p.here).toBe(0);
    expect(asked).not.toContain('/app/src/components/x-y.html');
    expect(told).toContain('/app/src/components/x-y.html');
    // the next build has read another text
    files['/app/src/components/x-y.html'] = '<template><b>y</b></template>';
    p.begin(100, Object.entries(files));
    for (const out of await all()) expect(out.html).toContain('<b>y</b>');
    expect([p.here, threads()]).toEqual([0, 2]);
    // and the one after it none: asked for
    p.begin(100, []);
    await all();
    expect(asked).toContain('/app/src/components/x-y.html');
  });

  test('a worker woken before its answer is there waits on', async () => {
    const p = pool(), html = page('<x-y></x-y><p data-sn-text="up(\'a\')"></p>');
    // (as the notice of an earlier answer does when it comes late)
    const early = () => { for (const t of (p as unknown as { threads: Array<{ lock: Int32Array }> }).threads) Atomics.notify(t.lock, 0); const until = Date.now() + 20; while (Date.now() < until); };
    const o = base({ readFile: (f) => { early(); if (f.endsWith('/components/x-y.html')) return '<template><b>x</b></template>'; throw new Error('ENOENT'); }, helpers: { module: '/src/h.js', names: ['up'], namespaces: {} }, helperValues: { up: (s: string) => { early(); return s.toUpperCase(); } }, helperFold: new Map([['up', { fold: true }]]) as never });
    const out = await p.compile(html, o);
    expect(p.here).toBe(0);
    expect(out).toEqual(compile(html, o));
    expect(out.html).toContain('<b>x</b><p>A</p>');
  });

  test('how many threads: none under vitest unless asked', () => {
    expect(threadsFor(10_000)).toBe(0);
    process.env.SN_THREADS = '3';
    expect(threadsFor(1)).toBe(3);
    process.env.SN_THREADS = '0';
    expect(threadsFor(10_000)).toBe(0);
  });
});
