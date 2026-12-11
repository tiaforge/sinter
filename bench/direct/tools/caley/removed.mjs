// per page: element nodes removed during load (an early render cut instead of adopted shows here), the event-stream
// requests, errors. node removed.mjs <base> <path>...
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, ...paths] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/); await p0.close();
await ctx.addInitScript(() => {
  window.__rm = 0;
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.nodeType == 1) window.__rm += 1 + n.querySelectorAll('*').length; })
    .observe(document, { childList: true, subtree: true });
});
for (const path of paths) {
  const pg = await ctx.newPage(), errs = [], streams = [];
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() == 'error') errs.push(m.text()); });
  pg.on('request', (r) => { if (r.headers().accept?.includes('text/event-stream')) streams.push(new URL(r.url()).pathname); });
  await pg.goto(base + path); await pg.waitForTimeout(3000);
  console.log(path.padEnd(16), JSON.stringify({ removed: await pg.evaluate(() => window.__rm), streams, errors: errs.slice(0, 2) }));
  await pg.close();
}
await b.close();
