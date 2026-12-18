// Dev builds: warnings with readable messages, frozen resource items and the
// "state changed outside sinter" detector. The compiler adds this module to
// the page in dev mode only, so none of it ships to production.
import type { App, Dirty, Feature } from './runtime/app.js';
import type { Binding } from './ir.js';
import { config } from './runtime/config.js';
import { inState } from './paths.js';
import { changes, covers, deepFreeze, ENVIRONMENT_WARNINGS, FONT_FRAMES, LIMIT, MESSAGES, plain, report, REPEATS, snapshot, step, type Snap } from './shared/dev.js';

export { covers, ENVIRONMENT_WARNINGS, FONT_FRAMES, REPEATS, SINK, warningSink, type RuntimeWarning, type WarningSink } from './shared/dev.js';

/**
 * The HTTP version the origin of `url` was reached over, from Resource Timing: the page's
 * navigation for a same-origin URL, else the latest request to that origin. An open stream has
 * no entry of its own until it ends. Null when unknown (no request yet, or a cross-origin
 * server without `Timing-Allow-Origin`).
 */
export function protocolOf(url: string, base: string, perf: Pick<Performance, 'getEntriesByType'> | undefined = globalThis.performance): string | null {
  let origin: string;
  try { origin = new URL(url, base).origin; } catch { return null; }
  const entries = [...(perf?.getEntriesByType?.('navigation') ?? []), ...(perf?.getEntriesByType?.('resource') ?? []).slice().reverse()] as PerformanceResourceTiming[];
  for (const e of entries) {
    let o: string;
    try { o = new URL(e.name).origin; } catch { continue; }
    if (o === origin && e.nextHopProtocol) return e.nextHopProtocol;
  }
  return null;
}

/** Where function `f` was written, when one place in the IR uses it (a resource's or a stream event's `then`). */
function onlyAt(app: App, f: number): string | undefined {
  const owners = [...app.ir.resources, ...(app.ir.syncs ?? []).flatMap((s) => s.events)].filter((o) => o.at?.[f]);
  return owners.length == 1 ? owners[0]!.at![f] : undefined;
}

const dev: Feature = {
  name: 'dev',
  install(app: App) {
    const seen = new Set<string>();
    app.dev = true;
    app.warn = (code, ...args) => {
      // a throwing expression: the core passes what threw; the message names its place in the markup and
      // the error follows (its stack, through the page module's source map, points at the expression too)
      if (code == 6 || code == 9 || code == 24) {
        const [o, el, e] = code == 24 ? [args[0], null, args[2]] : args as [Binding, Element, unknown];
        const f = code == 24 ? (args[1] as number) : code == 6 ? (o as Binding).f! : (o as Binding).a!;
        // an action's `then` and `catch` run for its trigger binding (`x`: the action)
        const b = o as (Binding & { at?: Record<number, string> }) | undefined;
        const at = b?.at?.[f] ?? (b?.k == 'on' && b.x != null ? app.ir.actions[b.x]?.at?.[f] : undefined) ?? onlyAt(app, f);
        const where = at ? ` at ${at}` : '';
        const message = (e as Error)?.message ?? String(e);
        args = code == 24 ? [where, message, e] : [...(code == 6 ? [(o as Binding).k] : []), el!.localName, where, message, e];
        // each failed run of a handler is reported, as the core reports it without the dev module
        if (code == 24) {
          const text = `sinter: handler${where} threw: ${message}`;
          console.error(text, e);
          report({ code, message: text, error: true, environment: false });
          return true;
        }
      }
      // a compute placeholder's result that is not usable: named by its call (the helper as markup writes it, in a dev IR)
      if (code == 39) { const c = app.ir.cp?.find((x) => x[0] == args[0]); args = [c?.[3] ?? c?.[2]]; }
      // what write-through applied is a trace, not a warning: logged at debug level each time, never reported to strict mode
      if (code == 21) { console.debug(`sinter: ${MESSAGES[21]!.replace(/%/g, () => String(args.shift()))}`); return; }
      let i = 0;
      const text = typeof code == 'string' ? code : MESSAGES[code]!.replace(/%/g, () => String(args[i++]).replace(/\x1f/g, ','));
      const msg = `sinter: ${text}`;
      if (seen.has(msg)) return;
      seen.add(msg);
      (code == 16 ? console.error : console.warn)(msg, ...args.slice(i));
      const n = typeof code == 'number' ? code : null;
      report({ code: n, message: msg, error: n == 16, environment: n != null && ENVIRONMENT_WARNINGS.has(n) });
    };
    app.prep = deepFreeze;
    // a resource without `key` is one object: an `upsert` of one item or a `merge` of one that holds a list replaces
    // or spoils the list (SN542 at build time, where its type says it is a list). Resources exist after install
    queueMicrotask(() => {
      for (const def of app.ir.resources ?? []) {
        if (def.key || def.each) continue;
        const r = app.resource(def.name);
        let list = Array.isArray(r.value());
        app.addCleanup(r.subscribe((c) => {
          if (list && (c.op == 'merge' || (c.op == 'upsert' && !Array.isArray(c.item)))) app.warn(33, c.op, def.name);
          list = Array.isArray(r.value());
        }));
      }
    });
    app.dupes = (keys) => {
      if (new Set(keys).size == keys.length) return;
      const k = keys.find((k, i) => keys.indexOf(k) != i);
      app.warn(11, typeof k == 'string' ? k.slice(1) : 'the same object twice');
    };
    // retries: each failed try, each resend and the outcome
    app.req.log = (m) => console.info(`sinter: retry ${m}`);
    app.req.resent = (url) => app.warn(32, url);
    for (const a of app.ir.actions) if (a.retry && !config.retry?.has(a.retry)) app.warn(23, a.retry);
    // text formatted at build in `<html lang>` while the app's own locale source says another (it was out of the build's sight)
    const lf = app.ir.lf, now = lf && config.locale?.get();
    if (lf && now && now != lf) app.warn(35, lf, now);
    // the Speculation Rules are inline: a CSP from a response header (the build cannot see it) blocks
    // them while the page is parsed, before this runs; a buffered observer still gets that report
    const doc = app.root && (app.root.ownerDocument ?? (app.root as Document)), RO = (globalThis as any).ReportingObserver;
    if (RO && doc?.querySelector('script[type="speculationrules"]')) {
      const ro = new RO((reports: Array<{ body: { blockedURL?: string; effectiveDirective?: string } }>) => {
        const r = reports.find((x) => x.body.blockedURL == 'inline' && /^script-src/.test(x.body.effectiveDirective ?? ''));
        if (r) { app.warn(22, r.body.effectiveDirective); ro.disconnect(); }
      }, { types: ['csp-violation'], buffered: true });
      ro.observe();
      app.addCleanup(() => ro.disconnect());
    }
    // preloaded fonts: a face is loaded only once something is laid out with it, so a face of a preload that is
    // still `unloaded` after the first frames was not used by them (the preload's file does not load the face)
    const fontLinks = doc ? [...doc.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"][data-sn-font]')] : [];
    const raf = globalThis.requestAnimationFrame;
    if (fontLinks.length && doc?.fonts && raf) {
      let n = 0, stopped = false;
      const check = () => {
        if (stopped) return;
        if (++n < FONT_FRAMES) { raf(check); return; }
        const faces = [...doc.fonts as unknown as Iterable<FontFace>];
        for (const l of fontLinks) {
          const [family, weight, style] = l.dataset.snFont!.split(';');
          const mine = faces.filter((f) => f.family.replace(/^(['"])(.*)\1$/, '$2').toLowerCase() == family!.toLowerCase() && String(f.weight) == weight && f.style == style);
          if (mine.length && mine.every((f) => f.status == 'unloaded')) app.warn(25, `${family} ${weight}${style == 'italic' ? ' italic' : ''}`, FONT_FRAMES);
        }
      };
      raf(check);
      app.addCleanup(() => { stopped = true; });
    }
    app.streamOpened = (url) => {
      if (/^http\/1\./i.test(protocolOf(url, app.env.href()) ?? '')) app.warn(18, url);
    };

    // a helper called in a handler changes none of its arguments (docs/spec.md, Method classes): the dev page module
    // calls it through `$.$hc(f, name, texts)(...args)`, which looks at its object arguments before and after the call
    // (bounded as the write check is) and names what changed (warning 37). What it reported, warnings 15 and 36 do not
    // report again at the next flush
    let quiet = false;
    const ran: string[] = [];
    app.page.$hc = (f: (...a: unknown[]) => unknown, name: string, texts: string[]) => (...args: unknown[]) => {
      const budget = { n: LIMIT };
      const before = args.map((a) => (plain(a) ? snapshot(a, budget) : null));
      const r = f(...args);
      const changed: string[] = [];
      before.forEach((s, i) => {
        if (!s) return;
        const out: string[][] = [];
        changes(s, args[i], [], out);
        for (const p of out) changed.push('`' + (texts[i] ?? `argument ${i + 1}`) + p.map(step).join('') + '`');
      });
      if (changed.length) {
        quiet = true;
        app.warn(37, name, changed.slice(0, 4).join(', ') + (changed.length > 4 ? `, and ${changed.length - 4} more` : ''), ran.length ? ` What ran: ${ran.join(', ')}` : '');
      }
      return r;
    };

    // a helper called again and again with the same arguments (warning 38): a let or a prop is its expression at every
    // read, so a helper in one runs for every binding and row that reads it. The dev page module calls an app helper in
    // a value through `$.$hv(f, name, where)(...args)`. Calls are counted while the page renders (the mount, each flush),
    // not in handlers. A call is a repeat when each argument is the same value (`Object.is`) as in one of the helper's 8
    // latest different calls of the same render: exact for what it counts, and enough for a helper read by each row in
    // turn or by the whole page. The arguments are forgotten when the render ends; the counts and the time of the
    // repeats add up over the renders that follow each other within `REPEATS.gap` (what one event or one load causes),
    // and a helper over both limits is reported, once
    {
      type Seen = { where: string; lists: unknown[][]; rep: unknown[] | null; deep: number; calls: number; same: number; ms: number };
      const seen = new Map<string, Seen>(), told = new Set<string>();
      let open = true, ended = REPEATS.now();
      app.page.$hv = (f: (...a: unknown[]) => unknown, name: string, where: string) => (...args: unknown[]) => {
        if (!open || told.has(name)) return f(...args);
        let h = seen.get(name);
        if (!h) seen.set(name, (h = { where, lists: [], rep: null, deep: -1, calls: 0, same: 0, ms: 0 }));
        const t = REPEATS.now(), r = f(...args), dt = REPEATS.now() - t;
        h.calls++;
        const was = h.lists.find((l) => l.length == args.length && l.every((x, i) => Object.is(x, args[i])));
        if (was) { h.same++; h.ms += dt; h.rep = was; }
        else { if (h.lists.length == 8) h.lists.shift(); h.lists.push(args); }
        return r;
      };
      app.beforeFlush.push(() => { if (REPEATS.now() - ended > REPEATS.gap) seen.clear(); open = true; });
      app.afterFlush.push(() => {
        // what `memo()` keys a call by (src/memo.ts): a primitive, or a plain object or array of primitives
        const flat = (v: unknown) => v === null || !/^(object|function|symbol)$/.test(typeof v);
        for (const [name, h] of seen) {
          if (h.rep && h.deep < 0) h.deep = h.rep.findIndex((v) => !flat(v) && !((Array.isArray(v) || Object.getPrototypeOf(v) == Object.prototype) && Object.values(v as object).every(flat)));
          h.lists = [];
          h.rep = null;
          if (h.same < REPEATS.calls || h.ms < REPEATS.ms || h.ms < h.same * REPEATS.each) continue;
          told.add(name);
          seen.delete(name);
          const own = name.split('.').pop();
          app.warn(38, name, h.calls, h.same, h.ms.toFixed(1), h.where ? ` It is read through ${h.where}.` : '', own, own, own, h.deep < 0 ? '' : ` Here argument ${h.deep + 1} is one.`);
        }
        open = false;
        ended = REPEATS.now();
      });
    }

    // each concrete path a write changed is reached by a path it marked (warning 36). The state is looked at whenever
    // a flush starts, and what changed since the last look is checked against what was marked since: every writer
    // (handlers, models, actions' `then` and `catch`, resources' and streams' `then`, component scripts) marks first
    const ps = app.ir.ps, names = ps?.n;
    if (ps && names) {
      const segs = (d: Dirty): string[] => {
        const out: string[] = [];
        for (let n = d.w; n >= 0; n = ps.p[n]!) out.unshift(names[n]!);
        let slot = 0;
        return out.map((s) => (s[0] == '{' && s.endsWith('}') ? d.v[slot++] ?? s : s));
      };
      const exec = app.exec;
      app.exec = (f, s, writes, o) => {
        const b = o as (Binding & { at?: Record<number, string> }) | undefined;
        const at = b?.at?.[f] ?? (b?.k == 'on' && b.x != null ? app.ir.actions[b.x]?.at?.[f] : undefined) ?? onlyAt(app, f);
        if (at && ran.length < 8 && !ran.includes(at)) ran.push(at);
        return exec(f, s, writes, o);
      };
      let snaps: Map<number, Snap> | null = null;
      const look = () => { const budget = { n: LIMIT }; snaps = new Map(app.states.map(([sid, obj]) => [sid, snapshot(obj, budget)])); };
      app.beforeFlush.push((dirty) => {
        if (snaps) for (const [sid, obj] of app.states) {
          const s = snaps.get(sid);
          if (!s) continue;
          const out: string[][] = [];
          changes(s, obj, [`$s${sid}`], out);
          if (!out.length) continue;
          const marked = dirty.filter((d) => d.w >= 0).map(segs);
          // a scope none of the marks is in: warning 15 says it
          if (!dirty.some((p) => inState(ps, p, sid))) continue;
          if (!quiet) for (const p of out) if (!marked.some((w) => covers(w, p))) {
            const mine = marked.filter((w) => w[0] == `$s${sid}`).map((w) => w.join('.'));
            app.warn(36, p.join('.').replace(/^\$s\d+\./, ''), mine.length ? mine.slice(0, 6).map((x) => `\`${x.replace(/^\$s\d+\./, '')}\``).join(', ') + (mine.length > 6 ? `, and ${mine.length - 6} more` : '') : 'nothing of it', ran.length ? ` What ran: ${ran.join(', ')}` : ' No handler ran.');
          }
        }
        ran.length = 0;
        look();
      });
      app.afterFlush.push(() => { if (!snaps) look(); });
    }
    const json = (o: unknown) => { try { return JSON.stringify(o); } catch { return ''; } };
    let last: string[] = [];
    app.beforeFlush.push((dirty) => app.states.forEach(([sid, obj], i) => {
      if (!quiet && json(obj) != last[i] && !dirty.some((p) => inState(app.ir.ps!, p, sid))) app.warn(15, Object.keys(obj).join('`, `'));
    }));
    app.afterFlush.push(() => { last = app.states.map(([, obj]) => json(obj)); quiet = false; });
  },
};

export default dev;
