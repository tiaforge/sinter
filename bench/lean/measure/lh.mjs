// Lighthouse (performance only, simulated throttling) on builds and pages, interleaved: run 1 of every page of every
// build, then run 2, ..., so drift hits every build alike. Reports go to <out>/<build>/<page>-<run>.json; the medians
// are printed with lh-agg.mjs at the end.
//   node bench/lean/measure/lh.mjs [options] [name=]<base> ... [-- <path> ...]
//   node bench/lean/measure/lh.mjs --runs 3 swc=http://localhost:3471 noswc=http://localhost:3472 -- '/?mock=true'
//   node bench/lean/measure/lh.mjs --caley main=http://localhost:3302 lean=http://localhost:3301 -- /en/mail/ /en/tasks/
// Options:
//   --runs N         (default 3)
//   --preset mobile|desktop   mobile (default): Lighthouse's default, 150 ms RTT / 1.6 Mbps / 4x CPU, simulated; what
//                    lissy93/framework-benchmarks publishes (its `--emulated-form-factor desktop` is not a Lighthouse
//                    12 flag and changes nothing). desktop: `--preset desktop`
//   --caley          sign in to each Caley base with Playwright and send its cookie (--extra-headers)
//   --cookie STR     a Cookie header to send instead
//   --idle L         before each run wait until the 1-minute load average is below L (at most 10 min; default 2,
//                    0 turns it off)
//   --save-assets    keep each run's trace and devtools log (for lantern.mjs)
//   --out DIR        (default bench/lean/.work/measure/lh-<time>)
//   --lh BIN         the lighthouse executable (LH; default bench/lean/.work/lh/node_modules/.bin/lighthouse, else
//                    `lighthouse` on PATH). Lighthouse 12.8.2 was used for the published figures.
// Chrome: CHROME_PATH, else CHROME, else Playwright's Chromium.
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs, flag, num, parseBuild, launch, caleyCookie, waitIdle, loadavg, chromePath, REPO, WORK } from './lib.mjs';
import { aggregate } from './lh-agg.mjs';

const { opts, left, right } = parseArgs(process.argv.slice(2), ['caley', 'save-assets', 'help']);
if (opts.help || !left.length) { console.error('usage: node lh.mjs [--runs N] [--preset mobile|desktop] [--caley] [--out DIR] [--lh BIN] [name=]<base> ... [-- <path> ...]'); process.exit(2); }
const runs = num(opts, 'runs', 3), idle = num(opts, 'idle', 2), preset = opts.preset ?? 'mobile';
const builds = left.map(parseBuild), paths = right?.length ? right : [''];
const out = opts.out ?? join(WORK, 'lh-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
const repoLh = join(REPO, 'bench/lean/.work/lh/node_modules/.bin/lighthouse');
const LH = opts.lh ?? process.env.LH ?? (existsSync(repoLh) ? repoLh : 'lighthouse');
const env = { ...process.env, CHROME_PATH: process.env.CHROME_PATH ?? chromePath() };
const slug = (path) => (path.replace(/[?#].*$/, '').replace(/^\/|\/$/g, '').replace(/[^A-Za-z0-9]+/g, '_') || 'home');

const cookies = {};
if (opts.cookie) for (const [n] of builds) cookies[n] = opts.cookie;
else if (flag(opts, 'caley', 'CALEY')) { const b = await launch(); for (const [n, base] of builds) cookies[n] = await caleyCookie(b, base); await b.close(); }

console.error(`lh: ${LH}, ${preset}, ${runs} runs; reports in ${out}`);
for (let i = 1; i <= runs; i++) for (const path of paths) for (const [name, base] of builds) {
  if (idle > 0) await waitIdle(idle);
  mkdirSync(join(out, name), { recursive: true });
  const file = join(out, name, `${slug(path)}-${i}.json`);
  const args = [base + path, '--output', 'json', '--output-path', file, '--quiet', '--throttling-method', 'simulate', '--only-categories', 'performance',
    '--chrome-flags=--headless --no-sandbox --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-extensions'];
  if (preset === 'desktop') args.push('--preset', 'desktop');
  if (cookies[name]) args.push('--extra-headers', JSON.stringify({ Cookie: cookies[name] }));
  if (flag(opts, 'save-assets')) args.push('--save-assets');
  const r = spawnSync(LH, args, { env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) console.error(`failed: ${name} ${path} run ${i}: ${(r.error?.message ?? r.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`);
  else console.error(`${name} ${path || '(url)'} run ${i} (load average ${loadavg()})`);
}
aggregate([out]);
console.log(`\nreports: ${out}`);
