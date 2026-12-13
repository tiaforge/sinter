// @ts-nocheck -- the lean runtime, typed in a later pass
// `data-sn-transition` without sinter's navigation chain (transition.ts does the same through links.ts): the same thing
// on two pages morphs from one into the other across a page load. Only the pair is named, at the last moment: the
// element of the followed link's row on the old page (`pageswap`), the element with the same name on the new one
// (`pagereveal`). What started the navigation is noted here: the last element clicked (a link, or one inside it), or
// the element a `navigate()` ran from (rt.js sets `X.trig`). Pages with `sn-navigate` guards keep sinter's module
// (rt-vt.js), which asks the chain. Page loads get sinter's transition types (vt-types.js). The new page's side
// (`pagereveal`) is rt-reveal.js, which listens from the first render; this one loads with the navigation script.
import { X, onEnd } from './rt.js';
import * as env from './env.js';
import { KEY, ATTR, named, name, types } from './rt-reveal.js';

/** the named element of `a`'s row: the first ancestor that holds any, if exactly one; past a link elsewhere, none */
const ofRow = (a, els) => {
  const href = a.getAttribute('href');
  for (let p = a.parentElement; p; p = p.parentElement) {
    if ([...p.querySelectorAll('a[href]')].some((x) => x.getAttribute('href') != href)) return;
    const inside = els.filter((x) => p.contains(x));
    if (inside.length) return inside.length == 1 ? inside[0] : undefined;
  }
};

export function morph() {
  const N = globalThis.navigation, still = env.reducedMotion;
  const click = (e) => { X.trig = e.target; };
  document.addEventListener('click', click, true);
  onEnd(() => document.removeEventListener('click', click, true));
  // (a swap's moment too: `sn-pageswap`, swap-run.js)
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
  for (const p of ['', 'sn-']) onEnd(env.listen(p + 'pageswap', swap));
}
