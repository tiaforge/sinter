// Server-event streams (`<sn-sync>`, main's src/sse.ts; CONTRACT.md "Streams"): the rest module's (task 1.12's split:
// nothing here is needed before the first render has settled; the first open reloads, quietly, what loaded before it).
// The generator calls `sync(pg, url, events, heartbeat?)` once per `<sn-sync>`, in its scope (inside the `state()` calls
// of the state elements around it, as a resource's), after the page's resources and handlers. Pages without one
// import nothing of it.
//
// One connection per resolved stream URL, shared by every `<sn-sync>` of the page that resolves to it; its transport is
// `configure({ transport })`'s for the URL, else an EventSource. A server event applies each `<sn-event>` of that name
// (its `when`, then `upsert` / `merge` / `remove` through items.ts, so optimistic layers hold, or a `refresh`; then its
// `then`), in the scope of its `<sn-sync>` with the payload as `$event` (`$.$p`), and is given to the listeners app code
// added with `instance(root).on(name, fn)` (api.ts keeps them on the page, `pg.sl`; `pg.sn` subscribes a new name on
// the open connections). Changes render with the next frame (a burst renders once), at once while the page is hidden.
//
// Reconnecting (main's rules): every reconnect goes through the session probe (`configure({ sessionProbe })`: 2xx
// connects, 401 is the middleware's sign-in, anything else waits), the waits doubling from 1 s to 30 s (±25 %) until a
// connection stayed open 10 s (a working connection that drops reconnects at once, then waits); twice its `heartbeat`
// of silence while shown, or `online`, gives an open connection up and reconnects; `pagehide` closes, `pageshow`
// probes and reconnects. Events sent while disconnected are lost: a reconnect reloads what the stream feeds; the first
// open reloads quietly what loaded before it (a load still in flight was asked as the stream connected). Refreshes in
// one task share one load (`r.rq`: the page's `refresh()` too). `$meta.<resource>.live` is the worst state of the
// connections feeding it. A prerendered page connects once it is shown, after reloading its resources.
// A stream the page's first module opened early (sync-open.ts) is taken over at the first connect: its events so far
// first, in order (es() `x`); its first open then reloads only the data in the page's HTML (CONTRACT.md "Streams").
import { C, flush, mark, type Fn, type Page } from './core.js';
import { clear, frame, hidden, href, listen, micro, now, random, timeout } from './env.js';
import { cfg, type Transport } from './api.js';
import { exec } from './exec.js';
import { find, merge, remove, upsert } from './items.js';
import { raw } from './req.js';
import type { Res } from './res.js';
import { add as keep, own as mine, reg, type Early, type Es } from './sync-open.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;
declare const __SN_SWAP__: boolean | undefined;
/** swaps on: streams are handed over across a swap (sync-open.ts `SWAP`) */
const SWAP = typeof __SN_SWAP__ == 'undefined' || __SN_SWAP__;

/** An `<sn-event>`: its name, resource and op (main's `EventDef`), value, `when`, `then` and the paths `then` writes. */
export interface Ev { n: string; r?: string; o?: 'upsert' | 'merge' | 'remove' | 'refresh'; v?: Fn; c?: Fn; t?: Fn; w?: number[] }

/** A connection's state (`$meta.<resource>.live`). */
type Live = 'connecting' | 'open' | 'retrying';
const WORSE = { open: 0, connecting: 1, retrying: 2 };
const HB = 'heartbeat';

/** One stream URL's connection: its transport (null: closed), state, events with their scopes, heartbeat (ms). */
interface Conn { t: Transport | null; st: Live; s: Array<[Ev, any]>; hb: number; go(): void; l(n: string): void }
/**
 * A resource of a page with streams: `rq` its coalesced refresh, `rz` the one waiting; `ez` an `each` resource's sources,
 * a source's load and an item's URL (res-each.ts)
 */
type SRes = Res & { e?: 1; rq?: () => void; rz?: { h: unknown[]; a?: 1; l?: 1 } | null; ez?: [Map<string, unknown>, (u: string, q?: boolean) => unknown, (x: unknown) => string | null] };
type Pg = Page & {
  rs?: Record<string, SRes>;
  /** app code's listeners by event name (api.ts `on`), and the hook that subscribes a new name */
  sl?: [string, (p: unknown) => void][];
  sn?: (n: string) => void;
  /** the page's connections by URL; `fr`: a frame flush is waiting */
  sy?: Map<string, Conn>;
  fr?: 1;
};

/** JSON payloads are parsed; anything else is delivered as the raw string. */
const parse = (d: string): unknown => { try { return JSON.parse(d); } catch { return d; } };

/**
 * A stream the first module opened (sync-open.ts, `self[Symbol.for('sinter.es')]` by absolute URL): its EventSource, the
 * events so far (`[name, data]`, in order), the names it listens to, `f` (set here: each event's from then on), `e` it
 * failed, `l` it kept more than its cap (the oldest went). Taken once, by the page's first connect to its URL. With swaps,
 * also a stream the page before parked as the swap destroyed it (`k`, below).
 */
const early = (): Es | undefined => (globalThis as any)[Symbol.for('sinter.es')];

/**
 * The default transport: one EventSource; `x` the first module's, taken over: its events so far are delivered first, in
 * order, after the state it has (open; failed: the reconnect rules take over), before any later one. With swaps every
 * one is in the document's registry by URL (`k`) while open, its events through its record (`f`), so a swap can park it
 * (`p`): its events kept for the next page, which takes it over as it would the first module's.
 */
function es(k: string, x?: Early): Transport & { p?(w: object, c: Early['c']): 1 | void } {
  let s: EventSource | null = null, on: ((n: string, p: unknown) => void) | null = null, o: Early | undefined;
  const names = new Set<string>(), add = (n: string) => {
    if (!s) return;
    if (SWAP) return o!.n.includes(n) || keep(o!, n);
    if (names.has(n)) return;
    names.add(n);
    s.addEventListener(n, (e) => on?.(n, parse((e as MessageEvent).data)));
  };
  return {
    connect(u, ev, st, initial) {
      on = ev;
      names.clear();
      if (SWAP) {
        const m = reg();
        o = x ?? { s: new EventSource(u, { withCredentials: true }), b: [], n: [], t: now() };
        m.has(k) || m.set(k, o);
        s = o.s;
        // (the names each event of the page shown had, last: a swap's next page reloads what those fed)
        o.f = (n, d) => { (o!.z ??= new Map()).set(n, Date.now()); on?.(n, parse(d)); };
      } else if (x) {
        s = x.s;
        for (const n of x.n) names.add(n);
        x.f = (n, d) => on?.(n, parse(d));
      } else s = new EventSource(u, { withCredentials: true });
      s.onopen = () => st('open');
      s.onerror = () => st('error');
      for (const n of initial) add(n);
      if (x) {
        const r = s.readyState;
        x.e || r == 2 ? st('error') : r == 1 && st('open');
        for (const [n, d] of x.b.splice(0)) on(n, parse(d));
        x = void 0;
      }
    },
    listen: add,
    close() {
      s?.close();
      s = null;
      if (SWAP) { const m = reg(); m.get(k) == o && m.delete(k); }
    },
    // the swap `w` destroys the page: the stream stays open, its events kept, its state `c` noted, for the next page
    ...(SWAP ? {
      p(w: object, c: Early['c']) {
        const m = reg();
        if (!o || !s || s.readyState == 2 || m.get(k) != o) return;
        o.f = o.l = void 0;
        o.k = w;
        o.c = c;
        o.p = [...o.n];
        o.v = m.v;
        s.onopen = null;
        s.onerror = () => { o!.e = 1; };
        s = null;
        return 1;
      },
    } : {}),
  };
}

/**
 * `<sn-sync>`: its URL (in the current scope, as its events' code), its events, its `heartbeat` (ms). The first of the
 * page's starts its connections in a microtask (each `<sn-sync>` of the page registered by then).
 */
export function sync(pg: Pg, url: Fn, evs: Ev[], hb = 0): void {
  const s = C.s;
  let all = pg.sy, u: string;
  if (!all) {
    const cs = (all = pg.sy = new Map());
    pg.sn = (n) => { for (const c of cs.values()) c.l(n); };
    micro(() => {
      if (pg.x) return;
      for (const c of cs.values()) for (const [e] of c.s) {
        const r = e.r && pg.rs?.[e.r];
        // (the page's `refresh()` of it shares the stream's round)
        if (r) r.rq = () => refresh(r);
      }
      live(pg);
      shown(pg, () => { if (!pg.x) for (const c of cs.values()) c.go(); });
    });
  }
  try { u = url(s); } catch (e) { return pg.err?.(e); }
  let c = all.get(u);
  if (!c) all.set(u, (c = conn(pg, u)));
  // (one connection per URL: the largest heartbeat declared for it counts)
  if (hb > c.hb) c.hb = hb;
  for (const e of evs) c.s.push([e, s]);
}

/** `$meta.<name>.live` of each resource a stream feeds: the worst state of the connections feeding it. */
function live(pg: Pg): void {
  const w: Record<string, Live> = {};
  for (const c of pg.sy!.values()) for (const [{ r }] of c.s) if (r && !(WORSE[w[r]!] >= WORSE[c.st])) w[r] = c.st;
  for (const n in w) {
    const r = pg.rs?.[n] as SRes | undefined, m = r?.meta as { live?: Live } | undefined;
    if (m && m.live !== w[n]) { m.live = w[n]; mk(pg, '$meta.' + n); }
  }
}

const mk = (pg: Pg, p: string) => { const n = pg.ps.x[p]; n != null && mark(pg, n); };

/** Runs `f` now, or, on a page the browser prerenders (Speculation Rules), once it is shown, after reloading its resources. */
function shown(pg: Pg, f: () => void): void {
  const d = ((pg.n as Node).ownerDocument ?? pg.n) as Document & { prerendering?: boolean };
  if (!d.prerendering) return f();
  const on = () => {
    if (d.prerendering) return;
    d.removeEventListener('prerenderingchange', on);
    // (it loaded while nobody saw it, maybe minutes ago)
    for (const r of Object.values(pg.rs ?? {})) r.w() != null && void r.load();
    f();
  };
  d.addEventListener('prerenderingchange', on);
  pg.o.push(() => d.removeEventListener('prerenderingchange', on));
}

/**
 * Reloads resource `r` once in this task, however many ask: `h` a payload that may name one of an `each` resource's
 * sources (`ez`: only that source then); `q` quiet (`$meta.loading` stays false) if every caller is.
 */
function refresh(r: SRes, h?: unknown, q?: 1): void {
  let z = r.rz;
  if (!z) {
    const y: NonNullable<SRes['rz']> = (z = r.rz = { h: [] });
    micro(() => {
      r.rz = null;
      const e = r.ez;
      if (e) {
        // (each payload that resolves to a source's URL reloads only that source; else every source does)
        const us = y.h.map(e[2]);
        for (const u of y.a || us.some((u) => u == null || !e[0].has(u)) ? e[0].keys() : new Set(us as string[])) e[1](u, !y.l);
        return;
      }
      const was = r.meta.loading;
      void r.load();
      // (a quiet reload revalidates: no loading state over what the page shows)
      if (!y.l && !was) r.meta.loading = false;
    });
  }
  h && typeof h == 'object' ? z.h.push(h) : (z.a = 1);
  q || (z.l = 1);
}

/**
 * Applies the changes `f` makes (a server event's) with the next frame: a burst renders once. A flush already due (a
 * handler's) takes them; a hidden page (no frames come) flushes in a microtask, as any change.
 */
function streamed(pg: Pg, f: () => void): void {
  if (pg.f || hidden()) return f();
  pg.f = 1;
  try { f(); } finally { pg.f = 0; }
  if (pg.q.length && !pg.fr) {
    pg.fr = 1;
    frame(() => { pg.fr = void 0; pg.f || pg.x || !pg.q.length || flush(pg); });
  }
}

/** Applies `<sn-event>` `e` (its `<sn-sync>`'s scope `b`) to payload `p`. */
function apply(pg: Pg, e: Ev, b: any, p: unknown): void {
  const s = Object.create(b);
  s.$p = p && typeof p == 'object' ? p : {};
  try {
    if (e.c && !e.c(s)) return;
    // `then` runs once the change is applied (a refresh: asked), unless the payload could not be applied
    if (e.r && !change(pg, e, s, p)) return;
    if (e.t) exec(pg as Parameters<typeof exec>[0], e.t, s, e.w, null);
  } catch (x) {
    if (DEV) pg.dv?.w(28, e.n, (x as Error).message, p);
  }
}

/** Applies the event's change; false when the payload lacks what it needs. */
function change(pg: Pg, e: Ev, s: any, p: unknown): boolean {
  const r = pg.rs?.[e.r!];
  if (!r) return false;
  const k = r.o.k, $p = s.$p;
  if (e.o == 'refresh') refresh(r, $p);
  else if (e.o == 'upsert') {
    const x = e.v ? e.v(s) : p;
    // no item in the payload: nothing to apply (a second `<sn-event>` with `when` can refresh instead)
    if (!x || typeof x != 'object') return false;
    // (a resource without `key` that holds a list: an item in place of the list, warning 33)
    if (DEV && !k && Array.isArray(r.data) && !Array.isArray(x)) pg.dv?.w(33, 'upsert', e.r);
    // (a paginated list: an item it does not hold may belong on another page)
    if (r.p && k && find(r, r.data, x) < 0) refresh(r);
    else upsert(r, x);
  } else {
    const miss = k?.filter((f) => $p[f] === void 0) ?? [];
    if (miss.length) {
      if (DEV) pg.dv?.w(29, e.n, miss.join(', '), e.r, p);
      return false;
    }
    if (DEV && !k && e.o == 'merge' && Array.isArray(r.data)) pg.dv?.w(33, 'merge', e.r);
    e.o == 'merge' ? merge(r, $p, e.v!(s)) : remove(r, $p);
  }
  return true;
}

/** The connection of page `pg` to stream `url`; it connects at `go()`. */
function conn(pg: Pg, url: string): Conn {
  /** the next wait, its timer; hidden by `pagehide`; open once; when it opened (null: not since the last connect),
   * when a drop last reconnected at once, when the last event came, the heartbeat check's timer; `quiet`: the next
   * open reloads quietly (a reconnect sinter forced) */
  let pc: AbortController | undefined, since = Infinity, lossy: 0 | 1 | undefined = 0, backoff = 1000, timer: unknown = null, gone = false, ever = false, at: number | null = null, quick = -Infinity, last = 0, idle: unknown = null, quiet = false, ho: Early | undefined;
  const c: Conn = {
    t: null, st: 'connecting', s: [], hb: 0,
    l: (n) => c.t?.listen?.(n),
    go() {
      const on = (type: string, f: () => void) => pg.o.push(listen(type, f));
      on('pagehide', () => { gone = true; stop(); });
      on('pageshow', () => {
        if (!gone) return;
        gone = false;
        set('connecting');
        void probe();
      });
      // back in view: a connection that heard nothing for twice its heartbeat is dead (a phone woke up), however open
      // it looks; hidden, the check waits for this
      on('visibilitychange', () => { if (!hidden()) silent() ? lost(1) : idle == null && arm(); });
      // online again: an open connection may have died with the network; one waiting out its backoff tries now
      on('online', () => {
        if (gone) return;
        if (c.st == 'open' && c.t) lost(1);
        else if (c.st == 'retrying' && timer != null) { clear(timer); timer = null; backoff = 1000; void probe(); }
      });
      pg.o.push(stop);
      // (the first module's open, if it comes later, leaves the URL to this connection, sync-open.ts `own`)
      const k = new URL(url, href()).href;
      mine.set(k, (mine.get(k) ?? 0) + 1);
      pg.o.push(() => { mine.set(k, mine.get(k)! - 1); });
      open();
    },
  };

  const set = (st: Live) => { if (c.st != st) { c.st = st; live(pg); } };

  const open = () => {
    if (pg.x) return;
    // (the first connect takes the stream the first module opened for the URL, if any: no transport of the app's)
    // (with swaps: a stream another page has is not taken; one the page before parked brings its state: open, it opens
    // under the swap's rule, `ho`)
    const own = cfg.transport?.(url), k = new URL(url, href()).href, m = !ever && !own ? early() : void 0;
    let x = m?.get(k);
    if (SWAP && x?.f) x = void 0;
    if (x) {
      SWAP || m!.delete(k);
      since = x.t;
      lossy = x.l;
      if (SWAP && x.k) { [ever, backoff, at, quick] = x.c!; if (x.s.readyState == 1 && !x.e) ho = x; }
    }
    const t = (c.t = own ?? es(k, x));
    t.connect(url, (n, p) => {
      last = now();
      // rendered with the next frame: a burst of events renders once
      streamed(pg, () => { for (const [e, b] of c.s) if (e.n == n) apply(pg, e, b, p); });
      for (const [m, f] of pg.sl ?? []) if (m == n) try { f(p); } catch (x) { console.error(x); }
    }, (st) => {
      if (c.t != t) return;
      if (st != 'open') return lost();
      const re = ever, hush = quiet, h = SWAP && ho;
      quiet = false;
      ho = void 0;
      last = now();
      // (handed over open: it has been open since then)
      if (!h) at = last;
      ever = true;
      set('open');
      if (DEV && !own && !h) pg.dv?.o?.(url);
      // events sent while disconnected are lost: everything this stream feeds reloads. The first open: what the page
      // had before it (data in its HTML, a load answered sooner) missed the events sent meanwhile, and reloads quietly;
      // a load still in flight was asked as the stream connected. A stream the first module opened: what loaded before
      // it was opened (its `t`), and the data in the HTML (res-embed.ts `e`)
      for (const n of new Set(c.s.map(([e]) => e.r))) {
        const r = n && pg.rs?.[n];
        if (!r) continue;
        // handed over by a swap, open (CONTRACT.md "Swaps"): the next page's data was asked at the navigation's start (or
        // with its HTML), the events since went to the page shown, or to nobody (a name it did not listen to): what
        // they feed reloads, as what an event kept for it feeds while loading (its older response would undo it);
        // nothing else (no first-open reload)
        if (h) {
          if (lossy || c.s.some(([e]) => e.r == n && (h.z?.get(e.n)! >= h.v! || !h.p!.includes(e.n) || (r.meta.loading && h.b.some(([m]) => m == e.n))))) refresh(r);
        } else if (re && !hush) refresh(r);
        // (the stream the first module opened kept more events than its cap: what it feeds reloads, as after a
        // reconnect, unless loading: every event that went came before the takeover; main's swap handover)
        else if (lossy) r.meta.loading || refresh(r);
        else if (r.meta.loadedAt && !r.meta.loading && (r.e || +r.meta.loadedAt < since)) refresh(r, 0, 1);
        else if (re) refresh(r);
      }
      lossy = 0;
      arm();
      // every connect subscribes the mapped names, those app code listens to (whenever it came) and the heartbeat
    }, [...new Set([...c.s.map(([e]) => e.n), ...(pg.sl?.map((e) => e[0]) ?? []), ...(c.hb ? [HB] : [])])]);
  };

  /** nothing came for twice the heartbeat: the connection is dead, whatever its transport says */
  const silent = () => !!c.hb && c.st == 'open' && !!c.t && now() - last >= 2 * c.hb;

  /** (re)starts the heartbeat check, or stops it (no heartbeat, not open) */
  const arm = () => {
    if (idle != null) { clear(idle); idle = null; }
    if (!c.hb || c.st != 'open' || !c.t) return;
    idle = timeout(() => {
      idle = null;
      // hidden: a page nobody sees is not reconnected; showing it again checks
      if (!hidden()) silent() ? lost(1) : arm();
    }, Math.max(0, last + 2 * c.hb - now()) + 1, 'clock');
  };

  /**
   * The connection failed (the transport said so) or is given up (`forced`: silent past its heartbeat, the network back):
   * closed, then reconnected through the session probe. A connection that worked (open, and not just after another quick
   * reconnect) reconnects at once; anything else waits its backoff, which grows until one stayed open 10 s.
   */
  const lost = (forced?: 1) => {
    const t = c.t;
    if (!t) return;
    t.close();
    c.t = null;
    if (idle != null) { clear(idle); idle = null; }
    if (forced) quiet = true;
    set('retrying');
    const n = now(), lasted = at == null ? -1 : n - at;
    at = null;
    if (lasted >= 1e4) backoff = 1000;
    if (lasted >= 0 && n - quick >= 1e4) { quick = n; void probe(); }
    else wait(cfg.sessionProbe ? probe : open);
  };

  const stop = () => {
    // (a probe waiting: its request ends with the page, or until it is shown again)
    pc?.abort();
    // a swap destroys the page (`w`, swap.ts): the stream is parked for the next page, with its state
    const t = c.t as ReturnType<typeof es> | null, w = SWAP && early()?.w;
    if (!(w && t?.p?.(w, [ever, backoff, at, quick]))) t?.close();
    c.t = null;
    at = null;
    if (idle != null) { clear(idle); idle = null; }
    if (timer != null) { clear(timer); timer = null; }
  };

  /** The session probe gates every reconnect: 2xx reconnects, 401 leads to sign-in (the middleware's), an outage waits. */
  const probe = async (): Promise<void> => {
    if (gone || pg.x) return;
    const u = cfg.sessionProbe;
    if (!u) return wait(open);
    const st = await raw(u, { retry: false, signal: (pc = new AbortController()).signal }).then((r) => r.status, (e) => e?.status ?? 0);
    if (gone || pg.x) return;
    if (st >= 200 && st < 300) open();
    else if (st != 401) wait(probe);
  };

  const wait = (f: () => void) => {
    const d = Math.round(backoff * (0.75 + random() * 0.5));
    backoff = Math.min(backoff * 2, 3e4);
    timer = timeout(() => { timer = null; f(); }, d, 'backoff');
  };

  return c;
}
