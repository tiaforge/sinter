// @vitest-environment node
// Builds in one process do not hand their pages' needs on (src/lean/vite.ts `FLAGS`, `APP_OF`: module-level, kept from
// build to build): the shared runtime is decided over the pages and modules of the build at hand. Two apps built one
// after the other, either way round, give the files each gives built first; a build whose pages shrink (a page removed
// between two builds) keeps what the page that stayed needs, which still works in Chromium, and drops what only the
// removed page needed. A fresh copy of the plugin's modules (`vi.resetModules`) is the reference: a build in a new process.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { build, preview, type PluginOption, type PreviewServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 180_000 });
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-build-state-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>\n`;
type App = { files: Record<string, string>; opts: Record<string, unknown> };
const APPS: Record<string, App> = {
  // a page with an action, on an API with a token
  a: {
    files: { 'edit.html': page(`<main data-sn-state="{ saved: 0 }"><form id="save" data-sn-post="/api/save" data-sn-then="saved++"><input name="title" value="t"><button>Send</button></form><p id="n" data-sn-text="saved"></p></main>`) },
    opts: { apis: { main: { base: '', default: true, operations: { 'POST /api/save': {} }, token: { storage: 'local:tk', scheme: 'Bearer' } } } },
  },
  // one read-only page with a resource (with swaps: a shared runtime, not a one-page build's single script)
  b: { files: { 'list.html': page(`<sn-resource name="x" src="/data/x" type="any"></sn-resource><p id="x" data-sn-text="x ? x.a : 'loading'"></p>`) }, opts: { swap: true } },
};
// two pages that stay and one removed later. The removed page needs runtime paths in the shared runtime's own modules
// that the others do not (as in flags-swap.test.ts: a click handler in its markup, a list that is all its parent holds,
// a key that reads only the item, a branch with an else; and an action with a question); the page that stays has
// a form's submit, a list after an element, a key that reads more than the item, a branch without an else
const sub = (id: string, act: string) => `<form id="${id}" data-sn-on-submit="$event.preventDefault(); ${act}"><button>${id}</button></form>`;
const KEEP = page(`<main data-sn-state="{ n: 0, on: true, k: 'k', xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }, { id: 3, t: 'c' }] }">
${sub('inc', 'n++')}${sub('rev', 'xs = [...xs].reverse()')}${sub('t', 'on = !on')}<p id="n" data-sn-text="n"></p>
<p id="br"><template data-sn-if="on"><b>yes</b></template></p>
<ul id="box"><li>h</li><template data-sn-for="x in xs" data-sn-key="x.id + k"><li data-sn-text="x.t"></li></template></ul><a href="/about/">about</a></main>`);
const GONE = page(`<main data-sn-state="{ on: true, saved: 0, xs: [{ id: 1, t: 'a' }] }"><button id="t" data-sn-on-click="on = !on">t</button>
<p><template data-sn-if="on"><b>yes</b></template><template data-sn-else><i>no</i></template></p>
<ul><template data-sn-for="x in xs" data-sn-key="x.id"><li data-sn-text="x.t"></li></template></ul>
<form id="save" data-sn-post="/api/save" data-sn-confirm="'sure?'" data-sn-then="saved++"><input name="title" value="t"><button>Send</button></form>
<p id="saved" data-sn-text="saved"></p></main>`);
const ABOUT = page(`<main data-sn-state="{ t: 'about' }"><p data-sn-text="t"></p><a href="/">home</a></main>`);
const SHRINK_OPTS = { swap: true, apis: { main: { base: '', default: true, operations: { 'POST /api/save': {}, } } } };

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
/** a build's files: path → content */
const filesOf = (out: string) => Object.fromEntries(walk(out).map((f) => [relative(out, f), readFileSync(f, 'utf8')]));
type Sinter = (o?: Record<string, unknown>) => PluginOption;
/** the plugin, from a fresh copy of its modules (as in a new process), or as this file's builds share it */
const fresh = async (): Promise<Sinter> => { vi.resetModules(); return (await import('../../src/vite.js')).default as Sinter; };
let shared: Sinter | null = null;
const same = async () => (shared ??= await fresh());

async function buildApp(sinter: Sinter, root: string, files: Record<string, string>, opts: Record<string, unknown>, inputs: string[], out: string) {
  mkdirSync(root, { recursive: true });
  for (const [f, s] of Object.entries(files)) writeFileSync(join(root, f), s);
  const input = Object.fromEntries(inputs.map((f) => [f.replace('.html', ''), join(root, f)]));
  await build({ root, configFile: false, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, ...opts })], build: { outDir: join(tmp, out), emptyOutDir: true, rollupOptions: { input } } });
  return filesOf(join(tmp, out));
}
const buildOne = (sinter: Sinter, name: string, out: string) => buildApp(sinter, join(tmp, 'src-' + name), APPS[name]!.files, APPS[name]!.opts, Object.keys(APPS[name]!.files), out);
const runtime = (files: Record<string, string>) => Object.entries(files).find(([f]) => /sn-rt-c-[\w-]{8}\.js$/.test(f))?.[1] ?? '';

test('two apps built one after the other in one process, either way round: each gives the files it gives built first', async () => {
  const alone = { a: await buildOne(await fresh(), 'a', 'a-alone'), b: await buildOne(await fresh(), 'b', 'b-alone') };
  // (both have a shared runtime, and they differ: what one app needs the other does not)
  expect(runtime(alone.a)).not.toBe('');
  expect(runtime(alone.b)).not.toBe('');
  expect(runtime(alone.a)).not.toBe(runtime(alone.b));
  for (const order of [['a', 'b'], ['b', 'a']] as const) {
    const sinter = await fresh();
    await buildOne(sinter, order[0], `${order.join('')}-first`);
    const second = await buildOne(sinter, order[1], `${order.join('')}-second`);
    expect(Object.keys(second).sort(), `${order[1]} after ${order[0]}`).toEqual(Object.keys(alone[order[1]]).sort());
    expect(second, `${order[1]} after ${order[0]}`).toEqual(alone[order[1]]);
  }
});

test.skipIf(!chromium)('a build whose pages shrink: the page that stayed keeps what it needs and works, what only the removed page needed is gone', async () => {
  const root = join(tmp, 'shrink'), files = { 'index.html': KEEP, 'about.html': ABOUT, 'gone.html': GONE };
  const sinter = await same();
  const all = await buildApp(sinter, root, files, SHRINK_OPTS, ['index.html', 'about.html', 'gone.html'], 'shrink-all');
  const kept = await buildApp(sinter, root, files, SHRINK_OPTS, ['index.html', 'about.html'], 'shrink-kept');
  const ref = await buildApp(await fresh(), join(tmp, 'shrink-ref'), { 'index.html': KEEP, 'about.html': ABOUT }, SHRINK_OPTS, ['index.html', 'about.html'], 'shrink-ref');
  // the second build is the build of the two pages alone; its runtime has less than the one the three pages shared
  expect(runtime(kept)).not.toBe('');
  expect(kept).toEqual(ref);
  expect(runtime(kept).length).toBeLessThan(runtime(all).length);
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: join(tmp, 'shrink-kept') }, preview: { port: 0 } });
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(server.resolvedUrls!.local[0]!);
    const until = (f: string, want: string) => tab.waitForFunction(([f, w]) => (0, eval)(f!) === w, [f, want], { timeout: 10_000 });
    const lis = `[...document.querySelectorAll('#box li')].map((e) => e.textContent).join(',')`, br = `document.querySelector('#br').textContent`;
    await until(lis, 'h,a,b,c');
    await until(br, 'yes');
    await tab.click('#inc button');
    await until(`document.querySelector('#n').textContent`, '1');
    await tab.click('#rev button');
    await until(lis, 'h,c,b,a');
    await tab.click('#t button');
    await until(br, '');
    await tab.click('#t button');
    await until(br, 'yes');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
});
