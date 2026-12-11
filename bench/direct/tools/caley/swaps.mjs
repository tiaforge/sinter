// clicks through Caley's navigation (swaps), then Back: per step the URL, same document or not, text length, errors
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/);
const pg = await ctx.newPage(), errs = [];
pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() == 'error') errs.push(m.text()); });
await pg.goto(base + '/en/calendar/'); await pg.waitForTimeout(2000);
await pg.evaluate(() => { window.__doc = 1; });
const report = async (what) => {
  await pg.waitForTimeout(2000);
  const v = await pg.evaluate(() => ({ same: window.__doc === 1, text: document.body.innerText.replace(/\d{1,2}:\d\d [AP]M/g, 'T').length, path: location.pathname + location.search }));
  console.log(what.padEnd(16), JSON.stringify(v), errs.length ? 'ERR ' + errs.splice(0).join(' | ').slice(0, 300) : '');
};
await report('calendar');
for (const p of ['tasks', 'mail', 'contacts', 'search', 'settings', 'calendar']) {
  await pg.locator(`nav a[href^="/en/${p}/"]`).first().click();
  await pg.waitForURL(new RegExp(`/en/${p}/`));
  await report('-> ' + p);
}
for (let i = 0; i < 3; i++) { await pg.goBack(); await report('back'); }
await b.close();
