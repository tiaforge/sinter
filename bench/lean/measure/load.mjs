// Page-load timing: FCP, the text in the first painted frame, when 30% and 98% of the final text is on screen, Chrome's
// LCP and CLS, the load event. Each load is a fresh browser context; builds and pages are interleaved within a run.
//   node bench/lean/measure/load.mjs [options] [name=]<base> ... [-- <path> ...]
//   node bench/lean/measure/load.mjs --runs 5 'http://localhost:3321/?mock=true'      (no `--`: each base is a full URL)
//   node bench/lean/measure/load.mjs --caley --repeat 1 main=http://localhost:3302 lean=http://localhost:3301 -- /en/mail/ /en/calendar/
// Options:
//   --runs N         loads per build and page (default 7)
//   --fast           no throttling (FAST=1); otherwise Lighthouse's mobile profile: 4x CPU, 150 ms, 1.6 Mbps down,
//                    750 kbps up (--cpu, --rtt, --down, --up in Mbps change one part); 412x823 viewport
//   --repeat N       N earlier visits in the same tab fill the HTTP cache: a repeat visit (default 0: cold)
//   --h2             each http:// base behind an HTTP/2 TLS proxy (h2proxy.mjs) on a free port
//   --caley          sign in to Caley's demo first ("Enter the demo"; CALEY=1)
//   --metrics a,b    columns (default fcp,first,text30,text98,lcp,cls,load): also `script` (with --script <regex>:
//                    responseEnd of the first resource matching it)
//   --lcp-element    a column with the LCP element of each run
//   --settle MS      wait after `load` before reading the page (default 2500)
//   --idle L         before each load wait until the 1-minute load average is below L (at most 10 min)
//   --out DIR        where the raw runs go as JSON (default bench/lean/.work/measure)
// Prints a Markdown table of medians (CLS: the largest), the protocols each build was served with, and page errors.
import { writeFileSync } from 'node:fs';
import { parseArgs, flag, num, parseBuild, profileFrom, launch, measureLoad, METRICS, parseMetrics, median, waitIdle, loadavg, h2Base, outFile } from './lib.mjs';

const { opts, left, right } = parseArgs(process.argv.slice(2), ['fast', 'h2', 'caley', 'lcp-element', 'help']);
if (opts.help || !left.length) { console.error('usage: node load.mjs [--runs N] [--fast] [--repeat N] [--h2] [--caley] [--metrics ...] [name=]<base> ... [-- <path> ...]  (see the file\'s header)'); process.exit(2); }
const runs = num(opts, 'runs', 7), repeat = num(opts, 'repeat', 0, 'REPEAT'), settle = num(opts, 'settle', 2500);
const profile = profileFrom(opts), caley = flag(opts, 'caley', 'CALEY'), idle = opts.idle == null ? null : +opts.idle;
const metrics = parseMetrics(opts.metrics, 'fcp,first,text30,text98,lcp,cls,load' + (opts.script ? ',script' : ''));
const builds = left.map(parseBuild), paths = right?.length ? right : [''];
if (flag(opts, 'h2')) for (const b of builds) if (b[1].startsWith('http:')) { const u = new URL(b[1]); b[1] = (await h2Base(u.origin)) + u.pathname.replace(/\/$/, '') + u.search; }

console.error(`load: ${profile.name}, ${repeat ? `repeat visit (${repeat} warm-up)` : 'cold'}, ${runs} runs; load average ${loadavg()}`);
const b = await launch(), res = {}, protos = {};
for (let r = 0; r < runs; r++) for (const path of paths) for (const [name, base] of builds) {
  if (idle != null) await waitIdle(idle);
  const m = await measureLoad(b, { base, path, profile, repeat, settle, caley, scriptRe: opts.script });
  (res[path ? `${path} ${name}` : name] ??= []).push(m);
  (protos[name] ??= new Set()).add(m.proto);
  if (m.errors.length) console.error(`${name} ${path}: page errors: ${m.errors.slice(0, 3).join(' | ')}`);
}
await b.close();

const cell = (k, v) => {
  if (k === 'cls') return Math.max(...v.map((x) => x.cls)).toFixed(3);
  const xs = v.map((x) => x[k]), md = median(xs), miss = xs.filter((x) => x == null).length;
  return (md == null ? '–' : Math.round(md)) + (miss ? ` (${miss} none)` : '');
};
console.log(`| page build | ${metrics.map((k) => METRICS[k] + (k === 'cls' ? ' (max)' : k === 'first' ? '' : ', ms')).join(' | ')}${flag(opts, 'lcp-element') ? ' | LCP element (runs) |' : ' |'}`);
console.log(`|---|${metrics.map(() => '---:').join('|')}|${flag(opts, 'lcp-element') ? '---|' : ''}`);
for (const [k, v] of Object.entries(res)) {
  let line = `| ${k} | ${metrics.map((m) => cell(m, v)).join(' | ')} |`;
  if (flag(opts, 'lcp-element')) { const c = new Map(); for (const x of v) c.set(x.lcpEl, (c.get(x.lcpEl) ?? 0) + 1); line += ` ${[...c].map(([e, n]) => `${e} (${n})`).join('; ')} |`; }
  console.log(line);
}
console.error(`protocols: ${Object.entries(protos).map(([n, s]) => `${n} ${[...s].join('/')}`).join('; ')}; load average ${loadavg()}`);
const file = outFile(opts, 'load');
writeFileSync(file, JSON.stringify({ profile, repeat, runs, builds, paths, results: res }, null, 1));
console.error(`raw runs: ${file}`);
process.exit(0);
