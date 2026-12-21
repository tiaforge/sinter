// A link about to be followed: the pointer rests on it, a touch or a press starts on it, or it gets focus. What the
// next page needs is requested then: its data (prefetch.ts), and with swaps on its HTML and modules (swap.ts).
import type { App } from './runtime/app.js';

/** what was requested for a link is used for this long */
export const MAX_AGE = 30_000;
/** how long the pointer rests on a link (or a link has focus) before what its page needs is requested */
export const HOVER = 65;

/** calls `run` with each such link of the app and its URL, where it leads to another page of this site and the visitor does not save data */
export function followed(app: App, run: (a: HTMLAnchorElement, u: URL) => void): void {
  const env = app.env;
  const go = (a: HTMLAnchorElement) => {
    const here = new URL(env.href());
    let u: URL;
    try { u = new URL(a.getAttribute('href')!, here); } catch { return; }
    // a link that stays in the page (query-links.ts: the navigation handlers, asked): nothing to hand over
    if (app.decide?.({ from: here.href, to: u.href, kind: 'push', source: 'link', trigger: a })?.name == 'same') return;
    if (u.origin != here.origin || a.hasAttribute('download') || (a.target && a.target != '_self')) return;
    if (u.pathname == here.pathname && u.search == here.search) return;
    const net = (globalThis as any).navigator?.connection;
    if (net?.saveData || /2g/.test(net?.effectiveType ?? '')) return;
    run(a, u);
  };
  let timer: unknown = null, at: Element | null = null;
  const cancel = () => { if (timer != null) env.clearTimeout(timer); timer = null; at = null; };
  const link = (e: Event) => (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  const later = (e: Event) => {
    const a = link(e);
    if (!a || a == at) return;
    cancel();
    at = a;
    timer = env.setTimeout(() => { timer = null; go(a); }, HOVER);
  };
  // a mouse or pen press is a click about to happen: at once. A touch may start a scroll: it waits as
  // a hover does, and the browser's pointercancel (it took the gesture for scrolling) ends the wait
  const press = (e: Event) => {
    if ((e as PointerEvent).pointerType == 'touch') return later(e);
    const a = link(e);
    if (a) { cancel(); go(a); }
  };
  const leave = (e: Event) => { if (at && !at.contains((e as PointerEvent).relatedTarget as Node | null)) cancel(); };
  const on: Array<[string, (e: Event) => void]> = [['pointerover', later], ['focusin', later], ['pointerout', leave], ['focusout', leave], ['pointerdown', press], ['pointercancel', cancel]];
  for (const [type, fn] of on) app.root.addEventListener(type, fn, { passive: true });
  app.addCleanup(() => { cancel(); for (const [type, fn] of on) app.root.removeEventListener(type, fn); });
}
