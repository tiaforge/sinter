// @ts-nocheck -- the lean runtime, typed in a later pass
// Swaps without sinter's navigation chain (swap.ts does the same through links.ts): a page without `sn-navigate`
// guards has nothing else to ask about a navigation, so this listens to the Navigation API's `navigate` event itself
// and decides as swap.ts's stub does: a link or a call to another page of the build's list swaps; anything else is
// the browser's. What a swap does past this (fetch, plan, commit) is swap-run.js, loaded on the first one.
// Pages with guards install sinter's stub instead (rt-app.js).
import { onEnd, GONE } from './rt.js';
import { state, pageAt, track, KEPT } from '../swap.js';
import { INFO } from '../links.js';

const nav = () => globalThis.navigation;

/** the swaps of a page that has no guards: `list`, the build's pages (swap-build.ts) */
export function swaps(list) {
  const N = nav();
  // (the Navigation API with `sourceElement`, as links.ts's `api()`: else every navigation stays a load)
  if (!N || !('sourceElement' in (globalThis.NavigateEvent?.prototype ?? {}))) return;
  const s = state(list);
  /** the latest `navigate` event: a history write tells itself from a navigation by it */
  let last = null;
  const on = (e) => {
    last = e;
    if (e.hashChange || e.downloadRequest != null || e.formData || e.navigationType == 'reload') return;
    if (e.destination.sameDocument && e.navigationType != 'traverse') return;
    const from = e.sourceElement;
    if (from && (from.localName == 'form' || from.form || from.matches('[download],[target]:not([target=_self])'))) return;
    if (!e.canIntercept || from?.matches('[rel~=external]')) return;
    const i = { to: e.destination.url, kind: e.navigationType, source: 'event', trigger: from ?? e.info?.[INFO] ?? null, index: e.destination.index, event: e, from: location.href };
    // the position of the entry it leaves, before another is current
    track(s);
    s.at = N.currentEntry?.index;
    const u = new URL(i.to);
    if (u.origin != location.origin) return;
    // the load after a swap that could not: the browser's, once
    if (s.skip == u.href) { s.skip = null; return; }
    // a link the page takes out; a traversal within the page shown (its `$url` entries); a URL the build lists not
    if (i.trigger?.matches?.('[data-sn-swap=off]') || (i.kind == 'traverse' && u.pathname == s.shown) || !pageAt(s.list, u.pathname)) return;
    run(e, i, u);
  };
  /** the navigation again, with what started it (a load, or the swap taking on what it fetched) */
  const go = (to, i) => {
    const r = N.navigate(to, { history: i.kind == 'replace' ? 'replace' : 'push', info: { [INFO]: i.trigger } });
    r.committed?.catch(() => {});
    r.finished?.catch(() => {});
  };
  const run = (e, i, u) => {
    const me = (s.run = {});
    // the swap this navigation takes on (a history write aborted it before the URL committed), or its own
    const held = s.held?.to == i.to ? s.held : undefined, c = held?.c ?? new AbortController();
    let p = held?.p;
    s.held = undefined;
    // aborted by a history write, not by another navigation: the swap goes on; before the URL committed, the
    // navigation again (which takes on what this one fetched), after it a reload
    // (§8zm: removed once the swap is done: a signal that can still abort keeps its listeners, and through this one's
    // scope the swap's commit with the page it replaced, alive as long as the browser keeps the event, one per swap)
    const aborted = () => setTimeout(() => {
      if (s.run !== me || !last?.destination.sameDocument || last.navigationType == 'traverse') return c.abort(GONE);
      if (location.pathname != s.shown) location.reload();
      else { s.held = p && { to: i.to, c, p }; go(i.to, i); }
    });
    e.signal.addEventListener('abort', aborted);
    // a load instead, once
    const fail = () => {
      s.skip = u.href;
      setTimeout(() => (location.href == u.href ? location.reload() : go(u.href, i)));
      throw Error('sinter: loaded instead');
    };
    const ready = () => (p ??= import('./swap-run.js').then((m) => m.prepare(s, i, c.signal)).catch(() => (c.signal.aborted ? null : false)));
    e.intercept({
      scroll: 'manual',
      // focus in a kept element stays there; else the browser resets it, as after a load
      focusReset: document.activeElement?.closest(`[${KEPT}]`) ? 'manual' : 'after-transition',
      // the URL held until the page is ready (not for a traversal, nor a navigation that cannot be canceled)
      ...(i.kind != 'traverse' && e.cancelable ? { async precommitHandler() { if ((await ready()) === false && !e.signal.aborted) fail(); } } : {}),
      async handler() {
        const commit = await ready();
        if (commit === false && !e.signal.aborted) fail();
        if (commit) await commit();
        e.signal.removeEventListener('abort', aborted);
        p = undefined;
      },
    });
  };
  N.addEventListener('navigate', on);
  onEnd(() => N.removeEventListener('navigate', on));
}
