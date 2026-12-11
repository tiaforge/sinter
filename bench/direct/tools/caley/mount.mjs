// Load time of Caley pages, three builds interleaved: fresh context per load (cold cache), signed in to the demo,
// 4x CPU slowdown. Per load: main-thread script and task time until settled (Chrome's Performance metrics), LCP, and
// "settled", the time of the last DOM change (the page's data rendered), up to 5 s after navigation.
// usage: node mount.mjs <runs> <out.json> <name=base>... -- <path>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const args = process.argv.slice(2), sep = args.indexOf('--');
const [runs, out, ...vs] = args.slice(0, sep), paths = args.slice(sep + 1);
const variants = vs.map((v) => v.split('='));
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const states = {};
for (const [name, base] of variants) {
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  await p.goto(base + '/en/');
  await p.getByRole('button', { name: 'Enter the demo' }).click();
  await p.waitForURL(/calendar/);
  states[name] = await ctx.storageState();
  await ctx.close();
}
const probe = () => {
  window.__last = 0;
  new MutationObserver(() => { window.__last = performance.now(); }).observe(document, { childList: true, subtree: true, characterData: true });
  window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
};
const res = [];
for (let r = 0; r < +runs; r++) for (const path of paths) for (const [name, base] of variants) {
  const ctx = await b.newContext({ storageState: states[name] });
  const page = await ctx.newPage();
  await page.addInitScript(probe);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + path, { waitUntil: 'load' });
  await page.waitForTimeout(5000);
  const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  const v = await page.evaluate(() => ({ settled: window.__last, lcp: window.__lcp, text: document.body.innerText.length, nav: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd }));
  res.push({ run: r, path, name, script: m.ScriptDuration * 1000, task: m.TaskDuration * 1000, layout: m.LayoutDuration * 1000, style: m.RecalcStyleDuration * 1000, jsHeap: m.JSHeapUsedSize, ...v, errors: errors.length });
  process.stdout.write('.');
  await ctx.close();
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
console.log('\n| page | build | script ms | task ms | layout+style ms | settled ms | LCP ms | JS heap MB | text | errors |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const path of paths) for (const [name] of variants) {
  const xs = res.filter((x) => x.path == path && x.name == name);
  const f = (k) => med(xs.map((x) => x[k])).toFixed(0);
  console.log(`| ${path} | ${name} | ${f('script')} | ${f('task')} | ${med(xs.map((x) => x.layout + x.style)).toFixed(0)} | ${f('settled')} | ${f('lcp')} | ${(med(xs.map((x) => x.jsHeap)) / 1e6).toFixed(1)} | ${f('text')} | ${xs.reduce((a, x) => a + x.errors, 0)} |`);
}
await b.close();
