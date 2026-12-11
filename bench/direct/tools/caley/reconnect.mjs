// the backend restarts under an open tasks page: what the page requests after (the stream again, the session probe,
// the data it feeds) and its errors. node reconnect.mjs <port> <static-dir>
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
const { chromium } = createRequire('/home/user/sinter/package.json')('playwright');
const [port, dir] = process.argv.slice(2), base = 'http://localhost:' + port, S = '/tmp/claude-0/s/685324023975/scratchpad';
const start = () => spawn(S + '/caley-target/debug/caley', [], { cwd: S + '/caley-run-' + port, detached: true, stdio: ['ignore', fs.openSync(S + '/caley-run-' + port + '/log', 'a'), 'ignore'],
  env: { ...process.env, DEMO_MODE: 'true', CALDAV_PORT: port, APP_BASE_URL: base, ENCRYPTION_KEY: 'demo-key', STATIC_DIR: dir } }).unref();
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext(), a = await ctx.newPage();
await a.goto(base + '/en/'); await a.getByRole('button', { name: 'Enter the demo' }).click(); await a.waitForURL(/calendar/); await a.close();
const pg = await ctx.newPage(), errs = [], log = [];
pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto(base + '/en/tasks/'); await pg.waitForTimeout(2500);
const t0 = Date.now();
pg.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) log.push(`${Date.now() - t0}ms ${u.pathname}`); });
execSync(`for p in $(pgrep -f caley-target/debug/caley); do grep -qz "CALDAV_PORT=${port}" /proc/$p/environ && kill $p; done; true`, { shell: '/bin/sh' });
await pg.waitForTimeout(1500);
start();
await pg.waitForTimeout(6000);
console.log(JSON.stringify({ requests: log, errors: errs.slice(0, 2), text: (await pg.innerText('body')).length }));
await b.close();
