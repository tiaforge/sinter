// @vitest-environment node
// RealWorld under a strict CSP on the next back end (task 1.17; docs/proposals/next-backend.md §3.3): built in both
// render modes with a policy without 'unsafe-inline' in each page's <meta> and in the app's _headers (RealWorld's own
// lines kept); the build adds the inline scripts' hashes to both. Home, an article and the sign-in page opened in
// Chromium with the policy as the <meta> and as a response header (from the built _headers): no violation, and each
// page runs (the feed and tags, the article and its comments, a failed sign-in's errors).
// And with no policy of the app's (RealWorld as it is: its _headers set none): the build's own <meta>, first in <head>
// (after <meta charset>), script-src 'self' and the hashes only; the pages run under it, a script it does not name is
// refused.
// Needs Chromium and the example's install (`npm ci --prefix examples/realworld`, which links this repository).
import { createServer, type Server } from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const repo = resolve(__dirname, '../../..'), rw = join(repo, 'examples/realworld'), mock = join(repo, 'bench/gate/mock');
const installed = existsSync(join(rw, 'node_modules/@tiaforge-ui/sinter')) && existsSync(join(rw, 'node_modules/@fontsource'));
const tmp = mkdtempSync(join(tmpdir(), 'sinter-next-csp-rw-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(tmp, { recursive: true, force: true }); });

// (scripts: 'self' only; RealWorld's own markup has style attributes (conduit-header.html) and Vite inlines its small
// font files as data: URLs, which the policy allows as an app with them would)
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://api.realworld.show; object-src 'none'; base-uri 'self'; form-action 'self'";
const OWN = readFileSync(join(rw, 'public/_headers'), 'utf8');

/** The policy in each page's <meta>, first in <head> (before any script it governs). */
const meta: Plugin = {
  name: 'test:csp-meta',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/<meta charset="utf-8">/i, (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${POLICY}">`) },
};

describe.skipIf(!chromium || !installed)('RealWorld under a strict CSP on the next back end', () => {
  const outs: Record<string, string> = {};
  beforeAll(async () => {
    // the example's public files, its _headers with a policy for every path
    const pub = join(tmp, 'public');
    cpSync(join(rw, 'public'), pub, { recursive: true });
    writeFileSync(join(pub, '_headers'), `${OWN.trimEnd()}\n/*\n  Content-Security-Policy: ${POLICY}\n`);
    const { apis } = await import(join(rw, 'apis.js'));
    const env = process.env.SINTER_BACKEND;
    process.env.SINTER_BACKEND = 'next';
    try {
      for (const render of ['inline', 'file'] as const) for (const own of [true, false]) {
        const name = own ? render : `${render}-auto`;
        outs[name] = join(tmp, name);
        await build({
          root: rw, configFile: false, logLevel: 'silent', publicDir: own ? pub : join(rw, 'public'), define: { __CONDUIT_SESSION__: 'false' },
          plugins: [...(own ? [meta] : []), sinter({ apis, libraries: ['@tiaforge-ui/sinter-markdown'], strict: true, typecheck: false, next: { render } })],
          resolve: { dedupe: ['@tiaforge-ui/sinter'] },
          build: { outDir: outs[name], emptyOutDir: true },
        });
      }
    } finally { if (env === undefined) delete process.env.SINTER_BACKEND; else process.env.SINTER_BACKEND = env; }
  }, 480_000);

  // (the two builds of a render mode differ only in the policy <meta>: their scripts must be byte-identical, which a
  // build that names the bridge's keys in the order its parallel loads happen is not, about every time)
  test.each(['inline', 'file'])('%s: the build is deterministic: the same scripts in two builds', (render) => {
    const scripts = (out: string) => {
      const files = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).sort();
      const inline = ['index.html', 'article.html', 'editor.html'].map((p) => [...readFileSync(join(out, p), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n'));
      return { files, code: files.map((f) => readFileSync(join(out, 'assets', f), 'utf8')), inline };
    };
    expect(scripts(outs[`${render}-auto`]!)).toEqual(scripts(outs[render]!));
  });

  test.each(['inline', 'file'])('%s: _headers keeps RealWorld\'s lines; its policy and each page\'s <meta> allow the inline scripts by hash only', (render) => {
    const out = outs[render]!;
    const headers = readFileSync(join(out, '_headers'), 'utf8');
    expect(headers.startsWith(OWN.trimEnd())).toBe(true);
    const json = JSON.parse(readFileSync(join(out, '.sinter/csp.json'), 'utf8'));
    expect(Object.keys(json.pages)).toEqual(expect.arrayContaining(['index.html', 'article.html', 'login.html']));
    expect(headers).toContain(`Content-Security-Policy: ${POLICY.replace("script-src 'self'", `script-src 'self' ${json.script.map((h: string) => `'${h}'`).join(' ')}`)}`);
    expect(json.pages['article.html'].urls).toContain('/article/:slug');
    for (const page of ['index.html', 'article.html', 'login.html']) {
      const html = readFileSync(join(out, page), 'utf8');
      const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)![1]!;
      expect(policy).toBe(POLICY.replace("script-src 'self'", `script-src 'self' ${json.pages[page].script.map((h: string) => `'${h}'`).join(' ')}`));
      expect(policy.split('; ').find((d) => d.startsWith('script-src'))).not.toContain('unsafe-inline');
      // inline: the first-render script is one of them; file: it is a file the policy's 'self' allows
      expect(json.pages[page].script.length).toBeGreaterThanOrEqual(render === 'inline' ? 2 : 1);
    }
  });

  /** A static server for the build `name`: RealWorld's paths; `?csp=header`, the policy of its _headers sent, no <meta>. */
  async function serve(name: string): Promise<{ url: string; close(): void }> {
    const out = outs[name]!;
    const policy = /^\/\*\n\s+Content-Security-Policy: (.*)$/m.exec(readFileSync(join(out, '_headers'), 'utf8'))?.[1] ?? '';
    const server: Server = createServer((req, res) => {
      const u = new URL(req.url!, 'http://x'), p = u.pathname;
      const page = p === '/' ? 'index.html' : p.startsWith('/article/') ? 'article.html' : p === '/login' ? 'login.html' : null;
      const file = join(out, page ?? p);
      if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[extname(file)] ?? 'application/octet-stream');
      if (!page || u.searchParams.get('csp') !== 'header') { res.end(readFileSync(file)); return; }
      // the policy as a response header, as a host sends it from _headers, and no <meta>
      res.setHeader('Content-Security-Policy', policy);
      res.end(readFileSync(file, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
  }

  /** `url` opened: the violations, the errors, and `check` passed. */
  async function open(url: string, check: (p: import('playwright').Page) => Promise<void>) {
    const browser = await chromium!.launch();
    try {
      const ctx = await browser.newContext(), p = await ctx.newPage(), errors: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__v ??= []).push(`${e.violatedDirective} ${e.blockedURI} ${e.sample}`)));
      await p.route(/^https:\/\/api\.realworld\.show\/api\//, async (r) => {
        const path = new URL(r.request().url()).pathname;
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
        if (path === '/api/users/login') return r.fulfill({ status: 422, contentType: 'application/json', headers: cors, body: JSON.stringify({ errors: { 'email or password': ['is invalid'] } }) });
        const name = path === '/api/tags' ? 'tags' : path === '/api/articles' ? 'articles' : /\/comments$/.test(path) ? 'comments' : /^\/api\/articles\/[^/]+$/.test(path) ? 'article' : null;
        await r.fulfill({ status: name ? 200 : 404, contentType: 'application/json', headers: cors, body: name ? readFileSync(join(mock, `${name}.json`), 'utf8') : '{}' });
      });
      await p.route(/^https:\/\/raw\.githubusercontent\.com\//, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
      await p.goto(url, { waitUntil: 'load' });
      await check(p);
      await p.waitForTimeout(300);
      return { violations: await p.evaluate(() => (window as any).__v ?? []), errors, tampered: await p.evaluate(() => (window as any).__tampered ?? null) };
    } finally {
      await browser.close();
    }
  }

  const pages: Array<[string, string, (p: import('playwright').Page) => Promise<void>]> = [
    ['home', '/', async (p) => { await p.waitForFunction(() => document.querySelectorAll('.tag-list a').length > 0 && document.querySelectorAll('.article-preview h1').length > 0, null, { timeout: 15_000 }); }],
    ['an article', '/article/introduction-to-machine-learning-for-developers', async (p) => {
      await p.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('Introduction to Machine Learning') && document.querySelectorAll('.card .card-text').length > 0, null, { timeout: 15_000 });
    }],
    ['sign in', '/login', async (p) => {
      await p.fill('input[type=email]', 'a@example.com');
      await p.fill('input[type=password]', 'wrong');
      await p.click('button[type=submit], form button');
      await p.waitForFunction(() => /is invalid/.test(document.querySelector('.error-messages')?.textContent ?? ''), null, { timeout: 15_000 });
    }],
  ];

  describe.each(['inline', 'file'])('%s', (render) => {
    let s: { url: string; close(): void } | null = null;
    beforeAll(async () => { s = await serve(render); });
    afterAll(() => s?.close());
    for (const how of ['meta', 'header'] as const) {
      test.each(pages)(`%s, the policy as a ${how}: no violation, the page runs`, async (_, path, check) => {
        const r = await open(`${s!.url}${path}?csp=${how}`, check);
        expect(r.violations).toEqual([]);
        expect(r.errors).toEqual([]);
      }, 60_000);
    }
  });

  describe.each(['inline', 'file'])('%s, no policy of the app\'s', (render) => {
    const name = `${render}-auto`;
    let s: { url: string; close(): void } | null = null;
    beforeAll(async () => { s = await serve(name); });
    afterAll(() => s?.close());

    test('each page: the build\'s <meta> first in <head> (after <meta charset>), script-src \'self\' and its hashes only; _headers as RealWorld wrote it', () => {
      const out = outs[name]!, json = JSON.parse(readFileSync(join(out, '.sinter/csp.json'), 'utf8'));
      expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(OWN);
      for (const page of ['index.html', 'article.html', 'login.html']) {
        const html = readFileSync(join(out, page), 'utf8');
        const m = /<head>\s*<meta charset="utf-8">\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)">/i.exec(html);
        expect(m, page).not.toBe(null);
        expect(m!.index + m![0].length).toBeLessThan(html.indexOf('<script'));
        expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
        expect(m![1]).toBe(`script-src 'self' ${json.pages[page].script.map((h: string) => `'${h}'`).join(' ')}`);
      }
    });

    test.each(pages)('%s: no violation, the page runs', async (_, path, check) => {
      const r = await open(`${s!.url}${path}`, check);
      expect(r.violations).toEqual([]);
      expect(r.errors).toEqual([]);
    }, 60_000);

    test('a script the build did not hash is refused', async () => {
      const out = outs[name]!;
      writeFileSync(join(out, 'tampered.html'), readFileSync(join(out, 'index.html'), 'utf8').replace('</body>', '<script>window.__tampered = 1</script></body>'));
      const r = await open(`${s!.url}/tampered.html`, async (p) => { await p.waitForFunction(() => document.querySelectorAll('.article-preview h1').length > 0, null, { timeout: 15_000 }); });
      expect(r.tampered).toBe(null);
      expect(r.violations).toHaveLength(1);
      expect(r.violations[0]).toMatch(/^script-src-elem inline /);
      expect(r.errors).toEqual([]);
    }, 60_000);
  });
});
