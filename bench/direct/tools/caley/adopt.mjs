// per page: errors, visible text length, and what direct took over from the early script (window.__snAdopt)
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, ...paths] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const c0 = await b.newContext(), p0 = await c0.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/);
const st = await c0.storageState();
for (const path of paths) {
  const ctx = await b.newContext({ storageState: st }), page = await ctx.newPage(), errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() == 'error') errs.push(m.text()); });
  await page.goto(base + path, { waitUntil: 'load' }); await page.waitForTimeout(3000);
  const v = await page.evaluate(() => ({ a: window.__snAdopt ?? null, text: document.body.innerText.length }));
  console.log(path, JSON.stringify(v), errs.length ? 'ERR ' + errs.slice(0, 2).join(' | ').slice(0, 300) : '');
  await ctx.close();
}
await b.close();
