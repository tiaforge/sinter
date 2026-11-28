// Lighthouse on every RealWorld implementation under the same conditions (world.mjs): the same local API, the same
// recorded third-party files, the same static server; each audit in a new Chrome with an empty profile.
//   CHROME=/path/to/chrome node run.mjs [--work dir] [--runs 5] [--delay 150] [--record] [--only a,b] [--out dir] [--sinter label=dir,...] [--flow] [--pages a,b]
// --record: first one load per app and form factor that fetches missing third-party files once (setup's first run
//   needs it); without it a file that was not recorded is a 404, and the run says so.
// --flow: every page of the app, not only the home page (FLOW below): signed out, then signed in as the API's reader
//   (world.mjs READER), each implementation's own way (`signIn` in implementations.mjs). --pages picks FLOW's entries
//   by key (`home`, `in:settings`). A signed-in audit keeps the storage the harness wrote (Lighthouse's
//   disableStorageReset): the token or cookie only, written on an empty document at the app's origin (the request is
//   answered by the harness, so nothing of the app is loaded or cached before the audit).
// Runs are interleaved (run i of every page of every app, then run i+1), so a slow minute on the machine hits every app alike.
// An audit whose page had a failed request, or (for a client-rendered app) no article list request, is reported.
// Writes <out>/results.md (the tables), <out>/results.json (every run, versions), <out>/<app>-<form>.json (median reports).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse, { desktopConfig } from 'lighthouse';
import puppeteer from 'puppeteer-core';
import { apps, CONTAINER_PATHS } from './apps.mjs';
import { IMPLEMENTATIONS } from './implementations.mjs';
import { READER, world } from './world.mjs';

// the pages of a visit, at the same paths in every implementation (the RealWorld spec's routes); the local API's data
const FLOW = [
  { key: 'home', path: '/' },
  { key: 'tag', path: '/tag/html' },
  { key: 'article', path: '/article/article-25' },
  { key: 'profile', path: '/profile/author1' },
  { key: 'login', path: '/login' },
  { key: 'register', path: '/register' },
  { key: 'in:home', path: '/', signedIn: true },
  { key: 'in:article', path: '/article/article-25', signedIn: true },
  { key: 'in:profile', path: '/profile/author1', signedIn: true },
  { key: 'in:editor', path: '/editor', signedIn: true },
  { key: 'in:settings', path: '/settings', signedIn: true },
];
const SIGN_IN = {
  sinter: { localStorage: 'jwtToken' }, 'sinter + sinter-axum': { localStorage: 'jwtToken' },
  // the container's own API: a user registered there before the audit, signed in as its build keeps a session
  'sinter container (token)': { register: true, localStorage: 'jwtToken' },
  'sinter container (cookie)': { register: true, localStorage: 'jwtToken', cookie: 'conduit_session', value: (u) => u.token }, ...Object.fromEntries(IMPLEMENTATIONS.filter((i) => i.signIn).map((i) => [i.name, i.signIn])) };

const { values: opt } = parseArgs({ options: {
  work: { type: 'string', default: join(import.meta.dirname, 'work') }, runs: { type: 'string', default: '5' }, delay: { type: 'string', default: '150' },
  record: { type: 'boolean' }, only: { type: 'string' }, out: { type: 'string' }, sinter: { type: 'string' },
  flow: { type: 'boolean' }, pages: { type: 'string' },
} });
const PAGES = opt.pages ? opt.pages.split(',').map((k) => FLOW.find((p) => p.key === k) ?? (() => { throw new Error(`no page ${k}: ${FLOW.map((p) => p.key).join(' ')}`); })())
  : opt.flow ? FLOW : [FLOW[0]];
const work = resolve(opt.work), runs = Number(opt.runs), delay = Number(opt.delay);
const out = resolve(opt.out ?? join(work, `results-${new Date().toISOString().slice(0, 16).replace(/:/g, '')}`));
mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME || undefined;
const versionOf = (pkg) => JSON.parse(readFileSync(createRequire(import.meta.url).resolve(`${pkg}/package.json`), 'utf8')).version;
const chromeVersion = (() => { try { return execFileSync(CHROME ?? chromeLauncher.Launcher.getInstallations()[0], ['--version'], { encoding: 'utf8' }).trim(); } catch { return null; } })();

const w = await world({ dir: work, delay, record: !!opt.record });
const APPS = apps(work, w);
// --sinter label=dir,...: other sinter builds audited beside the checkout's, served the same way (e.g. one without its options)
for (const s of opt.sinter?.split(',') ?? []) { const [label, dist] = s.split('='); APPS[label] = apps(work, w, resolve(dist)).sinter; SIGN_IN[label] = SIGN_IN.sinter; }
const names = opt.only ? opt.only.split(',') : Object.keys(APPS);
const serverSide = new Set(IMPLEMENTATIONS.filter((i) => i.server).map((i) => i.name));

/** The reader's token or session cookie, written on an empty document at the app's origin: nothing of the app loads. */
async function signIn(port, origin, how) {
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => r.respond({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto(origin);
    // the container's API knows no READER: a new user of its own (POST /api/users), before the audit
    let user = READER;
    if (how.register) {
      const name = `reader${Date.now() % 1e9}${Math.floor(Math.random() * 1e4)}`;
      const res = await fetch(new URL('/api/users', origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: { username: name, email: `${name}@example.com`, password: 'reader-password-1' } }) });
      user = (await res.json()).user;
    }
    if (how.localStorage) await page.evaluate((k, v) => localStorage.setItem(k, v), how.localStorage, user.token);
    if (how.cookie) await page.setCookie({ name: how.cookie, value: how.value(user), url: origin });
    await page.close();
  } finally { await browser.disconnect(); }
}

const pathOf = (app, page) => (app.startsWith('sinter container') ? CONTAINER_PATHS[page.path] ?? page.path : page.path);

async function audit(base, page, config, app) {
  const chrome = await chromeLauncher.launch({ chromePath: CHROME, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...w.flags] });
  try {
    if (page.signedIn) {
      if (!SIGN_IN[app]) throw new Error(`${app}: no signIn in implementations.mjs`);
      await signIn(chrome.port, base, SIGN_IN[app]);
    }
    return await lighthouse(new URL(pathOf(app, page), base).href, { port: chrome.port, output: 'json', logLevel: 'error', disableStorageReset: !!page.signedIn }, config);
  } finally { await chrome.kill(); }
}

const rows = [], all = [];
try {
  const servers = {};
  for (const n of names) servers[n] = await APPS[n]();
  if (opt.record) {
    for (const n of names) for (const c of [undefined, desktopConfig]) { const r = await audit(servers[n].url, PAGES[0], c, n); console.error(`warm-up ${n}: ${r?.lhr?.runtimeError?.message ?? 'ok'}`); }
    console.error(`still missing after the warm-up: ${[...w.misses].join(' ') || 'none'}`);
    w.misses.clear();
  }
  for (const [form, config] of [['mobile', undefined], ['desktop', desktopConfig]]) {
    const results = Object.fromEntries(PAGES.map((p) => [p.key, Object.fromEntries(names.map((n) => [n, []]))]));
    for (let run = 0; run < runs; run++) for (const page of PAGES) for (const n of names) {
      const tag = `${n} ${page.key} ${form} run ${run + 1}`;
      let r;
      try { r = await audit(servers[n].url, page, config, n); } catch (e) { console.error(`${tag}: ${e.message}`); continue; }
      if (!r?.lhr || r.lhr.runtimeError) { console.error(`${tag}: ${r?.lhr?.runtimeError?.message ?? 'no result'}`); continue; }
      const a = r.lhr.audits, items = a['network-requests'].details.items;
      const bad = items.filter((x) => !x.finished || x.statusCode >= 400 || x.statusCode <= 0).map((x) => `${x.statusCode} ${x.url}`);
      // the page asked for, not another (a signed-in page that sent the reader to /login, a redirect)
      const final = new URL(r.lhr.finalDisplayedUrl).pathname, moved = final !== pathOf(n, page) ? final : null;
      const api = page.key !== 'home' || serverSide.has(n) || /axum|container/.test(n) || items.some((x) => /api\.realworld\.show\/api\/articles\?/.test(x.url) && x.statusCode === 200);
      if (bad.length || !api || moved) console.error(`${tag}: ${bad.length} failed requests ${bad.join(' ')}${api ? '' : '; no article list request'}${moved ? `; ended at ${moved}` : ''}`);
      const metrics = { perf: Math.round(r.lhr.categories.performance.score * 100), fcp: a['first-contentful-paint'].numericValue, lcp: a['largest-contentful-paint'].numericValue, tbt: a['total-blocking-time'].numericValue, cls: a['cumulative-layout-shift'].numericValue, si: a['speed-index'].numericValue };
      all.push({ app: n, page: page.key, form, run: run + 1, ...metrics, failed: bad, ...(moved ? { endedAt: moved } : {}) });
      results[page.key][n].push({ r, bad, moved });
    }
    for (const page of PAGES) for (const n of names) {
      const rs = results[page.key][n].sort((x, y) => x.r.lhr.categories.performance.score - y.r.lhr.categories.performance.score);
      if (!rs.length) { rows.push({ n, page: page.key, form, failed: true }); continue; }
      const { r: { lhr, report } } = rs[Math.floor(rs.length / 2)];
      const file = PAGES.length > 1 ? `${n}-${page.key}-${form}` : `${n}-${form}`;
      writeFileSync(join(out, `${file.replace(/\W+/g, '-').replace(/-$/, '')}.json`), report);
      const perfs = rs.map((x) => Math.round(x.r.lhr.categories.performance.score * 100));
      rows.push({ n, page: page.key, form, lhr, bad: rs.reduce((t, x) => t + x.bad.length, 0), moved: rs.filter((x) => x.moved).length, range: `${Math.min(...perfs)}–${Math.max(...perfs)}`, all: perfs.join(', ') });
      console.error(`${n} ${page.key} ${form}: perf ${Math.round(lhr.categories.performance.score * 100)} (${Math.min(...perfs)}–${Math.max(...perfs)})`);
    }
  }
  for (const s of Object.values(servers)) await s.close();
} finally { await w.close(); }
if (w.misses.size) console.error(`missing during the audits: ${[...w.misses].join(' ')}`);

const kb = (n) => (n / 1024).toFixed(1), ms = (n) => (n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`);
const md = [];
const perfOf = (r) => (r.failed ? 'failed' : `${Math.round(r.lhr.categories.performance.score * 100)}${r.moved ? '*' : ''}`);
for (const form of ['mobile', 'desktop']) {
  md.push(`\n### ${form === 'mobile' ? 'Mobile (simulated slow 4G, 4x CPU slowdown)' : 'Desktop'}: median of ${runs}, API ${delay} ms\n`);
  if (PAGES.length > 1) {
    // one line per page: each implementation's median score and its range
    md.push(`| page | ${names.join(' | ')} |`, `| --- | ${names.map(() => '---:').join(' | ')} |`);
    for (const page of PAGES) {
      const cell = (n) => { const r = rows.find((x) => x.form === form && x.page === page.key && x.n === n); return r.failed ? 'failed' : `${perfOf(r)} (${r.range})`; };
      md.push(`| ${page.signedIn ? 'signed in: ' : ''}${page.path} | ${names.map(cell).join(' | ')} |`);
    }
    md.push('');
  }
  md.push(`| ${PAGES.length > 1 ? 'page | ' : ''}implementation | perf | range | all runs | FCP | LCP | TBT | CLS | Speed Index | JS (KB) | requests | failed requests |`);
  md.push(`| ${PAGES.length > 1 ? '--- | ' : ''}--- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`);
  for (const page of PAGES) for (const r of rows.filter((x) => x.form === form && x.page === page.key).sort((x, y) => (y.lhr?.categories.performance.score ?? -1) - (x.lhr?.categories.performance.score ?? -1))) {
    const p = PAGES.length > 1 ? `${page.key} | ` : '';
    if (r.failed) { md.push(`| ${p}${r.n} | failed | | | | | | | | | | |`); continue; }
    const a = r.lhr.audits, items = a['network-requests'].details.items;
    const js = items.filter((i) => i.resourceType === 'Script').reduce((s, i) => s + i.transferSize, 0);
    md.push(`| ${p}${r.n} | ${perfOf(r)} | ${r.range} | ${r.all} | ${ms(a['first-contentful-paint'].numericValue)} | ${ms(a['largest-contentful-paint'].numericValue)} | ${ms(a['total-blocking-time'].numericValue)} | ${a['cumulative-layout-shift'].numericValue.toFixed(3)} | ${ms(a['speed-index'].numericValue)} | ${kb(js)} | ${items.length} | ${r.bad} |`);
  }
}
if (rows.some((r) => r.moved)) md.push('\n\\* some runs ended at another page than the one asked for (results.json: `endedAt`)');
const versionsFile = join(work, 'versions.json');
const meta = {
  date: new Date().toISOString(), runsPerApp: runs, apiDelayMs: delay, pages: PAGES, chrome: chromeVersion, lighthouse: versionOf('lighthouse'), chromeLauncher: versionOf('chrome-launcher'),
  fixtures: w.fixtures(), misses: [...w.misses], builds: existsSync(versionsFile) ? JSON.parse(readFileSync(versionsFile, 'utf8')) : null,
};
md.push(`\n${meta.chrome}, Lighthouse ${meta.lighthouse}; fixtures ${meta.fixtures}; builds: ${versionsFile}`);
writeFileSync(join(out, 'results.md'), md.join('\n') + '\n');
writeFileSync(join(out, 'results.json'), JSON.stringify({ ...meta, audits: all }, null, 2) + '\n');
console.log(md.join('\n'));
console.log(`\nReports: ${out}`);
