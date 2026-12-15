// The apps the gate measures: their pages (a path and the selector of the content that counts as "shown"), the
// navigations, how to build one against a sinter copy, how to serve a build, and what to do in a fresh browser context
// before a measured load (Caley: sign in).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mainCheckout, workDir, sleep } from './util.mjs';
import { staticServer } from './serve.mjs';

const vite = (dir, out, run) => run(`node node_modules/vite/bin/vite.js build --logLevel warn --outDir ${JSON.stringify(out)} --emptyOutDir`, dir);

export const realworld = {
  name: 'realworld',
  // a slug the recorded API (mock/) has; the public API's first article is looked up at run time (gate.mjs)
  slug: 'introduction-to-machine-learning-for-developers',
  pages: {
    home: { path: '/', shown: '.article-preview .preview-link h1' },
    article: { path: '/article/{slug}', shown: '.article-content p' },
    login: { path: '/login', shown: '.auth-page h1' },
    profile: { path: '/profile/{author}', shown: '.profile-page .article-preview .preview-link h1' },
    tag: { path: '/tag/{tag}', shown: '.article-preview .preview-link h1' },
  },
  quick: ['home', 'article', 'login'],
  full: ['home', 'article', 'login', 'profile'],
  // navigation: from a page, hover the link 200 ms, click; the next page's content shown
  transitions: {
    'home-article': { from: 'home', link: '.article-preview a.preview-link', shown: '.article-page .article-content p' },
    'article-profile': { from: 'article', link: '.article-page .banner a.author', shown: '.profile-page .article-preview .preview-link h1' },
    'home-login': { from: 'home', link: 'nav a[href="/login"]', shown: '.auth-page h1' },
  },
  api: /^https:\/\/api\.realworld\.show\/api\//,
  async build({ sinter, out, run, linkAppModules }) {
    const dir = path.join(sinter, 'examples/realworld');
    linkAppModules(dir, path.join(mainCheckout(), 'examples/realworld/node_modules'), {
      '@tiaforge-ui/sinter': sinter, '@tiaforge-ui/sinter-markdown': path.join(sinter, 'packages/sinter-markdown'),
    });
    vite(dir, out, run);
  },
  serve: (dir) => staticServer(dir),
};

// Caley (not in this repository): CALEY_DIR is a Caley checkout with frontend/node_modules installed and the backend
// built (cargo build; or CALEY_BACKEND names the binary). The backend serves a build in DEMO_MODE (README.md).
const caleyDir = () => { const d = process.env.CALEY_DIR; if (!d) throw new Error('--app caley needs CALEY_DIR (README.md: Caley)'); return d; };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

export const caley = {
  name: 'caley',
  pages: {
    mail: { path: '/en/mail/' }, calendar: { path: '/en/calendar/' }, contacts: { path: '/en/contacts/' },
    settings: { path: '/en/settings/' }, tasks: { path: '/en/tasks/' },
  },
  quick: ['mail', 'contacts', 'calendar'],
  full: ['mail', 'calendar', 'contacts', 'settings', 'tasks'],
  transitions: {},
  api: /\/api\//,
  isBuilt: (d) => fs.existsSync(path.join(d, 'en')) || fs.existsSync(path.join(d, 'mail/index.html')),
  async build({ sinter, out, run, linkAppModules }) {
    const from = path.join(caleyDir(), 'frontend'), dir = path.join(sinter, 'caley-frontend');
    fs.cpSync(from, dir, { recursive: true, filter: (s) => !/\/(node_modules|\.sinter|dist)$/.test(s) });
    linkAppModules(dir, path.join(from, 'node_modules'), { '@tiaforge-ui/sinter': sinter });
    vite(dir, out, run);
  },
  async serve(dir) {
    const bin = process.env.CALEY_BACKEND ?? path.join(caleyDir(), 'backend/target/debug/caley');
    const port = await freePort(), base = `http://localhost:${port}`, cwd = workDir('caley-run', String(port));
    const p = spawn(bin, [], { cwd, stdio: 'ignore', env: { ...process.env, DEMO_MODE: 'true', CALDAV_PORT: String(port), APP_BASE_URL: base, ENCRYPTION_KEY: 'demo-key', STATIC_DIR: dir } });
    for (let i = 0; i < 120; i++) {
      if (await fetch(base + '/en/').then((r) => r.ok, () => false)) return { base, close: () => p.kill() };
      await sleep(500);
    }
    p.kill(); throw new Error(`Caley backend ${bin} did not answer on ${base}`);
  },
  // the demo sign-in ("Enter the demo"), unthrottled; then the HTTP cache is cleared so a cold load is a first visit
  async prepare(ctx, page, base, cdp) {
    await page.goto(base + '/en/');
    await page.getByRole('button', { name: 'Enter the demo' }).click();
    await page.waitForURL(/calendar/);
    await page.goto('about:blank');
    await cdp.send('Network.clearBrowserCache');
  },
};

export const APPS = { realworld, caley };
