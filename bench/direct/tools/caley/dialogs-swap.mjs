// like dialogs.mjs, but each page is reached by a swap from the calendar (its nav link), not loaded: node dialogs-swap.mjs <base> <out.json> <move:0|1> <path>...
// move=1: a pointer move first (the user's first sign); move=0: the dialog opens with no sign before it
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [base, out, move, ...paths] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/); await p0.close();
const res = {};
for (const path of paths) {
  const pg = await ctx.newPage(), errs = [];
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() == 'error') errs.push(m.text()); });
  await pg.goto(base + '/en/calendar/'); await pg.waitForTimeout(2000); await pg.evaluate(() => { window.__doc = 1; }); await pg.locator('nav a[href^="' + path + '"]').first().click(); await pg.waitForTimeout(2500); if (!(await pg.evaluate(() => window.__doc === 1))) errs.push('NOT A SWAP');
  if (+move) { await pg.mouse.move(200, 200); await pg.mouse.move(220, 230); await pg.waitForTimeout(500); }
  const n = await pg.evaluate(() => document.querySelectorAll('dialog').length);
  const ds = [];
  for (let i = 0; i < n; i++) {
    const v = await pg.evaluate(async (i) => {
      const d = document.querySelectorAll('dialog')[i];
      if (!d || d.open) return { skip: 1 };
      try { d.showModal(); } catch (e) { return { err: String(e) }; }
      await new Promise((r) => setTimeout(r, 700));
      const fields = [...d.querySelectorAll('input,select,textarea')].map((x) => `${x.name || x.type}=${x.type == 'checkbox' ? x.checked : x.value}`).join('&');
      const v = { id: d.id, text: d.innerText, els: d.querySelectorAll('*').length, fields, attrs: [...d.querySelectorAll('[aria-label],[disabled],[hidden]')].length };
      d.close();
      await new Promise((r) => setTimeout(r, 50));
      return v;
    }, i);
    ds.push(v);
  }
  res[path] = { dialogs: ds, errors: errs.slice(0, 5) };
  console.log(path.padEnd(16), 'dialogs', n, 'text', ds.reduce((a, d) => a + (d.text?.length ?? 0), 0), 'els', ds.reduce((a, d) => a + (d.els ?? 0), 0), 'errors', errs.length, errs.slice(0, 2).join(' | ').slice(0, 200));
  await pg.close();
}
fs.writeFileSync(out, JSON.stringify(res, null, 1));
await b.close();
