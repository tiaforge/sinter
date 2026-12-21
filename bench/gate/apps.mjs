// The apps the gate measures: their pages (a path and the selector of the content that counts as "shown"), the
// navigations, how to build one against a sinter copy, how to serve a build, and what to do in a fresh browser context
// before a measured load (Caley: sign in).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mainCheckout, workDir, sleep, REPO } from './util.mjs';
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

// The weather example (examples/weather; not in main's tree at f4832e5): the app's files are always this checkout's,
// built against each build's sinter, so main and a new back end render the same app. In a headless browser the app
// answers the open-meteo requests from its own mock data (src/sinter.config.js); the visitor's position is refused
// (no geolocation permission), so the page shows London.
// its own install when it has Vite, else RealWorld's (the same Vite; the app needs nothing else)
const weatherModules = () => [path.join(mainCheckout(), 'examples/weather/node_modules'), path.join(mainCheckout(), 'examples/realworld/node_modules')]
  .find((d) => fs.existsSync(path.join(d, 'vite/package.json')));
export const weather = {
  name: 'weather',
  pages: { home: { path: '/', shown: '[data-testid="current-temperature"]' } },
  quick: ['home'],
  full: ['home'],
  transitions: {},
  api: /open-meteo|\/mocks\//,
  async build({ sinter, out, run, linkAppModules }) {
    const from = path.join(REPO, 'examples/weather'), dir = path.join(sinter, 'weather-app');
    fs.cpSync(from, dir, { recursive: true, filter: (s) => !/\/(node_modules|\.sinter|dist)$/.test(s) });
    linkAppModules(dir, weatherModules(), { '@tiaforge-ui/sinter': sinter });
    vite(dir, out, run);
  },
  serve: (dir) => staticServer(dir),
  // the app's files are part of the build
  key: () => {
    const root = path.join(REPO, 'examples/weather'), h = crypto.createHash('sha256');
    // (walked by hand: a recursive readdir enters node_modules, whose sinter link loops back to the repository)
    const files = [], walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { if (/^(node_modules|dist|\.sinter)$/.test(e.name)) continue; const f = d ? `${d}/${e.name}` : e.name; if (e.isDirectory()) walk(f); else if (e.isFile()) files.push(f); } };
    walk('');
    for (const f of files.sort()) h.update(f + '\0').update(fs.readFileSync(path.join(root, f)));
    return h.digest('hex').slice(0, 12);
  },
};

// Caley (not in this repository): CALEY_DIR is a Caley checkout with frontend/node_modules installed and the backend
// built (cargo build; or CALEY_BACKEND names the binary). The backend serves a build in DEMO_MODE (README.md).
const caleyDir = () => { const d = process.env.CALEY_DIR; if (!d) throw new Error('--app caley needs CALEY_DIR (README.md: Caley)'); return d; };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

export const caley = {
  name: 'caley',
  pages: {
    mail: { path: '/en/mail/' }, calendar: { path: '/en/calendar/' },
    // the first contact row (not the aria-hidden placeholder rows) / the first CalDAV account's name
    contacts: { path: '/en/contacts/', shown: '.contact-row:not(.contact-placeholder)' },
    settings: { path: '/en/settings/', shown: '.settings-account h4' },
    // the first task's title
    tasks: { path: '/en/tasks/', shown: '.task-title' },
    // a query the demo calendars answer (one event, "Board Meeting Prep"; the server embeds the results); its title
    search: { path: '/en/search/?q=meeting', shown: '.search-results .search-result strong' },
    // one message in its own window (the reader's pop-out): the demo's Work INBOX uid 5 ("Updated Remote Work
    // Policy", read, no thread, no attachment: the same on every visit); its body's text
    'mail-view': { path: '/en/mail/view/?account_id=demo-work&mailbox=INBOX&uid=5', shown: '.detail-body .mail-box p' },
  },
  quick: ['mail', 'contacts', 'calendar'],
  full: ['mail', 'calendar', 'contacts', 'settings', 'tasks'],
  // through the nav rail, a drawer at the gate's phone width (`pre`: its button opens it); mail: its first message row
  transitions: {
    'mail-contacts': { from: 'mail', pre: 'button[popovertarget="nav"]', link: 'nav#nav a[href$="/contacts/"]', shown: '.contact-row:not(.contact-placeholder)' },
    'contacts-mail': { from: 'contacts', pre: 'button[popovertarget="nav"]', link: 'nav#nav a[href$="/mail/"]', shown: '.message-row .row-lines' },
  },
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
  // the demo sign-in (DEMO_MODE's `POST /auth/login`, what "Enter the demo" sends), unthrottled, without the build's
  // sign-in page (a build whose sign-in page does not work yet is measured all the same); then the HTTP cache is
  // cleared so a cold load is a first visit
  async prepare(ctx, page, base, cdp) {
    const r = await page.request.post(base + '/auth/login', { form: {} });
    if (!r.ok()) throw new Error(`Caley demo sign-in: POST /auth/login answered ${r.status()}`);
    await cdp.send('Network.clearBrowserCache');
  },
  // the build's key: the Caley checkout is part of it
  key: () => fs.realpathSync(caleyDir()),
};

export const APPS = { realworld, caley, weather };
