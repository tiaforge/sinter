// when a Caley page's DOM changes during load (4x CPU, signed in): mutation batches by time, with a sample of what changed
// usage: node timeline.mjs <base> <path>
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, path] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const c0 = await b.newContext(), p0 = await c0.newPage();
await p0.goto(base + '/en/');
await p0.getByRole('button', { name: 'Enter the demo' }).click();
await p0.waitForURL(/calendar/);
const ctx = await b.newContext({ storageState: await c0.storageState() });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__tl = [];
  new MutationObserver((ms) => {
    const t = Math.round(performance.now()), x = ms.slice(0, 3).map((m) => `${m.type}:${m.target.nodeName}.${(m.target.className?.baseVal ?? m.target.className ?? '').toString().slice(0, 25)}${m.attributeName ? '@' + m.attributeName : ''}+${m.addedNodes.length}-${m.removedNodes.length}`);
    window.__tl.push([t, ms.length, x.join(' ')]);
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
});
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const reqs = [];
page.on('response', (r) => { if (/\/api\//.test(r.url())) reqs.push(r.url().replace(/^.*\/api/, '/api').slice(0, 50)); });
await page.goto(base + path);
await page.waitForTimeout(4000);
const tl = await page.evaluate(() => window.__tl);
for (const [t, n, x] of tl) console.log(String(t).padStart(6), String(n).padStart(5), x.slice(0, 160));
await b.close();
