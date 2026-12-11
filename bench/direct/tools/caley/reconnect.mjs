// the backend restarts under an open tasks page: what the page requests after (the stream again, the session probe,
// the data it feeds) and its errors. node reconnect.mjs <port> <static-dir>
// The backend on <port> must have been started by serve.sh; CALEY_BIN as there, WORK (default bench/direct/.work).
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const [port, dir] = process.argv.slice(2), base = 'http://localhost:' + port;
const bin = process.env.CALEY_BIN, run = path.join(process.env.WORK ?? path.join(import.meta.dirname, '../../.work'), 'caley-run-' + port);
if (!bin) throw new Error('set CALEY_BIN to Caley\'s backend binary');
fs.mkdirSync(run, { recursive: true });
const start = () => spawn(bin, [], { cwd: run, detached: true, stdio: ['ignore', fs.openSync(path.join(run, 'log'), 'a'), 'ignore'],
  env: { ...process.env, DEMO_MODE: 'true', CALDAV_PORT: port, APP_BASE_URL: base, ENCRYPTION_KEY: 'demo-key', STATIC_DIR: dir } }).unref();
const b = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await b.newContext(), a = await ctx.newPage();
await a.goto(base + '/en/'); await a.getByRole('button', { name: 'Enter the demo' }).click(); await a.waitForURL(/calendar/); await a.close();
const pg = await ctx.newPage(), errs = [], log = [];
pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto(base + '/en/tasks/'); await pg.waitForTimeout(2500);
const t0 = Date.now();
pg.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) log.push(`${Date.now() - t0}ms ${u.pathname}`); });
execSync(`for p in $(pgrep -x caley || true); do grep -qz "CALDAV_PORT=${port}" /proc/$p/environ && kill $p; done; true`, { shell: '/bin/sh' });
await pg.waitForTimeout(1500);
start();
await pg.waitForTimeout(6000);
console.log(JSON.stringify({ requests: log, errors: errs.slice(0, 2), text: (await pg.innerText('body')).length }));
await b.close();
