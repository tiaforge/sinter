// @vitest-environment node
// RealWorld under a strict CSP on the next back end (task 1.17; docs/proposals/next-backend.md §3.3): built with a
// policy without 'unsafe-inline' in each page's <meta> and in the app's _headers (RealWorld's own lines kept); sinter
// writes no inline script (CONTRACT.md "Draw pass" 12): the only one is main's Speculation Rules, whose hash the build
// adds to both; the CSS branches' rules, which such a policy refuses in a `<style>`, are a stylesheet file. Home, an article
// and the sign-in page opened in Chromium with the policy as the <meta> and as a response header (from the built
// _headers): no violation, and each page runs (the feed and tags, the article and its comments, a failed sign-in's
// errors).
// And with no policy of the app's (RealWorld as it is: its _headers set none) and `csp: {}`: the build's own <meta>,
// first in <head> (after <meta charset>), script-src 'self' only; the pages run under it, a script it does not name is
// refused.
// Needs Chromium and the example's install (`npm ci --prefix examples/realworld`, which links this repository).
import { createHash } from 'node:crypto';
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
      for (const own of [true, false]) {
        const name = own ? 'own' : 'auto';
        outs[name] = join(tmp, name);
        await build({
          root: rw, configFile: false, logLevel: 'silent', publicDir: own ? pub : join(rw, 'public'), define: { __CONDUIT_SESSION__: 'false' },
          plugins: [...(own ? [meta] : []), sinter({ apis, libraries: ['@tiaforge-ui/sinter-markdown'], strict: true, typecheck: false, ...(own ? {} : { csp: {} }) })],
          resolve: { dedupe: ['@tiaforge-ui/sinter'] },
          build: { outDir: outs[name], emptyOutDir: true },
        });
      }
    } finally { if (env === undefined) delete process.env.SINTER_BACKEND; else process.env.SINTER_BACKEND = env; }
  }, 480_000);

  // (the two builds differ only in the policy <meta>: their scripts must be byte-identical, which a build that names
  // the bridge's keys in the order its parallel loads happen is not, about every time)
  test('the build is deterministic: the same scripts in two builds; no inline script', () => {
    const scripts = (out: string) => {
      const files = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).sort();
      return { files, code: files.map((f) => readFileSync(join(out, 'assets', f), 'utf8')) };
    };
    expect(scripts(outs.auto!)).toEqual(scripts(outs.own!));
    for (const out of Object.values(outs)) for (const page of readdirSync(out).filter((f) => f.endsWith('.html'))) expect(readFileSync(join(out, page), 'utf8'), page).not.toMatch(/<script(?![^>]*\ssrc=)(?! type="speculationrules")[^>]*>/);
  });

  test('_headers keeps RealWorld\'s lines; its policy and each page\'s <meta> allow the Speculation Rules by hash only; the CSS branches\' rules a file', () => {
    const out = outs.own!;
    const json = JSON.parse(readFileSync(join(out, '.sinter/csp.json'), 'utf8'));
    // (a hash per distinct Speculation Rules: a page that reads `$url` leaves its own URLs out of its rules)
    const rules = new Set(readdirSync(out).filter((f) => f.endsWith('.html')).map((f) => /<script type="speculationrules">([\s\S]*?)<\/script>/.exec(readFileSync(join(out, f), 'utf8'))?.[1]).filter(Boolean));
    expect(json.script).toHaveLength(rules.size);
    const own = POLICY.replace("script-src 'self'", `script-src 'self' ${json.script.map((h: string) => `'${h}'`).join(' ')}`);
    expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(`${OWN.trimEnd()}\n/*\n  Content-Security-Policy: ${own}\n`);
    for (const page of ['index.html', 'article.html', 'login.html']) {
      const html = readFileSync(join(out, page), 'utf8');
      // (a page's <meta>: its own rules' hash)
      const mine = `'sha256-${createHash('sha256').update(/<script type="speculationrules">([\s\S]*?)<\/script>/.exec(html)![1]!, 'utf8').digest('base64')}'`;
      expect(json.script.map((h: string) => `'${h}'`)).toContain(mine);
      expect(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)![1]!.replace(/&#39;/g, "'")).toBe(POLICY.replace("script-src 'self'", `script-src 'self' ${mine}`));
      expect(html, page).not.toContain('<style>');
      const sheet = /<script src="\/assets\/app-head-[\w-]{8}\.js" data-sn-head="\d+"><\/script><link rel="stylesheet" href="\/(assets\/[\w-]+-sn-[\w-]{8}\.css)">/.exec(html)?.[1];
      expect(readFileSync(join(out, sheet!), 'utf8'), page).toContain('[data-sn-v=');
    }
    // (without the app's policy: a `<style>`)
    expect(readFileSync(join(outs.auto!, 'index.html'), 'utf8')).toContain('<style>');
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

  describe('the app\'s policy', () => {
    let s: { url: string; close(): void } | null = null;
    beforeAll(async () => { s = await serve('own'); });
    afterAll(() => s?.close());
    for (const how of ['meta', 'header'] as const) {
      test.each(pages)(`%s, the policy as a ${how}: no violation, the page runs`, async (_, path, check) => {
        const r = await open(`${s!.url}${path}?csp=${how}`, check);
        expect(r.violations).toEqual([]);
        expect(r.errors).toEqual([]);
      }, 60_000);
    }
  });

  describe('no policy of the app\'s, `csp: {}`', () => {
    const name = 'auto';
    let s: { url: string; close(): void } | null = null;
    beforeAll(async () => { s = await serve(name); });
    afterAll(() => s?.close());

    test('each page: the build\'s <meta> first in <head> (after <meta charset>), script-src \'self\' and the Speculation Rules\' hash only; _headers as RealWorld wrote it', () => {
      const out = outs[name]!;
      expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(OWN);
      const json = JSON.parse(readFileSync(join(out, '.sinter/csp.json'), 'utf8'));
      for (const page of ['index.html', 'article.html', 'login.html']) {
        const html = readFileSync(join(out, page), 'utf8');
        const m = /<head>\s*<meta charset="utf-8">\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)">/i.exec(html);
        expect(m, page).not.toBe(null);
        expect(m!.index + m![0].length).toBeLessThan(html.indexOf('<script'));
        expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
        expect(m![1]!.replace(/&#39;/g, "'")).toBe(`script-src 'self' ${json.pages[page].script.map((h: string) => `'${h}'`).join(' ')}`);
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
