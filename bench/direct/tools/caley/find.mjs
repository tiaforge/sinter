import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base, path, needle] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/);
const pg = await ctx.newPage(); await pg.goto(base + path); await pg.waitForTimeout(2500);
console.log(await pg.evaluate((n) => {
  const w = document.createTreeWalker(document.body, 4); const out = [];
  for (let t; (t = w.nextNode());) if (t.data.includes(n)) { let e = t.parentElement; out.push(e.outerHTML.slice(0, 200) + ' <- ' + e.parentElement?.outerHTML.slice(0, 200)); }
  return out.join('\n') + '\nTITLE: ' + document.title;
}, needle));
await b.close();
