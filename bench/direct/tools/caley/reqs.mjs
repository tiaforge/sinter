// requests a Caley page makes after load, per build, with their start times: node reqs.mjs <path> <name=base>...
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [path, ...vs] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
for (const v of vs) {
  const [name, base] = v.split('=');
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  await p.goto(base + '/en/');
  await p.getByRole('button', { name: 'Enter the demo' }).click();
  await p.waitForURL(/calendar/);
  const q = await ctx.newPage();
  const t0 = Date.now(), seen = [];
  q.on('request', (r) => { if (!/\.(js|css|woff2|png|svg|ico)$/.test(new URL(r.url()).pathname)) seen.push(`${Date.now() - t0}ms ${r.method()} ${new URL(r.url()).pathname}${new URL(r.url()).search.slice(0, 60)}`); });
  await q.goto(base + path);
  await q.waitForTimeout(3000);
  console.log(name, '\n  ' + seen.join('\n  '));
  await ctx.close();
}
await b.close();
