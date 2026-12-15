// Shared parts of the measurement tools: Playwright and Chromium, the throttling profile, Caley's sign-in, the
// recorder a page load runs with, the HTTP/2 proxy, argument parsing and the statistics. README.md describes them.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '../../..');
/** Scratch output (git-ignored): MEASURE_WORK, or bench/lean/.work/measure. */
export const WORK = process.env.MEASURE_WORK ?? join(REPO, 'bench/lean/.work/measure');

// localhost never goes through the container's proxy
for (const k of ['NO_PROXY', 'no_proxy']) process.env[k] = ['localhost', '127.0.0.1', '::1', process.env[k]].filter(Boolean).join(',');

export function playwright() {
  try { return require('playwright'); } catch (e) {
    throw new Error(`these tools need Playwright as require('playwright') (a global install with NODE_PATH set, or one in the repo): ${e.message}`);
  }
}

/** Chromium: CHROME (an executable), else Playwright's full Chromium in new headless mode (not the headless shell). */
export function launch() {
  const { chromium } = playwright();
  return chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chromium' });
}
/** The Chromium executable, for Lighthouse (CHROME_PATH). */
export function chromePath() {
  return process.env.CHROME ?? process.env.CHROME_PATH ?? playwright().chromium.executablePath();
}

// ---- arguments

/**
 * `--name value`, `--flag` (names in `bools`), then positional arguments, with `--` splitting the positionals in two:
 * `[name=]base ... -- path ...`. Returns { opts, left, right } (right is null without a `--`).
 */
export function parseArgs(argv, bools = []) {
  const opts = {}, left = []; let right = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { right = argv.slice(i + 1); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), k = a.slice(2, eq < 0 ? undefined : eq);
      if (eq >= 0) opts[k] = a.slice(eq + 1);
      else if (bools.includes(k)) opts[k] = true;
      else if (i + 1 < argv.length) opts[k] = argv[++i];
      else throw new Error(`--${k} needs a value`);
    } else left.push(a);
  }
  return { opts, left, right };
}
export const flag = (opts, k, env) => !!(opts[k] || (env && process.env[env] && process.env[env] !== '0'));
export const num = (opts, k, d, env) => { const v = opts[k] ?? (env ? process.env[env] : undefined); return v == null ? d : Number(v); };

/** `name=base` (or a bare URL, named by its host) into [name, base]. */
export function parseBuild(s) {
  const m = /^([^=:/]+)=(.+)$/.exec(s);
  if (m) return [m[1], m[2].replace(/\/$/, '')];
  const u = new URL(s);
  return [u.host, s.replace(/\/$/, '')];
}

// ---- the throttling profile

/**
 * Lighthouse's mobile profile, applied rather than simulated: 4x CPU slowdown, 150 ms request latency, 1.6 Mbps down,
 * 750 kbps up, on a 412x823 viewport (Moto G Power). `--fast` turns the throttling off; --cpu, --rtt, --down and --up
 * (Mbps) change one part.
 */
export function profileFrom(opts) {
  if (flag(opts, 'fast', 'FAST')) return { name: 'unthrottled', cpu: 1, rtt: 0, down: 0, up: 0 };
  const p = { cpu: num(opts, 'cpu', 4), rtt: num(opts, 'rtt', 150), down: num(opts, 'down', 1.6), up: num(opts, 'up', 0.75) };
  return { name: `${p.cpu}x CPU, ${p.rtt} ms, ${p.down}/${p.up} Mbps`, ...p };
}
export async function applyProfile(context, page, profile) {
  const cdp = await context.newCDPSession(page);
  if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  if (profile.rtt || profile.down || profile.up) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: profile.rtt,
      downloadThroughput: profile.down ? profile.down * 1e6 / 8 : -1, uploadThroughput: profile.up ? profile.up * 1e6 / 8 : -1,
    });
  }
  return cdp;
}
export const MOBILE = { width: 412, height: 823 };

// ---- Caley's demo sign-in

/** Signs the context in to a Caley demo backend: "Enter the demo" on /en/, then the calendar. */
export async function caleySignIn(context, base) {
  const p = await context.newPage();
  await p.goto(base + '/en/');
  await p.getByRole('button', { name: 'Enter the demo' }).click();
  await p.waitForURL(/calendar/);
  await p.close();
}
/** The cookie header a signed-in Caley session sends (for Lighthouse's --extra-headers). */
export async function caleyCookie(browser, base) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await caleySignIn(ctx, base);
  const c = await ctx.cookies();
  await ctx.close();
  return c.map((x) => x.name + '=' + x.value).join('; ');
}

// ---- one page load

/**
 * Runs in the page before its own scripts. Each animation frame records [time, body text length]; the time is set
 * again by a message posted from the frame's callback, which runs after the frame's paint, so it is about when the
 * frame was painted. (innerText forces a layout per frame: every build pays it alike.) Also Chrome's own CLS (shifts
 * without recent input) and LCP candidates (the last one is the LCP), with their elements.
 */
function recorder(maxFrames) {
  window.__f = []; window.__cls = 0; window.__lcp = [];
  const mc = new MessageChannel(); let cur = null;
  mc.port1.onmessage = () => { if (cur) cur[0] = Math.round(performance.now()); };
  const tick = () => {
    cur = [Math.round(performance.now()), document.body ? document.body.innerText.length : 0];
    window.__f.push(cur); mc.port2.postMessage(0);
    if (window.__f.length < maxFrames) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
    .observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      const el = e.element;
      window.__lcp.push([Math.round(e.startTime), el ? `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''} "${(el.textContent || '').trim().slice(0, 30)}"` : e.url, e.size]);
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
}

/**
 * One load of base+path in a fresh context: { fcp, first, text30, text98, lcp, lcpEl, cls, load, script, proto,
 * errors }, times in ms from navigation start. `repeat` earlier visits in the same tab fill the HTTP cache first (a
 * repeat visit); `settle` ms after `load` the page is read. `script`: responseEnd of the first resource matching
 * `scriptRe`.
 */
export async function measureLoad(browser, { base, path, profile, repeat = 0, settle = 2500, caley = false, viewport = MOBILE, scriptRe = null, maxFrames = 900 }) {
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true });
  try {
    if (caley) await caleySignIn(ctx, base);
    await ctx.addInitScript(recorder, maxFrames);
    const p = await ctx.newPage();
    await applyProfile(ctx, p, profile);
    for (let w = 0; w < repeat; w++) { await p.goto(base + path, { waitUntil: 'load' }); await p.waitForTimeout(settle); await p.goto('about:blank'); }
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + path, { waitUntil: 'load' });
    await p.waitForTimeout(settle);
    const o = await p.evaluate((re) => {
      const nav = performance.getEntriesByType('navigation')[0], res = performance.getEntriesByType('resource');
      const s = re ? res.find((e) => new RegExp(re).test(e.name)) : null;
      return {
        f: window.__f, lcp: window.__lcp, cls: window.__cls,
        fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
        fin: document.body.innerText.length, load: Math.round(nav.loadEventStart),
        script: s ? Math.round(s.responseEnd) : null,
        proto: [...new Set([nav.nextHopProtocol, ...res.map((e) => e.nextHopProtocol)].filter(Boolean))].join(','),
      };
    }, scriptRe);
    // the first frame at or after FCP: what the first contentful paint showed
    const first = o.f.find(([t, n]) => o.fcp != null && t >= o.fcp - 20 && n > 0) ?? o.f.find(([, n]) => n > 0);
    const at = (share) => o.f.find(([, n]) => n >= o.fin * share)?.[0] ?? null;
    const last = o.lcp.at(-1);
    return {
      fcp: o.fcp == null ? null : Math.round(o.fcp), first: first && o.fin ? Math.round(100 * first[1] / o.fin) : 0,
      text30: at(0.3), text98: at(0.98), lcp: last ? last[0] : null, lcpEl: last ? last[1] : null,
      cls: +o.cls.toFixed(4), load: o.load, script: o.script, proto: o.proto, errors,
    };
  } finally { await ctx.close(); }
}

/** The metrics measureLoad reports, with their table headings. */
export const METRICS = {
  fcp: 'FCP', first: 'text in first painted frame, %', text30: '30% of text', text98: '98% of text', lcp: 'LCP',
  cls: 'CLS', load: 'load event', script: 'script end',
};
export function parseMetrics(s, dflt) {
  const m = (s ?? dflt).split(',').map((x) => x.trim()).filter(Boolean);
  for (const k of m) if (!(k in METRICS)) throw new Error(`unknown metric ${k} (${Object.keys(METRICS).join(', ')})`);
  return m;
}

// ---- waiting for a quiet machine

/** Waits until the 1-minute load average is below `max` (at most `maxWait` ms); returns the load average. */
export async function waitIdle(max, maxWait = 600_000) {
  const t0 = Date.now(); let l;
  while ((l = +readFileSync('/proc/loadavg', 'utf8').split(' ')[0]) >= max && Date.now() - t0 < maxWait) await new Promise((r) => setTimeout(r, 5000));
  return l;
}
export const loadavg = () => { try { return readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' '); } catch { return '?'; } };
export const ncpu = () => cpus().length;

// ---- HTTP/2

/** An HTTP/2 (TLS) proxy in front of an http:// base; see h2proxy.mjs. Returns its https:// base. */
export async function h2Base(base, opts = {}) {
  const { startH2Proxy } = await import('./h2proxy.mjs');
  return (await startH2Proxy({ target: base, ...opts })).base;
}

// ---- output

export function outFile(opts, tool) {
  const dir = opts.out ?? WORK; mkdirSync(dir, { recursive: true });
  return join(dir, `${tool}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
}

// ---- statistics

export function median(a) {
  const s = a.filter((x) => x != null && !Number.isNaN(x)).sort((x, y) => x - y), m = s.length >> 1;
  return s.length === 0 ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function mulberry32(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const rng = mulberry32;
/**
 * A distribution-free interval for the median of `d`: order statistics [d(k), d(n-k+1)] with k the largest for which
 * the sign test's tail P(X <= k-1), X ~ Bin(n, 1/2), stays within (1-conf)/2. Its coverage is exact (at least conf
 * when n allows: from n = 6 for 95%); below that the interval is [min, max] with coverage 1 - 2^(1-n).
 */
export function signCI(d, conf = 0.95) {
  const s = [...d].sort((x, y) => x - y), n = s.length;
  if (n === 0) return null;
  let cdf = 0, k = 0, tail = 0, c = 1;
  for (let j = 0; j < n; j++) {
    if (j > 0) c = (c * (n - j + 1)) / j;           // C(n, j)
    cdf += c / 2 ** n;
    if (cdf > (1 - conf) / 2) break;
    k = j + 1; tail = cdf;
  }
  if (k === 0) { k = 1; tail = 1 / 2 ** n; }
  return { lo: s[k - 1], hi: s[n - k], coverage: 1 - 2 * tail };
}
/** Percentile bootstrap interval for the median of `d` (seeded, so a report can be reproduced). */
export function bootstrapCI(d, conf = 0.95, reps = 4000, seed = 1) {
  const n = d.length; if (n === 0) return null;
  const r = mulberry32(seed), meds = [];
  for (let i = 0; i < reps; i++) { const x = []; for (let j = 0; j < n; j++) x.push(d[(r() * n) | 0]); meds.push(median(x)); }
  meds.sort((x, y) => x - y);
  return { lo: meds[Math.floor(reps * (1 - conf) / 2)], hi: meds[Math.ceil(reps * (1 + conf) / 2) - 1] };
}
