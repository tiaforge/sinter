// A page's streams opened from its first-render module (user decision, phase 3, option d; CONTRACT.md "Streams"):
// after the first paint (a frame, then a task: on HTTP/1 a connection opened sooner competes with the page's files and
// loads), before the wire pass, so a load the page asked is in flight as the stream connects, and the stream does not
// wait for the rest module. The generator calls `open(url, names)` before `page(…)` for each `<sn-sync>` whose URL is
// a constant, on pages with streams only. The events are kept in order until sync.ts's first connect to the URL takes
// the stream over (`self[Symbol.for('sinter.es')]`, absolute URL -> `{ s, b, n, t, f?, e? }`: the EventSource, the
// events so far as `[name, data]`, the names listened to, when it was opened, then each event's function, whether it
// failed). Not with a `transport` configured at all (the config module ran first; the app's, for some URLs: asking it
// for this one could start a connection of its own), nor while the page is prerendered (sync.ts connects once it is
// shown). Closed if nothing took it at `pagehide` or after a minute (a page that failed to mount).
import { cfg } from './api.js';
import { frame, href, listen, now, timeout } from './env.js';

interface Early { s: EventSource; b: [string, string][]; n: string[]; t: number; f?: (n: string, d: string) => void; e?: 1 }

/** Opens stream `url`, listening to the `n` names its events map (and `heartbeat` when declared). */
export function open(url: string, n: string[]): void {
  const m: Map<string, Early> = ((globalThis as any)[Symbol.for('sinter.es')] ??= new Map()), u = new URL(url, href()).href;
  // (no EventSource: the page's own connect says so)
  if (cfg.transport || !globalThis.EventSource || (document as { prerendering?: boolean }).prerendering) return;
  // after the first paint: on HTTP/1 a connection opened sooner competes with the page's own files and loads
  frame(() => timeout(() => go(m, u, n)));
}

function go(m: Map<string, Early>, u: string, n: string[]): void {
  if (m.has(u)) return;
  const s = new EventSource(u, { withCredentials: true }), o: Early = { s, b: [], n, t: now() };
  const close = () => { if (m.get(u) == o) { s.close(); m.delete(u); } };
  m.set(u, o);
  for (const x of n) s.addEventListener(x, (e) => (o.f ? o.f(x, (e as MessageEvent).data) : o.b.push([x, (e as MessageEvent).data])));
  s.onerror = () => { o.e = 1; };
  const off = listen('pagehide', close);
  timeout(() => { off(); close(); }, 6e4);
}
