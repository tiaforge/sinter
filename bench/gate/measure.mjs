// One measured page load, and one measured navigation, in Playwright's Chromium.
import { createRequire } from 'node:module';
import { sleep } from './util.mjs';

const require = createRequire(import.meta.url);

/** Chromium (CHROME: another executable), full Chromium in new headless mode. */
export function launch(args = []) {
  let pw;
  try { pw = require('playwright'); } catch (e) { throw new Error(`the gate needs Playwright as require('playwright') (NODE_PATH): ${e.message}`); }
  return pw.chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chromium' }), args });
}

/** Lighthouse's mobile profile applied (not simulated): 4x CPU, 150 ms, 1.6 Mbps down, 750 kbps up; or none. */
export const PROFILES = {
  thr: { name: '4x CPU, 150 ms, 1.6/0.75 Mbps', cpu: 4, rtt: 150, down: 1.6, up: 0.75 },
  fast: { name: 'unthrottled', cpu: 1, rtt: 0, down: 0, up: 0 },
};
export const VIEWPORT = { width: 412, height: 823 };

async function applyProfile(ctx, page, p) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  if (p.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  if (p.rtt || p.down) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: p.rtt, downloadThroughput: p.down * 1e6 / 8, uploadThroughput: p.up * 1e6 / 8 });
  return cdp;
}

// Runs in every document before its own scripts. Each animation frame records [time, body text length, content
// shown?]; the time is set again from a message posted in the frame's callback, which runs after the frame's paint,
// so it is about when the frame was painted. Also Chrome's CLS (with the shifted nodes) and LCP candidates.
// Navigation: a capturing click listener notes the click time (sessionStorage survives the page load) and, in this
// document, starts watching for the next page's content (a swap); a new document watches for it from its start.
function recorder([sel, maxFrames]) {
  const g = (window.__gate = { f: [], cls: 0, shifts: [], lcp: [], shown: null, navShown: null });
  const desc = (n) => !n ? '?' : n.nodeType !== 1 ? n.nodeName : n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\s+/).join('.') : '');
  const vis = (s) => { const e = s && document.querySelector(s); return !!e && e.getClientRects().length > 0 && (e.textContent || '').trim().length > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  let navSel = null; try { navSel = sessionStorage.getItem('__gateNav'); } catch {}
  const mc = new MessageChannel(); let cur = null, running = false;
  mc.port1.onmessage = () => {
    if (!cur) return;
    cur[0] = performance.now();
    if (cur[2] && g.shown == null) g.shown = Math.round(cur[0]);
    if (cur[3] && g.navShown == null) g.navShown = performance.timeOrigin + cur[0];
  };
  const tick = () => {
    running = true;
    cur = [performance.now(), document.body ? document.body.innerText.length : 0, g.shown == null && vis(sel), !!navSel && g.navShown == null && vis(navSel)];
    if (g.f.length < maxFrames) g.f.push(cur);
    mc.port2.postMessage(0);
    if (g.f.length < maxFrames || (navSel && g.navShown == null)) requestAnimationFrame(tick); else running = false;
  };
  requestAnimationFrame(tick);
  g.watch = (s) => { navSel = s; g.navShown = null; try { sessionStorage.setItem('__gateNav', s); } catch {} };
  addEventListener('click', (e) => { const t = performance.timeOrigin + e.timeStamp; g.click = t; try { sessionStorage.setItem('__gateClick', String(t)); } catch {} if (navSel && !running) requestAnimationFrame(tick); }, true);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      g.shifts.push([Math.round(e.startTime), +e.value.toFixed(4), e.hadRecentInput, e.sources.map((s) => desc(s.node)).join(' ')]);
      if (!e.hadRecentInput) g.cls += e.value;
    }
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) g.lcp.push([Math.round(e.startTime), e.element ? `${desc(e.element)} "${(e.element.textContent || '').trim().slice(0, 24)}"` : e.url]);
  }).observe({ type: 'largest-contentful-paint', buffered: true });
}

const SCRIPT = /\.m?js(\?|$)/;

/**
 * One load of base+path in a fresh context. `repeat` earlier visits in the same tab first (a repeat visit: HTTP cache
 * and storage warm). Reads the page `settle` ms after both `load` and the content shown (at most 15 s).
 */
export async function measureLoad(browser, { base, path, shown, profile, repeat = 0, settle = 1500, app, apiRe, token }) {
  const ctx = await browser.newContext({ viewport: VIEWPORT, ignoreHTTPSErrors: true });
  try {
    const page = await ctx.newPage();
    const cdp = await applyProfile(ctx, page, PROFILES.fast);
    if (app.prepare) await app.prepare(ctx, page, base, cdp);
    if (token) await ctx.addInitScript((t) => { try { if (!localStorage.getItem('jwtToken')) localStorage.setItem('jwtToken', t); } catch {} }, token);
    await ctx.addInitScript(recorder, [shown ?? null, 900]);
    await applyProfile(ctx, page, profile);
    for (let i = 0; i < repeat; i++) { await page.goto(base + path, { waitUntil: 'load' }); await sleep(settle + 1000); await page.goto('about:blank'); }
    const errors = [], api = {};
    page.on('pageerror', (e) => errors.push(e.message.split('\n')[0].slice(0, 160)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 160)); });
    page.on('request', (r) => { const u = r.url(); if (apiRe.test(u) && r.method() !== 'OPTIONS') { const k = r.method() + ' ' + u.replace(/^https?:\/\/[^/]+/, ''); api[k] = (api[k] ?? 0) + 1; } });
    await page.goto(base + path, { waitUntil: 'load', timeout: 60_000 });
    if (shown) for (let t = Date.now(); Date.now() - t < 15_000 && !(await page.evaluate(() => window.__gate.shown != null)); ) await sleep(50);
    await sleep(settle);
    const o = await page.evaluate((re) => {
      const g = window.__gate, nav = performance.getEntriesByType('navigation')[0], res = performance.getEntriesByType('resource');
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null, js = res.filter((e) => new RegExp(re).test(e.name));
      return {
        f: g.f.map(([t, n]) => [Math.round(t), n]), lcp: g.lcp, cls: g.cls, shifts: g.shifts, shown: g.shown, fcp, fin: document.body.innerText.length,
        jsFcp: js.filter((e) => fcp != null && e.responseEnd <= fcp).reduce((s, e) => s + e.encodedBodySize, 0),
        js: js.reduce((s, e) => s + e.encodedBodySize, 0), load: Math.round(nav.loadEventStart),
        proto: [...new Set([nav.nextHopProtocol, ...res.filter((e) => e.name.startsWith(location.origin)).map((e) => e.nextHopProtocol)].filter(Boolean))].join(','),
      };
    }, SCRIPT.source);
    const at = (share) => o.f.find(([, n]) => n >= o.fin * share)?.[0] ?? null, last = o.lcp.at(-1);
    return {
      fcp: o.fcp == null ? null : Math.round(o.fcp), lcp: last?.[0] ?? null, lcpEl: last?.[1] ?? null, shown: o.shown, text98: at(0.98),
      cls: +o.cls.toFixed(4), shifts: o.shifts.filter((s) => !s[2]).map(([t, v, , src]) => [t, v, src]), jsFcp: o.jsFcp, js: o.js, load: o.load, proto: o.proto,
      errors, api, dup: Object.entries(api).filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`),
    };
  } finally { await ctx.close(); }
}

/**
 * One navigation: load `from` (fresh context, cold), wait until its link is visible and 2 s more (idle: prefetch
 * rules installed), move the mouse onto the link, 200 ms later press, 60 ms later release (a real click). Then the time
 * from the click to the next page's content shown (the frame after it is in the DOM and visible), to the next page's
 * LCP (page loads only: Chrome stops LCP at input, so a swap has none), to the next document's start; swap or page
 * load; the next page's CLS (a swap: every shift after the click).
 */
export async function measureNav(browser, { base, from, link, shown, profile, hover = 200, app, pre }) {
  const ctx = await browser.newContext({ viewport: VIEWPORT, ignoreHTTPSErrors: true });
  try {
    const page = await ctx.newPage();
    const cdp = await applyProfile(ctx, page, PROFILES.fast);
    if (app.prepare) await app.prepare(ctx, page, base, cdp);
    await ctx.addInitScript(recorder, [null, 300]);
    await applyProfile(ctx, page, profile);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.split('\n')[0].slice(0, 160)));
    await page.goto(base + from, { waitUntil: 'load', timeout: 60_000 });
    // (a link in a closed menu: `pre` opens it first)
    if (pre) { const t = page.locator(pre).first(); await t.waitFor({ state: 'visible', timeout: 20_000 }); await sleep(2000); await t.click(); }
    const l = page.locator(link).first();
    await l.waitFor({ state: 'visible', timeout: 20_000 });
    await sleep(2000);
    await l.scrollIntoViewIfNeeded();
    const box = await l.boundingBox();
    const x = box.x + Math.min(box.width / 2, 40), y = box.y + box.height / 2;
    await page.evaluate((s) => window.__gate.watch(s), shown);
    // the requests from the moment the pointer reaches the link: the app's API (each URL; twice is a duplicate) and its
    // server-event streams (a swap that keeps the page's stream opens none)
    const api = [], streams = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'eventsource' || /text\/event-stream/.test(r.headers().accept ?? '')) streams.push(r.url());
      else if (app.api?.test(r.url()) && r.method() !== 'OPTIONS') api.push(`${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`);
    });
    await page.mouse.move(x, y); await sleep(hover);
    await page.mouse.down(); await sleep(60); await page.mouse.up();
    const t0 = Date.now(); let n = null;
    while (Date.now() - t0 < 20_000) {
      n = await page.evaluate(() => {
        const g = window.__gate; if (!g || g.navShown == null) return null;
        const nav = performance.getEntriesByType('navigation')[0];
        return { t0: performance.timeOrigin, act: nav.activationStart || 0, navShown: g.navShown, lcp: g.lcp, shifts: g.shifts, click: g.click ?? (+sessionStorage.getItem('__gateClick') || null), url: location.pathname };
      }).catch(() => null);
      if (n) break;
      await sleep(50);
    }
    if (!n) return { err: 'next content not shown in 20 s', errors };
    await sleep(1000);
    const later = await page.evaluate(() => ({ lcp: window.__gate.lcp, shifts: window.__gate.shifts }));
    const sameDoc = n.t0 < n.click, last = later.lcp.at(-1);
    const shifts = sameDoc ? later.shifts.filter(([t]) => n.t0 + t >= n.click) : later.shifts.filter((s) => !s[2]);
    const seen = new Map();
    for (const u of api) seen.set(u, (seen.get(u) ?? 0) + 1);
    return {
      api: api.length, dup: [...seen].filter(([, k]) => k > 1).map(([u, k]) => `${u} x${k}`), streams: streams.length,
      to: n.url, swap: sameDoc, shown: Math.round(n.navShown - n.click), lcp: !sameDoc && last ? Math.round(n.t0 + Math.max(last[0], n.act) - n.click) : null,
      navStart: sameDoc ? null : Math.round(n.t0 + n.act - n.click), prerendered: n.act > 0,
      cls: +shifts.reduce((s, x) => s + x[1], 0).toFixed(4), shifts: shifts.map(([t, v, , src]) => [t, v, src]), errors,
    };
  } finally { await ctx.close(); }
}
