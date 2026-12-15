// One load, looked at closely. Throttled as load.mjs unless --fast; --caley signs in first; --repeat N warms the HTTP
// cache with N visits first (a repeat visit).
//   node bench/lean/measure/probe.mjs timeline <url>
//       resources (start, end, encoded and transferred bytes), each frame where the text length changes (with the
//       text's start), long tasks, FCP, DOMContentLoaded and load
//   node bench/lean/measure/probe.mjs profile <url> [--from MS] [--to MS] [--top N]
//       V8 CPU profile (200 µs sampling): self time by function (url:line:column) within [from, to] ms of the first
//       sample in a script of the page's origin (default 0 to 10000); top 30
//   node bench/lean/measure/probe.mjs initiators <url> <substring>
//       for each request whose URL contains the substring: the JS stack that made it (unthrottled unless --throttle)
//   node bench/lean/measure/probe.mjs trace <url> <out.json>
//       a Chrome trace of the load (timeline, V8, loading, network categories), for DevTools or trace-sum
//   node bench/lean/measure/probe.mjs trace-sum <trace.json> ...
//       per trace, main-thread self time by event (script names with their hashes removed) from the document's
//       parse to FCP; prints the medians over the traces, then each trace's value
import { readFileSync } from 'node:fs';
import { parseArgs, flag, num, profileFrom, applyProfile, launch, caleySignIn, MOBILE, median } from './lib.mjs';

const { opts, left } = parseArgs(process.argv.slice(2), ['fast', 'caley', 'throttle', 'help']);
const [cmd, ...rest] = left;
const usage = () => { console.error('usage: node probe.mjs timeline|profile|initiators|trace|trace-sum ... (see the file\'s header)'); process.exit(2); };
if (opts.help || !cmd) usage();
if (cmd === 'trace-sum') { traceSum(rest); process.exit(0); }

const url = rest[0]; if (!url) usage();
const origin = new URL(url).origin, repeat = num(opts, 'repeat', 0, 'REPEAT');
const profile = cmd === 'initiators' && !flag(opts, 'throttle') ? profileFrom({ fast: true }) : profileFrom(opts);
const b = await launch();
const ctx = await b.newContext({ viewport: MOBILE, ignoreHTTPSErrors: true });
if (flag(opts, 'caley', 'CALEY')) await caleySignIn(ctx, origin);
const p = await ctx.newPage(), cdp = await applyProfile(ctx, p, profile);
const warm = async () => { for (let i = 0; i < repeat; i++) { await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(2500); await p.goto('about:blank'); } };

if (cmd === 'timeline') {
  await ctx.addInitScript(() => {
    window.__f = []; let last = -1;
    const tick = () => { const n = document.body ? document.body.innerText.length : 0; if (n != last) { window.__f.push([Math.round(performance.now()), n, document.body?.innerText.slice(0, 60).replace(/\s+/g, ' ')]); last = n; } if (performance.now() < 10000) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__f.push([Math.round(e.startTime), 'long task ' + Math.round(e.duration) + ' ms']); }).observe({ type: 'longtask', buffered: true });
  });
  await warm();
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(2500);
  const o = await p.evaluate(() => ({ f: window.__f, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, nav: performance.getEntriesByType('navigation')[0].toJSON(), r: performance.getEntriesByType('resource').map((e) => [Math.round(e.startTime), Math.round(e.responseEnd), e.encodedBodySize, e.transferSize, e.name.replace(location.origin, '')]) }));
  console.log(`${profile.name}; FCP ${Math.round(o.fcp)} html end ${Math.round(o.nav.responseEnd)} DCL ${Math.round(o.nav.domContentLoadedEventEnd)} load ${Math.round(o.nav.loadEventEnd)}`);
  console.log('resources: start end encoded-bytes transferred-bytes url');
  for (const r of o.r) console.log('R', r.join(' '));
  console.log('frames where the text changes: time | length | text');
  for (const f of o.f.sort((a, c) => a[0] - c[0])) console.log('F', f.join(' | '));
} else if (cmd === 'profile') {
  const from = num(opts, 'from', 0), to = num(opts, 'to', 10000), top = num(opts, 'top', 30);
  await warm();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  const { profile: prof } = await cdp.send('Profiler.stop');
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const times = []; let t = prof.startTime; for (let i = 0; i < prof.samples.length; i++) { t += prof.timeDeltas[i]; times.push(t); }
  // profile times are monotonic µs with no tie to navigation start: count from the first sample in a page script
  const firstIdx = prof.samples.findIndex((s) => (byId.get(s).callFrame.url || '').startsWith(origin));
  if (firstIdx < 0) { console.log('no sample in a script of', origin); process.exit(1); }
  const self = new Map();
  for (let i = 0; i < prof.samples.length; i++) {
    const rel = (times[i] - times[firstIdx]) / 1000; if (rel < from || rel > to) continue;
    const cf = byId.get(prof.samples[i]).callFrame;
    const k = (cf.functionName || '(anonymous)') + ' ' + (cf.url.split('/').pop() || cf.url) + ':' + cf.lineNumber + ':' + cf.columnNumber;
    self.set(k, (self.get(k) ?? 0) + (prof.timeDeltas[i + 1] ?? 0) / 1000);
  }
  const tot = [...self.values()].reduce((a, c) => a + c, 0);
  console.log(`${profile.name}; [${from}, ${to}] ms from the first page-script sample; sampled ms in the window: ${Math.round(tot)}`);
  for (const [k, v] of [...self].sort((a, c) => c[1] - a[1]).slice(0, top)) console.log(v.toFixed(1).padStart(7), k);
} else if (cmd === 'initiators') {
  const pat = rest[1]; if (!pat) usage();
  await warm();
  cdp.on('Network.requestWillBeSent', (e) => {
    if (!e.request.url.includes(pat)) return;
    const fr = [];
    for (let s = e.initiator.stack; s; s = s.parent) for (const f of s.callFrames) fr.push((f.functionName || '?') + '@' + f.url.split('/').pop() + ':' + f.lineNumber + ':' + f.columnNumber + (s.description ? ' [' + s.description + ']' : ''));
    console.log('REQ', e.request.url.replace(origin, ''), e.initiator.type, e.request.headers.Accept ?? '', fr.length ? '\n  ' + fr.slice(0, 14).join('\n  ') : '');
  });
  await cdp.send('Network.enable');
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(2000);
} else if (cmd === 'trace') {
  const out = rest[1]; if (!out) usage();
  await warm();
  await b.startTracing(p, { path: out, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'v8.execute', 'disabled-by-default-v8.compile', 'blink', 'loading', 'blink.user_timing', 'netlog', 'disabled-by-default-devtools.timeline.frame', 'toplevel'] });
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(1200);
  await b.stopTracing();
  console.log(`${profile.name}${repeat ? `, repeat visit` : ''}: ${out}`);
} else usage();
await b.close();
process.exit(0);

function traceSum(files) {
  if (!files.length) usage();
  const per = [];
  for (const f of files) {
    const ev = JSON.parse(readFileSync(f)).traceEvents;
    const nav = ev.findLast((e) => e.name == 'navigationStart' && /^http/.test(e.args?.data?.documentLoaderURL ?? ''));
    const pid = nav.pid, t0 = nav.ts;
    const fcp = ev.find((e) => e.name == 'firstContentfulPaint' && e.pid == pid && e.ts > t0).ts;
    const main = ev.find((e) => e.name == 'thread_name' && e.pid == pid && e.args.name == 'CrRendererMain').tid;
    // the document's first parse (the first ParseHTML 50 ms or more after navigation start: before it, about:blank's)
    const docResp = ev.find((e) => e.pid == pid && e.name == 'ParseHTML' && e.tid == main && e.ts - t0 > 50000).ts;
    const xs = ev.filter((e) => e.pid == pid && e.tid == main && e.ph == 'X' && e.dur != null && e.ts + e.dur > docResp && e.ts < fcp && e.name != 'ThreadControllerImpl::RunTask').sort((a, c) => a.ts - c.ts || c.dur - a.dur);
    const self = {}, stack = [];
    const nm = (e) => { const d = e.args?.data ?? e.args ?? {}; const u = (d.url ?? d.fileName ?? '').split('/').pop().replace(/-[A-Za-z0-9_-]{8}\.js$/, ''); return /^(EvaluateScript|v8\.compile|v8\.produceCache|v8\.run|FunctionCall|v8\.evaluateModule|v8\.produceModuleCache)$/.test(e.name) ? e.name + ' ' + u : e.name; };
    const clip = (a, c) => Math.max(0, Math.min(c, fcp) - Math.max(a, docResp));
    const add = (k, v) => { self[k] = (self[k] ?? 0) + v; };
    for (const e of xs) {
      while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
      const par = stack.at(-1), c = clip(e.ts, e.ts + e.dur);
      add(nm(e), c); if (par) add(nm(par), -c);
      stack.push(e);
    }
    let busy = 0, last = -1;
    for (const e of xs.filter((e) => e.name == 'RunTask')) { if (e.ts < last) continue; busy += clip(e.ts, e.ts + e.dur); last = e.ts + e.dur; }
    self['= busy (RunTask)'] = busy; self['= document parse starts'] = docResp - t0; self['= FCP'] = fcp - t0; self['= window (parse to FCP)'] = fcp - docResp;
    per.push(self);
  }
  const keys = [...new Set(per.flatMap(Object.keys))];
  const rows = keys.map((k) => [k, median(per.map((p) => p[k] ?? 0)) / 1000, per.map((p) => ((p[k] ?? 0) / 1000).toFixed(0)).join(',')]).filter((r) => Math.abs(r[1]) >= 1 || r[0][0] == '=');
  console.log('median ms  event  (each trace)');
  for (const r of rows.sort((a, c) => c[1] - a[1])) console.log(r[1].toFixed(1).padStart(7), r[0].padEnd(40), r[2]);
}
