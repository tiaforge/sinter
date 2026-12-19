// @vitest-environment node
// CSP on the next back end (task 1.17; docs/proposals/next-backend.md §3.3), on a fixture app. Sinter writes no inline
// script there (CONTRACT.md "Draw pass" 12): the inline scripts of a built page are the app's own and main's
// Speculation Rules; each is allowed by hash in the page's CSP <meta> and in the app's _headers policy, nothing else
// changed and no 'unsafe-inline'; .sinter/csp.json carries them; they change when a script does. Opened in Chromium
// under the strict policy, as a <meta> and as a response header: no violation, the page renders.
// Without a policy of the app's (no <meta>, no _headers policy with script-src or default-src) the build adds no <meta>
// by default; with `csp: { script }` (or `{}`) one first in <head> with script-src 'self', the hashes, the origins of
// the page's external scripts (a CDN) and the app's sources, nothing else: in force in Chromium (a script it does not
// name refused), no violation.
import { createServer as httpServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build, type Logger } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';
import { cspPlugin } from '../../../src/next/build/csp.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-csp-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const POLICY = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'";
const page = (prefix: string) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><title>t</title></head><body>
<sn-resource name="items" src="/api/items?q={$url.q}" key="id"></sn-resource>
<ul id="res"><template data-sn-for="it in items" data-sn-key="it.id"><li data-sn-text="it.name"></li></template></ul>
<main data-sn-state="{ n: 1 }"><button id="more" data-sn-on-click="n = n + 1">+</button><p id="n" data-sn-text="'${prefix}' + n"></p></main>
</body></html>
`;
const HEADERS = `# the app's own
/*
  X-Content-Type-Options: nosniff
  Content-Security-Policy: ${POLICY}
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

const CDN = 'https://cdn.example';
const sha = (s: string) => `sha256-${createHash('sha256').update(s).digest('base64')}`;
const scriptsOf = (html: string) => [...html.matchAll(/<script(?![^>]*\ssrc=)(?:\s+type="(?:module|speculationrules)")?>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

/** An inline script of the app's own. */
const APP = (v: string) => `<script>window.__app = ${JSON.stringify(v)}</script>`;

/** What a build is given: the page's own CSP <meta> (default), the app's _headers (default HEADERS), `csp`, more head, more body (default: an inline script of the app's). */
interface Setup { meta?: boolean; headers?: string | null; csp?: false | { script?: string[] }; head?: string; body?: string }

/** The app built: its output directory and what the build logged. */
async function built(name: string, prefix = 'n=', setup: Setup = {}): Promise<{ out: string; info: string[] }> {
  const root = join(dir, name), out = join(dir, `${name}-out`), info: string[] = [];
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  let html = page(prefix);
  if (setup.meta === false) html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  put('index.html', html.replace('</head>', `${setup.head ?? ''}</head>`).replace('</body>', `${setup.body ?? APP('a')}</body>`));
  put('src/sinter.config.js', "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ origins: [] });\n");
  const headers = setup.headers === undefined ? HEADERS : setup.headers;
  if (headers !== null) put('public/_headers', headers);
  const logger = { info: (m: string) => { info.push(m); }, warn: (m: string) => { info.push(m); }, warnOnce: (m: string) => { info.push(m); }, error() {}, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false } as unknown as Logger;
  await build({ root, logLevel: 'info', customLogger: logger, plugins: [sinter({ backend: 'next', typecheck: false, ...(setup.csp !== undefined ? { csp: setup.csp } : {}) })], build: { outDir: out, emptyOutDir: true } });
  return { out, info };
}

/** A static server for `out`; `header`: each page with the policy _headers gives it, and without its <meta>. */
async function serve(out: string, header: boolean): Promise<{ url: string; close(): void }> {
  const policy = header ? /^\/\*\n(?:\s+.*\n)*?\s+Content-Security-Policy: (.*)$/m.exec(readFileSync(join(out, '_headers'), 'utf8'))![1]! : '';
  const server: Server = httpServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/api/items') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify([{ id: 1, name: `q=${u.searchParams.get('q')}` }])); return; }
    const file = join(out, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    const ext = extname(file);
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[ext] ?? 'application/octet-stream');
    if (ext !== '.html' || !header) { res.end(readFileSync(file)); return; }
    res.setHeader('Content-Security-Policy', policy);
    res.end(readFileSync(file, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

/** The page opened in Chromium: the CSP violations it reported, its errors, what it shows after a click. */
async function open(url: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage(), errors: string[] = [];
    // the CDN of the page that loads a script from one
    await p.route(`${CDN}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__cdn = 1;' }));
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__v ??= []).push(`${e.violatedDirective} ${e.blockedURI} ${e.sample}`)));
    await p.goto(url, { waitUntil: 'load' });
    await p.waitForFunction(() => document.querySelector('#res li')?.textContent === 'q=a', null, { timeout: 10_000 });
    await p.click('#more');
    await p.waitForFunction(() => document.querySelector('#n')?.textContent === 'n=2', null, { timeout: 5000 });
    return { violations: await p.evaluate(() => (window as any).__v ?? []), errors, early: await p.evaluate(() => (globalThis as any)[Symbol.for('sinter.er')] instanceof Map), cdn: await p.evaluate(() => (window as any).__cdn ?? null) };
  } finally {
    await browser.close();
  }
}

describe('a fixture app\'s CSP on the next back end', () => {
  const builds: Record<string, { out: string; info: string[] }> = {};
  beforeAll(async () => {
    builds.plain = await built('plain');
    builds.changed = await built('changed', 'count=', { body: APP('b') });
  }, 120_000);

  test('the <meta> allows each inline script (the app\'s, the Speculation Rules) by its hash, and only those; sinter writes none', () => {
    const html = readFileSync(join(builds.plain!.out, 'index.html'), 'utf8');
    const scripts = scriptsOf(html);
    expect(scripts).toEqual([expect.stringContaining('"prefetch"'), 'window.__app = "a"']);
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)![1]!;
    expect(meta.startsWith(`${POLICY}; script-src 'self' 'sha256-`)).toBe(true);
    expect(meta.split("script-src 'self' ")[1]!.split(' ').sort()).toEqual([...new Set(scripts.map(sha))].map((h) => `'${h}'`).sort());
    expect(meta).not.toContain('unsafe-inline');
  });

  test('_headers: the app\'s lines kept, its policy given the hashes; the files for servers', () => {
    const { out, info } = builds.plain!;
    const scripts = scriptsOf(readFileSync(join(out, 'index.html'), 'utf8')).map(sha);
    const headers = readFileSync(join(out, '_headers'), 'utf8');
    expect(headers).toBe(HEADERS.replace(`Content-Security-Policy: ${POLICY}`, `Content-Security-Policy: ${POLICY}; script-src 'self' ${[...new Set(scripts)].map((h) => `'${h}'`).join(' ')}`));
    const json = JSON.parse(readFileSync(join(out, '.sinter/csp.json'), 'utf8'));
    expect(json.pages['index.html'].script.sort()).toEqual([...new Set(scripts)].sort());
    expect(json.pages['index.html'].urls).toEqual(['/index.html', '/']);
    expect(existsSync(join(out, '.sinter/csp.caddy')) || existsSync(join(out, '.sinter/csp.nginx'))).toBe(false);
    expect(info.join('\n')).toMatch(/A policy your server sends with script-src or default-src must allow the inline scripts by hash: \.sinter\/csp\.json/);
    // the page has its own policy: no <meta> added
    expect(readFileSync(join(out, 'index.html'), 'utf8').match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
  });

  test('the hashes change when a script does: the app\'s script changed, its hash only; the page\'s own code changes none', () => {
    const a = JSON.parse(readFileSync(join(builds.plain!.out, '.sinter/csp.json'), 'utf8')).script as string[];
    const b = JSON.parse(readFileSync(join(builds.changed!.out, '.sinter/csp.json'), 'utf8')).script as string[];
    expect(a).not.toEqual(b);
    expect(a.filter((h) => !b.includes(h))).toEqual([sha('window.__app = "a"')]);
    expect(readFileSync(join(builds.changed!.out, '_headers'), 'utf8')).toContain(b.map((h) => `'${h}'`).join(' '));
  });

  describe.skipIf(!chromium)('opened under the strict policy', () => {
    test.each([false, true])('policy as a header %s: no violation, the page runs', async (header) => {
      const s = await serve(builds.plain!.out, header);
      try {
        const r = await open(`${s.url}/?q=a`);
        expect(r.violations).toEqual([]);
        expect(r.errors).toEqual([]);
        expect(r.early).toBe(true);
      } finally { s.close(); }
    }, 60_000);

    test('a script the build did not hash is refused (the policy is in force)', async () => {
      const out = builds.plain!.out, html = readFileSync(join(out, 'index.html'), 'utf8');
      writeFileSync(join(out, 'tampered.html'), html.replace('</body>', '<script>window.__tampered = 1</script></body>'));
      const s = await serve(out, true);
      const browser = await chromium!.launch();
      try {
        const p = await browser.newPage();
        await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__v ??= []).push(e.violatedDirective)));
        await p.goto(`${s.url}/tampered.html?q=a`, { waitUntil: 'load' });
        expect(await p.evaluate(() => [(window as any).__tampered ?? null, (window as any).__v])).toEqual([null, ['script-src-elem']]);
      } finally { await browser.close(); s.close(); }
    }, 60_000);
  });
});

/** The policy of the page's first CSP <meta>, or null. */
const metaOf = (html: string) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1]?.replace(/&#39;|&apos;/g, "'") ?? null;

describe('a page no policy of the app governs the scripts of: the build\'s own <meta> when the app asks (`csp: { script }`)', () => {
  const b: Record<string, { out: string; info: string[] }> = {};
  const html = (name: string) => readFileSync(join(b[name]!.out, 'index.html'), 'utf8');
  beforeAll(async () => {
    // a header policy without script-src or default-src (frame-ancestors): it governs no script, the <meta> is added
    b.auto = await built('auto', 'n=', { meta: false, headers: "/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: frame-ancestors 'none'\n", csp: {} });
    b.cdn = await built('auto-cdn', 'n=', { meta: false, headers: null, head: `<script src="${CDN}/lib.js"></script>`, csp: { script: ['https://extra.example', "'wasm-unsafe-eval'"] } });
    b.default = await built('auto-default', 'n=', { meta: false, headers: null });
    b.off = await built('auto-off', 'n=', { meta: false, headers: null, csp: false });
    b.handler = await built('auto-handler', 'n=', { meta: false, headers: null, body: '<button id="h" onclick="window.__h = 1">h</button>', csp: {} });
  }, 180_000);

  test('first in <head> after <meta charset>, before every script; script-src \'self\' and the hashes, nothing else', () => {
    const h = html('auto'), policy = metaOf(h)!;
    expect(h).toMatch(/<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="[^"]*">/);
    expect(h.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(h.indexOf('<script'));
    expect(h.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    const hashes = [...new Set(scriptsOf(h).map(sha))];
    expect(hashes.length).toBe(2);
    expect(policy).toBe(`script-src 'self' ${hashes.map((x) => `'${x}'`).join(' ')}`);
    expect(JSON.parse(readFileSync(join(b.auto!.out, '.sinter/csp.json'), 'utf8')).pages['index.html'].script).toEqual(hashes);
    expect(b.auto!.info.join('\n')).toMatch(/1 page\(s\) got a CSP <meta> with script-src/);
  });

  test('_headers with a policy that governs no script: kept as written', () => {
    expect(readFileSync(join(b.auto!.out, '_headers'), 'utf8')).toBe("/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: frame-ancestors 'none'\n");
  });

  test('an external script\'s origin and the app\'s `csp: { script }` sources in it', () => {
    expect(metaOf(html('cdn'))).toMatch(/^script-src 'self'( 'sha256-[^']+')+ https:\/\/cdn\.example https:\/\/extra\.example 'wasm-unsafe-eval'$/);
  });

  test('by default and with `csp: false`: no <meta> (it would stop Chrome\'s preload scanner); csp.json still written', () => {
    for (const name of ['default', 'off']) {
      expect(html(name)).not.toContain('Content-Security-Policy');
      expect(existsSync(join(b[name]!.out, '.sinter/csp.json'))).toBe(true);
    }
  });

  test('a page with an inline event handler: no <meta> (a hash cannot allow it), an info line says so', () => {
    expect(html('handler')).not.toContain('Content-Security-Policy');
    expect(b.handler!.info.join('\n')).toMatch(/no CSP <meta> added to index\.html \(<button onclick>\)/);
  });

  test('`csp` checked: a typo, a value of another type, a source that is not one word fail', () => {
    expect(() => sinter({ csp: { scripts: [] } as never })).toThrow(/sinter\(\{ csp \}\): no option `scripts`; it takes `script`/);
    expect(() => sinter({ csp: 'strict' as never })).toThrow(/takes `false` or `\{ script \}`/);
    expect(() => sinter({ csp: { script: ["https://a.example 'unsafe-inline'"] } })).toThrow(/each one word/);
    expect(() => sinter({ csp: { script: ['https://a.example'] } })).not.toThrow();
    expect(() => sinter({ csp: false })).not.toThrow();
  });

  describe.skipIf(!chromium)('in Chromium, served with no policy of its own', () => {
    test.each(['auto', 'cdn', 'default'])('%s: no violation, the page runs', async (name) => {
      const s = await serve(b[name]!.out, false);
      try {
        const r = await open(`${s.url}/?q=a`);
        expect(r.violations).toEqual([]);
        expect(r.errors).toEqual([]);
        expect(r.early).toBe(true);
        expect(r.cdn).toBe(name === 'cdn' ? 1 : null);
      } finally { s.close(); }
    }, 60_000);

    test.each([['auto', null], ['default', 1]] as const)('%s: a script the build did not hash runs: %s', async (name, ran) => {
      const out = b[name]!.out;
      writeFileSync(join(out, 'tampered.html'), html(name).replace('</body>', '<script>window.__tampered = 1</script></body>'));
      const s = await serve(out, false);
      const browser = await chromium!.launch();
      try {
        const p = await browser.newPage();
        await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__v ??= []).push(e.violatedDirective)));
        await p.goto(`${s.url}/tampered.html?q=a`, { waitUntil: 'load' });
        expect(await p.evaluate(() => [(window as any).__tampered ?? null, (window as any).__v ?? []])).toEqual(ran ? [1, []] : [null, ['script-src-elem']]);
      } finally { await browser.close(); s.close(); }
    }, 60_000);
  });
});

describe('the CSP post plugin on pages with and without inline scripts', () => {
  const run = (option?: false | { script?: string[] }) => {
    const p = cspPlugin(option) as any, infos: string[] = [];
    p.configResolved({ base: '/', publicDir: '', logger: { info: (m: string) => infos.push(m) } });
    const page = '<!DOCTYPE html><html><head><meta charset="utf-8"><script src="/assets/app-head-x.js" data-sn-head="0"></script><script async src="/assets/index-draw-x.js"></script><link rel="stylesheet" href="/assets/a.css"></head><body></body></html>';
    const inl = '<!DOCTYPE html><html><head><meta charset="utf-8"><script>1</script></head><body></body></html>';
    const bundle: Record<string, any> = { 'index.html': { type: 'asset', fileName: 'index.html', source: page }, 'login.html': { type: 'asset', fileName: 'login.html', source: inl } };
    p.generateBundle.call({ emitFile() {} }, {}, bundle);
    return { draw: bundle['index.html'].source as string, inline: bundle['login.html'].source as string };
  };
  test('by default and with `false`: no <meta> on any page (it would stop Chrome\'s preload scanner)', () => {
    for (const r of [run(), run(false)]) {
      expect(r.draw).not.toContain('Content-Security-Policy');
      expect(r.inline).not.toContain('Content-Security-Policy');
    }
  });
  test('`csp: { script }` or `{}`: the app asks for it, every such page gets one, with its inline scripts\' hashes', () => {
    expect(metaOf(run({}).draw)).toBe("script-src 'self'");
    expect(metaOf(run({}).inline)).toBe(`script-src 'self' '${sha('1')}'`);
    expect(metaOf(run({ script: ['https://a.example'] }).draw)).toBe("script-src 'self' https://a.example");
  });
});
