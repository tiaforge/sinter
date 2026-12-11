// CPU profile of one Caley page load (4x CPU, signed in): self time by script and the top functions
// usage: node prof.mjs <base> <path> [top]
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, path, top = 25] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const c0 = await b.newContext(), p0 = await c0.newPage();
await p0.goto(base + '/en/');
await p0.getByRole('button', { name: 'Enter the demo' }).click();
await p0.waitForURL(/calendar/);
const ctx = await b.newContext({ storageState: await c0.storageState() });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
await cdp.send('Profiler.start');
await page.goto(base + path);
await page.waitForTimeout(4000);
const { profile } = await cdp.send('Profiler.stop');
const dt = {};
for (let i = 0; i < profile.samples.length; i++) dt[profile.samples[i]] = (dt[profile.samples[i]] ?? 0) + (profile.timeDeltas[i] ?? 0);
const byUrl = {}, byFn = {};
for (const n of profile.nodes) {
  const t = (dt[n.id] ?? 0) / 1000, u = n.callFrame.url.replace(/^.*\//, '') || n.callFrame.functionName || '(native)';
  byUrl[u] = (byUrl[u] ?? 0) + t;
  const f = `${n.callFrame.functionName || '(anon)'} ${u}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
  byFn[f] = (byFn[f] ?? 0) + t;
}
const show = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${v.toFixed(1).padStart(7)} ms  ${k}`).join('\n');
console.log('by script\n' + show(byUrl, 14) + '\nby function (self)\n' + show(byFn, +top));
await b.close();
