// Whether the first node matching a selector stays the same node after the page module mounts (drawn rows adopted, not
// rendered again), under the gate's throttling: `node same.mjs <build dir> <path> <selector>`
import { launch } from '../../../gate/measure.mjs';
import { staticServer, mockApi } from '../../../gate/serve.mjs';
const [,, dir, path, sel] = process.argv;
const m = await mockApi({}); const br = await launch(m.flags); const s = await staticServer(dir);
const ctx = await br.newContext({ ignoreHTTPSErrors: true }); const pg = await ctx.newPage();
const cdp = await ctx.newCDPSession(pg); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: .75e6 / 8 });
await ctx.addInitScript((sel) => { const t = () => { const e = document.querySelector(sel); if (e) { window.__first = e; window.__at = performance.now(); } else requestAnimationFrame(t); }; requestAnimationFrame(t); }, sel);
const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (x) => x.type() == 'error' && errs.push(x.text()));
const reqs = []; pg.on('request', (r) => /\/api\//.test(r.url()) && reqs.push(r.url()));
await pg.goto(s.base + path, { waitUntil: 'load' }); await pg.waitForTimeout(2500);
const r = await pg.evaluate((sel) => ({ at: Math.round(window.__at), same: window.__first === document.querySelector(sel), connected: !!window.__first?.isConnected, count: document.querySelectorAll(sel).length }), sel);
console.log(JSON.stringify({ ...r, errors: errs, dupRequests: reqs.filter((u, i) => reqs.indexOf(u) != i) }));
await br.close(); m.close(); process.exit(0);
