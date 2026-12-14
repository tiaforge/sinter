// First-click timing: clicks a target as soon as it is visible and enabled ("early") or 2 s after `load` ("late"),
// and times the click's effect (a selector becoming visible) and the DOM settling (the last mutation within 2 s of
// the click). The early click looks its target up again when it fires, as a click at that place would: the node first
// seen may have been replaced by then. Also counts the clicks that reached a handler on the target, and navigations.
//   node bench/lean/measure/click.mjs [options] [name=]<base> ... -- '<label>|<path>|<click selector>|<effect selector>[|<fill json>]' ...
//   fill json: [[selector, value], ...] typed into inputs (with an input event) just before the click
//   e.g. node bench/lean/measure/click.mjs --caley lean=http://localhost:3301 -- 'compose|/en/mail/|button.compose|dialog[open]'
// Options: --runs N (default 5), --modes early,late (default both), --fast, --cpu/--rtt/--down/--up, --h2, --caley,
//   --errors (print page errors). Desktop viewport (1280x800). Throttled by default, as load.mjs.
import { parseArgs, flag, num, parseBuild, profileFrom, applyProfile, launch, caleySignIn, median, h2Base } from './lib.mjs';

const { opts, left, right } = parseArgs(process.argv.slice(2), ['fast', 'h2', 'caley', 'errors', 'help']);
if (opts.help || !left.length || !right?.length) { console.error("usage: node click.mjs [--runs N] [--modes early,late] [--fast] [--caley] [name=]<base> ... -- '<label>|<path>|<click sel>|<effect sel>[|<fill json>]' ..."); process.exit(2); }
const runs = num(opts, 'runs', 5), modes = (opts.modes ?? 'early,late').split(','), profile = profileFrom(opts);
const caley = flag(opts, 'caley', 'CALEY'), showErrors = flag(opts, 'errors', 'ERRS');
const builds = left.map(parseBuild), cases = right.map((s) => s.split('|'));
if (flag(opts, 'h2')) for (const b of builds) if (b[1].startsWith('http:')) { const u = new URL(b[1]); b[1] = (await h2Base(u.origin)) + u.pathname.replace(/\/$/, ''); }

function clicker({ sel, eff, fill, mode }) {
  if (sessionStorage.getItem('__clicked')) return;
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility != 'hidden';
  const r = (window.__r = { n: 0 });
  addEventListener('click', (e) => { if (e.target.closest?.(sel)) r.n++; });
  const watch = () => {
    new MutationObserver(() => { const t = performance.now(); if (t - r.click < 2000) r.last = t; })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const t = () => { if (vis(document.querySelector(eff))) r.eff = performance.now(); else if (performance.now() - r.click < 8000) requestAnimationFrame(t); };
    t();
  };
  const fire = (el) => {
    sessionStorage.setItem('__clicked', '1');
    for (const [s, v] of fill) { const x = document.querySelector(s); x.value = v; x.dispatchEvent(new Event('input', { bubbles: true })); }
    r.click = performance.now(); r.last = r.click; watch(); el.click();
  };
  const go = () => {
    const el = document.querySelector(sel);
    // visible and enabled: a disabled button is not clickable yet
    if (!vis(el) || el.disabled) return requestAnimationFrame(go);
    r.vis = performance.now();
    if (mode == 'early') setTimeout(() => fire(document.querySelector(sel)), 0);
    else { const late = () => setTimeout(() => fire(document.querySelector(sel)), 2000); document.readyState == 'complete' ? late() : addEventListener('load', late); }
  };
  requestAnimationFrame(go);
}

const b = await launch(), res = {};
for (let r = 0; r < runs; r++) for (const [name, base] of builds) for (const [label, path, sel, eff, fill] of cases) for (const mode of modes) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
  if (caley) await caleySignIn(ctx, base);
  await ctx.addInitScript(clicker, { sel, eff, fill: fill ? JSON.parse(fill) : [], mode });
  const p = await ctx.newPage();
  let navs = 0; const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() == 'error' && errs.push(m.text()));
  p.on('domcontentloaded', () => navs++);
  await applyProfile(ctx, p, profile);
  await p.goto(base + path, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__r?.click && (window.__r.eff || performance.now() - window.__r.click > 8000) && performance.now() - window.__r.click > 2200, null, { timeout: 30000, polling: 100 }).catch(() => {});
  const o = await p.evaluate(() => window.__r ?? {}).catch(() => ({}));
  (res[`${label} ${mode} ${name}`] ??= []).push({ vis: o.vis, eff: o.eff ? o.eff - o.click : null, settle: o.last ? o.last - o.click : null, nav: navs > 1, errs, n: o.n });
  if (showErrors && errs.length) console.error(label, mode, name, errs.slice(0, 3));
  await ctx.close();
}
await b.close();
const md = (a) => { const m = median(a); return m == null ? '–' : Math.round(m); };
console.log(`${profile.name}\n\n| case | visible at | click → effect | click → settled | failed (no effect / navigated) | clicks handled (median, max) |\n|---|---:|---:|---:|---:|---:|`);
for (const [k, v] of Object.entries(res)) console.log(`| ${k} | ${md(v.map((x) => x.vis))} | ${md(v.map((x) => x.eff))} | ${md(v.map((x) => x.settle))} | ${v.filter((x) => x.eff == null).length} / ${v.filter((x) => x.nav).length} of ${v.length} | ${md(v.map((x) => x.n))}, ${Math.max(...v.map((x) => x.n ?? 0))} |`);
process.exit(0);
