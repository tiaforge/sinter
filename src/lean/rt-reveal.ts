// @ts-nocheck -- the lean runtime, typed in a later pass
// `data-sn-transition`, the new page's side: at `pagereveal` (a page load's, the first render) the element with the name
// the old page left in sessionStorage is named, so the browser morphs into it, and the transition gets sinter's types.
// Apart from rt-morph.js (the old page's side, `pageswap`, which loads with the navigation script after the first
// render): this one must listen before the page's first render. A swap's moment (`sn-pagereveal`, swap-run.js) too.
import * as env from './env.js';
import { vtTypes } from '../vt-types.js';
import { onEnd, morphNow } from './rt.js';

/** sessionStorage: the name pending for the next page, with the time (transition.ts's, so the two read each other's) */
export const KEY = 'sn:vt', MAX = 10_000, ATTR = 'data-sn-vt';

/** a `<custom-ident>` for any name, the same on both pages (transition.ts's `ident`) */
const ident = (v) => {
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return 'sn-' + (h >>> 0).toString(36);
};
const none = () => {};

export const named = () => [...document.querySelectorAll(`[${ATTR}]`)];
// the class lets the app's CSS style every morph (`::view-transition-group(.sn-transition)`): the names are hashes
export const name = (el, v, vt) => {
  el.style.viewTransitionName = ident(v);
  el.style.setProperty('view-transition-class', 'sn-transition');
  const off = () => { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); };
  vt.finished.then(off, off);
};
// (a transition skipped or aborted rejects its promises: unhandled once a script has read it, which `types` does on
// every pageswap and pagereveal, named element or not; Chromium aborts one when the new page has not opted in yet)
const quiet = (vt) => { if (vt) for (const k of ['finished', 'ready', 'updateCallbackDone']) vt[k]?.catch(none); };
/** sinter's transition types for `:active-view-transition-type()` */
export const types = (e, a) => { quiet(e.viewTransition); const t = e.viewTransition?.types; if (t && a) for (const x of vtTypes(a.navigationType, a.from?.index, a.entry?.index)) t.add(x); };

/**
 * the new page's side of a morph; `load`: a page load's `pagereveal` only (a page whose `sn-navigate` guards keep sinter's
 * transition module, which takes the swaps' moments once the navigation script has run)
 */
export function reveal(load) {
  const N = globalThis.navigation, still = env.reducedMotion;
  const on = (e) => {
    // a page load's types (`navigation.activation`); a swap's moment has them already, from the swap's own transition
    // (the activation is the document's first load's, not the swap's: `sn-push` on a Back)
    types(e, e.type == 'pagereveal' ? N?.activation : null);
    let v = null;
    try {
      const s = env.session(), p = JSON.parse(s?.getItem(KEY) ?? 'null');
      s?.removeItem(KEY);
      if (p && env.now() - p.t <= MAX) v = p.v;
    } catch { /* ignored */ }
    // (a page load's moment can come before the parser is past the element: bound now)
    if (v && e.type == 'pagereveal' && document.readyState == 'loading') morphNow();
    // one element only: two with one name would end the transition
    const el = v && !still() ? named().find((x) => x.getAttribute(ATTR) == v) : null;
    if (e.viewTransition && el) name(el, v, e.viewTransition);
  };
  for (const p of load ? [''] : ['', 'sn-']) onEnd(env.listen(p + 'pagereveal', on));
}
