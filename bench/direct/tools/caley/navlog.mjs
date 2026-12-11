// the navigations a Caley page makes after load: navigate events and history writes
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, path] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/);
const pg = await ctx.newPage();
pg.on('console', (m) => { if (m.text().startsWith('NAV')) console.log(m.text()); });
await pg.addInitScript(() => {
  navigation.addEventListener('navigate', (e) => console.log('NAV event', e.navigationType, e.destination.url, 'same:', e.destination.sameDocument, new Error().stack.split('\n').slice(2, 6).join(' | ')));
  for (const k of ['pushState', 'replaceState']) { const o = history[k]; history[k] = function (...a) { console.log('NAV ' + k, String(a[2]), new Error().stack.split('\n').slice(2, 5).join(' | ')); return o.apply(this, a); }; }
});
await pg.goto(base + path); await pg.waitForTimeout(2500);
await b.close();
