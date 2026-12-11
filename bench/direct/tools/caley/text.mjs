// the visible text of Caley pages after load, signed in to the demo: node text.mjs <base> <out> <path>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, out, ...paths] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext();
const p0 = await ctx.newPage();
await p0.goto(base + '/en/');
await p0.getByRole('button', { name: 'Enter the demo' }).click();
await p0.waitForURL(/calendar/);
await p0.close();
const res = {};
for (const p of paths) {
  const pg = await ctx.newPage();
  await pg.goto(base + p);
  await pg.waitForTimeout(2500);
  res[p] = await pg.evaluate(() => document.body.innerText);
  await pg.close();
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
await b.close();
