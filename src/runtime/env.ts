// Everything sinter needs from the outside world, in one injectable object, so
// the testing module can drive time, scheduling, navigation and fetch exactly.

export interface Env {
  now(): number;
  setTimeout(fn: () => void, ms: number, kind?: 'debounce' | 'timeout' | 'backoff' | 'clock' | 'task'): unknown;
  clearTimeout(handle: unknown): void;
  queueMicrotask(fn: () => void): void;
  /** the only way sinter navigates */
  navigate(url: string): void;
  /** `navigate(url, { replace: true })`: a navigation that replaces the current entry (`location.replace`) */
  replace(url: string): void;
  fetch(request: Request): Promise<Response>;
  storage(): Storage | null;
  session(): Storage | null;
  /** current location (href) */
  href(): string;
  replaceState(url: string): void;
  /** a new history entry (a `$url` write a user's event caused); absent: `history.pushState` (location.ts) */
  pushState?(url: string): void;
  /** a same-page link's `#hash` (query-links.ts): a fragment navigation in the current entry; absent: `location.replace` */
  fragment?(hash: string): void;
  /** whether an event is the user's (its `$url` writes push a history entry); absent: `isTrusted`. The testing module counts its simulated events */
  trusted?(e: Event): boolean;
  random(): number;
  /** add a window-level listener (pagehide, pageshow, popstate, visibilitychange); returns the remover */
  listen(type: string, fn: (e: Event) => void): () => void;
  /** whether the page was reached by Back or Forward (and the back/forward cache did not serve it); absent: as the browser says */
  traversal?(): boolean;
  /** whether the page is hidden (a background tab, a prerendered page); absent: never */
  hidden?(): boolean;
  /** runs `fn` before the next frame is painted (requestAnimationFrame); absent: changes from server events flush in a microtask */
  frame?(fn: () => void): void;
  /** whether the person asked for less motion; absent: `prefers-reduced-motion: reduce` (transition.ts) */
  reducedMotion?(): boolean;
}

const g = globalThis as typeof globalThis & Window;
const tryGet = (f: () => Storage) => { try { return f(); } catch { return null; } };

/** The environment the runtime uses: the default, with what `setEnv()` (tests) overrides. */
export const envOf = (c: { env: Partial<Env> | null }): Env => (c.env ? { ...defaultEnv, ...c.env } : defaultEnv);

export const defaultEnv: Env = {
  now: Date.now,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
  queueMicrotask: (fn) => queueMicrotask(fn),
  navigate: (url) => g.location.assign(url),
  replace: (url) => g.location.replace(url),
  fetch: (req) => fetch(req),
  storage: () => tryGet(() => g.localStorage),
  session: () => tryGet(() => g.sessionStorage),
  href: () => g.location.href,
  replaceState: (url) => g.history.replaceState(g.history.state, '', url),
  random: Math.random,
  listen: (type, fn) => (g.addEventListener(type, fn), () => g.removeEventListener(type, fn)),
  // visibilitychange fires at the document and bubbles to the window
  hidden: () => g.document?.visibilityState == 'hidden',
  frame: g.requestAnimationFrame ? (fn) => { g.requestAnimationFrame(fn); } : undefined,
};
