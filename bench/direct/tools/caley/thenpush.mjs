// an action's `then` that writes `$url` after a user's click: push (history grows) or replace. node thenpush.mjs <base>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [base, label] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await b.newContext(), p0 = await ctx.newPage();
await p0.goto(base + '/en/'); await p0.getByRole('button', { name: 'Enter the demo' }).click(); await p0.waitForURL(/calendar/); await p0.close();
const pg = await ctx.newPage(), errs = [];
pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto(base + '/en/mail/'); await pg.waitForTimeout(2500);
const st = async (what) => console.log(what.padEnd(14), JSON.stringify(await pg.evaluate(() => ({ len: history.length, uid: new URL(location.href).searchParams.get('uid') }))));
await st('start');
await pg.locator('button.message-row').nth(2).click(); await pg.waitForTimeout(1500); await st('opened');
if (!label) console.log(await pg.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && !b.closest('.message-list') && !b.closest('nav')).map((b) => (b.getAttribute('aria-label') || b.getAttribute('data-tm-tooltip') || b.innerText).trim().slice(0, 25)).join(' | ')));
else { await pg.getByRole('button', { name: 'Message actions', exact: true }).first().click(); await pg.waitForTimeout(400); if (label == '?') console.log(await pg.evaluate(() => [...document.querySelectorAll('[popover]:popover-open button, [popover]:popover-open [role=menuitem]')].map((b) => b.innerText.trim()).join(' | '))); else await pg.locator('[popover]:popover-open').getByText(label, { exact: true }).first().click(); await pg.waitForTimeout(1500); await st('after ' + label); }
console.log('errors', errs.slice(0, 2));
await b.close();
