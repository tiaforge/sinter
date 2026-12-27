// <sn-sync>: one connection per stream URL; translates server events into change messages, gates every
// reconnect with the session probe, reloads after reconnects and steps aside
// for the back/forward cache. The transport is EventSource unless
// configure({ transport }) picks another for the stream URL.
import type { EventDef } from './ir.js';
import { config } from './runtime/config.js';
import type { App, Feature, ResourceLoader, Transport } from './runtime/app.js';
import { clean } from './runtime/store.js';
import { doubled, jittered, probe as sessionStatus } from './backoff.js';
import { SWAP } from './runtime/flags.js';
import { claim, forget, hold, park, seen } from './sse-handover.js';

const MIN_BACKOFF = 1000;
/**
 * How long a connection stays open before it counts as working: its drop then reconnects at once, and the backoff
 * starts again from 1 s. A stream that fails sooner (or before it opens) waits, its backoff doubling, so a server
 * that accepts and then closes, or a stream that fails while the probe succeeds, is not retried in a loop.
 */
const STABLE = 10_000;

/** A stream's state, as `$meta.<resource>.live` shows it; a resource fed by several streams shows the worst. */
type Live = 'connecting' | 'open' | 'retrying';

/**
 * The event a server sends to say the stream is alive (`<sn-sync heartbeat="30s">`): subscribed on every connect, so a
 * transport delivers it with no `<sn-event>` mapping it. Any event counts as a sign of life; this one is for the quiet
 * times. (SSE comments, the usual keep-alive, never reach the page.)
 */
export const HEARTBEAT = 'heartbeat';
const WORSE: Record<Live, number> = { open: 0, connecting: 1, retrying: 2 };

/** JSON payloads are parsed; anything else is delivered as the raw string. */
export const parsePayload = (data: string): unknown => { try { return JSON.parse(data); } catch { return data; } };

/** The default transport: one EventSource. */
export function eventSourceTransport(): Transport {
  let es: EventSource | null = null;
  let deliver: ((name: string, payload: unknown) => void) | null = null;
  const names = new Set<string>();
  const add = (name: string) => {
    if (!es || names.has(name)) return;
    names.add(name);
    es.addEventListener(name, (e) => deliver?.(name, parsePayload((e as MessageEvent).data)));
  };
  return {
    connect(url, onEvent, onState, initial) {
      deliver = onEvent;
      es = new EventSource(url, { withCredentials: true });
      es.onopen = () => onState('open');
      es.onerror = () => onState('error');
      names.clear();
      for (const n of initial) add(n);
    },
    listen: add,
    close() { es?.close(); es = null; },
  };
}

/**
 * One stream URL's connection, shared by every `<sn-sync>` on the page that resolves to it. What it has of the
 * page (`app`, `subs`, `changed`, `heard`) is set by each page that uses it: with swaps on, the next page takes
 * an open connection over (sse-handover.ts, docs/proposals/stream-handover.md); the rest is the connection's.
 */
export interface Connection {
  t: Transport | null;
  closed: boolean;
  /** `connecting` until the first open, `retrying` from a failure until it is open again */
  state: Live;
  /** each mapped event with the scope its expressions are evaluated in: its `<sn-sync>`'s state, or the page */
  subs: Array<[EventDef, any]>;
  app: App;
  readonly url: string;
  changed: () => void;
  /** the names the app's islands and component scripts listen to (`app.on`), the feature's since install */
  heard: Set<string>;
  /** the server's heartbeat interval in ms, the largest of the page's `<sn-sync heartbeat>` for the URL; 0: none */
  hb: number;
  /** (re)starts the heartbeat check from `hb`, or stops it (no `hb`, parked, not open) */
  arm(): void;
  // with swaps on (sse-handover.ts; never set in a build without swaps)
  /** parked: the old page's app is gone, the next page has not taken it over */
  parked?: boolean;
  /** events held until the next page's replay */
  buf?: Array<[string, unknown]> | null;
  /** more were held than the cap: the replay reloads (1: every event dropped came before the takeover) */
  lossy?: 1 | 2;
  /** how many of `buf` were held before the takeover, older than the requests the next page's mount sent */
  pre?: number;
  /** the event being replayed was held before the takeover: a `refresh` of a resource loading is covered by that load */
  early?: boolean;
  /** where the transport came from: `config.transport` as it was (undefined: the default), 1: the app's own option */
  via?: unknown;
  /** the names the transport connected with */
  names?: Set<string>;
  /** the names delivered while swap `at` fetched the next page's HTML */
  seen?: Set<string>;
  at?: number;
  listen(name: string): void;
  start(): void;
  /** closed for good, the page still there: no `<sn-sync>` resolves to its URL any more */
  end(): void;
  event(name: string, payload: unknown): void;
}

/** A connection for `url`; it connects on `start()`. */
export function connection(app: App, url: string, changed: () => void, heard: Set<string>): Connection {
  let backoff = MIN_BACKOFF, timer: unknown = null, hidden = false, everOpen = false;
  /** when this connection opened (null: it has not, since the last connect); when a drop last reconnected at once */
  let openedAt: number | null = null, quickAt = -Infinity;
  /** when the last event (or the open) came; the heartbeat check's timer, and the env that set it */
  let lastAt = 0, idle: unknown = null, idleEnv: App['env'] | null = null;
  /** the next open reloads what the stream feeds quietly: a reconnect sinter forced, not a failure the page saw */
  let quiet = false;
  // (what a page that takes the connection over replaces is read from `c`: its `app`, `changed`, `subs`, `heard`)
  const c: Connection = {
    t: null, closed: false, state: 'connecting', subs: [], app, url, changed, heard, hb: 0,

    listen(name) { c.t?.listen?.(name); if (SWAP) c.names?.add(name); },

    start() {
      const env = c.app.env, offs: Array<() => void> = [];
      const listen = (type: string, fn: () => void) => { offs.push(env.listen(type, fn)); };
      const off = () => { for (const f of offs.splice(0)) f(); };
      let ended = false;
      c.end = () => { ended = true; off(); hidden = false; c.closed = true; stop(); };
      listen('pagehide', () => { hidden = true; stop(); });
      listen('pageshow', () => {
        if (!hidden) return;
        hidden = false;
        c.closed = false;
        set('connecting');
        void probe();
      });
      // back in view: a connection that heard nothing for twice its heartbeat is dead (a phone woke up, a laptop
      // slept), however open it looks. Hidden, the check waits for this
      listen('visibilitychange', () => {
        if (env.hidden?.()) return;
        if (silent()) lost(true);
        else if (idle == null) c.arm();
      });
      // online again: the connection may have died with the network without a word. An open one reconnects at
      // once (rate-limited as any drop), one waiting out its backoff tries now
      listen('online', () => {
        if (c.closed || hidden) return;
        if (c.state === 'open' && c.t) lost(true);
        else if (c.state === 'retrying' && timer != null) {
          env.clearTimeout(timer);
          timer = null;
          backoff = MIN_BACKOFF;
          void probe();
        }
      });
      c.app.addCleanup(() => { off(); if (ended || (SWAP && park(c))) return; c.closed = true; stop(); });
      // taken over from the page before (a swap): open already; its state shows on this page's resources
      if (SWAP && c.t) { c.changed(); c.arm(); }
      else open();
    },

    // (not started yet: nothing to close)
    end() { c.closed = true; },

    arm() {
      if (idle != null) { idleEnv!.clearTimeout(idle); idle = null; }
      if (!c.hb || c.state !== 'open' || !c.t || (SWAP && c.parked)) return;
      const env = idleEnv = c.app.env, limit = 2 * c.hb;
      idle = env.setTimeout(() => {
        idle = null;
        // hidden: a page nobody sees is not reconnected; showing it again checks (visibilitychange)
        if (env.hidden?.()) return;
        if (silent()) lost(true);
        else c.arm();
      }, Math.max(0, lastAt + limit - env.now()) + 1, 'clock');
    },

    event(name, payload) {
      if (SWAP) { if (c.buf) return hold(c, name, payload); seen(c, name); }
      // rendered with the next frame: a burst of events renders once
      c.app.streamed(() => { for (const [def, base] of c.subs) if (def.name === name) apply(def, base, payload); });
      c.app.serverEvent(name, payload);
    },
  };

  const set = (state: Live) => {
    if (c.state === state) return;
    c.state = state;
    c.changed();
  };

  const open = () => {
    if (c.closed && !hidden) return;
    const own = c.app.transport(url), custom = own ?? config.transport?.(url);
    const t = custom ?? eventSourceTransport();
    c.t = t;
    if (SWAP) { c.via = own ? 1 : config.transport; c.names = new Set([...c.subs.map(([e]) => e.name), ...c.heard]); }
    t.connect(url, (name, data) => { lastAt = c.app.env.now(); c.event(name, data); }, (state) => {
      if (c.t !== t) return;
      if (state === 'open') {
        const reconnect = everOpen, hush = quiet;
        quiet = false;
        openedAt = lastAt = c.app.env.now();
        everOpen = true;
        set('open');
        if (!custom && !(SWAP && c.parked)) c.app.streamOpened?.(url);
        // events sent while disconnected are lost: reload everything this stream feeds (the page's as it is
        // now: a page that took the connection over reloads its own). The first open: what the page had before it
        // (data in its HTML, a load answered sooner) missed the events sent meanwhile, and reloads quietly; a load
        // still in flight was asked as the stream connected
        for (const name of new Set(c.subs.map(([e]) => e.resource))) {
          if (!name) continue;
          const r = c.app.resource(name), l = r.loader as ResourceLoader | null;
          if (reconnect && !hush) void r.refresh();
          else if (l && r.meta.loadedAt && !r.meta.loading) void l.refresh(undefined, true);
          else if (reconnect) void r.refresh();
        }
        c.arm();
      } else lost(false);
      // every connect (the first, a reconnect, after the back/forward cache) subscribes the mapped names, those
      // `app.on` listens to, whenever its listener came, and the heartbeat
    }, [...new Set([...c.subs.map(([e]) => e.name), ...c.heard, ...(c.hb ? [HEARTBEAT] : [])])]);
  };

  /** nothing came for twice the heartbeat: the connection is dead, whatever its transport says */
  const silent = () => !!c.hb && c.state === 'open' && !!c.t && !(SWAP && c.parked) && c.app.env.now() - lastAt >= 2 * c.hb;

  /**
   * The connection failed (the transport said so) or is given up (`forced`: silent past its heartbeat, the network
   * back): closed, then reconnected through the session probe, which reloads what it feeds.
   */
  const lost = (forced: boolean) => {
    const t = c.t;
    if (!t) return;
    t.close();
    c.t = null;
    if (idle != null) { idleEnv!.clearTimeout(idle); idle = null; }
    // parked: no app to probe with; the next page connects anew
    if (SWAP && c.parked) { c.closed = true; forget(c); return; }
    if (forced) quiet = true;
    set('retrying');
    // a connection that worked (open, and not just after another quick reconnect) reconnects at once; anything
    // else waits its backoff first, which grows until a connection has stayed open STABLE ms
    const now = c.app.env.now(), lasted = openedAt == null ? -1 : now - openedAt;
    openedAt = null;
    if (lasted >= STABLE) backoff = MIN_BACKOFF;
    if (lasted >= 0 && now - quickAt >= STABLE) { quickAt = now; void probe(); }
    else wait(config.sessionProbe ? () => void probe() : open);
  };

  const stop = () => {
    c.t?.close();
    c.t = null;
    openedAt = null;
    if (idle != null) { idleEnv!.clearTimeout(idle); idle = null; }
    if (timer != null) { c.app.env.clearTimeout(timer); timer = null; }
  };

  /** The session probe gates every reconnect: 2xx reconnects, 401 leads to login, an outage backs off. */
  const probe = async (): Promise<void> => {
    if (c.closed || hidden) return;
    if (!config.sessionProbe) { wait(open); return; }
    const status = await sessionStatus(c.app.req);
    if (c.closed || hidden) return;
    if (status >= 200 && status < 300) open();
    else if (status !== 401) wait(() => void probe());
    // 401: the request layer's onUnauthorized handles login
  };

  const wait = (fn: () => void) => {
    const delay = jittered(backoff, c.app.env.random, 0.25);
    backoff = doubled(backoff);
    timer = c.app.env.setTimeout(() => { timer = null; fn(); }, delay, 'backoff');
  };

  const apply = (def: EventDef, base: any, payload: unknown) => {
    const app = c.app;
    const scope = Object.create(base);
    scope.$p = payload && typeof payload === 'object' ? payload : {};
    try {
      if (def.when != null && !app.fns[def.when]!(scope)) return;
      // `then` runs once the change is applied (a refresh: requested), unless the payload could not be applied
      if (def.resource && !change(def, def.resource, scope, payload)) return;
      if (def.then != null) app.exec(def.then, scope, def.w);
    } catch (e) {
      app.warn(28, def.name, (e as Error).message, payload);
    }
  };

  /** Applies the event's change message; false when the payload lacks what it needs. */
  const change = (def: EventDef, name: string, scope: any, payload: unknown): boolean => {
    const app = c.app;
    const r = app.resource(name);
    // (every resource of the page has its loader, with its definition)
    const paginated = !!(r.loader as ResourceLoader | null)?.def.paginate;
    switch (def.op) {
      case 'refresh':
        // replayed from before the takeover: a load in flight was requested after it (sse-handover.ts)
        if (!(SWAP && c.early && r.meta.loading)) void r.refresh(scope.$p);
        break;
      case 'upsert': {
        const item = def.value != null ? app.fns[def.value]!(scope) : payload;
        // no item in the payload: nothing to apply (a second `<sn-event>` with `when` can refresh instead)
        if (item == null || typeof item !== 'object') return false;
        else if (paginated && !r.has(item as object)) void r.refresh();
        else r.upsert(clean(item) as object);
        break;
      }
      case 'merge': {
        if (r.isCollection && !hasKey(r.key!, scope.$p, def)) return false;
        const key = r.keyOf(scope.$p);
        if (!r.isCollection || r.has(key)) r.merge(key, clean(app.fns[def.value!]!(scope)));
        break;
      }
      case 'remove': {
        if (r.isCollection && !hasKey(r.key!, scope.$p, def)) return false;
        r.remove(r.keyOf(scope.$p));
        break;
      }
    }
    return true;
  };

  const hasKey = (fields: string[], payload: Record<string, unknown>, def: EventDef): boolean => {
    const missing = fields.filter((f) => payload[f] === undefined);
    if (missing.length) c.app.warn(29, def.name, missing.join(', '), def.resource, payload);
    return missing.length === 0;
  };

  return c;
}

const sse: Feature = {
  name: 'sse',
  install(app: App) {
    // connect after mount has created resources and loaders, unless the app is gone by then
    let alive = true;
    app.addCleanup(() => { alive = false; });
    // names `app.on` listens to, from install on: a component script's `connected()` in the mount, an island
    // before the stream starts or while it retries; each connect subscribes them all
    const heard = new Set<string>();
    let conns: Map<string, Connection> | undefined;
    app.onListen.push((name) => { heard.add(name); for (const c of conns?.values() ?? []) c.listen(name); });
    app.env.queueMicrotask(() => {
      if (!alive) return;
      const defs = app.ir.syncs ?? [], bases = defs.map((d) => app.scopeOf(d.scope ?? -1));
      /** the connections feeding each resource: its `$meta.live` is the worst of their states */
      const feeders = new Map<string, Set<Connection>>();
      const publish = () => {
        for (const [name, cs] of feeders) {
          const r = app.resource(name);
          const live = [...cs].reduce<Live>((w, c) => (WORSE[c.state] > WORSE[w] ? c.state : w), 'open');
          if (r.meta.live !== live) { r.meta.live = live; r.onDirty?.('meta'); }
        }
      };
      let urls: string[] = [], shown = false;
      /** one connection per resolved stream URL, however many `<sn-sync>` elements use it: those `next` names */
      const connect = (next: string[]) => {
        const old = conns, cs = conns = new Map<string, Connection>(), fresh = new Set<Connection>();
        const users = (list: string[], url: string) => list.flatMap((u, i) => (u === url ? [i] : [])).join();
        // a connection stays while the same elements use it; one more may map names its transport cannot add
        for (const [url, c] of old ?? []) if (users(urls, url) === users(next, url)) cs.set(url, c); else c.end();
        urls = next;
        feeders.clear();
        defs.forEach((def, i) => {
          const url = next[i]!;
          let c = cs.get(url);
          // with swaps on, the connection the page before had open for the URL, if this page can take it over
          if (!c) { cs.set(url, c = (SWAP && !old && claim(app, url, heard, publish)) || connection(app, url, publish, heard)); fresh.add(c); }
          // one connection per URL: the largest heartbeat declared for it counts
          if (fresh.has(c) && def.heartbeat && def.heartbeat > c.hb) { c.hb = def.heartbeat; c.listen(HEARTBEAT); }
          for (const e of def.events) {
            if (fresh.has(c)) c.subs.push([e, bases[i]]);
            if (e.resource) (feeders.get(e.resource) ?? feeders.set(e.resource, new Set()).get(e.resource)!).add(c);
          }
        });
        if (shown) { publish(); for (const c of fresh) c.start(); }
      };
      const resolve = () => defs.map((def, i) => app.url(def, bases[i]));
      connect(resolve());
      // `src` reads state or `$url` that changed: the stream of the new URL in place of the old one's, once the
      // resources that read it too have asked for theirs (the first open reloads those answered before it)
      app.afterFlush.push(() => {
        let next: string[];
        // (what `src` reads is gone for now: the stream stays)
        try { next = resolve(); } catch { return; }
        if (next.some((u, i) => u !== urls[i])) connect(next);
      });
      // a prerendered page connects once it is shown: no stream for a page nobody may ever see
      app.shown(() => { if (alive) { shown = true; for (const c of conns!.values()) c.start(); } });
    });
  },
};

export default sse;
