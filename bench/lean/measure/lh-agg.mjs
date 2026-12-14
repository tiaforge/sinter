// Medians of Lighthouse JSON reports: score (and each run's), FCP, LCP, TBT, CLS, Speed Index.
//   node bench/lean/measure/lh-agg.mjs <dir> ...            reports under each dir, grouped by <page> <build>: a
//                                                          report <dir>/<build>/<page>-<run>.json (as lh.mjs writes),
//                                                          or <dir>/<build>-<page>-<run>.json
//   node bench/lean/measure/lh-agg.mjs <label>=<file>,<file>,...   explicit groups
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { median } from './lib.mjs';

function walk(dir, files = []) {
  for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p, files); else if (/-\d+\.json$/.test(f) && !/\.(trace|devtoolslog)\.json$/.test(f) && !/-\d+\.(trace|devtoolslog)/.test(f)) files.push(p); }
  return files;
}
const read = (f) => { try { const r = JSON.parse(readFileSync(f)); return r.categories?.performance?.score != null ? r : null; } catch { return null; } };

/** Groups and prints; `args` as on the command line. */
export function aggregate(args) {
  const groups = new Map();
  for (const a of args) {
    const eq = a.indexOf('=');
    if (eq > 0 && !statSync(a, { throwIfNoEntry: false })) { groups.set(a.slice(0, eq), a.slice(eq + 1).split(',')); continue; }
    for (const f of walk(a).sort()) {
      const rel = relative(a, f), stem = basename(f).replace(/-\d+\.json$/, ''), dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
      const k = dir ? `${stem} ${dir}` : stem.includes('-') ? `${stem.slice(stem.indexOf('-') + 1)} ${stem.slice(0, stem.indexOf('-'))}` : stem;
      (groups.get(k) ?? groups.set(k, []).get(k)).push(f);
    }
  }
  console.log('| page build | runs | score (each) | FCP | LCP | TBT | CLS | SI |\n|---|---:|---|---:|---:|---:|---:|---:|');
  for (const [label, files] of [...groups].sort((x, y) => x[0].localeCompare(y[0]))) {
    const rows = files.map(read).filter(Boolean);
    if (!rows.length) { console.log(`| ${label} | 0 | | | | | | |`); continue; }
    const v = (k) => median(rows.map((r) => r.audits[k].numericValue)), sc = rows.map((r) => Math.round(r.categories.performance.score * 100));
    console.log(`| ${label} | ${rows.length} | ${median(sc)} (${sc.join(',')}) | ${v('first-contentful-paint').toFixed(0)} | ${v('largest-contentful-paint').toFixed(0)} | ${v('total-blocking-time').toFixed(0)} | ${v('cumulative-layout-shift').toFixed(3)} | ${v('speed-index').toFixed(0)} |`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length < 3) { console.error('usage: node lh-agg.mjs <dir>... | <label>=<file>,<file>...'); process.exit(2); }
  aggregate(process.argv.slice(2));
}
