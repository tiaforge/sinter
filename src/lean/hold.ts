// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The early-interaction hold as a script of its own: a build of one page with `head: 'async'` has its runtime in the
// page's script, which comes after the markup has painted, so what holds a click or submit made before it (rt.ts
// `early`) is this small script in the head, before the body. The runtime takes `held` as its own list when it runs
// (as it takes the first frame's, ff.ts) and replays each one once its element is bound; this goes on holding, for
// elements not bound yet (`$h`: rt.ts `hand`), until the window's `load`. If the runtime never ran, what is held then
// goes on as the browser would have done it.
//
// The element one is held for is ./share.ts `heldFor`'s, written with `closest` (no marks of a first frame here): a
// submit's nearest `data-sn-submit`; a click's nearest marked element, link, form control or `commandfor` button, held
// if that is a `data-sn-click` (test/lean-hold.test.ts holds the two to the same answers). It imports
// nothing: this is all of the script.
const sn = (globalThis[Symbol.for('sinter')] ??= {}), H = (sn.held = []);
// (`eclick` off, the build's define: no element of the page's markup has a click handler, so only a submit is held)
const T = globalThis.__snNo_eclick ? ['submit'] : ['click', 'submit'];
const hold = (e) => {
  const sub = globalThis.__snNo_eclick || e.type == 'submit', m = e.target.closest?.(sub ? '[data-sn-submit]' : '[data-sn-click],a[href],input,select,textarea,label,[commandfor]');
  if (!m || !(sub || m.hasAttribute('data-sn-click')) || m.$h?.includes(e.type)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  sn.held.push([m, e.type, e.target, e, e.submitter]);
};
const listen = (f) => { for (const t of T) document[f](t, hold, true); };
listen('addEventListener');
addEventListener('load', () => {
  listen('removeEventListener');
  // (taken by the runtime: its own `load` replays what is left)
  if (sn.held == H) for (const [, type, t, e, s] of H.splice(0)) if (t.isConnected) type == 'submit' ? t.requestSubmit(s) : t.dispatchEvent(new e.constructor(type, e));
}, { once: true });
