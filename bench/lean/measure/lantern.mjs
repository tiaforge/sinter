// Why Lighthouse's simulated FCP and LCP are what they are: re-runs Lantern (its simulator) on a report's saved trace
// and devtools log and prints the critical path of each estimate, the request or CPU task each step waited on.
// Needs reports from `lh.mjs --save-assets` (they keep <report>-0.trace.json and <report>-0.devtoolslog.json).
//   node bench/lean/measure/lantern.mjs [--lh BIN] [--fcp] [--all] [--short] <report.json> ...
//   --short   one line per report: simulated FCP and LCP, observed LCP and load, the optimistic LCP path
//   --fcp     the FCP estimates' paths too; --all  every node of each estimate with its simulated times
// The Lighthouse it imports is the one --lh / LH points at (as lh.mjs), whose version must match the reports'.
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, REPO } from './lib.mjs';
import { execFileSync } from 'node:child_process';

const { opts, left } = parseArgs(process.argv.slice(2), ['fcp', 'all', 'short', 'help']);
if (opts.help || !left.length) { console.error('usage: node lantern.mjs [--lh BIN] [--fcp] [--all] [--short] <report.json> ...'); process.exit(2); }
const repoLh = join(REPO, 'bench/lean/.work/lh/node_modules/.bin/lighthouse');
let bin = opts.lh ?? process.env.LH ?? (existsSync(repoLh) ? repoLh : null);
if (!bin) bin = execFileSync('sh', ['-c', 'command -v lighthouse'], { encoding: 'utf8' }).trim();
// <pkg>/cli/index.js -> <pkg>/core
const core = join(dirname(dirname(realpathSync(bin))), 'core');
const imp = (p) => import(pathToFileURL(join(core, p)).href);
const { LanternLargestContentfulPaint } = await imp('computed/metrics/lantern-largest-contentful-paint.js');
const { LanternFirstContentfulPaint } = await imp('computed/metrics/lantern-first-contentful-paint.js');
const { defaultSettings } = await imp('config/constants.js');

const name = (n) => n.type === 'network'
  ? `NET ${n.request.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*/, '').slice(0, 48)} [${n.request.priority}${n.request.transferSize ? ' ' + n.request.transferSize + 'B' : ''}]`
  : `CPU ${Math.round(n.duration ?? (n.endTime - n.startTime))}us-observed ${(n.getEvaluateScriptURLs?.() ? [...n.getEvaluateScriptURLs()] : []).map((u) => u.split('/').pop()).join(',')}${n.didPerformLayout() ? ' layout' : ''}`;
const ms = (x) => String(Math.round(x)).padStart(5);
/** From the node that ends last, back through the dependency that ended last. */
function path(est) {
  const t = [...est.nodeTimings.entries()].sort((a, b) => a[1].endTime - b[1].endTime);
  let [n] = t[t.length - 1]; const steps = [];
  while (n) {
    steps.push([n, est.nodeTimings.get(n)]);
    n = n.getDependencies().filter((d) => est.nodeTimings.has(d)).sort((a, b) => est.nodeTimings.get(b).endTime - est.nodeTimings.get(a).endTime)[0];
  }
  return { all: t, steps };
}
function show(label, est) {
  const { all, steps } = path(est);
  console.log(`--- ${label}: ${Math.round(est.timeInMs)} ms`);
  if (opts.all) for (const [n, x] of all) console.log(`  ${ms(x.startTime)}-${ms(x.endTime)} ${name(n)}`);
  console.log(' critical path (last first):');
  for (const [n, x] of steps) console.log(`  ${ms(x.startTime)}-${ms(x.endTime)} ${name(n)}`);
}

for (const f of left) {
  const stem = f.replace(/\.json$/, '');
  if (!existsSync(`${stem}-0.trace.json`)) { console.error(`${f}: no ${stem}-0.trace.json (run lh.mjs with --save-assets)`); continue; }
  const rep = JSON.parse(readFileSync(f));
  const trace = JSON.parse(readFileSync(`${stem}-0.trace.json`)), devtoolsLog = JSON.parse(readFileSync(`${stem}-0.devtoolslog.json`));
  const URL = { requestedUrl: rep.requestedUrl, mainDocumentUrl: rep.mainDocumentUrl ?? rep.finalDisplayedUrl, finalDisplayedUrl: rep.finalDisplayedUrl };
  const data = { trace, devtoolsLog, gatherContext: { gatherMode: 'navigation' }, settings: { ...defaultSettings, ...rep.configSettings }, simulator: null, URL, SourceMaps: [] };
  const ctx = { computedCache: new Map() };
  const fcp = await LanternFirstContentfulPaint.request(data, ctx), lcp = await LanternLargestContentfulPaint.request(data, ctx);
  const m = rep.audits.metrics?.details?.items?.[0] ?? {};
  const head = `${f}: simulated FCP ${Math.round(fcp.timing)} LCP ${Math.round(lcp.timing)} (optimistic ${Math.round(lcp.optimisticEstimate.timeInMs)}, pessimistic ${Math.round(lcp.pessimisticEstimate.timeInMs)}); observed LCP ${m.observedLargestContentfulPaint} load ${m.observedLoad}`;
  if (opts.short) {
    const short = path(lcp.optimisticEstimate).steps.filter(([n]) => n.type === 'network')
      .map(([n]) => n.request.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*/, '').replace(/^\/assets\//, '').replace(/-[A-Za-z0-9_-]{8}\.(js|css|woff2)$/, '') || '/');
    console.log(`${head} | ${short.reverse().join(' -> ')}`);
    continue;
  }
  console.log(head);
  if (opts.fcp) { show('FCP optimistic', fcp.optimisticEstimate); show('FCP pessimistic', fcp.pessimisticEstimate); }
  show('LCP optimistic', lcp.optimisticEstimate); show('LCP pessimistic', lcp.pessimisticEstimate);
}
