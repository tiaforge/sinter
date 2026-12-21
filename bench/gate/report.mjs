// Medians per cell, page and build; the Markdown tables; the pass/fail verdict against `main`.
import { median } from './util.mjs';

export const DEFAULT_MAX = { fcp: 16, lcp: 16, shown: 16, nav: 16, cls: 0.01 };

/** `fcp=16,lcp=20,cls=0.02` over the defaults. */
export function parseMax(s) {
  const m = { ...DEFAULT_MAX };
  for (const kv of (s ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in m) || Number.isNaN(+v)) throw new Error(`--max ${kv}: known: ${Object.keys(m).join(', ')}`);
    m[k] = +v;
  }
  return m;
}

const kb = (b) => b == null ? '–' : (b / 1024).toFixed(1);
const ms = (x) => x == null ? '–' : String(Math.round(x));
const signed = (d, f = (x) => String(Math.round(x))) => d == null ? '' : ` (${d > 0 ? '+' : d < 0 ? '−' : '±'}${f(Math.abs(d))})`;
const missing = (runs, k) => runs.filter((r) => r[k] == null).length;
const uniq = (a) => [...new Set(a)];

/** Summary of one page/build's runs. */
export function summarize(runs, nav) {
  const ok = runs.filter((r) => !r.err), worst = ok.reduce((w, r) => (r.cls > (w?.cls ?? -1) ? r : w), null);
  const s = { vals: Object.fromEntries(['fcp', 'lcp', 'shown'].map((k) => [k, runs.map((r) => r[k] ?? null)])), n: runs.length, failed: runs.length - ok.length, cls: worst?.cls ?? null, clsSources: worst?.shifts ?? [], errors: uniq(runs.flatMap((r) => r.errors ?? []).concat(runs.filter((r) => r.err).map((r) => r.err))) };
  if (nav) return { ...s, shown: median(ok.map((r) => r.shown)), lcp: median(ok.map((r) => r.lcp)), navStart: median(ok.map((r) => r.navStart)), swaps: ok.filter((r) => r.swap).length, noShown: missing(ok, 'shown'), api: median(ok.map((r) => r.api)), streams: median(ok.map((r) => r.streams)), dup: uniq(ok.flatMap((r) => r.dup ?? [])) };
  return {
    ...s, fcp: median(ok.map((r) => r.fcp)), lcp: median(ok.map((r) => r.lcp)), shown: median(ok.map((r) => r.shown)), text98: median(ok.map((r) => r.text98)),
    jsFcp: median(ok.map((r) => r.jsFcp)), js: median(ok.map((r) => r.js)), noShown: missing(ok, 'shown'), dup: uniq(ok.flatMap((r) => r.dup)),
    lcpEl: mode(ok.map((r) => r.lcpEl)), proto: uniq(ok.map((r) => r.proto)).join(' '),
  };
}
const mode = (a) => { const c = new Map(); for (const x of a) c.set(x, (c.get(x) ?? 0) + 1); return [...c].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null; };

/** Markdown for one cell ({ page: { build: summary } }), with the differences to main, and its verdict lines. */
export function cellReport(cell, data, builds, max, { hasShown = true } = {}) {
  const nav = cell.visit === 'nav', out = [], fails = [], unsure = [], notes = [];
  out.push(`### ${cell.id}: ${cell.title}`, '');
  if (nav) out.push('| transition | build | click → shown | click → LCP | click → next document | swaps | CLS worst | API requests | streams opened | dup API requests | failed | page errors |', '|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---|');
  else out.push('| page | build | FCP | LCP | shown | 98% text | CLS worst | JS before FCP, KB | JS, KB | dup API requests | page errors |', '|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|');
  for (const [page, byBuild] of Object.entries(data)) {
    const m = byBuild.main;
    for (const b of builds) {
      const s = byBuild[b]; if (!s) continue;
      const d = (k) => b === 'main' || !m || s[k] == null || m[k] == null ? '' : signed(s[k] - m[k]);
      const err = s.errors.length ? s.errors.slice(0, 2).join(' / ').slice(0, 90).replace(/\|/g, '/') : '–';
      const shownCell = hasShown ? ms(s.shown) + d('shown') + (s.noShown ? ` (${s.noShown} none)` : '') : 'n/a';
      if (nav) out.push(`| ${page} | ${b} | ${shownCell} | ${ms(s.lcp)}${d('lcp')} | ${ms(s.navStart)} | ${s.swaps}/${s.n - s.failed} | ${s.cls?.toFixed(3) ?? '–'} | ${s.api ?? '–'} | ${s.streams ?? '–'} | ${s.dup?.join(', ') || '–'} | ${s.failed} | ${err} |`);
      else out.push(`| ${page} | ${b} | ${ms(s.fcp)}${d('fcp')} | ${ms(s.lcp)}${d('lcp')} | ${shownCell} | ${ms(s.text98)}${d('text98')} | ${s.cls?.toFixed(3) ?? '–'} | ${kb(s.jsFcp)}${b === 'main' || !m ? '' : signed(s.jsFcp - m.jsFcp, kb)} | ${kb(s.js)} | ${s.dup.join(', ') || '–'} | ${err} |`);
      if (s.cls > 0) notes.push(`CLS ${page} ${b}: worst run ${s.cls} from ${s.clsSources.map(([t, v, src]) => `${v} at ${t} ms (${src})`).join('; ').slice(0, 300)}`);
      if (b === 'main' || !m) continue;
      const where = `${cell.id} ${page} ${b}`;
      const keys = nav ? [['shown', max.nav]] : [['fcp', max.fcp], ['lcp', max.lcp], ['shown', max.shown]];
      for (const [k, lim] of keys) {
        if (k === 'shown' && !hasShown) continue;
        if (s[k] != null && m[k] != null && s[k] - m[k] > lim) {
          // worse by more than the threshold: a FAIL when the runs agree (the sign test's interval for the paired
          // differences, run i of the build against run i of main, lies above 0), else UNSURE (noise; rerun)
          const d = s.vals[k].map((x, i) => x == null || m.vals[k][i] == null ? null : x - m.vals[k][i]).filter((x) => x != null), ci = signCI(d);
          const msg = `${where}: ${k} ${Math.round(s[k])} vs main ${Math.round(m[k])} (+${Math.round(s[k] - m[k])} ms > ${lim}; later in ${d.filter((x) => x > 0).length} of ${d.length} paired runs, paired differences ${Math.round(ci?.coverage * 100)}% CI [${ci?.lo}, ${ci?.hi}])`;
          (ci && ci.lo > 0 ? fails : unsure).push(msg);
        }
        if (s[k] == null && m[k] != null) fails.push(`${where}: no ${k}`);
      }
      if (s.noShown > (m.noShown ?? 0) && hasShown) fails.push(`${where}: content not shown in ${s.noShown} of ${s.n} runs`);
      if (s.cls != null && s.cls > (m.cls ?? 0) + max.cls) fails.push(`${where}: CLS ${s.cls} vs main ${m.cls} (> +${max.cls})`);
      if (s.failed > m.failed) fails.push(`${where}: ${s.failed} failed runs`);
      const newErr = s.errors.filter((e) => !m.errors.includes(e));
      if (newErr.length) fails.push(`${where}: page errors: ${newErr.slice(0, 2).join(' / ').slice(0, 160)}`);
      const newDup = (s.dup ?? []).filter((x) => !m.dup.includes(x));
      if (newDup.length) fails.push(`${where}: duplicate API requests: ${newDup.join(', ')}`);
    }
  }
  if (notes.length) out.push('', ...notes.map((n) => `- ${n}`));
  return { md: out.join('\n'), fails, unsure };
}

/**
 * The sign test's distribution-free interval for the median of `d`: order statistics [d(k), d(n-k+1)], k the largest
 * with P(Bin(n, 1/2) <= k-1) <= (1-conf)/2; below n = 6 (at 95%) it is [min, max] with coverage 1 - 2^(1-n).
 */
export function signCI(d, conf = 0.95) {
  const s = [...d].sort((x, y) => x - y), n = s.length;
  if (!n) return null;
  let cdf = 0, k = 0, tail = 0, c = 1;
  for (let j = 0; j < n; j++) {
    if (j > 0) c = (c * (n - j + 1)) / j;
    cdf += c / 2 ** n;
    if (cdf > (1 - conf) / 2) break;
    k = j + 1; tail = cdf;
  }
  if (k === 0) { k = 1; tail = 1 / 2 ** n; }
  return { lo: s[k - 1], hi: s[n - k], coverage: 1 - 2 * tail };
}
