// Load Caley pages in Chromium and report what shows, console errors and failed/blocked requests.
// usage: node load.mjs <base url> <path>... [--shots dir]
import { createRequire } from 'node:module';
const require = createRequire('/home/user/sinter/package.json');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const shotsAt = args.indexOf('--shots');
const shots = shotsAt >= 0 ? args.splice(shotsAt, 2)[1] : null;
const demoAt = args.indexOf('--demo');
const demo = demoAt >= 0 && args.splice(demoAt, 1);
const [base, ...paths] = args;
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await browser.newContext();
if (demo) {
  // the demo's sign-in (DEMO_MODE backend): the login page's one button
  const p = await ctx.newPage();
  await p.goto(base + '/en/');
  await p.getByRole('button', { name: 'Enter the demo' }).click();
  await p.waitForURL(/calendar/, { timeout: 15000 });
  console.log('signed in, at', p.url());
  await p.close();
}
for (const p of paths) {
  const page = await ctx.newPage();
  const errors = [], failed = [], api = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('requestfailed', (r) => failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (/\/api\/|\/auth\//.test(r.url())) api.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  const t0 = Date.now();
  await page.goto(base + p, { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => ({
    url: location.pathname + location.search,
    title: document.title,
    h1: [...document.querySelectorAll('h1,h2')].slice(0, 4).map((e) => e.textContent.trim()).filter(Boolean),
    buttons: [...document.querySelectorAll('button,a[role=button]')].filter((b) => b.offsetParent).slice(0, 8).map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim()).filter(Boolean),
    busy: document.querySelectorAll('[aria-busy=true]').length,
    alerts: [...document.querySelectorAll('[role=alert]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 3),
    textLen: document.body.innerText.length,
  }));
  if (shots) await page.screenshot({ path: `${shots}/${p.replace(/\W+/g, '_') || 'root'}.png` });
  console.log(JSON.stringify({ path: p, ms: Date.now() - t0, ...info, api: [...new Set(api)].slice(0, 12), errors: errors.slice(0, 5), failed: failed.slice(0, 5) }, null, 1));
  await page.close();
}
await browser.close();
