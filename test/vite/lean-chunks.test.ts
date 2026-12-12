// @vitest-environment node
// How the build places the page's script and the app's lazy code: the page's script is deferred only when the app's
// own module scripts leave code that runs (a script that only imports a stylesheet does not), and a module shared only
// by code the app loads with import() is a lazy script of its own, loaded before the ones that need it, not code in
// the page's script.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-lean-chunks-'));
const out = join(root, 'dist');
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
const SHARED = 'SHARED_' + 'BODY';

beforeAll(async () => {
  put('src/styles/a.css', 'body { margin: 0; }\n');
  put('src/main/style.ts', `import '../styles/a.css';\n`);
  put('src/main/code.ts', `import '../styles/a.css';\ndocument.documentElement.dataset.main = 'yes';\n`);
  put('src/sinter.actions.ts', `export * as work from './actions/work.ts';\n`);
  put('src/actions/work.ts', `export async function one() { return (await import('../lib/one.ts')).one(); }
export async function two() { return (await import('../lib/two.ts')).two(); }
`);
  put('src/lib/shared.ts', `export const shared = (n: number) => '${SHARED}'.repeat(n).length;\n`);
  put('src/lib/one.ts', `import { shared } from './shared.ts';\nexport const one = () => 'one ' + shared(1);\n`);
  put('src/lib/two.ts', `import { shared } from './shared.ts';\nexport const two = () => 'two ' + shared(2);\n`);
  const body = `<div data-sn-state="{ out: '' }"><button data-sn-call="work.one()" data-sn-then="out = $result">one</button><button data-sn-call="work.two()" data-sn-then="out = $result">two</button><output data-sn-text="out"></output></div>`;
  put('style.html', `<!doctype html><html><head><title>style</title><script type="module" src="/src/main/style.ts"></script></head><body>${body}</body></html>`);
  put('code.html', `<!doctype html><html><head><title>code</title><script type="module" src="/src/main/code.ts"></script></head><body>${body}</body></html>`);
  const input = { style: join(root, 'style.html'), code: join(root, 'code.html') };
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false, rollupOptions: { input } } });
}, 60_000);

const html = (f: string) => readFileSync(join(out, f), 'utf8');
const read = (f: string) => readFileSync(join(out, 'assets', f), 'utf8');
const pageTag = (h: string) => /<script src="\/assets\/[^"]+"[^>]*data-sn-page>/.exec(h)![0]!;
const pageScript = (h: string) => /<script src="\/assets\/([^"]+)"[^>]*data-sn-page>/.exec(h)![1]!;
/** the lazy scripts a script loads, each with the scripts it needs first */
const loads = (code: string) => [...code.matchAll(/__snLd\(\[["'`]([^"'`]+)["'`],\s*["'`]\w+["'`],\s*\[([^\]]*)\]/g)].map((m) => ({ file: m[1]!, deps: m[2]! }));

test('an own module script that only imports a stylesheet leaves the page\'s script undeferred; one with code defers it', () => {
  expect(pageTag(html('style/index.html'))).not.toContain(' defer');
  expect(pageTag(html('code/index.html'))).toContain(' defer');
  // the stylesheet is the page's all the same
  expect(html('style/index.html')).toMatch(/<link rel="stylesheet" crossorigin href="\/assets\/[\w-]+\.css">/);
});

test('a module only lazy code shares is a lazy script of its own, loaded before the ones that import it', () => {
  const page = read(pageScript(html('style/index.html')));
  expect(page).not.toContain(SHARED);
  const lazy = loads(page);
  const one = lazy.find((l) => l.file.startsWith('one-')), two = lazy.find((l) => l.file.startsWith('two-'));
  expect(one && two).toBeTruthy();
  const shared = readdirSync(join(out, 'assets')).find((f) => f.endsWith('.js') && read(f).includes(SHARED))!;
  expect(shared).toBeDefined();
  expect(shared).not.toBe(one!.file);
  expect(shared).not.toBe(two!.file);
  expect(one!.deps).toContain(shared);
  expect(two!.deps).toContain(shared);
});
