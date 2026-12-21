import { launch } from '../../../gate/measure.mjs';
import { staticServer, mockApi } from '../../../gate/serve.mjs';
const [,, dir, path, sel] = process.argv;
const m = await mockApi({}); const br = await launch(m.flags); const s = await staticServer(dir);
const pg = await (await br.newContext({ ignoreHTTPSErrors: true })).newPage();
pg.on('console', (x) => console.log('console:', x.text())); pg.on('pageerror', (e) => console.log('pageerror:', e.message));
await pg.goto(s.base + path, { waitUntil: 'load' }); await pg.waitForTimeout(1500);
console.log(await pg.evaluate((sel) => { const e = document.querySelector(sel); return e.outerHTML; }, sel));
await br.close(); m.close(); process.exit(0);
