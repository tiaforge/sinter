// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
import * as sys from './env.js';
// The direct runtime's server events (`<sn-sync>`): imported only by pages that have a stream.
import { config } from './net.js';
import { doubled, jittered } from '../backoff.js';
import { http, streams, hears, hear, sub, pageNow, defs, loaders, upsert, remove, mergeInto, keyOf, listen, onEnd, marks, streamed, tell, devHook } from './rt.js';

const CAP = 1000, MIN_BACKOFF = 1000, STABLE = 10_000, WORSE = { open: 0, connecting: 1, retrying: 2 };
/** the connections parked as their page went, by URL; each knows its window (`w`) */
const parked = new Map();
/** a test's (the testing module mounts pages without a swap): parking on, and the open window's close */
const SW = Symbol.for('sinter.streams');
/**
 * the window parked connections wait in: a task later (the next page has mounted and connected: its boot is
 * synchronous, its stream module already loaded), or at `pagehide`, what nobody took closes and what was taken is
 * replayed. `k`: the connections taken in it
 */
let W = null;
const win = () => {
  const w = { k: [] }, off = sys.listen('pagehide', () => close());
  const close = () => {
    if (W === w) W = null;
    off();
    for (const [u, c] of parked) if (c.w === w) { parked.delete(u); c.end(); }
    for (const c of w.k) if (c.w === w) c.flush();
  };
  setTimeout(close);
  if (globalThis[SW]) globalThis[SW] = close;
  return w;
};
/** the default transport (sinter's sse.ts): one EventSource */
function eventSource() {
  let es = null, deliver = null;
  const names = new Set();
  const add = (n) => {
    if (!es || names.has(n)) return;
    names.add(n);
    es.addEventListener(n, (e) => { let p; try { p = JSON.parse(e.data); } catch { p = e.data; } deliver?.(n, p); });
  };
  return {
    connect(u, onEvent, onState, initial) {
      deliver = onEvent;
      es = new EventSource(u, { withCredentials: true });
      // (a dev build: a stream over HTTP/1.1 is warning 18, rt-dev.js)
      es.onopen = () => { onState('open'); devHook('streamOpened', u); };
      es.onerror = () => onState('error');
      names.clear();
      for (const n of initial) add(n);
    },
    listen: add,
    close() { es?.close(); es = null; },
  };
}
/**
 * `<sn-sync>`: a server-event stream, one connection per URL (sinter's sse.ts). Each event changes a resource (`op`: refresh, upsert, merge, remove;
 * `value` what it writes, the payload by default) where `when` holds, then runs `then`. The resources it feeds show
 * its state in `$meta.<name>.live` (`connecting`, `open`, `retrying`; several streams: the worst). Every reconnect
 * waits for the session probe (`configure({ sessionProbe })`) and backs off from 1 s, doubling, until a connection
 * stays open 10 s; after one, what the stream feeds loads again (events sent meanwhile are lost). The back/forward
 * cache closes it and `pageshow` reconnects; `online` and a heartbeat (`heartbeat`: twice that of silence is a dead
 * connection) reconnect at once. `configure({ transport })` picks another transport for a URL. Across a swap an open
 * connection is handed over: parked as the page goes, taken by the next page that declares its URL (with the same
 * `transport`), the rest closed a task later; what arrived meanwhile is replayed to the
 * next page then, in order, before any live event (sinter's sse-handover.ts)
 */
export function sync($, url, events, hb = 0) {
  // (keyed, and given to the transport, as written: sinter's)
  const u = url($);
  let s = streams.get(u);
  if (!s) s = connect($, u, hb);
  for (const ev of events) {
    if (ev.resource) { s.fed.add(ev.resource); s.show(); }
    s.on(ev.name, (p) => streamed(() => {
      const S = sub($, { $p: p && typeof p == 'object' ? p : {} });
      try {
        if (ev.when && !ev.when(S)) return;
        if (ev.resource && !change(ev, S, p)) return;
        if (ev.then) { ev.then(S); marks(ev.w, S); }
      } catch (e) { tell(28, [ev.name, e?.message ?? e, p], () => console.warn(`sinter: event ${ev.name}:`, e)); }
    }));
  }
}
/** an event's change; false when the payload lacks what it needs (sinter's sse.ts `change`) */
function change(ev, S, p) {
  const n = ev.resource, d = defs[n], $ = pageNow();
  const hasKey = () => { const miss = (d?.key ?? []).filter((f) => S.$p[f] === undefined); if (miss.length) tell(29, [ev.name, miss.join(', '), n, S.$p], () => console.warn(`sinter: event ${ev.name} lacks ${miss.join(', ')}`)); return !miss.length; };
  // (the payload: a fan-out resource reloads only the source it names, rt-each.js)
  if (ev.op == 'refresh') loaders[n]?.load(false, p);
  else if (ev.op == 'upsert') {
    const item = ev.value ? ev.value(S) : p;
    if (!item || typeof item != 'object') return false;
    // a paginated list that does not show the item: loaded again (where it goes is the server's to say)
    if (d?.paginate && d.key && !($.$r[n])?.some((x) => keyOf(d, x) === keyOf(d, item))) loaders[n]?.load();
    else upsert(n, item);
  } else if (ev.op == 'merge') {
    if (d?.list && !hasKey()) return false;
    mergeInto(n, S.$p, ev.value(S));
  } else if (ev.op == 'remove') {
    if (d?.list && !hasKey()) return false;
    remove(n, S.$p);
  }
  return true;
}
function connect($, u, hb) {
  // a connection the page before held open: taken over, with what arrived since (replayed at its window's close)
  const p = parked.get(u);
  if (p && p.via === config.transport) { parked.delete(u); p.take($, hb); return p; }
  const handlers = new Map(), fed = new Set();
  let t = null, state = 'connecting', closed = false, hidden = false, everOpen = false, quiet = false, buf = null, lossy = 0;
  let backoff = MIN_BACKOFF, timer = null, openedAt = null, quickAt = -Infinity, lastAt = 0, idle = null;
  const s = {
    fed,
    /** `live` of the resources it feeds: the worst state of the streams that feed each */
    show() {
      for (const n of fed) {
        if (!$.$meta[n]) continue;
        let w = state;
        for (const o of streams.values()) if (o !== s && o.fed.has(n) && WORSE[o.state()] > WORSE[w]) w = o.state();
        if ($.$meta[n].live !== w) $.$meta[n].live = w;
      }
    },
    state: () => state,
    on(name, fn) {
      if (!handlers.has(name)) { handlers.set(name, new Set()); t?.listen?.(name); }
      handlers.get(name).add(fn);
      return () => handlers.get(name)?.delete(fn);
    },
  };
  const set = (v) => { if (state !== v) { state = v; s.show(); } };
  const disarm = () => { sys.clearTimeout(idle); idle = null; };
  const silent = () => !!hb && state == 'open' && !!t && sys.now() - lastAt >= 2 * hb;
  const arm = () => {
    disarm();
    if (!hb || state != 'open' || !t) return;
    idle = sys.setTimeout(() => { idle = null; if (sys.hidden()) return; silent() ? lost(true) : arm(); }, Math.max(0, lastAt + 2 * hb - sys.now()) + 1, 'clock');
  };
  const open = () => {
    if (closed && !hidden) return;
    const own = config.transport?.(u), tr = (t = own ?? eventSource());
    tr.connect(u, (name, p) => { lastAt = sys.now(); if (buf) { if (buf.push([name, p]) > CAP) lossy = buf.shift(); } else for (const f of handlers.get(name) ?? []) f(p); }, (st) => {
      if (t !== tr) return;
      if (st != 'open') return lost(false);
      const reconnect = everOpen, hush = quiet;
      quiet = false;
      openedAt = lastAt = sys.now();
      everOpen = true;
      set('open');
      // what it feeds loads again: after a reconnect (events were lost), and at the first open what loaded before
      // the stream connected (it missed the events sent meanwhile)
      for (const n of fed) {
        const m = $.$meta[n];
        if (reconnect && !hush) loaders[n]?.load();
        else if (m?.loadedAt && !m.loading) loaders[n]?.load(true);
        else if (reconnect) loaders[n]?.load();
      }
      arm();
    }, [...new Set([...handlers.keys(), ...(hb ? ['heartbeat'] : [])])]);
  };
  const wait = (fn) => {
    const delay = jittered(backoff, sys.random, 0.25);
    backoff = doubled(backoff);
    timer = sys.setTimeout(() => { timer = null; fn(); }, delay, 'backoff');
  };
  /** the session probe gates every reconnect: 2xx reconnects, 401 leads to sign-in (the request layer), anything else waits */
  const probe = async () => {
    if (closed || hidden) return;
    if (!config.sessionProbe) return void wait(open);
    // (sinter's probe, against this runtime's configuration)
    const status = await http().raw(config.sessionProbe, { retry: false }).then((r) => r.status, (e) => e?.status ?? 0);
    if (closed || hidden) return;
    if (status >= 200 && status < 300) open();
    else if (status !== 401) wait(probe);
  };
  const lost = (forced) => {
    if (!t) return;
    t.close();
    t = null;
    disarm();
    if (forced) quiet = true;
    set('retrying');
    // one that worked (and was not just reconnected at once) reconnects at once; anything else waits its backoff
    const now = sys.now(), lasted = openedAt == null ? -1 : now - openedAt;
    openedAt = null;
    if (lasted >= STABLE) backoff = MIN_BACKOFF;
    if (lasted >= 0 && now - quickAt >= STABLE) { quickAt = now; probe(); }
    else wait(config.sessionProbe ? probe : open);
  };
  const stop = () => { t?.close(); t = null; openedAt = null; disarm(); sys.clearTimeout(timer); timer = null; };
  /** the page's side: its listeners, and its end (a swap's leave parks an open connection, anything else closes it) */
  const bind = () => {
    streams.set(u, s);
    for (const l of hears) hear(s, l);
    onEnd(sys.listen('pagehide', () => { hidden = true; stop(); }));
    onEnd(sys.listen('pageshow', () => { if (!hidden) return; hidden = false; closed = false; set('connecting'); probe(); }));
    onEnd(sys.listen('visibilitychange', () => { if (sys.hidden()) return; silent() ? lost(true) : idle == null && arm(); }));
    onEnd(sys.listen('online', () => {
      if (closed || hidden) return;
      if (state == 'open' && t) lost(true);
      else if (state == 'retrying' && timer != null) { sys.clearTimeout(timer); timer = null; backoff = MIN_BACKOFF; probe(); }
    }));
    onEnd(() => {
      streams.delete(u);
      // an open connection parks: the next page (a swap's) may declare it. The old page's mappings, listeners and
      // heartbeat go; the transport and the names it listens to stay
      if (t && state == 'open' && !parked.has(u) && (globalThis.__snNo_env || globalThis[SW])) {
        handlers.clear(); fed.clear(); disarm();
        buf ??= [];
        s.w = W ??= win(); s.via = config.transport;
        parked.set(u, s);
      } else s.end();
    });
  };
  s.end = () => { closed = true; buf = null; stop(); };
  /** the next page's: its scope, heartbeat and listeners; the connection's state shown on what it feeds */
  s.take = (p$, h) => {
    $ = p$; hb = h;
    s.w.k.push(s);
    bind();
    arm();
  };
  /** the window closes: what arrived meanwhile, to the page that took it, in order */
  // (past CAP held, the oldest went: what it feeds loads again, as after a reconnect)
  s.flush = () => {
    const b = buf ?? [];
    buf = null;
    if (lossy) for (const n of fed) loaders[n]?.load();
    lossy = 0;
    for (const [n, p] of b) for (const f of handlers.get(n) ?? []) f(p);
  };
  bind();
  // prerendered (Speculation Rules): it connects once the page is shown
  if (document.prerendering) { const on = () => { if (document.prerendering) return; document.removeEventListener('prerenderingchange', on); open(); }; document.addEventListener('prerenderingchange', on); onEnd(() => document.removeEventListener('prerenderingchange', on)); }
  else queueMicrotask(open);
  return s;
}

