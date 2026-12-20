// Swaps and data-sn-permanent end to end (`sinter({ swap: true })`, docs/proposals/swap-navigation.md), in
// Chromium, Firefox and WebKit through Playwright: builds the pages, serves them and runs the scenario in
// each. A browser that does not start is a failure under CI (`CI` set), else reported as skipped. Exits
// non-zero on any failure.
//   node run.mjs [chromium|firefox|webkit ...]
//   HEADED=1 xvfb-run node run.mjs     headed browsers (a display, or xvfb on Linux): adds the back/forward
//                                      cache, which headless browsers do not keep (headed WebKit under xvfb
//                                      crashes on any view transition, sinter or not)
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = fileURLToPath(new URL('.', import.meta.url));
const pw = createRequire(join(here, '../../package.json'))('playwright');
if (spawnSync('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd: here, stdio: 'inherit' }).status) process.exit(1);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let slow = false, plainA = false, failB = false, slowNav = false;
/**
 * Another origin's module script in B's body, as a CDN injects one (Cloudflare's analytics beacon): `/control/beacon-ok`
 * one that runs (it counts its runs), `-blocked` one that does not load (an extension blocks it), `-sri` one whose
 * `integrity` does not match, `-none` none
 */
let beacon = 'none';
const other = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path !== '/beacon.js') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end('window.__beacon = (window.__beacon ?? 0) + 1;');
});
await new Promise((r) => other.listen(0, '127.0.0.1', r));
// (`localhost`: another origin than the pages' `127.0.0.1`)
const elsewhere = `http://localhost:${other.address().port}`;
const BEACONS = {
  none: '',
  ok: `<script type="module" src="${elsewhere}/beacon.js" crossorigin="anonymous"></script>`,
  blocked: `<script type="module" src="${elsewhere}/blocked.js" crossorigin="anonymous"></script>`,
  sri: `<script type="module" src="${elsewhere}/beacon.js" integrity="sha384-${'A'.repeat(64)}" crossorigin="anonymous"></script>`,
};
/** every path the server was asked for (a page the swap cannot take would be asked for twice) */
const requested = [];
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  requested.push(path);
  // `/control/plain-a`: the next request for `/` answers an error (it cannot swap; the load after it is answered)
  if (path === '/control/plain-a') { plainA = true; res.writeHead(204); return res.end(); }
  if (plainA && path === '/') { plainA = false; res.writeHead(500, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>error</title><p>error</p>'); }
  // `/control/fail-b`: the next request for `/b/` answers an error (the swap's: it loads instead, and the load is answered)
  if (path === '/control/fail-b') { failB = true; res.writeHead(204); return res.end(); }
  if (failB && path === '/b/') { failB = false; res.writeHead(500, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>error</title><p>error</p>'); }
  if (path.startsWith('/control/beacon-')) { beacon = path.slice('/control/beacon-'.length); res.writeHead(204); return res.end(); }
  // `/control/slow-nav`: the next nav file answers 600 ms late (the page shows before a swap can take a click)
  if (path === '/control/slow-nav') { slowNav = true; res.writeHead(204); return res.end(); }
  if (slowNav && /^\/assets\/app-nav-/.test(path)) { slowNav = false; await new Promise((r) => setTimeout(r, 600)); }
  // `/control/slow`: the next page answers 600 ms late (a second click while the swap fetches)
  if (path === '/control/slow') { slow = true; res.writeHead(204); return res.end(); }
  if (slow && extname(path) === '' && path !== '/control/') { slow = false; await new Promise((r) => setTimeout(r, 600)); }
  // a page without sinter: what the browser itself does on a reload
  if (path === '/control/') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>control</title><div style="block-size: 5000px"></div>'); }
  // `/b`: a page the build lists at both paths, which the server redirects to `/b/`
  if (path === '/b') { res.writeHead(301, { Location: '/b/' }); return res.end(); }
  const file = path === '/' ? 'index.html' : /^\/(b|plain|off|nojs)\/$/.test(path) ? `${path.slice(1)}index.html` : normalize(path).replace(/^\/+/, '');
  try {
    let body = await readFile(join(here, 'dist', file));
    if (path === '/b/' && BEACONS[beacon]) body = body.toString().replace('</body>', `${BEACONS[beacon]}</body>`);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    // the app's 404 page has the app's CSS, page transitions included (else Chromium reports the transition it skips)
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>Not found</title><style>@view-transition { navigation: auto; }</style><h1>Not found</h1>');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/** what the scenario reads of the page */
const read = () => {
  const keep = document.getElementById('keep');
  const ids = [...document.querySelectorAll('[data-sn]')].map((x) => x.getAttribute('data-sn'));
  return {
    path: location.pathname, marker: window.__marker ?? null, kept: window.__keep === keep,
    notes: keep.querySelector('textarea').value, scroll: document.getElementById('scroller').scrollTop,
    title: document.title, titles: document.head.querySelectorAll('title').length,
    description: [...document.head.querySelectorAll('meta[name="description"]')].map((m) => m.content),
    robots: document.head.querySelectorAll('meta[name="robots"]').length,
    outline: getComputedStyle(document.body).outlineStyle,
    heading: document.getElementById('heading')?.textContent ?? null,
    items: document.querySelectorAll('#items li').length,
    count: document.querySelector('#count span')?.textContent ?? null,
    hits: document.getElementById('hits')?.textContent ?? null,
    duplicateIds: ids.filter((x, i) => ids.indexOf(x) !== i),
    pixel: !!document.getElementById('pixel'),
    announced: document.querySelector('body > [role=status]')?.textContent ?? null,
    pages: window.__pages ?? [],
  };
};

let failed = 0;
const browsers = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit'];
for (const name of browsers) {
  let browser;
  try { browser = await pw[name].launch({ headless: !process.env.HEADED }); } catch (e) {
    console.log(`${name}: ${process.env.CI ? '✗ did not start' : 'skipped'} (${e.message.split('\n')[0]})`);
    if (process.env.CI) failed++;
    continue;
  }
  // a page whose `goto` returns once the swap is installed: on the next back end the nav file (rt/swap.ts) loads after
  // the page's rest module, once the page has settled, and a click before it has run is a page load (CONTRACT.md
  // "Swaps"); the steps below click as soon as the title is right. A load the browser makes otherwise (a reload, a
  // traversal that loads its entry, a link that loads) is waited for the same way by the steps' `ready` and `at`: the
  // title is right before the nav file has run (CI, Chromium: the swap after the traversal that loads clicked first, a
  // page load, "Back after a swapped Back reads $url again: marker null")
  const open = async () => {
    const p = await browser.newPage(), go = p.goto.bind(p);
    p.goto = async (...a) => {
      const r = await go(...a);
      await p.waitForFunction(() => !document.getElementById('sn-n') || self.sn$N, null, { timeout: 5000 }).catch(() => {});
      return r;
    };
    return p;
  };
  const page = await open();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // a page load the browser makes (the swap's own fetch is not one)
  const loads = [];
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads.push(new URL(r.url()).pathname);
    // the <noscript> image of B: requested only if the swap made it live
    if (new URL(r.url()).pathname === '/pixel.gif') loads.push('pixel');
  });
  page.on('console', (m) => {
    // WebKit refuses Speculation Rules prefetches over http; the 404 page is the one the last step loads.
    // WebKit does not match the build's `<link rel="preload" as="fetch">` to the page's request (it requests
    // twice on a page load, swaps or not) and says so a few seconds after the load: not the swap's
    // (headed browsers also ask for /favicon.ico, which this app has not)
    // (the other origin's scripts the steps block, or whose integrity does not match: the browser reports them, as on a load)
    if (/Prefetch request denied|was preloaded using link preload but not used/.test(m.text()) || m.text().includes(elsewhere) || (m.location().url ?? '').startsWith(elsewhere) || ['/nope/', '/favicon.ico'].includes(new URL(m.location().url || base).pathname)) return;
    if (['error', 'warning'].includes(m.type())) errors.push(m.text());
  });
  const steps = [];
  const check = (step, got, want) => {
    const bad = Object.entries(want).filter(([k, v]) => JSON.stringify(got[k]) !== JSON.stringify(v));
    steps.push(bad.length ? `✗ ${step}: ${bad.map(([k, v]) => `${k} ${JSON.stringify(got[k])}, want ${JSON.stringify(v)}`).join('; ')}` : `✓ ${step}`);
    if (bad.length) failed++;
  };
  const settle = (fn) => page.waitForFunction(fn, null, { timeout: 5000 }).catch(() => {});
  try {
    await page.goto(base + '/');
    await settle(() => document.title === 'A: Alpha');
    await page.evaluate(() => {
      window.__marker = 1; window.__keep = document.getElementById('keep');
      window.__bound = document.getElementById('bound'); window.__li = document.querySelector('#kept-list li'); window.__branch = document.getElementById('branch');
      // per-page app code: an event after each mount
      document.addEventListener('sn-page', (e) => (window.__pages ??= []).push(`${e.detail.kind} ${new URL(e.detail.to).pathname}`));
      // B's drawer is styled by B's own stylesheet: a transition on it means it was styled before that sheet applied
      document.addEventListener('transitionrun', (e) => { if (e.target.id === 'drawer') window.__drawer = (window.__drawer ?? 0) + 1; }, true);
    });
    await page.fill('#keep textarea', 'kept text');
    await page.evaluate(() => { document.getElementById('scroller').scrollTop = 120; });
    await page.click('#inc');
    check('A loads', await page.evaluate(read), { title: 'A: Alpha', description: ['about alpha'], heading: 'Alpha', count: 'A 1', outline: 'none' });

    await page.click('#to-b');
    await settle(() => location.pathname === '/b/' && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    await page.click('#inc');
    check('link to B swaps', await page.evaluate(read), {
      path: '/b/', marker: 1, kept: true, notes: 'kept text', scroll: 120, title: 'B: Beta', titles: 1, description: ['about beta'],
      robots: 1, outline: 'solid', heading: 'Beta', items: 3, count: 'B 2', duplicateIds: [], pixel: false, pages: ['push /b/'],
    });
    // the bound kept element: the same element and nodes, taken over by B's code
    const bound = await page.evaluate(() => ({
      same: window.__bound === document.getElementById('bound') && window.__li === document.querySelector('#kept-list li') && window.__branch === document.getElementById('branch'),
      where: document.getElementById('where').textContent, rows: document.querySelectorAll('#kept-list li').length,
      kind: document.getElementById('kind').textContent, onlyB: !!document.getElementById('only-b'),
    }));
    await page.click('#more');
    await settle(() => document.querySelectorAll('#kept-list li').length === 4);
    check('a kept element that binds: the same nodes, taken over by the next page', { ...bound, after: await page.evaluate(() => [...document.querySelectorAll('#kept-list li')].map((x) => x.textContent)) }, {
      same: true, where: 'B: Beta', rows: 3, after: ['row 1', 'row 2', 'row 3', 'row 4'], kind: 'b', onlyB: true,
    });
    await settle(() => document.querySelector('body > [role=status]')?.textContent === 'B: Beta');
    check('the new title is announced', await page.evaluate(read), { announced: 'B: Beta' });

    await page.goBack();
    await settle(() => location.pathname === '/' && document.title === 'A: Alpha');
    check('Back to A', await page.evaluate(read), {
      path: '/', marker: 1, kept: true, notes: 'kept text', title: 'A: Alpha', titles: 1, description: ['about alpha'],
      robots: 0, outline: 'none', heading: 'Alpha', items: 0, count: 'A 0', duplicateIds: [],
    });

    await page.goForward();
    await settle(() => location.pathname === '/b/' && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    check('Forward to B', await page.evaluate(read), { path: '/b/', marker: 1, kept: true, title: 'B: Beta', robots: 1, outline: 'solid', items: 3, duplicateIds: [] });
    // the body's handler is the new page's alone: one click, one hit (B's counter was clicked once before)
    const hits = +(await page.evaluate(() => document.getElementById('hits').textContent));
    await page.click('h1');
    check('the body keeps one handler', await page.evaluate(read), { hits: String(hits + 1) });

    // navigate() in a handler is a visit too
    await page.click('#to-a');
    await settle(() => location.pathname === '/' && document.title === 'A: Alpha' && document.getElementById('go-b'));
    await page.click('#go-b');
    await settle(() => location.pathname === '/b/' && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    check('navigate() from a handler swaps', await page.evaluate(read), { path: '/b/', marker: 1, kept: true, robots: 1, items: 3, duplicateIds: [] });
    // a page with nothing bound: the build must still ship its module (the kept element is the reason)
    await page.click('#to-plain');
    await settle(() => location.pathname === '/plain/' && document.title === 'Plain');
    check('to a page with nothing bound', await page.evaluate(read), { path: '/plain/', marker: 1, kept: true, notes: 'kept text', title: 'Plain', titles: 1, description: [], robots: 0, outline: 'none', heading: 'Plain', duplicateIds: [] });
    await page.click('#to-b');
    await settle(() => location.pathname === '/b/' && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    check('and from it', await page.evaluate(read), { path: '/b/', marker: 1, kept: true, title: 'B: Beta', description: ['about beta'], robots: 1, items: 3, duplicateIds: [] });
    // the focus on an element of the page left (a menu's opener, which closing the menu focuses again): removing it
    // styles the page (Chromium), which must be with the next page's stylesheets already applied (B's drawer does
    // not slide from where no sheet put it)
    await page.click('#to-a');
    await settle(() => location.pathname === '/' && document.title === 'A: Alpha');
    await page.focus('#inc');
    await page.evaluate(() => { window.__drawer = 0; document.getElementById('to-b').click(); });
    await settle(() => location.pathname === '/b/' && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    await page.waitForTimeout(100);
    check('the next page is first styled with its stylesheets', await page.evaluate(() => ({ path: location.pathname, transitions: window.__drawer })), { path: '/b/', transitions: 0 });
    // its stylesheet, once the swap is done: one link, its attribute as the page wrote it (no `media` left at the
    // value that held it), and still applied after something reloads it (a theme switch)
    const bSheets = () => [...document.head.querySelectorAll('link[rel=stylesheet]')].filter((l) => /\/b[-.][^/]*\.css$/.test(new URL(l.href).pathname));
    // (the copy that replaces the held sheet has loaded: one link left)
    await page.waitForFunction(`(${bSheets})().length === 1`, null, { timeout: 5000 }).catch(() => {});
    const sheet = await page.evaluate(async (find) => {
      const links = (0, eval)(find)();
      const out = { links: links.length, media: links[0]?.getAttribute('media') ?? null, outline: '' };
      if (links[0]) {
        const loaded = new Promise((r) => { links[0].addEventListener('load', r, { once: true }); setTimeout(r, 5000); });
        links[0].disabled = true;
        links[0].disabled = false;
        await loaded;
        out.outline = getComputedStyle(document.body).outlineStyle;
      }
      return out;
    }, `(${bSheets})`);
    check('and the stylesheet stays as the page wrote it, applied after a reload', sheet, { links: 1, media: null, outline: 'solid' });
    check('one page load so far', { loads: [...loads] }, { loads: ['/'] });

    // the last click wins: a link to the page shown, while the swap to A is pending, swaps B in again
    await page.evaluate(() => { window.__pages = []; document.getElementById('to-a').click(); document.getElementById('to-b').click(); });
    await settle(() => window.__pages.length && document.title === 'B: Beta' && document.querySelectorAll('#items li').length === 3);
    // (a link to the URL shown replaces the entry, as the browser does with a load)
    check('two clicks: the last one wins', await page.evaluate(read), { path: '/b/', marker: 1, kept: true, title: 'B: Beta', items: 3, duplicateIds: [], pages: ['replace /b/'] });
    check('still one page load, and no <noscript> request', { loads: [...loads] }, { loads: ['/'] });

    // what is left to the browser: a link with data-sn-swap="off", a page with it on <html>, and links from that page
    await Promise.all([page.waitForEvent('load', { timeout: 5000 }), page.click('#to-b-load')]);
    await settle(() => document.title === 'B: Beta');
    check('a link with data-sn-swap="off" loads its page', await page.evaluate(read), { path: '/b/', marker: null });
    await page.evaluate(() => { window.__marker = 8; });
    await Promise.all([page.waitForEvent('load', { timeout: 5000 }), page.click('#to-off')]);
    check('a page with <html data-sn-swap="off"> is loaded', await page.evaluate(() => ({ path: location.pathname, marker: window.__marker ?? null, title: document.title })), { path: '/off/', marker: null, title: 'Off' });
    await page.evaluate(() => { window.__marker = 9; });
    await Promise.all([page.waitForEvent('load', { timeout: 5000 }), page.click('#to-b')]);
    await settle(() => document.title === 'B: Beta');
    check('and a link from it is a page load', await page.evaluate(read), { path: '/b/', marker: null, title: 'B: Beta' });

    // a page that is not there (a 404): a page load
    await page.evaluate(() => { window.__marker = 2; const a = document.createElement('a'); a.id = 'away'; a.href = '/nope/'; a.textContent = 'away'; document.body.append(a); });
    await Promise.all([page.waitForURL(base + '/nope/', { timeout: 5000 }), page.click('#away')]);
    check('a page without it loads', { path: new URL(page.url()).pathname, marker: await page.evaluate(() => window.__marker ?? null) }, { path: '/nope/', marker: null });
  } catch (e) { steps.push(`✗ ${e.message.split('\n')[0]}`); failed++; }

  // the page's scroll position and the history (a fresh page: the first one's history is long)
  const p2 = await open();
  p2.on('pageerror', (e) => errors.push(e.message));
  const y = () => p2.evaluate(() => Math.round(scrollY));
  const near = (a, b) => Math.abs(a - b) <= 2;
  const ready = (path, title) => p2.waitForFunction(([p, t]) => location.pathname === p && document.title === t && (!document.getElementById('sn-n') || self.sn$N), [path, title], { timeout: 5000 }).catch(() => {});
  try {
    // what this browser does on a reload of a page without sinter (headless WebKit restores nothing)
    await p2.goto(base + '/control/');
    await p2.evaluate(() => scrollTo(0, 700));
    await p2.waitForTimeout(150);
    await p2.reload();
    await p2.waitForTimeout(300);
    const restores = near(await y(), 700);
    const reloaded = (step, got, want) => (restores ? check(step, { y: near(got, want) ? want : got }, { y: want }) : steps.push(`- ${step}: the browser restores no position on a reload, even without sinter`));
    // before any swap, a reload is the browser's: it restores the position (opting in must not turn that off)
    await p2.goto(base + '/');
    await ready('/', 'A: Alpha');
    await p2.evaluate(() => scrollTo(0, 700));
    await p2.waitForTimeout(150);
    await p2.reload();
    await ready('/', 'A: Alpha');
    await p2.waitForTimeout(300);
    reloaded('a reload restores the position, before any swap', await y(), 700);

    // each entry keeps its own position: A at 800, B at 300; Back is A at 800, Forward B at 300
    await p2.evaluate(() => { window.__marker = 3; scrollTo(0, 800); });
    await p2.waitForTimeout(150);
    await p2.evaluate(() => document.getElementById('to-b').click());
    await ready('/b/', 'B: Beta');
    check('a link starts the next page at the top', { y: await y() }, { y: 0 });
    await p2.evaluate(() => scrollTo(0, 300));
    await p2.waitForTimeout(150);
    await p2.goBack();
    await ready('/', 'A: Alpha');
    await p2.waitForTimeout(150);
    check('Back restores the page left, not the page leaving', { y: near(await y(), 800) ? 800 : await y(), marker: await p2.evaluate(() => window.__marker) }, { y: 800, marker: 3 });
    await p2.goForward();
    await ready('/b/', 'B: Beta');
    await p2.waitForTimeout(150);
    check('Forward too', { y: near(await y(), 300) ? 300 : await y() }, { y: 300 });

    // a position below what A has before its data is in (its #tall block): Back restores it once the data is there,
    // rather than the position the swap could take before (which it must not keep as the entry's)
    await p2.goBack();
    await ready('/', 'A: Alpha');
    await p2.waitForTimeout(150);
    await p2.evaluate(() => scrollTo(0, 8000));
    await p2.waitForTimeout(150);
    const deep = await y();
    await p2.evaluate(() => document.getElementById('to-b').click());
    await ready('/b/', 'B: Beta');
    await p2.waitForTimeout(150);
    await p2.goBack();
    await ready('/', 'A: Alpha');
    await p2.waitForTimeout(600);
    check('Back restores a position the page has only once its data is in', { y: near(await y(), deep) ? deep : await y() }, { y: 8000 });
    await p2.goForward();
    await ready('/b/', 'B: Beta');
    await p2.waitForTimeout(150);

    // a reload of an entry a swap made: the browser's again
    await p2.evaluate(() => scrollTo(0, 500));
    await p2.waitForTimeout(150);
    await p2.reload();
    await ready('/b/', 'B: Beta');
    await p2.waitForTimeout(300);
    reloaded('a reload of a swapped entry restores the position', await y(), 500);

    // a link's #hash: in the address, and its target scrolled to
    await p2.evaluate(() => { window.__marker = 4; scrollTo(0, 0); document.getElementById('to-a').click(); });
    await ready('/', 'A: Alpha');
    await p2.evaluate(() => document.getElementById('to-b-bottom').click());
    await ready('/b/', 'B: Beta');
    await p2.waitForTimeout(150);
    const at = await p2.evaluate(() => ({ hash: location.hash, seen: document.getElementById('bottom').getBoundingClientRect().top < innerHeight, marker: window.__marker }));
    check('a link with a #hash keeps it and scrolls to its target', at, { hash: '#bottom', seen: true, marker: 4 });

    // a second navigation while the first one's transition waits for its update: only the second commits
    const vt = await p2.evaluate(() => !!document.startViewTransition && typeof CSSViewTransitionRule != 'undefined');
    if (vt) {
      await p2.evaluate(() => document.getElementById('to-a').click());
      await ready('/', 'A: Alpha');
      const before = await p2.evaluate(() => history.length);
      await p2.evaluate(() => {
        const start = document.startViewTransition;
        document.startViewTransition = function (f) {
          document.startViewTransition = start;
          const t = start.call(document, f);
          // the user clicks again before the callback runs
          document.getElementById('to-plain').click();
          return t;
        };
        document.getElementById('to-b').click();
      });
      await ready('/plain/', 'Plain');
      await p2.waitForTimeout(500);
      // the URL of the first had committed (the transition runs after it, as a load's paint does): two
      // entries, as with page loads; what counts is that its content never came
      const got = await p2.evaluate((n) => ({ path: location.pathname, entries: history.length - n, marker: window.__marker, heading: document.getElementById('heading')?.textContent, items: document.querySelectorAll('#items li').length }), before);
      check('a click during the transition: only the last navigation commits its page', got, { path: '/plain/', entries: 2, marker: 4, heading: 'Plain', items: 0 });
    } else steps.push('- a click during the transition: no page transitions in this browser (the swap starts none either)');

    // a second click while the first page is still fetched: where the browser holds the URL until the page
    // is ready (precommitHandler), the first never gets an entry, as with page loads
    await p2.evaluate(() => document.getElementById('to-a').click());
    await ready('/', 'A: Alpha');
    const n0 = await p2.evaluate(() => history.length);
    await p2.request.post(base + '/control/slow');
    await p2.evaluate(() => document.getElementById('to-b').click());
    await p2.waitForTimeout(150);
    const during = await p2.evaluate(() => location.pathname);
    await p2.evaluate(() => document.getElementById('to-plain').click());
    await ready('/plain/', 'Plain');
    await p2.waitForTimeout(800);
    const fetched = await p2.evaluate((n) => ({ entries: history.length - n, heading: document.getElementById('heading')?.textContent }), n0);
    if (during === '/') check('a click while the page is fetched: one entry, the last page', fetched, { entries: 1, heading: 'Plain' });
    else { check('a click while the page is fetched: the last page', fetched, { heading: 'Plain' }); steps.push(`- the browser commits the URL before the page is ready (${fetched.entries} entries, as before precommitHandler)`); }
  } catch (e) { steps.push(`✗ ${e.message.split('\n')[0]}`); failed++; }

  // the second review's findings, each as found
  const p3 = await open();
  // (WebKit reports the other origin's script whose integrity does not match as an error of the page, as on a load)
  p3.on('pageerror', (e) => e.message === 'Cannot load script due to integrity mismatch' || errors.push(e.message));
  const at = (path, title) => p3.waitForFunction(([p, t]) => location.pathname === p && document.title === t && (!document.getElementById('sn-n') || self.sn$N), [path, title], { timeout: 5000 }).catch(() => {});
  const view = () => p3.evaluate(() => ({ path: location.pathname, marker: window.__marker ?? null, index: navigation.currentEntry?.index, entries: history.length, q: document.getElementById('q')?.textContent ?? null }));
  try {
    // a traversal that cannot swap is a reload of that entry, not a new one
    await p3.goto(base + '/');
    await at('/', 'A: Alpha');
    await p3.evaluate(() => { window.__marker = 5; document.getElementById('to-b').click(); });
    await at('/b/', 'B: Beta');
    await p3.evaluate(() => document.getElementById('to-plain').click());
    await at('/plain/', 'Plain');
    const before = await view();
    await p3.request.post(base + '/control/plain-a');
    // (its nav file late: the next step clicks only once it has run, else the click is a page load)
    await p3.request.post(base + '/control/slow-nav');
    await Promise.all([p3.waitForEvent('load', { timeout: 5000 }), p3.evaluate(() => history.go(-2))]);
    await at('/', 'A: Alpha');
    const back = await view();
    check('a traversal that cannot swap reloads that entry, no new one', { path: back.path, index: back.index, entries: back.entries, marker: back.marker }, { path: '/', index: 0, entries: before.entries, marker: null });

    // after a swapped Back, the next Back within the page is the core's: `$url` read again
    await p3.evaluate(() => { window.__marker = 6; document.getElementById('to-b').click(); });
    await at('/b/', 'B: Beta');
    await p3.goBack();
    await at('/', 'A: Alpha');
    await p3.waitForTimeout(200);
    await p3.evaluate(() => document.getElementById('same').click());
    await p3.waitForFunction(() => location.search === '?q=1' && document.getElementById('q')?.textContent === '1', null, { timeout: 5000 }).catch(() => {});
    await p3.goBack();
    await p3.waitForFunction(() => location.search === '', null, { timeout: 5000 }).catch(() => {});
    await p3.waitForTimeout(200);
    const q = await view();
    check('Back after a swapped Back reads $url again', { path: q.path, q: q.q, marker: q.marker }, { path: '/', q: 'none', marker: 6 });

    // a GET form and a link to another site are the browser's: page loads
    await Promise.all([p3.waitForEvent('load', { timeout: 5000 }), p3.evaluate(() => document.getElementById('get-go').click())]);
    await at('/b/', 'B: Beta');
    check('a GET form loads the page', { path: (await view()).path, marker: (await view()).marker }, { path: '/b/', marker: null });
    await p3.goto(base + '/');
    await at('/', 'A: Alpha');
    await p3.evaluate(() => { window.__marker = 7; });
    await Promise.all([p3.waitForEvent('load', { timeout: 5000 }), p3.evaluate(() => document.getElementById('external').click())]);
    await at('/b/', 'B: Beta');
    check('rel="external" loads the page', { path: (await view()).path, marker: (await view()).marker }, { path: '/b/', marker: null });

    // the fade: where the stylesheet asks for page transitions, a swap has one; under reduced motion none
    const counted = async (reduced) => {
      await p3.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      await p3.goto(base + '/');
      await at('/', 'A: Alpha');
      await p3.evaluate(() => {
        window.__vt = 0;
        const start = document.startViewTransition;
        if (start) document.startViewTransition = function (...a) { window.__vt++; return start.apply(document, a); };
        document.getElementById('to-b').click();
      });
      await at('/b/', 'B: Beta');
      return p3.evaluate(() => window.__vt);
    };
    // the second review's findings (each as found): a page of constants is swapped in, requested once
    await p3.goto(base + '/');
    await at('/', 'A: Alpha');
    await p3.evaluate(() => { window.__marker = 11; });
    requested.length = 0;
    await p3.evaluate(() => document.getElementById('to-nojs').click());
    await at('/nojs/', 'No JS');
    await p3.waitForTimeout(200);
    check('a page that ships no JavaScript: swapped in, requested once', { marker: (await view()).marker, requests: requested.filter((x) => x === '/nojs/').length, kept: await p3.evaluate(() => !!document.getElementById('keep')) }, { marker: 11, requests: 1, kept: false });
    // Back from it (no app took it): the entry Back went to, as it was
    await p3.goBack();
    await at('/', 'A: Alpha');
    check('Back from a page that ships no JavaScript: the page of that entry', { path: (await view()).path, title: await p3.title() }, { path: '/', title: 'A: Alpha' });
    // and from it, a link is a page load
    await p3.goForward();
    await at('/nojs/', 'No JS');
    await Promise.all([p3.waitForEvent('load', { timeout: 5000 }), p3.evaluate(() => document.getElementById('to-a').click())]);
    await at('/', 'A: Alpha');
    // a `#hash` with no target: the next page starts at the top; a malformed one: the page still works
    await p3.evaluate(() => { window.__marker = 12; scrollTo(0, 2000); });
    await p3.waitForTimeout(150);
    await p3.evaluate(() => document.getElementById('to-b-missing').click());
    await at('/b/', 'B: Beta');
    await p3.waitForTimeout(200);
    check('a #hash with no target starts the next page at the top', { y: await p3.evaluate(() => Math.round(scrollY)), marker: (await view()).marker }, { y: 0, marker: 12 });
    await p3.evaluate(() => document.getElementById('to-a').click());
    await at('/', 'A: Alpha');
    await p3.evaluate(() => document.getElementById('to-b-pct').click());
    await at('/b/', 'B: Beta');
    await p3.waitForFunction(() => document.querySelectorAll('#items li').length === 3, null, { timeout: 5000 }).catch(() => {});
    await p3.click('#inc');
    check('a malformed #hash: the page is swapped in and works', { marker: (await view()).marker, count: await p3.evaluate(() => document.querySelector('#count span')?.textContent) }, { marker: 12, count: 'B 2' });
    // a history write while the swap fetches (a `$url` write, a script's replaceState) does not lose the click
    await p3.evaluate(() => document.getElementById('to-a').click());
    await at('/', 'A: Alpha');
    await p3.request.post(base + '/control/slow');
    await p3.evaluate(() => { document.getElementById('to-b').click(); setTimeout(() => history.replaceState(null, '', location.pathname + '?z=1'), 150); });
    await at('/b/', 'B: Beta');
    await p3.waitForTimeout(800);
    check('a history write while the swap fetches: the link still goes', { path: (await view()).path, marker: (await view()).marker, title: await p3.title() }, { path: '/b/', marker: 12, title: 'B: Beta' });
    // during Back: the address is the entry Back went to, so is the page
    await p3.request.post(base + '/control/slow');
    await p3.evaluate(() => { history.back(); setTimeout(() => history.replaceState(null, '', location.pathname + '?z=1'), 150); });
    await p3.waitForFunction(() => location.pathname === '/' && document.title === 'A: Alpha', null, { timeout: 5000 }).catch(() => {});
    await p3.waitForTimeout(800);
    check('a history write during Back: the page is the entry\'s', await p3.evaluate(() => ({ path: location.pathname, title: document.title, heading: document.getElementById('heading')?.textContent })), { path: '/', title: 'A: Alpha', heading: 'Alpha' });
    // the third review's findings: a link the server redirects swaps once (the address the redirect's), and a
    // history write in `sn-page` code is no reason to navigate again
    await p3.evaluate(() => { window.__marker = 13; });
    requested.length = 0;
    // (made here: the build writes the layout's `/b` as `/b/`, the page's own URL)
    await p3.evaluate(() => { const a = Object.assign(document.createElement('a'), { href: '/b', textContent: 'b' }); document.body.append(a); a.click(); });
    await at('/b/', 'B: Beta');
    await p3.waitForTimeout(1200);
    check('a redirected link: swapped once, at the redirect\'s address', { path: (await view()).path, marker: (await view()).marker, requests: requested.filter((x) => x === '/b' || x === '/b/').length }, { path: '/b/', marker: 13, requests: 2 });
    await p3.evaluate(() => document.getElementById('to-a').click());
    await at('/', 'A: Alpha');
    await p3.evaluate(() => { document.addEventListener('sn-page', () => history.replaceState(null, '', location.pathname + '?p=1'), { once: true }); });
    requested.length = 0;
    await p3.evaluate(() => document.getElementById('to-b').click());
    await at('/b/', 'B: Beta');
    await p3.waitForTimeout(1200);
    check('a history write in sn-page: no navigation again', { search: await p3.evaluate(() => location.search), marker: (await view()).marker, requests: requested.filter((x) => x === '/b/').length }, { search: '?p=1', marker: 13, requests: 1 });

    // a morph across a swap, the kept element held still, and the types: what each transition names and is typed
    await p3.emulateMedia({ reducedMotion: 'no-preference' });
    if (await p3.evaluate(() => typeof CSSViewTransitionRule != 'undefined')) {
      await p3.goto(base + '/');
      await at('/', 'A: Alpha');
      const watch = () => {
        window.__vts = [];
        const start = document.startViewTransition;
        document.startViewTransition = function (o) {
          const t = start.call(document, o), rec = { types: [], names: [] };
          window.__vts.push(rec);
          // the types once the swap set them; the names as they are set, before each snapshot
          t.ready.then(() => { rec.types = [...(t.types ?? [])]; }, () => {});
          new MutationObserver((ms) => {
            for (const m of ms) {
              const n = m.target.style?.viewTransitionName;
              if (n && n !== 'none') rec.names.push(`${m.target.id || m.target.localName}:${n}:${m.target.style.getPropertyValue('view-transition-class')}`);
            }
          }).observe(document, { attributes: true, attributeFilter: ['style'], subtree: true });
          return t;
        };
      };
      await p3.evaluate(watch);
      await p3.evaluate(() => document.getElementById('to-b-morph').click());
      await at('/b/', 'B: Beta');
      await p3.waitForTimeout(400);
      const there = await p3.evaluate(() => window.__vts);
      await p3.evaluate(watch);
      await p3.goBack();
      await at('/', 'A: Alpha');
      await p3.waitForTimeout(400);
      const back = await p3.evaluate(() => window.__vts);
      // the pair's names are equal on both elements, the kept element's is its own
      const names = (r) => {
        const got = Object.fromEntries((r?.names ?? []).map((x) => x.split(':')).map(([id, n, c]) => [id, [n, c]]));
        // each kept element's name is its own: unlike the pair's, and unlike each other's
        const kept = Object.keys(got).filter((id) => got[id][1] === 'sn-keep'), own = new Set(kept.map((id) => got[id][0])).size === kept.length;
        return [...Object.keys(got)].sort().map((id) => `${id}:${got[id][0] === got.morph?.[0] ? 'pair' : own ? 'own' : '?'}:${got[id][1]}`);
      };
      check('a morph across a swap; the kept element held still; the types', {
        there: there.length, types: there[0]?.types, names: names(there[0]),
        backTypes: back[0]?.types, backNames: names(back[0]),
      }, {
        there: 1, types: ['sn-push'], names: ['bound:own:sn-keep', 'heading:pair:sn-transition', 'keep:own:sn-keep', 'morph:pair:sn-transition'],
        backTypes: ['sn-traverse', 'sn-back'], backNames: ['bound:own:sn-keep', 'heading:pair:sn-transition', 'keep:own:sn-keep', 'morph:pair:sn-transition'],
      });
    } else steps.push('- a morph across a swap: no page transitions in this browser');
    const readable = await p3.evaluate(() => typeof CSSViewTransitionRule != 'undefined');
    const withRule = await counted(false), reduced = await counted(true);
    if (readable) check('a swap transitions as the stylesheet asks, not under reduced motion', { withRule, reduced }, { withRule: 1, reduced: 0 });
    else check('no page transitions in this browser: a swap starts none', { withRule, reduced }, { withRule: 0, reduced: 0 });

    // another origin's module script on the next page (a CDN's analytics beacon): not the app's, so the swap does not
    // wait for it or fail with it; it runs as on a load (once per document, with its integrity checked)
    await p3.emulateMedia({ reducedMotion: 'no-preference' });
    const beaconSwap = async (mode) => {
      await p3.request.post(base + '/control/beacon-' + mode);
      await p3.goto(base + '/');
      await at('/', 'A: Alpha');
      await p3.evaluate(() => { window.__marker = 20; });
      await p3.evaluate(() => document.getElementById('to-b').click());
      await at('/b/', 'B: Beta');
      await p3.waitForTimeout(400);
      return p3.evaluate(() => ({ marker: window.__marker ?? null, beacon: window.__beacon ?? 0, items: document.querySelectorAll('#items li').length }));
    };
    check('another origin\'s module script that does not load: the page still swaps', await beaconSwap('blocked'), { marker: 20, beacon: 0, items: 3 });
    check('another origin\'s module script with the wrong integrity: the page swaps, the script is blocked', await beaconSwap('sri'), { marker: 20, beacon: 0, items: 3 });
    const ran = await beaconSwap('ok');
    // to A and back to B: the script has run in this document, it does not run again
    await p3.evaluate(() => document.getElementById('to-a').click());
    await at('/', 'A: Alpha');
    await p3.evaluate(() => document.getElementById('to-b').click());
    await at('/b/', 'B: Beta');
    await p3.waitForTimeout(400);
    check('another origin\'s module script: run after the swap, once per document', { ...ran, again: await p3.evaluate(() => [window.__marker, window.__beacon]) }, { marker: 20, beacon: 1, items: 3, again: [20, 1] });
    await p3.request.post(base + '/control/beacon-none');

    // a swap that cannot (the next page answers an error) loads instead: the load still runs the page's transition
    // between documents. It does not morph from the link's row: on the next back end a page without a head function
    // names nothing before its first frame (a head function would cost a render-blocking request, +224 ms FCP), so
    // the load fades (CONTRACT.md "Not yet", docs/navigation.md); the names the old page gave are recorded all the same
    const p5 = await open();
    p5.on('pageerror', (e) => errors.push(e.message));
    try {
      await p5.addInitScript(() => addEventListener('pagereveal', (e) => {
        const vt = e.viewTransition;
        sessionStorage.setItem('reveal', vt ? 'pending' : 'none');
        vt?.ready.then(() => sessionStorage.setItem('reveal', document.getElementById('heading')?.style.viewTransitionName || 'unnamed'), () => sessionStorage.setItem('reveal', 'skipped'));
      }));
      await p5.goto(base + '/');
      await p5.waitForFunction(() => document.title === 'A: Alpha', null, { timeout: 5000 });
      // (after sinter's own listener: the name it gives)
      await p5.evaluate(() => addEventListener('pageswap', () => sessionStorage.setItem('swap', document.getElementById('morph').style.viewTransitionName || 'unnamed')));
      await p5.request.post(base + '/control/fail-b');
      await Promise.all([p5.waitForEvent('load', { timeout: 5000 }), p5.evaluate(() => document.getElementById('to-b-morph').click())]);
      await p5.waitForFunction(() => document.title === 'B: Beta', null, { timeout: 5000 });
      await p5.waitForTimeout(400);
      const got = await p5.evaluate(() => ({ swap: sessionStorage.getItem('swap'), reveal: sessionStorage.getItem('reveal') }));
      // (Firefox has no `pagereveal`: nothing recorded)
      if (got.reveal == null || got.reveal === 'none') steps.push('- a swap that loads instead: no transitions between documents in this browser');
      else check('a swap that loads instead still transitions (a fade: no morph from the link\'s row on a load)', { ran: got.reveal !== 'pending' && got.reveal !== 'skipped', named: /^sn-/.test(got.swap ?? '') }, { ran: true, named: true });
    } catch (e) { steps.push(`✗ ${e.message.split('\n')[0]}`); failed++; }
    await p5.close();
  } catch (e) { steps.push(`✗ ${e.message.split('\n')[0]}`); failed++; }
  // headed: a load out of the app (a page that opts out), then Back: the swapped document from the
  // back/forward cache, as it was, or a load of that entry; either is right, which one is reported
  if (process.env.HEADED) {
    const p4 = await open();
    p4.on('pageerror', (e) => errors.push(e.message));
    try {
      await p4.goto(base + '/');
      await p4.waitForFunction(() => document.title === 'A: Alpha', null, { timeout: 5000 });
      await p4.evaluate(() => { window.__marker = 10; document.getElementById('to-b').click(); });
      await p4.waitForFunction(() => document.title === 'B: Beta', null, { timeout: 5000 });
      await Promise.all([p4.waitForEvent('load', { timeout: 5000 }), p4.click('#to-off')]);
      await p4.goBack();
      await p4.waitForFunction(() => location.pathname === '/b/' && document.title === 'B: Beta', null, { timeout: 5000 });
      await p4.waitForTimeout(300);
      const got = await p4.evaluate(() => ({ marker: window.__marker ?? null, items: document.querySelectorAll('#items li').length, ids: [...document.querySelectorAll('[data-sn]')].map((x) => x.getAttribute('data-sn')) }));
      check('Back into the app after a load out of it: B as it was', { items: got.items, duplicateIds: got.ids.filter((x, i) => got.ids.indexOf(x) !== i) }, { items: 3, duplicateIds: [] });
      steps.push(`- ${got.marker === 10 ? 'from the back/forward cache (the swapped document)' : 'loaded again (no back/forward cache)'}`);
    } catch (e) { steps.push(`✗ ${e.message.split('\n')[0]}`); failed++; }
  }
  if (errors.length) { steps.push(`✗ errors: ${JSON.stringify(errors)}`); failed++; }
  console.log(`${name}:\n  ${steps.join('\n  ')}`);
  await browser.close();
}
server.close();
other.close();
process.exit(failed ? 1 : 0);
