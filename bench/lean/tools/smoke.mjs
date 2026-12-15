// Quick check of a built RealWorld: serves <dist> (SPA paths -> their page, like _redirects), loads pages in Chromium,
// prints page errors, console errors, the layout shift, and the first lines of visible text.
//   node bench/lean/tools/smoke.mjs <dist> [port=4300] [paths...]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/home/user/sinter/')('playwright');
const [dist, port = 4300, ...paths] = process.argv.slice(2);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml' };
const route = (u) => {
  const p = decodeURIComponent(new URL(u, 'http://x').pathname);
  const f = path.join(dist, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  for (const [re, page] of [[/^\/$/, 'index.html'], [/^\/tag\//, 'index.html'], [/^\/article\//, 'article.html'], [/^\/profile\//, 'profile.html'], [/^\/editor/, 'editor.html'], [/^\/(login|register|settings)$/, '$1.html']]) if (re.test(p)) return path.join(dist, page == '$1.html' ? p.slice(1) + '.html' : page);
  return null;
};
const srv = http.createServer((q, r) => { const f = route(q.url); if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(+port);
const b = await chromium.launch();
const list = paths.length ? paths : ['/', '/login', '/register'];
for (const p of list) {
  const ctx = await b.newContext(), pg = await ctx.newPage(), errs = [];
  pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  pg.on('console', (m) => m.type() == 'error' && errs.push('console: ' + m.text()));
  await pg.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
  await pg.goto(`http://127.0.0.1:${port}${p}`, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(300);
  const text = (await pg.evaluate(() => document.body.innerText)).split('\n').filter(Boolean).slice(0, 14).join(' | ');
  console.log(`== ${p}  cls=${(await pg.evaluate(() => window.__cls)).toFixed(4)}\n${errs.join('\n')}\n${text.slice(0, 700)}`);
  await ctx.close();
}
await b.close(); srv.close();
