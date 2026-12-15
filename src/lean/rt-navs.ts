// @ts-nocheck -- the lean runtime, typed in a later pass
// The navigation script: what decides on a page's navigations (its swaps, its `sn-navigate` guards, sinter's same-page
// links and transitions where guards are asked, the old page's side of a morph), one classic script of its own that every
// page with any of it shares (vite.ts), loaded once the page has rendered (rt.js `navs`) and kept across swaps as the
// shared runtime is. A build with a page that loads none of it has none.
export { swaps } from './rt-swap.js';
export { morph } from './rt-morph.js';
export { install } from './rt-app.js';
export { nav } from './rt-nav.js';
export { ql } from './rt-ql.js';
export { vt } from './rt-vt.js';
export { swap } from '../swap.js';
