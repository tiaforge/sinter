// @vitest-environment node
// Builds put the packages' modules that several pages import statically in one shared `vendor` chunk (src/vite.ts
// `vendorModule`): a package's (node_modules) and sinter's runtime; not a package one page imports (it stays in its
// page), a lazy package (its own chunk, loaded on first use), a module only `import()` loads (the rest of a swap) or the
// early runtime. Not when the app's config splits chunks itself. On a page whose head scripts paint first, the bundle's
// modulepreloads are at low priority.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter, { type SinterOptions } from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-vendor-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
const pkg = (name: string, body: string) => {
  put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', type: 'module', main: 'index.js' }));
  put(`node_modules/${name}/index.js`, body);
};
// (a resource whose URL reads the page's: the early script asks for it)
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body>
<sn-resource name="d" src="/api/d?q={$url.q}"></sn-resource>${body}
<ul><template data-sn-for="i in d.items"><li data-sn-text="i.name"></li></template></ul>
<section data-sn-state="{ open: false }"><button data-sn-on-click="open = !open">t</button><p data-sn-show="open">x</p></section></body></html>`;
const PAGES = ['a', 'b', 'c'];

// (no draw: it would render `wide(d.n)` early, which bundles the package into a's and b's early scripts)
async function run(out: string, options: SinterOptions = {}, rollupOptions: object = {}) {
  const dir = join(root, out);
  await build({ root, logLevel: 'silent', plugins: [sinter({ lazy: ['pkg-lazy'], swap: true, firstPaint: { draw: false }, ...options })], resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false, rollupOptions: { input: PAGES.map((n) => join(root, `${n}.html`)), ...rollupOptions } } });
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  const js = readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js'));
  /** a page's HTML, and its scripts: the files it names and every chunk they import statically */
  const of = (n: string) => {
    const html = read(`${n}/index.html`), seen = new Set<string>();
    const todo = [...html.matchAll(/<(?:script type="module"|link rel="modulepreload")[^>]*?(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((x) => x[1]!);
    while (todo.length) {
      const a = todo.pop()!;
      if (seen.has(a)) continue;
      seen.add(a);
      for (const x of read(a).matchAll(/(?:^|[;\n}])\s*import\s*(?:[\w{}\s,$*]+from\s*)?["']\.\/([^"']+\.js)["']/g)) todo.push(`assets/${x[1]}`);
    }
    return { html, files: [...seen], code: [...seen].map(read).join('\n') };
  };
  return { js, read, of };
}

let main: Awaited<ReturnType<typeof run>>;
beforeAll(async () => {
  pkg('pkg-wide', 'export function wide(n) { return "WIDE_BODY:" + n; }\n');
  pkg('pkg-solo', 'export function solo(n) { return "SOLO_BODY:" + n; }\n');
  pkg('pkg-lazy', 'export function words(s) { return "LAZY_BODY:" + String(s).split(" "); }\n');
  put('src/sinter.helpers.ts', `export { wide } from './lib/wide.ts';\nexport { solo } from './lib/solo.ts';\nexport * as lz from './lib/lz.ts';\n`);
  put('src/lib/wide.ts', `import { wide as w } from 'pkg-wide';\nexport const wide = (n: number) => w(n);\n`);
  put('src/lib/solo.ts', `import { solo as s } from 'pkg-solo';\nexport const solo = (n: number) => s(n);\n`);
  put('src/lib/lz.ts', `import { words as w } from 'pkg-lazy';\nexport const words = (s: string) => w(s);\n`);
  // a and b: the shared package, and a let that waits for the lazy one (sinter's lets feature); c: a package of its own
  put('a.html', page('<p data-sn-text="wide(d.n)"></p><main data-sn-let="{ w: lz.words(d.s) }"><p data-sn-text="w ?? \'later\'"></p></main>'));
  put('b.html', page('<p data-sn-text="wide(d.n)"></p><main data-sn-let="{ w: lz.words(d.t) }"><p data-sn-text="w ?? \'later\'"></p></main>'));
  put('c.html', page('<p data-sn-text="solo(d.n)"></p>'));
  main = await run('main');
}, 120_000);

test('the shared packages and sinter\'s runtime in one vendor chunk; a package one page imports, a lazy package, the rest of a swap elsewhere', () => {
  const vendor = main.js.filter((f) => f.startsWith('vendor-'));
  expect(vendor).toHaveLength(1);
  const v = main.read(`assets/${vendor[0]}`);
  expect(v).toContain('WIDE_BODY');
  expect(v).toMatch(/^function mount\(/m);
  // a feature a and b use (the lets of a lazy package's helper): shared, so with the rest
  expect(v).toMatch(/^\/\/ src\/lets\.ts$/m);
  expect(v).not.toContain('SOLO_BODY');
  expect(v).not.toContain('LAZY_BODY');
  expect(v).not.toMatch(/^\/\/ src\/(swap-run|vt-types|(runtime\/)?early[\w-]*)\.ts$/m);
  // every page loads the chunk with the page; the package of c's own is in c's page module, and a and b load none of it
  for (const n of PAGES) expect(main.of(n).files, n).toContain(`assets/${vendor[0]}`);
  const c = main.of('c');
  expect(main.read(c.files.find((f) => /^assets\/c-/.test(f))!)).toContain('SOLO_BODY');
  expect(main.of('a').code).not.toContain('SOLO_BODY');
  // the lazy package and the rest of the swap: chunks of their own, which no page loads with it
  const lazy = main.js.filter((f) => main.read(`assets/${f}`).includes('LAZY_BODY'));
  expect(lazy).toHaveLength(1);
  const run = main.js.filter((f) => f.startsWith('swap-run-'));
  expect(run).toHaveLength(1);
  for (const n of PAGES) {
    expect(main.of(n).code, n).not.toContain('LAZY_BODY');
    expect(main.of(n).files, n).not.toContain(`assets/${run[0]}`);
  }
});

test('a page whose head scripts paint first: its modulepreloads at low priority; without first paint, as Vite writes them', async () => {
  for (const n of PAGES) {
    const { html } = main.of(n);
    expect(html, n).toMatch(/<script src="\/assets\/[\w-]+\.js"><\/script>/);
    const pre = [...html.matchAll(/<link rel="modulepreload"[^>]*>/g)].map((x) => x[0]);
    expect(pre.length, n).toBeGreaterThan(0);
    for (const t of pre) expect(t, n).toMatch(/^<link rel="modulepreload" crossorigin fetchpriority="low" href=/);
  }
  const plain = await run('no-early', { firstPaint: false });
  expect(plain.js.filter((f) => f.startsWith('vendor-'))).toHaveLength(1);
  for (const n of PAGES) {
    const { html } = plain.of(n);
    expect(html, n).not.toMatch(/<script src=/);
    expect(html, n).toContain('<link rel="modulepreload" crossorigin href=');
    expect(html, n).not.toContain('fetchpriority');
  }
}, 120_000);

test.each([
  ['manualChunks', { output: { manualChunks: (id: string) => (id.includes('pkg-wide') ? 'wide' : undefined) } }],
  ['codeSplitting', { output: { codeSplitting: { groups: [{ name: 'mine', test: /pkg-wide/ }] } } }],
])('the app\'s own %s: no vendor chunk', async (name, rollupOptions) => {
  const own = await run(`own-${name}`, {}, rollupOptions);
  expect(own.js.filter((f) => f.startsWith('vendor-'))).toEqual([]);
  expect(own.js.filter((f) => own.read(`assets/${f}`).includes('WIDE_BODY')).map((f) => f.replace(/-[\w-]+\.js$/, ''))).toEqual([name === 'manualChunks' ? 'wide' : 'mine']);
}, 120_000);
