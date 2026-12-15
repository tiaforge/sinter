// @ts-nocheck -- the lean runtime, typed in a later pass
// The lean runtime's outside world: the interpreter's `Env` (src/runtime/env.ts), which the testing module sets
// (`setEnv`) to drive time, storage and history. A page's classic script defines `globalThis.__snNo_env`, so each
// of these folds to a one-line wrapper of the browser's own call there. Imported as a namespace: `sys.now()`.
let ENV = null;
/** the testing module's environment; null: the browser's */
export const setEnv = (e) => { ENV = e; };
const ON = !globalThis.__snNo_env;
const g = globalThis;
const tryGet = (f) => { try { return f(); } catch { return null; } };

export const now = () => (ON && ENV ? ENV.now() : Date.now());
/** `kind`: what the testing module's `settle()` runs (`debounce`), or leaves to `advance()` */
export const setTimeout = (fn, ms, kind) => (ON && ENV ? ENV.setTimeout(fn, ms, kind) : g.setTimeout(fn, ms));
export const clearTimeout = (h) => (ON && ENV ? ENV.clearTimeout(h) : g.clearTimeout(h));
export const storage = () => (ON && ENV ? ENV.storage() : tryGet(() => g.localStorage));
/** local storage as `storage()`, but may throw (a refused storage): for callers that read it in a `try` of their own */
export const local = () => (ON && ENV ? ENV.storage() : g.localStorage);
export const session = () => (ON && ENV ? ENV.session() : tryGet(() => g.sessionStorage));
export const href = () => (ON && ENV ? ENV.href() : g.location.href);
export const navigate = (u) => (ON && ENV ? ENV.navigate(String(u)) : g.location.assign(u));
export const replace = (u) => (ON && ENV ? ENV.replace(String(u)) : g.location.replace(u));
export const pushState = (u) => (ON && ENV?.pushState ? ENV.pushState(String(u)) : g.history.pushState(null, '', u));
export const replaceState = (u) => (ON && ENV ? ENV.replaceState(String(u)) : g.history.replaceState(null, '', u));
export const trusted = (e) => (ON && ENV?.trusted ? ENV.trusted(e) : !!e?.isTrusted);
/** a window listener; the remover */
export const listen = (type, fn) => (ON && ENV ? ENV.listen(type, fn) : (g.addEventListener(type, fn), () => g.removeEventListener(type, fn)));
export const random = () => (ON && ENV ? ENV.random() : Math.random());
export const hidden = () => (ON && ENV ? !!ENV.hidden?.() : g.document.visibilityState == 'hidden');
/** the page is reached by Back or Forward (a load the back/forward cache did not serve) */
export const traversal = () => (ON && ENV?.traversal ? !!ENV.traversal() : g.performance?.getEntriesByType?.('navigation')[0]?.type == 'back_forward');
/** the interpreter's `Env`, for sinter's own feature modules (rt-app.js): the testing module's, else the browser's, as above */
export const appEnv = () => (ON && ENV) || { now, setTimeout, clearTimeout, storage, session, href, navigate, replace, pushState, replaceState, trusted, listen, random, hidden, traversal };
/** runs `f` before the next frame is painted; false where no frame comes (a test without frames) */
export const frame = (f) => (ON && ENV ? !!ENV.frame && (ENV.frame(f), true) : (g.requestAnimationFrame(f), true));
/** a fragment navigation in the current entry (`:target`, scroll, focus) */
export const fragment = (h) => (ON && ENV?.fragment ? ENV.fragment(h) : g.location.replace(h));
/** less motion asked for (a test's environment may say) */
export const reducedMotion = () => (ON && ENV?.reducedMotion ? ENV.reducedMotion() : !!g.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/** a test's environment drives this page (what waits for the first render runs at once) */
export const testing = () => ON && !!ENV;
