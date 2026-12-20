// @vitest-environment node
// The next back end's Vite build and dev server (task 1.13; docs/proposals/next-backend.md §2.2 as amended after the
// draw pass, CONTRACT.md "Draw pass" 12): a fixture app built with `sinter({ backend: 'next' })`, no inline script, its
// draw script in <head> requesting its first-render file (or, on a page whose draw would show none of its content, the
// first-render file async at the end of <body>), served and opened in Chromium; the same app on the dev server; the runtime
// modules with top-level hooks survive tree shaking (package.json `sideEffects`); `@tiaforge-ui/sinter` is rt/api.ts.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { rtSideEffects } from '../../../src/next/build/plugin.js';
import { chromium } from '../../browser.js';

const repo = resolve(__dirname, '../../..');
const dir = mkdtempSync(join(tmpdir(), 'sinter-next-build-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const ITEMS = [{ id: 1, name: 'first' }, { id: 2, name: 'second' }];
const page = (head: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title>${head}</head><body>\n${body}\n</body></html>\n`;
const BODY = `<main data-sn-state="{ name: 'Ada', xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }] }"><button data-sn-on-click="name = 'Grace'; xs = []">w</button>
<p id="hello" data-sn-text="'Hello, ' + name"></p>
<ul id="state"><template data-sn-for="x in xs" data-sn-key="x.id"><li data-sn-text="x.t"></li></template></ul></main>`;
const RES = '<sn-resource name="items" src="/api/items" key="id"></sn-resource><ul id="res"><template data-sn-for="it in items"><li data-sn-text="it.name"></li></template></ul>';


/** A fixture app: the page, its stylesheet, its config module (which imports the app-facing API and records the state of the document as it runs). */
function app(name: string, config = "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ origins: [] });\nwindow.__ran = document.readyState;\n"): string {
  const root = join(dir, name);
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  put('index.html', page('<link rel="stylesheet" href="/src/app.css">', BODY + RES));
  put('src/app.css', 'p { color: rgb(1, 2, 3) }');
  put('src/sinter.config.js', config);
  return root;
}

/** A static server for `out`, and the API's items. */
async function serve(out: string): Promise<{ url: string; close(): void }> {
  const server: Server = httpServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/api/items') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(ITEMS)); return; }
    if (path === '/api/user' || path.startsWith('/api/articles/')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(path === '/api/user' ? { name: 'Ada' } : { title: 'T' })); return; }
    // (a page's `data-sn-path` routes, and pages by their name without `.html`)
    if (path.startsWith('/guard/')) { res.setHeader('Content-Type', 'text/html'); res.end(readFileSync(join(out, 'guard.html'))); return; }
    if (path === '/login') { res.setHeader('Content-Type', 'text/html'); res.end(readFileSync(join(out, 'login.html'))); return; }
    const file = join(out, path.endsWith('/') ? path + 'index.html' : path);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

/** The page open in Chromium: what it shows once rendered, what it showed at DOMContentLoaded, and its errors. */
async function open(url: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // the rows the first render painted, as the parser finished (a first render that runs before the first paint has them)
    await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { (window as any).__dcl = document.querySelectorAll('#state li').length; }));
    await p.goto(url);
    await p.waitForFunction((n) => document.querySelectorAll('#res li').length === n, ITEMS.length, { timeout: 10_000 });
    return {
      hello: await p.textContent('#hello'),
      state: await p.$$eval('#state li', (l) => l.map((x) => x.textContent)),
      res: await p.$$eval('#res li', (l) => l.map((x) => x.textContent)),
      ran: await p.evaluate(() => (window as any).__ran),
      dcl: await p.evaluate(() => (window as any).__dcl),
      color: await p.$eval('#hello', (e) => getComputedStyle(e).color),
      errors,
    };
  } finally {
    await browser.close();
  }
}

const shown = { hello: 'Hello, Ada', state: ['a', 'b'], res: ITEMS.map((x) => x.name), color: 'rgb(1, 2, 3)', errors: [] };

/** A page without its external scripts and Speculation Rules (main's, inline): what inline script is left. */
const noSrc = (html: string) => html.replace(/<script[^>]*\ssrc=[^>]*><\/script>|<script type="speculationrules">[\s\S]*?<\/script>/g, '');

/**
 * A built page's first-render file (with a draw script, the script of the page's `<template id="sn-f">`, which the draw
 * script clones in; else the async script at the end of its body) and its code.
 */
function firstFile(out: string, page = 'index.html'): { src: string; code: string } {
  const html = readFileSync(join(out, page), 'utf8');
  const draw = /<script async src="(\/assets\/[\w-]+-draw-[\w-]{8}\.js)"><\/script>/.exec(html)?.[1];
  const src = draw ? /<template id="sn-f"><script async src="(\/assets\/[\w-]+\.js)"><\/script><\/template>/.exec(html)?.[1] : /<script async src="(\/assets\/[\w-]+\.js)"><\/script>\n<\/body>/.exec(html)?.[1];
  if (!src) throw new Error(`no first-render file in ${page}`);
  return { src, code: readFileSync(join(out, src), 'utf8') };
}

describe.skipIf(!chromium)('a fixture app on the next back end', () => {
  const built: Record<string, { out: string; html: string }> = {};
  beforeAll(async () => {
    for (const name of ['default']) {
      const root = app(name), out = join(dir, `${name}-out`);
      await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true, sourcemap: 'hidden' } });
      built[name] = { out, html: readFileSync(join(out, 'index.html'), 'utf8') };
    }
  }, 60_000);

  test('no inline script, no module script, the stylesheet linked; the first-render file with its source map', () => {
    for (const { html } of Object.values(built)) {
      expect(noSrc(html)).not.toMatch(/<script/);
      expect(html).not.toMatch(/<script type="module"/);
      expect(html).toMatch(/<link rel="stylesheet"[^>]*href="\/assets\/index-[\w-]+\.css">/);
      // no head-script mark of main's compiler left, no CSP <meta> (build/csp.ts)
      expect(html).not.toMatch(/sn-head-|Content-Security-Policy/);
    }
    const { out } = built.default!, { src, code } = firstFile(out);
    expect(code).not.toMatch(/sourceMappingURL/);
    const map = JSON.parse(readFileSync(join(out, `${src}.map`), 'utf8')) as { sources: string[] };
    const sources = map.sources.map((s) => resolve(join(out, 'assets'), s).replace(repo + '/', ''));
    // the page's code, the app's config, the runtime's modules: nothing of main's runtime (one renderer)
    expect(sources.some((s) => s.endsWith('sinter-page.html.js'))).toBe(true);
    expect(sources.some((s) => s.endsWith('src/sinter.config.js'))).toBe(true);
    expect(sources).toContain('src/next/rt/core.ts');
    expect(sources).toContain('src/next/rt/api.ts');
    expect(sources.filter((s) => s.startsWith('src/') && !s.startsWith('src/next/rt/') && !s.startsWith('src/shared/'))).toEqual([]);
  });

  for (const name of ['default'] as const) {
    test(`${name}: served, rendered`, async () => {
      const s = await serve(built[name]!.out);
      try {
        expect(await open(s.url + '/')).toMatchObject(shown);
      } finally { s.close(); }
    }, 30_000);
  }

  test('dev: the page, its runtime from src/next/rt, its config through the app-facing API', async () => {
    const root = app('dev');
    // the API, as the built app's server answers it (before Vite's own middlewares)
    const api = { name: 'api', configureServer: (s: { middlewares: { use(f: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(b: string): void }, next: () => void) => void): void } }) => {
      s.middlewares.use((req, res, next) => { if (req.url === '/api/items') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(ITEMS)); } else next(); });
    } };
    const server = await createServer({ root, logLevel: 'silent', plugins: [api, sinter({ backend: 'next', typecheck: false })], server: { port: 0, hmr: false, ws: false } });
    await server.listen();
    try {
      const url = `http://localhost:${(server.httpServer!.address() as { port: number }).port}`;
      const r = await open(url + '/');
      expect({ ...r, errors: r.errors.filter((e) => !/WebSocket|\[vite\]|send error/i.test(e)) }).toMatchObject(shown);
      // the page's module (compiled with its page): the app's config first, the runtime from its sources
      const mod = await (await fetch(`${url}/@sinter/index.html.js`)).text();
      expect(mod).toMatch(/^import "\/src\/sinter\.config\.js";/);
      expect(mod).toMatch(/from "\/@fs\/[^"]*\/next\/rt\/core\.ts"/);
      // (a dev build: the dev module's warnings, rt/dev.ts)
      expect(mod).toMatch(/from "\/@fs\/[^"]*\/next\/rt\/dev\.ts"/);
    } finally {
      await server.close();
    }
  }, 30_000);
});

describe('runtime modules with top-level hooks (package.json sideEffects)', () => {
  test('the list: handover, the token, its issuing response, one request per URL, the cache, the failure report, the API\'s writes', () => {
    expect([...rtSideEffects()].sort()).toEqual(['api-on', 'api-writes', 'fail', 'handover', 'req-dedupe', 'req-token', 'req-token-issue', 'res-cache']);
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
    for (const f of pkg.sideEffects) expect(existsSync(join(repo, f.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'))), f).toBe(true);
    expect(pkg.exports['./next/*']).toBe('./dist/next/rt/*.js');
  });

  test('handover survives tree shaking; a side-effect-free module imported for nothing is dropped', async () => {
    const root = app('effects', "import '@tiaforge-ui/sinter/next/handover';\nimport '@tiaforge-ui/sinter/next/url';\nwindow.__ran = document.readyState;\n");
    const out = join(dir, 'effects-out');
    await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
    const script = firstFile(out).code;
    // handover's top-level code: the map the early code leaves, and its sweep at `load`
    expect(script).toContain('sinter.er');
    // url.ts's `popstate` listener is in a function only the page would call
    expect(script).not.toContain('popstate');
  }, 30_000);
});

// task 1.12: a page whose rest module (handlers, a closed branch) pays for itself is split: the first-render script
// requests the rest file at low priority
describe.skipIf(!chromium)('the split in a build', () => {
  // handlers and a closed branch, enough of them for a rest module over SPLIT_MIN
  const many = Array.from({ length: 40 }, (_, i) => `<button id="b${i}" data-sn-on-click="n = n * ${i + 3} % ${997 + i * 13} + ${i * 7}; log = log + '${(i * 7919).toString(36)}'">${i}</button>`).join('\n');
  const closed = Array.from({ length: 30 }, (_, i) => `<li data-sn-text="'${(i * 104729).toString(36)}-' + n * ${i + 1}"></li>`).join('');
  const SPLIT_BODY = `<main data-sn-state="{ n: 1, log: '', open: false }">${many}<button id="t" data-sn-on-click="open = !open">t</button>
<p id="n" data-sn-text="n"></p><template data-sn-if="open"><ul id="closed">${closed}</ul></template></main>`;

  test('the rest file: built, requested at low priority after the first render; a click before it is replayed', async () => {
    const root = app('split'), out = join(dir, 'split-out');
    writeFileSync(join(root, 'index.html'), page('', SPLIT_BODY));
    await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
    const first = firstFile(out).code;
    // (the rest file's script in the page's `<template id="sn-r">`, which split.ts clones in: no URL in the code)
    const rest = /<template id="sn-r"><script async fetchpriority="low" src="(\/assets\/index-rest-[\w-]+\.js)"><\/script><\/template>/.exec(readFileSync(join(out, 'index.html'), 'utf8'))?.[1];
    expect(rest).toBeDefined();
    expect(first).not.toContain('index-rest-');
    const restCode = readFileSync(join(out, rest!), 'utf8');
    // the closed branch's HTML and the handler code are the rest file's, not the first script's
    expect(first).not.toContain((29 * 104729).toString(36));
    expect(restCode).toContain((29 * 104729).toString(36));
    expect(first).not.toContain((39 * 7919).toString(36));
    // the rest file reads the first script's runtime through `sn$` (one runtime), and calls sn$.r
    expect(restCode).toMatch(/sn\$/);
    const s = await serve(out);
    const browser = await chromium!.launch();
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      // the rest file held until the test lets it through: a click before it is queued
      let go!: () => void;
      const held = new Promise<void>((r) => { go = r; });
      await p.route('**/assets/index-rest-*', async (r) => { await held; await r.continue(); });
      const asked = p.waitForRequest((r) => r.url().includes('-rest-'));
      // (the load event waits for the held script)
      await p.goto(s.url + '/', { waitUntil: 'domcontentloaded' });
      const req = await asked;
      expect(await p.textContent('#n')).toBe('1');
      await p.click('#b0');
      await p.click('#t');
      expect(await p.textContent('#n')).toBe('1');
      go();
      await p.waitForFunction(() => document.querySelector('#n')!.textContent === '3', null, { timeout: 10_000 });
      await p.waitForSelector('#closed li');
      expect(await p.$$eval('#closed li', (l) => l.length)).toBe(30);
      expect(req.url()).toContain(rest!);
      expect(await p.$eval('script[src*="-rest-"]', (e) => (e as HTMLScriptElement).fetchPriority)).toBe('low');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      s.close();
    }
  }, 60_000);
});

// CONTRACT.md "Draw pass" 7: a page whose data (`items`: over HTTP, not
// embedded) a `<link rel="preload" as="fetch">` requests does not wait for it: its first-render file is not preloaded,
// the draw script inserts it (at the first frame; no script in the body), and a low-priority preload where the page's
// templates begin requests it beside the draw. "Draw pass" 14: a page whose draw would show none of its content (its
// content waits for data the draw has not) gets no draw module (the parsed HTML is its first frame): its first render is
// async at the end of the body, and requests the data at once.
const GUARD = `<!doctype html><html lang="en" data-sn-path="/guard/:slug" data-sn-signed-in><head><meta charset="utf-8"><title>g</title><link rel="stylesheet" href="/src/app.css"></head><body>
<sn-resource name="user" src="/user"></sn-resource><sn-resource name="article" src="/articles/{$url.slug}"></sn-resource>
<p id="g" data-sn-text="(user?.name ?? '') + ':' + (article?.title ?? '')"></p>
</body></html>
`;
const GUARD_BARE = GUARD.replace('<body>', '<body data-sn-state="{ go: true }" data-sn-persist="g">').replace(/<sn-resource /g, '<sn-resource when="go" ')
  .replace(/<p id="g"[^]*?<\/p>/, (p) => `<template data-sn-if="user && article">${p}</template>`);
const GUARD_API = { main: { base: '/api', token: { storage: 'local:jwt', scheme: 'Token', signIn: '/login' }, operations: { 'GET /user': {}, 'GET /articles/{slug}': {} } } } as const;

describe.skipIf(!chromium)('draw modules: the first-render file from the draw script; none where the draw would show nothing', () => {
  const built: Record<string, { out: string; html: string }> = {};
  beforeAll(async () => {
    for (const name of ['draw', 'draw-bare']) {
      const root = app(name), out = join(dir, `${name}-out`);
      // (a page whose content waits for its data: the draw would only write a loading flag)
      if (name == 'draw-bare') writeFileSync(join(root, 'index.html'), page('<link rel="stylesheet" href="/src/app.css">', '<p id="hello" data-sn-show="$meta.items.loading">loading</p>' + RES));
      await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
      built[name] = { out, html: readFileSync(join(out, 'index.html'), 'utf8') };
    }
    // a page that needs a session (an API with a token): its early requests and guard, "Draw pass" 12; and a page
    // without a draw module (its data requested when a persisted state allows, which the draw cannot know)
    for (const name of ['guard', 'guard-bare']) {
      const root = app(`draw-${name}`), out = join(dir, `draw-${name}-out`);
      rmSync(join(root, 'index.html'));
      writeFileSync(join(root, 'guard.html'), name == 'guard' ? GUARD : GUARD_BARE);
      writeFileSync(join(root, 'login.html'), page('', '<p>sign in</p>'));
      await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false, apis: GUARD_API, prefetch: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { guard: join(root, 'guard.html'), login: join(root, 'login.html') } } } });
      built[name] = { out, html: readFileSync(join(out, 'guard.html'), 'utf8') };
    }
  }, 60_000);

  test('a draw script in <head> (not render-blocking), the data preloaded, the first-render file not, no script in the body; served, it renders', async () => {
    const { html, out } = built.draw!;
    const head = html.slice(0, html.indexOf('</head>'));
    const draw = /<script async src="(\/assets\/index-draw-[\w-]{8}\.js)"><\/script>/.exec(head)?.[1];
    expect(draw).toBeDefined();
    expect(head).toContain('<link rel="preload" as="fetch" crossorigin href="/api/items">');
    expect(head).not.toContain('as="script"');
    // (the first-render file requested beside the draw: a low-priority preload where the templates begin)
    const first = /<template id="sn-f"><script async src="(\/assets\/index-[\w-]+\.js)"><\/script><\/template>/.exec(html)?.[1];
    const link = `<link rel="preload" as="script" fetchpriority="low" href="${first}">`, at = html.indexOf('<template id="sn-t-');
    expect(html.indexOf(link)).toBe((at >= 0 ? at : html.indexOf('<template id="sn-f">')) - link.length);
    // (the first-render script: a clone of the page's `<template id="sn-f">`'s, no script URL from a string)
    expect(readFileSync(join(out, draw!), 'utf8')).toMatch(/\((\w+)=document\.getElementById\(`sn-f`\)\)\?self\.sn\$si\|\|document\.head\.append\(document\.importNode\(\1\.content\.firstChild\)\)/);
    expect(html).toMatch(/<template id="sn-f"><script async src="\/assets\/index-[\w-]+\.js"><\/script><\/template>/);
    expect(html.slice(html.indexOf('<body')).replace(/<template id="sn-[fr]"><script [^>]*><\/script><\/template>/g, '')).not.toMatch(/<script/);
    const s = await serve(out);
    try {
      const r = await open(s.url + '/');
      expect(r).toMatchObject({ hello: 'Hello, Ada', res: ITEMS.map((x) => x.name), errors: [] });
    } finally { s.close(); }
  }, 30_000);

  // CONTRACT.md "Draw pass" 12: a page with a draw script has no inline script (no hash, and no build CSP <meta>); its
  // head file, which the parser waits for before the stylesheets, makes the early requests (each once: the runtime
  // takes them) and, signed out, sends the visitor to sign in before anything is drawn or requested
  for (const name of ['guard', 'guard-bare']) test(`no inline script: the head file makes the early requests and runs the sign-in guard first (${name})`, async () => {
    const { out, html } = built[name]!;
    // (the head file, then the draw script, async: no `blocking="render"`, CONTRACT.md "Draw pass" 1; without a draw
    // module, the first-render file async at the end of the body)
    if (name == 'guard') expect(html).toMatch(/<script src="\/assets\/app-head-[\w-]{8}\.js" data-sn-head="\d+"><\/script>(<style>[^<]*<\/style>)?<script async src="\/assets\/guard-draw-[\w-]{8}\.js"><\/script>/);
    else expect(html).toMatch(/<script src="\/assets\/app-head-[\w-]{8}\.js" data-sn-head="\d+"><\/script>[\s\S]*<script async src="\/assets\/guard-[\w-]{8}\.js"><\/script>\n<\/body>/);
    expect(noSrc(html)).not.toMatch(/<script/);
    expect(html).not.toContain('Content-Security-Policy');
    const s = await serve(out), browser = await chromium!.launch();
    try {
      const visit = async (token: string | null) => {
        const p = await browser.newPage(), api: string[] = [];
        p.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) api.push(new URL(r.url()).pathname); });
        if (token) await p.addInitScript((t) => localStorage.setItem('jwt', t), token);
        // (what the page showed before it went: the drawn text, the document hidden)
        await p.addInitScript(() => addEventListener('pagehide', () => sessionStorage.setItem('seen', String(document.querySelector('#g')?.textContent ?? ''))));
        await p.goto(s.url + '/guard/x');
        await p.waitForFunction(() => location.pathname.startsWith('/login') || document.querySelector('#g')?.textContent == 'Ada:T', null, { timeout: 10_000 });
        const r = { at: await p.evaluate(() => location.pathname), back: await p.evaluate(() => sessionStorage.getItem('sn:return')), seen: await p.evaluate(() => sessionStorage.getItem('seen')), api };
        await p.close();
        return r;
      };
      expect(await visit(null)).toMatchObject({ at: expect.stringMatching(/^\/login\/?$/), back: '/guard/x', seen: '', api: [] });
      const v = await visit('t1');
      expect(v.at).toBe('/guard/x');
      expect(v.api.sort()).toEqual(['/api/articles/x', '/api/user']);
    } finally { await browser.close(); s.close(); }
  }, 30_000);

  test('a draw that would show none of the page\'s content: no draw script, no inline script; the first-render file async at the end of the body; served, it renders', async () => {
    const { html, out } = built['draw-bare']!;
    expect(html).not.toMatch(/-draw-/);
    expect(html).not.toMatch(/blocking="render"/);
    expect(noSrc(html)).not.toMatch(/<script/);
    expect(html).toMatch(/<script async src="\/assets\/index-[\w-]{8}\.js"><\/script>\n<\/body>/);
    const s = await serve(out), browser = await chromium!.launch();
    try {
      const p = await browser.newPage();
      await p.goto(s.url + '/');
      await p.waitForFunction((n) => document.querySelectorAll('#res li').length === n, ITEMS.length, { timeout: 10_000 });
      expect(await p.isHidden('#hello')).toBe(true);
    } finally { await browser.close(); s.close(); }
  }, 30_000);
});
