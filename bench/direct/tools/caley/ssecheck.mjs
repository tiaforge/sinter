// a task made in one tab shows in another tab's tasks page through the server-event stream: node ssecheck.mjs <base>
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [base] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), a = await ctx.newPage();
await a.goto(base + '/en/'); await a.getByRole('button', { name: 'Enter the demo' }).click(); await a.waitForURL(/calendar/);
const pg = await ctx.newPage(), errs = [];
pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() == 'error') errs.push(m.text()); });
await pg.goto(base + '/en/tasks/'); await pg.waitForTimeout(2500);
const after = [];
pg.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && !r.headers().accept?.includes('text/event-stream')) after.push(u.pathname); });
const title = 'Stream check ' + Date.now();
const status = await a.evaluate(async (title) => {
  const r = await fetch('/api/task?tz=UTC', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account_id: 'demo-caldav', calendar_href: '/calendars/demo/work/', summary: title }) });
  return r.status;
}, title);
let seen = -1;
for (let i = 0; i < 40 && seen < 0; i++) { await pg.waitForTimeout(100); if ((await pg.innerText('body')).includes(title)) seen = (i + 1) * 100; }
console.log(JSON.stringify({ post: status, shownAfterMs: seen, reloads: after, errors: errs.slice(0, 2) }));
await b.close();
