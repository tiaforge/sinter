// A page's streams opened from its first-render module (user decision, phase 3, option d; CONTRACT.md "Streams"):
// after the first paint (a frame, then a task: on HTTP/1 a connection opened sooner competes with the page's files and
// loads), before the wire pass, so a load the page asked is in flight as the stream connects, and the stream does not
// wait for the rest module. The generator calls `open(url, names)` before `page(…)` for each `<sn-sync>` whose URL is
// a constant, on pages with streams only. The events are kept in order until sync.ts's first connect to the URL takes
// the stream over (`self[Symbol.for('sinter.es')]`, absolute URL -> `{ s, b, n, t, f?, e?, l? }`: the EventSource, the
// events so far as `[name, data]`, the names listened to, when it was opened, then each event's function, whether it
// failed, whether more than `CAP` came). The names app code listens to (`heard`) are kept as well. Not with a `transport` configured at all (the config module ran first; the app's, for some URLs: asking it
// for this one could start a connection of its own), nor while the page is prerendered (sync.ts connects once it is
// shown). Closed if nothing took it at `pagehide` or after a minute (a page that failed to mount).
import { cfg } from './api.js';
import { frame, href, listen, now, timeout } from './env.js';

interface Early { s: EventSource; b: [string, string][]; n: string[]; t: number; f?: (n: string, d: string) => void; e?: 1; l?: 1 }
/**
 * The streams opened, by absolute URL; `a`: the names app code listens to (`heard`); `h` (dev): once one opened, every
 * name kept (api-on.ts's warning 40 for another)
 */
type Es = Map<string, Early> & { a?: string[]; h?: Set<string> };

/** events kept, at most (main's swap handover, src/sse-handover.ts): past it the oldest go, and the page reloads what the stream feeds */
const CAP = 1000;

declare const __SN_DEV__: boolean | undefined;
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

const reg = (): Es => ((globalThis as any)[Symbol.for('sinter.es')] ??= new Map());

/** Opens stream `url`, listening to the `n` names its events map (and `heartbeat` when declared). */
export function open(url: string, n: string[]): void {
  const m = reg(), u = new URL(url, href()).href;
  // (no EventSource: the page's own connect says so)
  if (cfg.transport || !globalThis.EventSource || (document as { prerendering?: boolean }).prerendering) return;
  // after the first paint: on HTTP/1 a connection opened sooner competes with the page's own files and loads
  frame(() => timeout(() => go(m, u, n)));
}

/**
 * The names app code listens to (`instance(root).on('name', …)`, a string literal: the build calls this from the
 * module that has the call, src/next/build/plugin.ts `writesHook`): kept by every stream opened, and by those opened later.
 */
export function heard(n: string[]): void {
  const m = reg();
  for (const x of n) {
    (m.a ??= []).push(x);
    if (DEV) m.h?.add(x);
    for (const o of m.values()) o.n.includes(x) || add(o, x);
  }
}

/** Stream `o` keeps the events named `x` until it is taken over, then gives them to its taker (`f`). */
function add(o: Early, x: string): void {
  o.n.push(x);
  o.s.addEventListener(x, (e) => {
    const d = (e as MessageEvent).data;
    if (o.f) o.f(x, d);
    else if (o.b.push([x, d]) > CAP) o.b.shift(), (o.l = 1);
  });
}

function go(m: Es, u: string, n: string[]): void {
  if (m.has(u)) return;
  const s = new EventSource(u, { withCredentials: true }), o: Early = { s, b: [], n: [], t: now() };
  const close = () => { if (m.get(u) == o) { s.close(); m.delete(u); } };
  m.set(u, o);
  for (const x of new Set([...n, ...(m.a ?? [])])) {
    if (DEV) (m.h ??= new Set()).add(x);
    add(o, x);
  }
  s.onerror = () => { o.e = 1; };
  const off = listen('pagehide', close);
  timeout(() => { off(); close(); }, 6e4);
}
