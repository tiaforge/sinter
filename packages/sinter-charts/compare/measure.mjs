// Loads and updates the pages of both apps in Chromium and prints the medians (and out/results.json).
//   node compare/measure.mjs [runs]   (0: the updates only)
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { embed } from '@tiaforge-ui/sinter/server';

const HERE = import.meta.dirname, RUNS = Number(process.argv[2] ?? 9), OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });
const DATA = readFileSync(join(HERE, 'sinter/visits.json'), 'utf8');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** dist behind gzip; with `data`, the server layer writes the API's response into the page */
async function serve(app, data) {
  const dir = join(HERE, app, 'dist');
  const layer = data && await embed({ dir, data: { visits: () => JSON.parse(DATA) } });
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      let body, type;
      if (path === '/api/visits') { body = DATA; type = 'application/json'; }
      else {
        const page = layer && path.endsWith('/') && await layer.fetch(new Request('http://localhost' + path));
        if (page) body = await page.text();
        else body = readFileSync(join(dir, path.endsWith('/') ? path + 'index.html' : path));
        type = TYPES[extname(path)] ?? TYPES['.html'];
      }
      res.writeHead(200, { 'content-type': type, 'content-encoding': 'gzip' }).end(gzipSync(body));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(0, r));
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() };
}

const median = (xs) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)];
const browser = await chromium.launch();

/** when both charts are first on screen: an SVG that is in a painted document, a canvas that was drawn on */
function watch() {
  const m = (window.__m = { drawn: 0, cls: 0, charts: 0 });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  const drawn = new Set(), stroke = CanvasRenderingContext2D.prototype.stroke;
  CanvasRenderingContext2D.prototype.stroke = function (...a) { drawn.add(this.canvas); return stroke.apply(this, a); };
  requestAnimationFrame(function look() {
    if (document.querySelectorAll('.lines path[d^=M], .bar').length >= 14 || drawn.size === 2) requestAnimationFrame(() => { m.drawn = performance.now(); });
    else requestAnimationFrame(look);
  });
}

async function load(url) {
  const context = await browser.newContext({ viewport: { width: 412, height: 900 } });
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  const bytes = { html: 0, js: 0, css: 0 }, types = new Map();
  cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type));
  cdp.on('Network.loadingFinished', (e) => { const k = { Document: 'html', Script: 'js', Stylesheet: 'css' }[types.get(e.requestId)]; if (k) bytes[k] += e.encodedDataLength; });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(watch);
  await page.goto(url);
  await page.waitForFunction(() => window.__m.drawn > 0, null, { timeout: 20_000 });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({ ...window.__m, fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime }));
  await context.close();
  return { drawn: Math.max(r.drawn, r.fcp), fcp: r.fcp, cls: r.cls, ...bytes };
}

const results = { load: {}, update: {} };
for (const [name, path, data] of [['static', '/static/', false], ['API', '/remote/', false], ['API, embedded by the server', '/remote/', true]]) {
  if (RUNS) for (const app of ['sinter', 'chartjs']) {
    const s = await serve(app, data), runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await load(s.url + path));
    s.close();
    const r = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, Math.round(median(runs.map((x) => x[k])) * 1000) / 1000]));
    (results.load[name] ??= {})[app] = r;
    console.log(name.padEnd(28), app.padEnd(8), r);
  }
}

// a click that replaces every point: until the frame that shows it is done
for (const app of ['sinter', 'chartjs']) {
  const s = await serve(app, false), page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(s.url + '/live/');
  await page.waitForTimeout(500);
  for (const n of [12, 100, 1000, 10000]) {
    const times = await page.evaluate(async ({ n, runs }) => {
      const button = [...document.querySelectorAll('button')].find((b) => b.textContent === String(n));
      const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
      const out = [];
      for (let i = 0; i < runs + 3; i++) {
        await painted(); await new Promise((r) => setTimeout(r, 30));
        // from the start of a frame, so waiting for the next one is not counted
        await new Promise((r) => requestAnimationFrame(r));
        const c = new MessageChannel(), done = new Promise((r) => { c.port1.onmessage = r; });
        const t = performance.now();
        button.click();
        await Promise.resolve(); await Promise.resolve();
        c.port2.postMessage(0); await done;
        out.push(performance.now() - t);
      }
      return out.slice(3);
    }, { n, runs: 15 });
    const nodes = await page.evaluate(() => document.querySelectorAll('figure *').length);
    (results.update[n] ??= {})[app] = { ms: Math.round(median(times) * 10) / 10, nodes };
    console.log('update', String(n).padEnd(6), app.padEnd(8), results.update[n][app]);
  }
  await page.close(); s.close();
}

for (const app of ['sinter', 'chartjs']) {
  const s = await serve(app, false);
  for (const [shot, o, path] of [['light', {}, '/static/'], ['dark', { colorScheme: 'dark' }, '/static/'], ['phone', { viewport: { width: 375, height: 800 } }, '/static/'], ['no-js', { javaScriptEnabled: false }, '/static/'], ['live', {}, '/live/']]) {
    const context = await browser.newContext({ viewport: { width: 800, height: 800 }, ...o }), page = await context.newPage();
    await page.goto(s.url + path);
    if (shot === 'light') await page.mouse.move(380, 180);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${app}-${shot}.png`) });
    await context.close();
  }
  s.close();
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
await browser.close();
