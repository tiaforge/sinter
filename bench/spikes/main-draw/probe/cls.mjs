// Layout shifts under the gate's throttling: each with its time, sources (node, rect before and after), and when the
// page module mounted. node cls.mjs <build> <path>
import { launch, VIEWPORT } from '../../../gate/measure.mjs';
import { staticServer, mockApi } from '../../../gate/serve.mjs';
const [,, dir, path = '/'] = process.argv;
const m = await mockApi({}); const br = await launch(m.flags); const s = await staticServer(dir);
const ctx = await br.newContext({ viewport: VIEWPORT, ignoreHTTPSErrors: true });
const pg = await ctx.newPage();
await ctx.addInitScript(() => {
  window.__ls = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ls.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), src: e.sources.map((x) => ({ n: x.node ? (x.node.nodeType == 1 ? x.node.outerHTML.slice(0, 90) : '#text ' + x.node.textContent.slice(0, 40)) : null, a: [x.previousRect.y, x.previousRect.height].map(Math.round), b: [x.currentRect.y, x.currentRect.height].map(Math.round) })) }); }).observe({ type: 'layout-shift', buffered: true });
  const t = () => { if (globalThis[Symbol.for('sinter.mounted')]) window.__mt = performance.now(); else requestAnimationFrame(t); }; requestAnimationFrame(t);
});
const cdp = await ctx.newCDPSession(pg); await cdp.send('Network.enable');
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: .75e6 / 8 });
await pg.goto(s.base + path, { waitUntil: 'load' }); await pg.waitForTimeout(2500);
const r = await pg.evaluate(() => ({ ls: window.__ls, mt: Math.round(window.__mt) }));
console.log('viewport', VIEWPORT, 'mounted', r.mt);
for (const x of r.ls) console.log(JSON.stringify(x));
await br.close(); m.close(); process.exit(0);
