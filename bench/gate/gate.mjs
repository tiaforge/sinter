#!/usr/bin/env node
// The performance gate: builds (or takes) N builds plus main, serves them, measures their pages and navigations
// under the slow-phone profile, interleaved, and prints a Markdown table, a JSON file and PASS/FAIL against main.
//   node bench/gate/gate.mjs [quick|full] [options] [name=]<build> ...
// README.md has the options, the cells, the lock and the output.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APPS } from './apps.mjs';
import { resolveBuild } from './build.mjs';
import { h2Proxy, h1StripCsp, mockApi, MOCK_TOKEN } from './serve.mjs';
import { launch, measureLoad, measureNav, PROFILES } from './measure.mjs';
import { summarize, cellReport, parseMax } from './report.mjs';
import { median } from './util.mjs';
import { takeLock, loadavg, workDir, stamp, waitQuiet, LOCK } from './util.mjs';

const MAIN = 'git:f4832e5';
const MODES = {
  quick: { runs: 5, pages: 'quick', cells: ['thr.cold.h1.mock'] },
  full: { runs: 7, pages: 'full', cells: ['thr.cold.h1.mock', 'thr.cold.h2.mock', 'thr.repeat.h1.mock', 'fast.cold.h1.mock', 'thr.cold.h1.public', 'thr.nav.h1.mock'] },
};
const BOOLS = new Set(['rebuild', 'no-lock', 'strip-csp', 'signin', 'v', 'help', 'build-only']);

function parse(argv) {
  const o = { builds: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'quick' || a === 'full') o.mode = a;
    else if (a === '-v') o.v = true;
    else if (a.startsWith('--')) { const [k, v] = a.slice(2).split(/=(.*)/s); o[k] = BOOLS.has(k) ? true : v ?? argv[++i]; }
    else o.builds.push(a);
  }
  return o;
}
const o = parse(process.argv.slice(2));
if (o.help || (!o.builds.length && !o.mode && !o.report && !o['build-only'])) {
  console.error(fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8').split('\n## ')[1].replace(/^/, '## '));
  process.exit(o.help ? 0 : 2);
}
const mode = MODES[o.mode ?? 'quick'], app = APPS[o.app ?? 'realworld'];
if (!app) throw new Error(`--app ${o.app}: ${Object.keys(APPS).join(', ')}`);
const runs = +(o.runs ?? mode.runs), settle = +(o.settle ?? 1500), max = parseMax(o.max), quiet = +(o.quiet ?? 0.4);
const pageNames = (o.pages ?? mode.pages) === 'quick' ? app.quick : (o.pages ?? mode.pages) === 'full' ? app.full : o.pages.split(',');
let cells = (o.cells ?? mode.cells.join(',')).split(',').map((c) => {
  const [profile, visit, proto, api = 'mock'] = c.split('.');
  if (!PROFILES[profile] || !['cold', 'repeat', 'nav'].includes(visit) || !['h1', 'h2'].includes(proto) || !['mock', 'public'].includes(api)) throw new Error(`cell ${c}: <thr|fast>.<cold|repeat|nav>.<h1|h2>[.<mock|public>]`);
  return { id: c, profile: PROFILES[profile], visit, proto, api: app.name === 'realworld' ? api : 'own' };
});
if (o.api) cells = cells.map((c) => ({ ...c, api: o.api, id: c.id.replace(/\.(mock|public)$/, '') + '.' + o.api }));
for (const c of cells) c.title = `${c.profile.name}, ${c.visit === 'nav' ? 'navigation (hover 200 ms, click)' : c.visit === 'repeat' ? 'repeat visit' : 'cold'}, ${c.proto === 'h2' ? 'HTTP/2' : 'HTTP/1.1'}${c.api === 'own' ? '' : `, ${c.api} API`}, ${runs} runs, medians (CLS: worst run)`;
const navNames = (o.transitions ?? Object.keys(app.transitions).join(',')).split(',').filter(Boolean);

// ---- builds (no lock: building runs niced, before measuring)
const specs = o.builds.map((s) => { const m = /^([\w.-]+)=(.+)$/.exec(s); return m ? [m[1], m[2]] : [path.basename(path.resolve(s)) || s, s]; });
if (!specs.some(([n]) => n === 'main')) specs.unshift(['main', o.main ?? MAIN]);
if (o.report) { // re-evaluate an earlier run's JSON (other thresholds: --max)
  const prev = JSON.parse(fs.readFileSync(o.report, 'utf8'));
  const a = analyse(prev.cells, prev.results, prev.builds.map((b) => b.name), prev.quiet ?? 0.4);
  console.log(a.md + '\n\n' + a.verdict);
  process.exit(a.code);
}
const builds = [];
for (const [name, spec] of specs) builds.push({ name, spec, dir: /^https?:\/\//.test(spec) ? null : await resolveBuild(spec, app, { rebuild: !!o.rebuild }), url: /^https?:\/\//.test(spec) ? spec.replace(/\/$/, '') : null });
const names = builds.map((b) => b.name);
if (o['build-only']) { for (const b of builds) console.log(`${b.name}\t${b.dir ?? b.url}`); process.exit(0); }

// ---- measure, under the lock
const release = o['no-lock'] ? () => {} : await takeLock();
const closers = [];
try {
  const before = loadavg();
  console.error(`gate: ${app.name}, ${o.mode ?? 'quick'}: ${names.join(', ')}; pages ${pageNames.join(', ')}; ${runs} runs; load average ${before}${o['no-lock'] ? '; NO LOCK' : ` (lock ${LOCK})`}`);
  for (const b of builds) {
    const s = b.url ? { base: b.url } : await app.serve(b.dir); if (s.close) closers.push(s.close);
    b.h1 = o['strip-csp'] ? (await h1StripCsp(s.base)).base : s.base;
    if (cells.some((c) => c.proto === 'h2')) { const p = await h2Proxy(s.base, { stripCsp: !!o['strip-csp'] }); closers.push(p.close); b.h2 = p.base; }
  }
  const browsers = {};
  const browser = async (api) => {
    if (browsers[api]) return browsers[api];
    let flags = [];
    if (api === 'mock') { const m = await mockApi({ delay: +(o['api-delay'] ?? 0) }); closers.push(m.close); flags = m.flags; }
    return (browsers[api] = await launch(flags));
  };
  const vars = { mock: { slug: app.slug, author: 'sarahchen', tag: 'ai' }, public: null };
  const varsFor = (api) => {
    if (api === 'public' && !vars.public) {
      const a = JSON.parse(execFileSync('curl', ['-s', '--max-time', '20', 'https://api.realworld.show/api/articles?limit=1&offset=0']).toString()).articles[0];
      vars.public = { slug: a.slug, author: a.author.username, tag: a.tagList[0] ?? 'ai' };
    }
    return vars[api] ?? {};
  };
  const fill = (p, api) => p.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(varsFor(api)[k]));
  // signed in: on the mock API a constant token (serve.mjs answers /user and the feed with it), on the public one a new user per load
  const token = (api) => (!o.signin ? null : api === 'mock' ? MOCK_TOKEN : freshToken());

  const results = {};
  for (const cell of cells) {
    const br = await browser(cell.api === 'mock' ? 'mock' : 'public'), raw = (results[cell.id] = {});
    const items = cell.visit === 'nav' ? navNames.map((t) => [t, app.transitions[t]]) : pageNames.map((p) => [p, app.pages[p]]);
    if (items.some(([n, x]) => !x)) throw new Error(`unknown page or transition in ${items.map(([n]) => n)}`);
    const t0 = Date.now();
    for (let i = 0; i < runs; i++) for (const [name, item] of items) for (const b of i % 2 ? [...builds].reverse() : builds) {
      const base = b[cell.proto], busy = await waitQuiet(quiet);
      const r = cell.visit === 'nav'
        ? await measureNav(br, { base, from: fill(app.pages[item.from].path, cell.api), link: item.link, shown: item.shown, pre: item.pre, profile: cell.profile, app }).catch((e) => ({ err: e.message.split('\n')[0], errors: [] }))
        : await measureLoad(br, { base, path: fill(item.path, cell.api), shown: item.shown, profile: cell.profile, repeat: cell.visit === 'repeat' ? 1 : 0, settle, app, apiRe: app.api, token: token(cell.api) })
          .catch((e) => ({ err: e.message.split('\n')[0], errors: [], dup: [] }));
      r.busy = busy;
      ((raw[name] ??= {})[b.name] ??= []).push(r);
      if (o.v) console.error(`${cell.id} ${i} ${name} ${b.name}: ${r.err ?? (cell.visit === 'nav' ? `shown ${r.shown} lcp ${r.lcp} swap ${r.swap} cls ${r.cls}` : `fcp ${r.fcp} lcp ${r.lcp} shown ${r.shown} text98 ${r.text98} cls ${r.cls} jsFcp ${r.jsFcp} ${r.proto} ${r.dup.join(' ')} ${r.errors.join(' | ')}`)}`);
    }
    console.error(`gate: ${cell.id} done in ${Math.round((Date.now() - t0) / 1000)} s; load average ${loadavg()}`);
  }
  const after = loadavg();
  const { md: body, verdict, code, summaries, fails, unsure, warnings } = analyse(cells, results, names, quiet);
  const head = `## Gate ${stamp()} — ${app.name}, ${o.mode ?? 'quick'}\n\nBuilds: ${builds.map((b) => `${b.name} = ${b.spec}${b.dir && b.dir !== path.resolve(b.spec) ? ` (${b.dir})` : ''}`).join('; ')}. Differences in parentheses are to main. Load average ${before} before, ${after} after.\n`;
  const md = [head, body, '', verdict].join('\n');
  const dir = o.out ?? workDir('results'), base = path.join(dir, `gate-${stamp()}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(base + '.md', md + '\n');
  fs.writeFileSync(base + '.json', JSON.stringify({ app: app.name, mode: o.mode ?? 'quick', runs, settle, max, builds: builds.map(({ name, spec, dir, url }) => ({ name, spec, dir, url })), cells, loadavg: [before, after], quiet, warnings, fails, unsure, verdict, summaries, results }, null, 1));
  console.log(md);
  console.error(`gate: ${base}.md, ${base}.json`);
  process.exitCode = code;
  for (const b of Object.values(browsers)) await b.close();
} finally {
  for (const c of closers) try { c(); } catch {}
  release();
}
process.exit(process.exitCode ?? 0);

// a new user on the public API per signed-in load (it forgets users after a few minutes)
function freshToken() {
  const u = 'gate' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const r = execFileSync('curl', ['-s', '--max-time', '20', '-X', 'POST', 'https://api.realworld.show/api/users', '-H', 'content-type: application/json',
    '-d', JSON.stringify({ user: { username: u, email: u + '@example.com', password: 'gatepass123' } })]).toString();
  const t = /"token":"([^"]+)"/.exec(r);
  if (!t) throw new Error('--signin: registering a user on api.realworld.show failed: ' + r.slice(0, 200));
  return t[1];
}

/** Summaries, tables and the verdict of measured cells ({ cell: { page: { build: [run] } } }). */
function analyse(cells, results, names, quiet) {
  const summaries = {}, parts = [], fails = [], unsure = [], warnings = [];
  for (const cell of cells) {
    const raw = results[cell.id]; if (!raw) continue;
    const sum = (summaries[cell.id] = {});
    for (const [page, byBuild] of Object.entries(raw)) for (const [b, rs] of Object.entries(byBuild)) (sum[page] ??= {})[b] = summarize(rs, cell.visit === 'nav');
    const rep = cellReport(cell, sum, names, max, { hasShown: cell.visit === 'nav' || Object.keys(raw).some((p) => app.pages[p]?.shown) });
    const all = Object.values(raw).flatMap((x) => Object.values(x).flat()), noisy = all.filter((r) => r.busy > quiet).length;
    if (noisy) warnings.push(`${cell.id}: ${noisy} of ${all.length} loads started on a busy machine: results unreliable`);
    parts.push(`${rep.md}\n\nCPU busy before each load (other processes): median ${Math.round(100 * median(all.map((r) => r.busy)))}%${noisy ? `; ${noisy} of ${all.length} loads started with more than ${Math.round(quiet * 100)}% busy after waiting 2 min: NOISY` : ''}`);
    fails.push(...rep.fails); unsure.push(...rep.unsure);
  }
  const rule = `worse than main by more than ${max.fcp}/${max.lcp}/${max.shown} ms (FCP/LCP/shown), nav ${max.nav} ms, CLS +${max.cls}`;
  const verdict = (fails.length ? `GATE: FAIL (${fails.length}) — ${rule}, consistently over the paired runs, or new errors/duplicate requests`
    : unsure.length ? `GATE: UNSURE (${unsure.length}) — medians ${rule}, but not in every paired run: rerun with --runs 9 (or more) to decide`
    : `GATE: PASS — nothing ${rule}; no new errors or duplicate requests`) + (warnings.length ? ' (NOISY: see the warnings)' : '');
  const md = [parts.join('\n\n'), '', ...fails.map((f) => `- FAIL ${f}`), ...unsure.map((f) => `- UNSURE ${f}`), ...warnings.map((w) => `- WARNING ${w}`)].join('\n');
  return { md, verdict, code: fails.length ? 1 : unsure.length ? 3 : 0, summaries, fails, unsure, warnings };
}
