// @ts-nocheck -- the lean runtime, typed in a later pass
// `data-sn-transition` without sinter's navigation chain (transition.ts does the same through links.ts): the same thing
// on two pages morphs from one into the other across a page load. Only the pair is named, at the last moment: the
// element of the followed link's row on the old page (`pageswap`), the element with the same name on the new one
// (`pagereveal`). What started the navigation is noted here: the last element clicked (a link, or one inside it), or
// the element a `navigate()` ran from (rt.js sets `X.trig`). Pages with `sn-navigate` guards keep sinter's module
// (rt-vt.js), which asks the chain. Page loads get sinter's transition types (vt-types.js).
import { X, onEnd } from './rt.js';
import * as env from './env.js';
import { vtTypes } from '../vt-types.js';

/** sessionStorage: the name pending for the next page, with the time (transition.ts's, so the two read each other's) */
const KEY = 'sn:vt', MAX = 10_000, ATTR = 'data-sn-vt';

/** a `<custom-ident>` for any name, the same on both pages (transition.ts's `ident`) */
const ident = (v) => {
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return 'sn-' + (h >>> 0).toString(36);
};

/** the named element of `a`'s row: the first ancestor that holds any, if exactly one; past a link elsewhere, none */
const ofRow = (a, els) => {
  const href = a.getAttribute('href');
  for (let p = a.parentElement; p; p = p.parentElement) {
    if ([...p.querySelectorAll('a[href]')].some((x) => x.getAttribute('href') != href)) return;
    const inside = els.filter((x) => p.contains(x));
    if (inside.length) return inside.length == 1 ? inside[0] : undefined;
  }
};

const none = () => {};

export function morph() {
  const N = globalThis.navigation, still = env.reducedMotion;
  const named = () => [...document.querySelectorAll(`[${ATTR}]`)];
  // the class lets the app's CSS style every morph (`::view-transition-group(.sn-transition)`): the names are hashes
  const name = (el, v, vt) => {
    el.style.viewTransitionName = ident(v);
    el.style.setProperty('view-transition-class', 'sn-transition');
    const off = () => { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); };
    vt.finished.then(off, off);
  };
  // (a transition skipped or aborted rejects its promises: unhandled once a script has read it, which `types` does on
  // every pageswap and pagereveal, named element or not; Chromium aborts one when the new page has not opted in yet)
  const quiet = (vt) => { if (vt) for (const k of ['finished', 'ready', 'updateCallbackDone']) vt[k]?.catch(none); };
  /** sinter's transition types for `:active-view-transition-type()` */
  const types = (e, a) => { quiet(e.viewTransition); const t = e.viewTransition?.types; if (t && a) for (const x of vtTypes(a.navigationType, a.from?.index, a.entry?.index)) t.add(x); };
  const click = (e) => { X.trig = e.target; };
  document.addEventListener('click', click, true);
  onEnd(() => document.removeEventListener('click', click, true));
  // (a swap's moments too: `sn-pageswap`, `sn-pagereveal`, swap-run.js)
  const swap = (e) => {
    const a0 = e.activation;
    types(e, a0 && { navigationType: a0.navigationType, entry: a0.entry, from: N?.currentEntry });
    const vt = e.viewTransition;
    if (!vt) return;
    const els = named(), a = X.trig?.closest?.('a[href]');
    let el;
    // a followed link: the named element it is in or holds, else the one of its row
    if (a && a0?.entry?.url == new URL(a.getAttribute('href'), env.href()).href) el = els.find((x) => x.contains(a) || a.contains(x)) ?? ofRow(a, els);
    else if (a0?.navigationType == 'traverse' && els.length == 1) el = els[0];
    X.trig = null;
    const v = still() ? null : el?.getAttribute(ATTR);
    try { v ? env.session()?.setItem(KEY, JSON.stringify({ v, t: env.now() })) : env.session()?.removeItem(KEY); } catch { /* ignored */ }
    if (el && v) name(el, v, vt);
  };
  const reveal = (e) => {
    types(e, N?.activation);
    let v = null;
    try {
      const s = env.session(), p = JSON.parse(s?.getItem(KEY) ?? 'null');
      s?.removeItem(KEY);
      if (p && env.now() - p.t <= MAX) v = p.v;
    } catch { /* ignored */ }
    // one element only: two with one name would end the transition
    const el = v && !still() ? named().find((x) => x.getAttribute(ATTR) == v) : null;
    if (e.viewTransition && el) name(el, v, e.viewTransition);
  };
  for (const p of ['', 'sn-']) { onEnd(env.listen(p + 'pageswap', swap)); onEnd(env.listen(p + 'pagereveal', reveal)); }
}
