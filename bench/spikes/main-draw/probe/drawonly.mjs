// The DOM the draw alone renders: the page module (the async page script and what it imports) never arrives.
// node drawonly.mjs <build> <path> <selector>
import { launch } from '../../../gate/measure.mjs';
import { staticServer, mockApi } from '../../../gate/serve.mjs';
const [,, dir, path, sel] = process.argv;
const m = await mockApi({}); const br = await launch(m.flags); const s = await staticServer(dir);
const pg = await (await br.newContext({ ignoreHTTPSErrors: true })).newPage();
pg.on('pageerror', (e) => console.log('pageerror:', e.message));
const page = new Set();
await pg.route('**/assets/*.js', async (r) => { const u = r.request().url(); if (/-head-|-draw-|sinter-head/.test(u)) return r.continue(); return r.abort(); });
await pg.goto(s.base + path, { waitUntil: 'load' }); await pg.waitForTimeout(1500);
console.log(await pg.evaluate((sel) => document.querySelector(sel)?.outerHTML ?? '(none)', sel));
await br.close(); m.close(); process.exit(0);
