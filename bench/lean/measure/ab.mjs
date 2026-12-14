// Paired A/B page-load comparison. Each round loads every page once from A and once from B, back to back, alternating
// which goes first (A,B then B,A: ABBA over two rounds) or in a random order, so drift in the machine's load hits both
// alike. Per page and metric: the medians, the median of the paired differences B - A, and two 95% intervals for it:
// the sign test's (distribution-free, exact coverage shown) and a percentile bootstrap. Then a go/no-go line, e.g.
// "B is 42 ms sooner, 95% CI [18, 70]" when the interval excludes 0.
//   node bench/lean/measure/ab.mjs [options] [nameA=]<baseA> [nameB=]<baseB> [-- <path> ...]
//   node bench/lean/measure/ab.mjs main=http://localhost:3302 lean=http://localhost:3301 -- /en/mail/ /en/calendar/
//   node bench/lean/measure/ab.mjs --fast 'http://localhost:3471/?mock=true' 'http://localhost:3472/?mock=true'
// Options (the rest as in load.mjs: --fast, --cpu/--rtt/--down/--up, --repeat N, --h2, --caley, --settle, --idle, --out):
//   --pairs N        pairs per page (default 9: the sign test's 95% interval needs 6 or more)
//   --order abba|random   (default abba); --seed S for random order and the bootstrap (default 1)
//   --metrics a,b    (default fcp,text98,lcp; also first, text30, cls, load, script with --script <regex>)
//   --conf C         interval level (default 0.95)
import { writeFileSync } from 'node:fs';
import { parseArgs, flag, num, parseBuild, profileFrom, launch, measureLoad, METRICS, parseMetrics, median, signCI, bootstrapCI, rng, waitIdle, loadavg, h2Base, outFile } from './lib.mjs';

const { opts, left, right } = parseArgs(process.argv.slice(2), ['fast', 'h2', 'caley', 'help']);
if (opts.help || left.length !== 2) { console.error('usage: node ab.mjs [--pairs N] [--order abba|random] [--fast] [--repeat N] [--h2] [--caley] [--metrics ...] [A=]<base> [B=]<base> [-- <path> ...]'); process.exit(2); }
const pairs = num(opts, 'pairs', 9), repeat = num(opts, 'repeat', 0, 'REPEAT'), settle = num(opts, 'settle', 2500);
const seed = num(opts, 'seed', 1), conf = num(opts, 'conf', 0.95), order = opts.order ?? 'abba';
if (!['abba', 'random'].includes(order)) throw new Error('--order abba|random');
const profile = profileFrom(opts), caley = flag(opts, 'caley', 'CALEY'), idle = opts.idle == null ? null : +opts.idle;
const metrics = parseMetrics(opts.metrics, 'fcp,text98,lcp' + (opts.script ? ',script' : ''));
const builds = left.map(parseBuild), paths = right?.length ? right : [''];
if (builds[0][0] === builds[1][0]) { builds[0][0] += ' (A)'; builds[1][0] += ' (B)'; }
if (flag(opts, 'h2')) for (const b of builds) if (b[1].startsWith('http:')) { const u = new URL(b[1]); b[1] = (await h2Base(u.origin)) + u.pathname.replace(/\/$/, '') + u.search; }
const [A, B] = builds;
const label = (path) => path || (({ pathname, search }) => pathname + search)(new URL(A[1]));

console.error(`ab: A=${A[0]} B=${B[0]}; ${profile.name}, ${repeat ? `repeat visit (${repeat} warm-up)` : 'cold'}, ${pairs} pairs, order ${order}; load average ${loadavg()}`);
const coin = rng(seed), br = await launch(), runs = {};
for (let r = 0; r < pairs; r++) for (const path of paths) {
  const bFirst = order === 'abba' ? r % 2 === 1 : coin() < 0.5, pair = {};
  for (const [side, [name, base]] of bFirst ? [['B', B], ['A', A]] : [['A', A], ['B', B]]) {
    if (idle != null) await waitIdle(idle);
    pair[side] = await measureLoad(br, { base, path, profile, repeat, settle, caley, scriptRe: opts.script });
    if (pair[side].errors.length) console.error(`${name} ${path}: page errors: ${pair[side].errors.slice(0, 3).join(' | ')}`);
  }
  pair.first = bFirst ? 'B' : 'A';
  (runs[path] ??= []).push(pair);
  if (process.env.V) console.error(r, label(path), metrics.map((k) => `${k} ${pair.A[k]}/${pair.B[k]}`).join(' '));
}
await br.close();

const ms = (k) => k !== 'cls' && k !== 'first';
const fmt = (k, x) => x == null ? '–' : k === 'cls' ? x.toFixed(3) : String(Math.round(x));
const report = {};
console.log(`A = ${A[0]} (${A[1]}), B = ${B[0]} (${B[1]}); ${profile.name}, ${repeat ? 'repeat visit' : 'cold'}; differences are B - A`);
console.log(`\n| page | metric | A median | B median | B - A median | sign-test CI (coverage) | bootstrap ${Math.round(conf * 100)}% | B lower in |`);
console.log('|---|---|---:|---:|---:|---|---|---:|');
const verdicts = [];
for (const [path, ps] of Object.entries(runs)) for (const k of metrics) {
  const ok = ps.filter((p) => p.A[k] != null && p.B[k] != null), d = ok.map((p) => p.B[k] - p.A[k]);
  const s = signCI(d, conf), bs = bootstrapCI(d, conf, 4000, seed), md = median(d);
  const lower = d.filter((x) => x < 0).length, ties = d.filter((x) => x === 0).length;
  const row = { n: d.length, a: median(ok.map((p) => p.A[k])), b: median(ok.map((p) => p.B[k])), diff: md, sign: s, bootstrap: bs, lower, ties, d };
  (report[label(path)] ??= {})[k] = row;
  console.log(`| ${label(path)} | ${METRICS[k]} | ${fmt(k, row.a)} | ${fmt(k, row.b)} | ${fmt(k, md)} | ${s ? `[${fmt(k, s.lo)}, ${fmt(k, s.hi)}] (${(s.coverage * 100).toFixed(1)}%)` : '–'} | ${bs ? `[${fmt(k, bs.lo)}, ${fmt(k, bs.hi)}]` : '–'} | ${lower}${ties ? ` (+${ties} tied)` : ''} of ${d.length} |`);
  if (!s) continue;
  const ci = `${(s.coverage * 100).toFixed(0)}% CI [${fmt(k, s.lo)}, ${fmt(k, s.hi)}]`, unit = ms(k) ? ' ms' : k === 'first' ? ' points' : '';
  const what = `${label(path)} ${METRICS[k]}:`;
  if (s.hi < 0) verdicts.push(`${what} B is ${fmt(k, -md)}${unit} ${ms(k) ? 'sooner' : 'lower'}, B - A ${ci}`);
  else if (s.lo > 0) verdicts.push(`${what} B is ${fmt(k, md)}${unit} ${ms(k) ? 'later' : 'higher'}, B - A ${ci}`);
  else verdicts.push(`${what} no clear difference: B - A ${fmt(k, md)}${unit}, ${ci} includes 0`);
}
console.log('\n' + verdicts.join('\n'));
if (Object.values(report).some((m) => Object.values(m).some((r) => r.sign && r.sign.coverage < conf))) console.log(`\n(too few pairs for ${Math.round(conf * 100)}%: the sign-test interval is the widest there is, [min, max], at the coverage shown)`);
console.error(`load average ${loadavg()}`);
const file = outFile(opts, 'ab');
writeFileSync(file, JSON.stringify({ A, B, profile, repeat, pairs, order, seed, conf, report, runs }, null, 1));
console.error(`raw pairs: ${file}`);
process.exit(0);
