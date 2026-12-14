// @ts-nocheck -- the lean runtime, typed in a later pass
// Dev builds: warnings with readable messages, frozen resource items and the checks that a write marked what it changed
// (warnings 15 and 36), that a helper changes none of its arguments (37) and that a render does not call a helper again
// and again with the same arguments (38). The generator imports this module in a dev build only (`dev` in its parts),
// and wraps the page's functions with it where an error names its place in the markup: none of it ships to production,
// where the runtime's hooks are folded away (`globalThis.__snNo_dev`).
import { MESSAGES, ENVIRONMENT_WARNINGS, REPEATS, LIMIT, FONT_FRAMES, report, deepFreeze, plain, snapshot, changes, covers, step, protocolOf } from '../dev.js';
import { setDev, warn as warnNow, onEnd } from './rt.js';
import { config } from './net.js';
import { config as appConfig } from '../runtime/config.js';

// (the first frame's own log, ff.ts: what it could not draw, a held interaction it dropped at the hand-over)
globalThis.__snFFDebug ??= true;

/** what ran since the last flush (handlers, `then`s): where each was written, for warnings 36 and 37 */
const ran = [];
const said = (e) => e?.message ?? String(e);
const where = (at) => (at ? ` at ${at}` : '');

/**
 * Installs the dev hooks for the page mounting now (its scope `$`): `o.n` the path table's names (warning 36),
 * `o.retry` the retry policies its actions name, `o.cp` its compute placeholders, `o.lf` the locale the build formatted in
 */
export function dev($, o = {}) {
  const seen = new Set();
  const warn = (code, ...args) => {
    // a compute placeholder's result that is not usable: named by its call
    if (code == 39) { const c = o.cp?.find((x) => x[0] == args[0]); args = [c?.[3] ?? c?.[2]]; }
    // what write-through applied is a trace, not a warning: logged at debug level each time, never reported to strict mode
    if (code == 21) { console.debug(`sinter: ${MESSAGES[21].replace(/%/g, () => String(args.shift()))}`); return; }
    let i = 0;
    const text = typeof code == 'string' ? code : MESSAGES[code].replace(/%/g, () => String(args[i++]).replace(/\x1f/g, ','));
    const msg = `sinter: ${text}`;
    if (seen.has(msg)) return;
    seen.add(msg);
    (code == 16 ? console.error : console.warn)(msg, ...args.slice(i));
    const n = typeof code == 'number' ? code : null;
    report({ code: n, message: msg, error: n == 16, environment: n != null && ENVIRONMENT_WARNINGS.has(n) });
  };
  ran.length = 0;
  const states = [];
  let quiet = false;
  const before = [], after = [];
  const D = {
    warn,
    /** a state object made (`st`): the checks look at it */
    state: (sid, obj) => states.push([sid, obj]),
    /** a resource's data as the store keeps it: frozen (a write into an item must go through sinter) */
    prep: deepFreeze,
    /** a resource's loaded data: a list's keys checked (a missing field, warning 14; a duplicate, 13), and frozen */
    data: (name, key, v) => {
      if (key && Array.isArray(v)) {
        const ks = new Set();
        for (const x of v) {
          if (!x || typeof x != 'object') continue;
          for (const f of key) if (x[f] === undefined) warn(14, name, f);
          const k = key.map((f) => x[f]).join('\x1f');
          if (ks.has(k)) warn(13, name, k);
          ks.add(k);
        }
      }
      return deepFreeze(v);
    },
    /** a flush starts, with the marks it spreads (`[w, slot values]`) */
    before: (dirty) => { const ds = o.wm ? dirty.map(([w, v]) => [o.wm[w], v]) : dirty; for (const f of before) f(ds); },
    /** a render ended (the mount, a flush) */
    after: () => { for (const f of after) f(); },
    dupes: (keys) => {
      if (new Set(keys).size == keys.length) return;
      const k = keys.find((k, i) => keys.indexOf(k) != i);
      warn(11, typeof k == 'string' ? k.slice(1) : 'the same object twice');
    },
    streamOpened: (url) => { if (/^http\/1\./i.test(protocolOf(url, document.baseURI) ?? '')) warn(18, url); },
  };
  for (const r of o.retry ?? []) if (!config.retry?.has?.(r)) warn(23, r);
  // text formatted at build in `<html lang>` while the app's own locale source says another (it was out of the build's sight)
  const now = o.lf && appConfig.locale?.get();
  if (o.lf && now && now != o.lf) warn(35, o.lf, now);
  // the Speculation Rules are inline: a CSP from a response header (the build cannot see it) blocks them while the page
  // is parsed, before this runs; a buffered observer still gets that report
  const RO = globalThis.ReportingObserver;
  if (RO && document.querySelector('script[type="speculationrules"]')) {
    const ro = new RO((reports) => {
      const r = reports.find((x) => x.body.blockedURL == 'inline' && /^script-src/.test(x.body.effectiveDirective ?? ''));
      if (r) { warn(22, r.body.effectiveDirective); ro.disconnect(); }
    }, { types: ['csp-violation'], buffered: true });
    ro.observe();
    onEnd(() => ro.disconnect());
  }
  // preloaded fonts: a face is loaded only once something is laid out with it, so a face of a preload that is still
  // `unloaded` after the first frames was not used by them
  const fontLinks = [...document.querySelectorAll('link[rel="preload"][as="font"][data-sn-font]')], raf = globalThis.requestAnimationFrame;
  if (fontLinks.length && document.fonts && raf) {
    let n = 0, stopped = false;
    const check = () => {
      if (stopped) return;
      if (++n < FONT_FRAMES) return void raf(check);
      const faces = [...document.fonts];
      for (const l of fontLinks) {
        const [family, weight, style] = l.dataset.snFont.split(';');
        const mine = faces.filter((f) => f.family.replace(/^(['"])(.*)\1$/, '$2').toLowerCase() == family.toLowerCase() && String(f.weight) == weight && f.style == style);
        if (mine.length && mine.every((f) => f.status == 'unloaded')) warn(25, `${family} ${weight}${style == 'italic' ? ' italic' : ''}`, FONT_FRAMES);
      }
    };
    raf(check);
    onEnd(() => { stopped = true; });
  }

  // a helper called in a handler changes none of its arguments (warning 37): the dev page module calls it through
  // `$.$hc(f, name, texts)(...args)`, which looks at its object arguments before and after the call. What it reported,
  // warnings 15 and 36 do not report again at the next flush
  $.$hc = (f, name, texts) => (...args) => {
    const budget = { n: LIMIT };
    const was = args.map((a) => (plain(a) ? snapshot(a, budget) : null));
    const r = f(...args);
    const changed = [];
    was.forEach((s, i) => {
      if (!s) return;
      const out = [];
      changes(s, args[i], [], out);
      for (const p of out) changed.push('`' + (texts[i] ?? `argument ${i + 1}`) + p.map(step).join('') + '`');
    });
    if (changed.length) {
      quiet = true;
      warn(37, name, changed.slice(0, 4).join(', ') + (changed.length > 4 ? `, and ${changed.length - 4} more` : ''), ran.length ? ` What ran: ${ran.join(', ')}` : '');
    }
    return r;
  };

  // a helper called again and again with the same arguments while the page renders (warning 38): the dev page module
  // calls an app helper in a value through `$.$hv(f, name, where)(...args)` (src/dev.ts has the rules)
  {
    const seenH = new Map(), told = new Set();
    let open = true, ended = REPEATS.now();
    $.$hv = (f, name, at) => (...args) => {
      if (!open || told.has(name)) return f(...args);
      let h = seenH.get(name);
      if (!h) seenH.set(name, (h = { where: at, lists: [], rep: null, deep: -1, calls: 0, same: 0, ms: 0 }));
      const t = REPEATS.now(), r = f(...args), dt = REPEATS.now() - t;
      h.calls++;
      const was = h.lists.find((l) => l.length == args.length && l.every((x, i) => Object.is(x, args[i])));
      if (was) { h.same++; h.ms += dt; h.rep = was; }
      else { if (h.lists.length == 8) h.lists.shift(); h.lists.push(args); }
      return r;
    };
    before.push(() => { if (REPEATS.now() - ended > REPEATS.gap) seenH.clear(); open = true; });
    after.push(() => {
      const flat = (v) => v === null || !/^(object|function|symbol)$/.test(typeof v);
      for (const [name, h] of seenH) {
        if (h.rep && h.deep < 0) h.deep = h.rep.findIndex((v) => !flat(v) && !((Array.isArray(v) || Object.getPrototypeOf(v) == Object.prototype) && Object.values(v).every(flat)));
        h.lists = [];
        h.rep = null;
        if (h.same < REPEATS.calls || h.ms < REPEATS.ms || h.ms < h.same * REPEATS.each) continue;
        told.add(name);
        seenH.delete(name);
        const own = name.split('.').pop();
        warn(38, name, h.calls, h.same, h.ms.toFixed(1), h.where ? ` It is read through ${h.where}.` : '', own, own, own, h.deep < 0 ? '' : ` Here argument ${h.deep + 1} is one.`);
      }
      open = false;
      ended = REPEATS.now();
    });
  }

  // each concrete path a write changed is reached by a path it marked (warning 36): the state is looked at whenever a
  // flush starts, and what changed since the last look is checked against what was marked since
  const ps = o.ps, names = o.n;
  /** the top node of a state's paths: what its marks start from */
  const topOf = (sid) => ps && ps.p[ps.x[`$s${sid}.**`]];
  const inState = (d, sid) => { let n = d[0]; while (n >= 0 && ps.p[n] >= 0) n = ps.p[n]; return n >= 0 && n == topOf(sid); };
  if (ps && names) {
    const segs = ([w, v]) => {
      const out = [];
      for (let n = w; n >= 0; n = ps.p[n]) out.unshift(names[n]);
      let slot = 0;
      return out.map((s) => (s[0] == '{' && s.endsWith('}') ? v[slot++] ?? s : s));
    };
    let snaps = null;
    const look = () => { const budget = { n: LIMIT }; snaps = new Map(states.map(([sid, obj]) => [sid, snapshot(obj, budget)])); };
    before.push((dirty) => {
      if (snaps) for (const [sid, obj] of states) {
        const s = snaps.get(sid);
        if (!s) continue;
        const out = [];
        changes(s, obj, [`$s${sid}`], out);
        if (!out.length) continue;
        // a scope none of the marks is in: warning 15 says it
        if (!dirty.some((d) => inState(d, sid))) continue;
        const marked = dirty.filter((d) => d[0] >= 0).map(segs);
        if (!quiet) for (const p of out) if (!marked.some((w) => covers(w, p))) {
          const mine = marked.filter((w) => w[0] == `$s${sid}`).map((w) => w.join('.'));
          warn(36, p.join('.').replace(/^\$s\d+\./, ''), mine.length ? mine.slice(0, 6).map((x) => `\`${x.replace(/^\$s\d+\./, '')}\``).join(', ') + (mine.length > 6 ? `, and ${mine.length - 6} more` : '') : 'nothing of it', ran.length ? ` What ran: ${ran.join(', ')}` : ' No handler ran.');
        }
      }
      ran.length = 0;
      look();
    });
    after.push(() => { if (!snaps) look(); });
  }
  // a state that changed with no mark in its scope (warning 15)
  if (ps) {
    const json = (x) => { try { return JSON.stringify(x); } catch { return ''; } };
    let last = [];
    before.push((dirty) => states.forEach(([sid, obj], i) => {
      if (!quiet && last[i] != null && json(obj) != last[i] && !dirty.some((d) => inState(d, sid))) warn(15, Object.keys(obj).join('`, `'));
    }));
    after.push(() => { last = states.map(([, obj]) => json(obj)); quiet = false; });
  }
  setDev(D);
  return D;
}

/** a binder in a dev build: an expression of its binding that throws names the binding (`k`) and where it was written (`at`, by function argument) */
export const dv = (b, k, at) => (el, S, ...a) => {
  let i = 0;
  return b(el, S, ...a.map((x) => {
    if (typeof x != 'function') return x;
    const n = i++, w = where(at[n]);
    // a handler: each failed run reported (to the console's errors)
    if (k == 'on') return handler(x, at[n]);
    // a model's write
    if (k == 'model' && n == 1) return (...y) => { try { return x(...y); } catch (e) { warnNow(9, el.localName, w, said(e), e); } };
    return (...y) => { try { return x(...y); } catch (e) { warnNow(6, k, el.localName, w, said(e), e); } };
  }));
};

/**
 * a value binding's expression in a generated row (generate.ts `genRow`), in a dev build: as `dv` wraps it for the
 * binder of a row that is not generated (warning 6, with the binding's kind `k`, its element's name `tag`, its place)
 */
export const dw = (f, k, tag, at) => (...y) => { try { return f(...y); } catch (e) { warnNow(6, k, tag, where(at), said(e), e); } };

/** a handler (`then`, `catch`, an event's `on`) in a dev build: one that throws names where it was written, each time */
export function handler(f, at) {
  return (...y) => {
    if (at && ran.length < 8 && !ran.includes(at)) ran.push(at);
    try { return f(...y); } catch (e) {
      const text = `sinter: handler${where(at)} threw: ${said(e)}`;
      console.error(text, e);
      report({ code: 24, message: text, error: true, environment: false });
    }
  };
}
export const dh = handler;
