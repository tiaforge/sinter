// The dev module (docs/proposals/next-backend.md §1.1 `dev.ts`; main's src/dev.ts): warnings with readable messages,
// frozen resource items, and the checks that what changed was marked. Dev builds only: the generator imports it when
// the page was compiled with `dev` (gen/dev.ts), so a production page has none of it. See CONTRACT.md "Dev module".
//
// What the generator gives it, per page (gen/dev.ts):
// - `dev(pg)` at the start of the mount (each pass), `end(pg)` at its end: the page's hooks (`Page.dv`, which core.ts,
//   list.ts, fns.ts and url-write.ts call behind their `DEV` guard), the warnings at mount (22, 25), and the write
//   checks' first look at the state once the wire pass is over;
// - each function a binding, model, handler, `then` or resource URL runs, at each place it is written, through `x(f, c,
//   …)`: a throw is reported with its place in the markup (6, 9, 24, 17), then thrown on, as the runtime handles it;
// - a dev build's helper calls in values through `hv(…)` (repeated calls, 38), in handlers through `hc(…)` (a helper
//   that changed an argument, 37); `S` for `<sn-component use>`'s warning of a value outside its candidates;
// - `state()` for scope.ts's (the states the write checks look at); `res` as each resource's first extension (frozen
//   items, duplicate keys and missing key fields, 13 and 14; the page-load cache's limit, 19).
import { C, type DevHooks, type Dirty, type Page } from './core.js';
import { state as scopeState } from './scope.js';
import { at as atPath, type Res, type ResExt } from './res.js';
import { inState } from '../../shared/reach.js';
import { changes, covers, deepFreeze, ENVIRONMENT_WARNINGS, FONT_FRAMES, LIMIT, MESSAGES, plain, protocolOf, report, REPEATS, snapshot, step, type Snap } from '../../shared/dev.js';
import { href } from './env.js';
import { cfg } from './api.js';

/** A page's dev state: its hooks and what the checks keep. */
interface Dv extends DevHooks {
  p: Page;
  /** the messages said (each once, as main's) */
  seen: Set<string>;
  /** the places of what ran since the last flush (handlers, `then`s), for warnings 36 and 37 */
  ran: string[];
  /** a warning 37 was given: warnings 15 and 36 say nothing at the next flush */
  quiet: boolean;
  /** the live states, by element: `[sid, state]` */
  st: Map<Node, [number, object]>;
  /** the write check's look at each state (null: none yet), and warning 15's (JSON) */
  snaps: Map<object, Snap> | null;
  last: Map<object, string>;
  /** warning 38: counting (the mount's wire pass, a flush), the helpers' counts, those told, when the last render ended */
  open: boolean;
  hs: Map<string, Seen>;
  told: Set<string>;
  ended: number;
  /** `<sn-component use>`'s values warned about */
  snw: Set<string>;
  /** the mount is over (`end` in the wire pass) */
  up?: 1;
}
type Seen = { where: string; lists: unknown[][]; rep: unknown[] | null; deep: number; calls: number; same: number; ms: number };

/** The dev state of each page, by its page scope (a function's scope leads to it through its prototypes). */
const byScope = new WeakMap<object, Dv>();
/** The page whose function `x` runs (a handler runs outside any page's context: `hc` finds its page here). */
let cur: Dv | null = null;
/** The errors a wrapper reported (render()'s `err` does not report them again). */
export const told = new WeakSet<object>();

/** The dev state of the page scope `s` is in (null: a page without the dev module). */
function dvOf(s: unknown): Dv | null {
  for (let o = s as object | null; o && typeof o == 'object'; o = Object.getPrototypeOf(o)) {
    const d = byScope.get(o);
    if (d) return d;
  }
  return C.p?.dv ? (C.p.dv as Dv) : null;
}

/** Main's `app.warn` with the dev module: the message by code, each once, to the console and the warnings' sink. */
function warn(d: Dv, code: number | string, ...args: unknown[]): void {
  // what write-through applied (res-write.ts, nested.ts) is a trace, not a warning: logged at debug level each time,
  // never to the warnings' sink (strict mode), as main's
  if (code == 21) return console.debug(`sinter: ${MESSAGES[21]!.replace(/%/g, () => String(args.shift()))}`);
  let i = 0;
  const text = typeof code == 'string' ? code : MESSAGES[code]!.replace(/%/g, () => String(args[i++]).replace(/\x1f/g, ','));
  const msg = `sinter: ${text}`;
  if (d.seen.has(msg)) return;
  d.seen.add(msg);
  (code == 16 ? console.error : console.warn)(msg, ...args.slice(i));
  const n = typeof code == 'number' ? code : null;
  report({ code: n, message: msg, error: n == 16, environment: n != null && ENVIRONMENT_WARNINGS.has(n) });
}

/** The segments of mark `m` (`{name}` ones filled as the writer's scope had them), from the dev path table's names. */
function segs(p: Page, m: Dirty): string[] {
  const ps = p.ps, names = ps.n!, out: string[] = [];
  for (let n = m.w; n >= 0; n = ps.p[n]!) out.unshift(names[n]!);
  let slot = 0;
  return out.map((s) => (s[0] == '{' && s.endsWith('}') ? m.v[slot++] ?? s : s));
}

const json = (o: unknown) => { try { return JSON.stringify(o); } catch { return ''; } };

/** The page's dev state and hooks, made once (the mount runs twice); `lf`: the `<html lang>` the build formatted in. */
export function dev(p: Page, lf?: string): void {
  if (p.dv) return;
  const d: Dv = {
    p, seen: new Set(), ran: [], quiet: false, st: new Map(), snaps: null, last: new Map(),
    open: true, hs: new Map(), told: new Set(), ended: REPEATS.now(), snw: new Set(),
    w: (code, ...args) => warn(d, code, ...args),
    d(k) {
      // (list.ts's keys: `k` and a key function's value, `r` and the key fields' values, `p` and a primitive's type and
      // value; an object without key fields is its own key)
      // (a list of primitives without a key is keyed by value and occurrence: no warning)
      const s = typeof k == 'string' ? k.replace(/\0\d+$/, '') : '';
      if (s[0] != 'p') d.w(11, s[0] == 'k' ? s.slice(1) : s[0] == 'r' ? s.slice(1).replace(/\x1f/g, ',') : 'the same object twice');
    },
    // sync.ts: an EventSource stream opened; over HTTP/1.1 browsers allow 6 connections per origin (warning 18)
    o(u) { if (/^http\/1\./i.test(protocolOf(u, href()) ?? '')) d.w(18, u); },
    b(q) {
      // warning 38: a render starts; the counts of renders further apart than the gap are forgotten
      if (REPEATS.now() - d.ended > REPEATS.gap) d.hs.clear();
      d.open = true;
      check(d, q);
    },
    a() {
      repeats(d);
      if (!d.snaps) look(d);
      d.last = new Map([...d.st.values()].map(([, o]) => [o, json(o)]));
      d.quiet = false;
    },
  };
  p.dv = d;
  byScope.set(p.$, d);
  // text formatted at build in `<html lang>` (`lf`) while the app's own locale source says another: it was out of the
  // build's sight (warning 35)
  const now = lf && cfg.locale?.get();
  if (now && now != lf) d.w(35, lf, now);
  const doc = (p.n as Node).ownerDocument ?? (p.n as Document), RO = (globalThis as any).ReportingObserver;
  // the Speculation Rules are inline: a CSP from a response header blocks them while the page is parsed, before this
  // runs; a buffered observer still gets that report (warning 22)
  if (RO && doc?.querySelector?.('script[type="speculationrules"]')) {
    const ro = new RO((reports: Array<{ body: { blockedURL?: string; effectiveDirective?: string } }>) => {
      const r = reports.find((x) => x.body.blockedURL == 'inline' && /^script-src/.test(x.body.effectiveDirective ?? ''));
      if (r) { d.w(22, r.body.effectiveDirective); ro.disconnect(); }
    }, { types: ['csp-violation'], buffered: true });
    ro.observe();
    p.o.push(() => ro.disconnect());
  }
  // preloaded fonts no face of which the first frames used (warning 25)
  const links = doc?.querySelectorAll ? [...doc.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"][data-sn-font]')] : [];
  const raf = globalThis.requestAnimationFrame;
  if (links.length && doc.fonts && raf) {
    let n = 0, stopped = false;
    const fonts = () => {
      if (stopped) return;
      if (++n < FONT_FRAMES) { raf(fonts); return; }
      const faces = [...doc.fonts as unknown as Iterable<FontFace>];
      for (const l of links) {
        const [family, weight, style] = l.dataset.snFont!.split(';');
        const mine = faces.filter((f) => f.family.replace(/^(['"])(.*)\1$/, '$2').toLowerCase() == family!.toLowerCase() && String(f.weight) == weight && f.style == style);
        if (mine.length && mine.every((f) => f.status == 'unloaded')) d.w(25, `${family} ${weight}${style == 'italic' ? ' italic' : ''}`, FONT_FRAMES);
      }
    };
    raf(fonts);
    p.o.push(() => { stopped = true; });
  }
}

/**
 * The mount's end (each pass): once the wire pass is over, the mount's render ends (warning 38's counts) and the write
 * checks take their first look at the state.
 */
export function end(p: Page): void {
  const d = p.dv as Dv | undefined;
  if (!d || !p.w || d.up) return;
  d.up = 1;
  d.a();
}

/** The write checks' look at the state (warning 36): each live state, bounded. */
function look(d: Dv): void {
  const budget = { n: LIMIT };
  d.snaps = new Map([...d.st.values()].map(([, o]) => [o, snapshot(o, budget)]));
}

/**
 * A flush starts with marks `q`: every concrete path of a state that changed since the last look is reached by a path
 * marked since (warning 36), and a state none of the marks is in did not change (warning 15).
 */
function check(d: Dv, q: Dirty[]): void {
  const p = d.p, ps = p.ps;
  if (ps.n && d.snaps) for (const [, [sid, o]] of d.st) {
    const s = d.snaps.get(o);
    if (!s) continue;
    const out: string[][] = [];
    changes(s, o, [`$s${sid}`], out);
    if (!out.length) continue;
    // a scope none of the marks is in: warning 15 says it
    if (!q.some((m) => inState(ps, m, sid))) continue;
    const marked = q.filter((m) => m.w >= 0).map((m) => segs(p, m));
    if (!d.quiet) for (const c of out) if (!marked.some((w) => covers(w, c))) {
      const mine = marked.filter((w) => w[0] == `$s${sid}`).map((w) => w.join('.'));
      d.w(36, c.join('.').replace(/^\$s\d+\./, ''), mine.length ? mine.slice(0, 6).map((x) => `\`${x.replace(/^\$s\d+\./, '')}\``).join(', ') + (mine.length > 6 ? `, and ${mine.length - 6} more` : '') : 'nothing of it', d.ran.length ? ` What ran: ${d.ran.join(', ')}` : ' No handler ran.');
    }
  }
  if (ps.x) for (const [, [sid, o]] of d.st) {
    const was = d.last.get(o);
    if (!d.quiet && was != null && json(o) != was && !q.some((m) => inState(ps, m, sid))) d.w(15, Object.keys(o).join('`, `'));
  }
  d.ran.length = 0;
  if (d.snaps) look(d);
}

/** Warning 38 at a render's end: a helper over the limits is named, once; the arguments of this render are forgotten. */
function repeats(d: Dv): void {
  // what `memo()` keys a call by (src/memo.ts): a primitive, or a plain object or array of primitives
  const flat = (v: unknown) => v === null || !/^(object|function|symbol)$/.test(typeof v);
  for (const [name, h] of d.hs) {
    if (h.rep && h.deep < 0) h.deep = h.rep.findIndex((v) => !flat(v) && !((Array.isArray(v) || Object.getPrototypeOf(v) == Object.prototype) && Object.values(v as object).every(flat)));
    h.lists = [];
    h.rep = null;
    if (h.same < REPEATS.calls || h.ms < REPEATS.ms || h.ms < h.same * REPEATS.each) continue;
    d.told.add(name);
    d.hs.delete(name);
    const own = name.split('.').pop();
    d.w(38, name, h.calls, h.same, h.ms.toFixed(1), h.where ? ` It is read through ${h.where}.` : '', own, own, own, h.deep < 0 ? '' : ` Here argument ${h.deep + 1} is one.`);
  }
  d.open = false;
  d.ended = REPEATS.now();
}

/**
 * Function `f` as the place `at` in the markup runs it: a throw is reported (code `c`: 6 a binding of kind `k` on a
 * `<tag>`, 9 a model on a `<tag>`, 24 a handler or a `then`, 17 the URL of resource `k`), then thrown on (the runtime
 * keeps the element's value, goes on). A handler's place is noted for warnings 36 and 37 ("What ran").
 */
export const x = (f: (...a: any[]) => any, c: number, k: string, tag: string, at: string) => (...a: any[]): any => {
  const d = dvOf(a[0]), was = cur;
  if (c == 24 && at && d && d.ran.length < 8 && !d.ran.includes(at)) d.ran.push(at);
  cur = d;
  try { return f(...a); } catch (e) {
    if (d) {
      const where = at ? ` at ${at}` : '', message = (e as Error)?.message ?? String(e);
      if (c == 24) {
        // each failed run of a handler is reported
        const text = `sinter: handler${where} threw: ${message}`;
        console.error(text, e);
        report({ code: 24, message: text, error: true, environment: false });
      } else if (c == 17) d.w(17, k, message, e);
      else d.w(c, ...(c == 6 ? [k] : []), tag, where, message, e);
      if (e && typeof e == 'object') told.add(e);
    }
    throw e;
  } finally { cur = was; }
};

/**
 * A dev build's app helper call in a value (main's `$.$hv`, warning 38): calls are counted while the page renders (the
 * mount's wire pass, each flush; not the paint pass, which the wire pass evaluates again, nor handlers). A call is a
 * repeat when each argument is the same value as in one of the helper's 8 latest different calls of the same render.
 */
export const hv = (f: (...a: unknown[]) => unknown, name: string, where: string) => (...args: unknown[]): unknown => {
  const p = C.p, d = p?.dv as Dv | undefined;
  if (!d || !p.w || !d.open || d.told.has(name)) return f(...args);
  let h = d.hs.get(name);
  if (!h) d.hs.set(name, (h = { where, lists: [], rep: null, deep: -1, calls: 0, same: 0, ms: 0 }));
  const t = REPEATS.now(), r = f(...args), dt = REPEATS.now() - t;
  h.calls++;
  const was = h.lists.find((l) => l.length == args.length && l.every((v, i) => Object.is(v, args[i])));
  if (was) { h.same++; h.ms += dt; h.rep = was; } else { if (h.lists.length == 8) h.lists.shift(); h.lists.push(args); }
  return r;
};

/**
 * A dev build's helper call in a handler (main's `$.$hc`, warning 37): its object arguments are looked at before and after
 * the call (bounded as the write check is); what changed is named. The next flush's warnings 15 and 36 say nothing.
 */
export const hc = (f: (...a: unknown[]) => unknown, name: string, texts: string[]) => (...args: unknown[]): unknown => {
  const budget = { n: LIMIT };
  const before = args.map((a) => (plain(a) ? snapshot(a, budget) : null));
  const r = f(...args);
  const changed: string[] = [];
  before.forEach((s, i) => {
    if (!s) return;
    const out: string[][] = [];
    changes(s, args[i], [], out);
    for (const c of out) changed.push('`' + (texts[i] ?? `argument ${i + 1}`) + c.map(step).join('') + '`');
  });
  const d = cur ?? (C.p?.dv as Dv | undefined);
  if (changed.length && d) {
    d.quiet = true;
    d.w(37, name, changed.slice(0, 4).join(', ') + (changed.length > 4 ? `, and ${changed.length - 4} more` : ''), d.ran.length ? ` What ran: ${d.ran.join(', ')}` : '');
  }
  return r;
};

/** `<sn-component use>`'s values warned about, the current page's (main's `$.$f.$snw`). */
export const S = { get w(): Set<string> | undefined { return (C.p?.dv as Dv | undefined)?.snw; }, set w(_: Set<string> | undefined) {} };

/** scope.ts's `state()`, noting the live states (the write checks look at them). */
export function state(el: Node, sid: number, init: ($: any) => object, body: () => void): void {
  scopeState(el, sid, init, (...a: []) => {
    const d = C.p?.dv as Dv | undefined, o = C.s?.['$s' + sid];
    if (d && o && !d.st.has(el)) {
      d.st.set(el, [sid, o]);
      C.o.push(() => { if (d.st.get(el)?.[1] === o) d.st.delete(el); });
    }
    return (body as (...a: []) => void)(...a);
  });
}

/**
 * Each resource's first extension: its items are frozen (a write into one through a value the build could not follow
 * throws); a load's duplicate keys and items without a key field are named (13, 14); data over the page-load cache's
 * limit is named (19, res-cache-write.ts does not write it).
 */
export const res: ResExt = (r: Res & { cw?: unknown }, p) => {
  const set = r.set;
  r.set = (data, total) => set(Array.isArray(data) ? (data.forEach(deepFreeze), data) : deepFreeze(data), total);
  r.ok.push((body) => {
    const d = p.dv as Dv | undefined;
    if (!d) return;
    const k = r.o.k, items = atPath(r.o.s, body);
    if (k && Array.isArray(items)) {
      const keys = new Set<string>();
      for (const it of items) {
        const miss = k.find((f) => it?.[f] == null);
        if (miss) { d.w(14, r.name, miss); continue; }
        const key = k.map((f) => it[f]).join(',');
        if (keys.has(key)) d.w(13, r.name, key);
        keys.add(key);
      }
    }
    if (r.cw) {
      const n = json({ t: 0, items: r.data, total: r.meta.total ?? null }).length;
      if (n > 262144) d.w(19, r.name, Math.round(n / 1024));
    }
  });
};
