// @vitest-environment node
// `sinter({ swap: true })` in the build (docs/proposals/swap-navigation.md, step 3): the list of pages that
// swap with the names each keeps, a kept element as a reason to ship the module, and SN540 for a script a
// swap would not run. Off by default: nothing changes for an app that leaves it off.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import { pageFiles } from '../../src/swap-build.js';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const page = (body: string, html = '<html>') => `<!doctype html>${html}<head><title>x</title></head><body>${body}</body></html>`;
const FILES: Record<string, string> = {
  'index.html': page('<a href="/about.html">About</a><aside data-sn-permanent="player"><audio controls></audio></aside>'),
  'about.html': page('<aside data-sn-permanent="player"></aside><nav data-sn-permanent="menu"></nav><script>track()</script>'),
  'login.html': page('<p>Log in</p>', '<html data-sn-swap="off">'),
  'post.html': page('<p>A post</p>', '<html data-sn-path="/post/:slug">'),
};

function app(files = FILES) {
  const root = mkdtempSync(join(tmpdir(), 'sinter-swap-'));
  dirs.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}

test('the list of pages that swap: their paths and kept names; a page that opts out is not in it', async () => {
  const root = app();
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ swap: true })] });
  try {
    const js = (await server.transformRequest('/@sinter/swap.js'))!.code;
    // the stub with the list: `export default swap([...])`
    expect(js).toMatch(/^import \{ swap \} from "[^"]*\/swap\.ts";$/m);
    const list = JSON.parse(/export default swap\((.*)\);/.exec(js)![1]!) as Array<{ m: string[]; k?: string[] }>;
    const byPath = Object.fromEntries(list.map((x) => [x.m[0], x.k ?? []]));
    // (a page moves to a folder of its name: `/about/`)
    expect(byPath).toEqual({ '/': ['player'], '/about/': ['player', 'menu'], '/post/:slug': [] });
    expect(list.find((x) => x.m[0] === '/about/')!.m).toEqual(['/about/', '/about']);
  } finally {
    await server.close();
  }
});

test('a build: a kept element ships the module only with swaps on; SN540 names the inline script', async () => {
  const run = async (options: Parameters<typeof sinter>[0]) => {
    const root = app({ 'index.html': FILES['index.html']!, 'about.html': FILES['about.html']! });
    const logs: string[] = [];
    const log = (m: string) => { logs.push(m); };
    // (a page's warnings go to the console)
    const warn = vi.spyOn(console, 'warn').mockImplementation((m: string) => log(m));
    const logger = { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
    const out = await build({ root, customLogger: logger, logLevel: 'info', plugins: [sinter(options)], resolve: { alias }, build: { write: false, rollupOptions: { input: [join(root, 'index.html'), join(root, 'about.html')] } } });
    warn.mockRestore();
    const assets = (Array.isArray(out) ? out : [out]).flatMap((o) => ('output' in o ? o.output : []));
    const html = (f: string) => String((assets.find((a) => a.fileName === f) as { source?: string }).source);
    return { html, logs: logs.join('\n') };
  };
  const off = await run({});
  expect(off.html('index.html')).not.toContain('<script type="module"');
  expect(off.logs).not.toContain('SN540');
  const on = await run({ swap: true });
  expect(on.html('index.html')).toContain('<script type="module"');
  expect(on.html('index.html')).toContain('<aside data-sn-permanent="player">');
  // the swap fetches the next page itself: no Speculation Rules for pages that swap (here, every page)
  expect(off.html('index.html')).toContain('<script type="speculationrules">');
  expect(on.html('index.html')).not.toContain('speculationrules');
  expect(on.logs).toContain('SN540');
  expect(on.logs).toContain('an inline script in the body does not run when a link swaps this page in');
});

test('a kept element that binds is one markup on every page that keeps it (SN346 across the pages)', async () => {
  const layout = '<!doctype html><html data-sn-props=""><head><title>x</title></head><body><aside data-sn-permanent="player" data-sn-state="{ n: 0 }"><b data-sn-text="n"></b></aside><slot></slot></body></html>';
  const ok = app({ 'src/layouts/site-layout.html': layout, 'index.html': '<site-layout><p>a</p></site-layout>', 'about.html': '<site-layout><p>b</p></site-layout>' });
  await build({ root: ok, logLevel: 'silent', plugins: [sinter({ swap: true })], resolve: { alias }, build: { write: false, rollupOptions: { input: [join(ok, 'index.html'), join(ok, 'about.html')] } } });
  // the same name written again on another page, plain: the next page's code would not find its nodes
  const bad = app({ 'src/layouts/site-layout.html': layout, 'index.html': '<site-layout><p>a</p></site-layout>', 'about.html': page('<aside data-sn-permanent="player"></aside>') });
  await expect(build({ root: bad, logLevel: 'silent', plugins: [sinter({ swap: true })], resolve: { alias }, build: { write: false, rollupOptions: { input: [join(bad, 'index.html'), join(bad, 'about.html')] } } }))
    .rejects.toThrow(/SN346.*`data-sn-permanent="player"` binds, and (index|about)\.html has another element of that name/s);
});

test('a build names each page\'s own files in one list the pages point to, in the swap list\'s order', async () => {
  const root = app({ 'index.html': page('<b data-sn-state="{ n: 0 }" data-sn-text="n" data-sn-on-click="n++"></b>'), 'post.html': page('<style>i{color:red}</style><b data-sn-state="{ n: 1 }" data-sn-text="n" data-sn-on-click="n--"></b>', '<html data-sn-path="/post/:slug">'), 'off.html': page('<b data-sn-state="{ n: 0 }" data-sn-text="n" data-sn-on-click="n = 5"></b>', '<html data-sn-swap="off">') });
  for (const base of ['/', './']) {
    const out = await build({ root, base, logLevel: 'silent', plugins: [sinter({ swap: true })], resolve: { alias }, build: { write: false, rollupOptions: { input: ['index', 'post', 'off'].map((f) => join(root, `${f}.html`)) } } });
    const files = (Array.isArray(out) ? out : [out]).flatMap((o) => ('output' in o ? o.output : []));
    const html = (f: string) => String((files.find((a) => a.fileName === f) as { source?: string }).source);
    const at = files.filter((a) => /pages-[\w-]+\.json$/.test(a.fileName));
    expect(at).toHaveLength(1);
    const list = JSON.parse(String((at[0] as { source: string }).source)) as { f: string[]; p: number[][] };
    const chunk = files.find((a) => a.type === 'chunk' && a.fileName.includes('swap-run'));
    expect(chunk).toBeTruthy();
    const pages = ['index.html', files.find((a) => /^post(\/index)?\.html$/.test(a.fileName))!.fileName];
    for (const p of pages) expect(html(p)).toContain(`<link data-sn-pages href="${base === '/' ? '/' : p.includes('/') ? '../' : './'}${at[0]!.fileName}">`);
    expect(html(files.find((a) => /^off(\/index)?\.html$/.test(a.fileName))!.fileName)).not.toContain('data-sn-pages');
    // each page's module, as its own script names it, whatever the base
    pages.forEach((p, i) => {
      const src = /<script type="module"[^>]* src="([^"]*)"/.exec(html(p))![1]!, abs = (u: string, from: string) => new URL(u, `http://x/${from}`).pathname;
      expect(list.p[i]!.map((x) => abs(list.f[x]!, at[0]!.fileName))).toContain(abs(src, p));
    });
  }
}, 30_000);

test('the list of files: module scripts, preloads and stylesheets; not what every page has, nor another origin\'s script', () => {
  const html = (own: string) => `<head><script type="module" crossorigin src="/s/all.js"></script><script src="/s/classic.js"></script><noscript><link rel="stylesheet" href="/s/no.css"></noscript>${own}</head>`;
  expect(JSON.parse(pageFiles([
    { rel: 'index.html', html: html('<link rel="modulepreload" crossorigin href="/s/a.js"><link rel=stylesheet crossorigin href=/s/a.css><link rel="stylesheet" href="/public.css">') },
    { rel: 'b/index.html', html: html('<script type="module" src="https://cdn.example/x.js"></script><link href="../s/b.js" data-sn-shared><link rel="icon" href="/i.svg">') },
  ], 's')!)).toEqual({ f: ['/s/a.css', '/s/a.js', 'b.js'], p: [[1, 0], [2]] });
  expect(pageFiles([{ rel: 'index.html', html: html('') }, { rel: 'b.html', html: html('') }], 's')).toBeNull();
  // pages in several languages: each page's
  expect(JSON.parse(pageFiles([{ rel: 'en/index.html', html: '<html lang="en">' }, { rel: 'de/index.html', html: '<html data-x lang=DE>' }], 's')!)).toEqual({ f: [], p: [[], []], l: ['en', 'de'] });
});
