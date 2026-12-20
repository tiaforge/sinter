// The environment seam of the next back end (docs/proposals/next-backend.md §1.1, §4.1): time, timers, frames,
// storage, history, fetch. One function per capability, each the browser's own unless `setEnv()` gave an override,
// so a module ships only the capabilities it calls (tree shaking) and render()'s fake clock, storage and history
// (the `Env` shape main's runtime uses too, types.ts) drive the runtime unchanged.
import type { Env } from './types.js';

export type { Env };

/** The overrides in force: render() sets them (a whole `Env`, or a part); empty in a browser. */
export const env: Partial<Env> = {};

/** Replaces the overrides (null: none, the browser's own again). */
export const setEnv = (e: Partial<Env> | null): void => {
  for (const k in env) delete env[k as keyof Env];
  Object.assign(env, e);
};

const g = globalThis as typeof globalThis & Window & { sn$t?: number };

declare const __SN_CLOCK__: boolean | undefined;
/**
 * Whether the page's draw module reads the clock (`self.sn$t`): the build defines `__SN_CLOCK__` for each page's bundle
 * (build/plugin.ts), false for a page without a draw or whose draw reads no time, so `now`'s handover and dom.ts's reset
 * go from that page; unbundled (render(), dev) they are in, inert without `sn$t`.
 */
export const CLOCK = typeof __SN_CLOCK__ == 'undefined' || __SN_CLOCK__;
/**
 * The time now; during the paint pass of a page whose drawing the runtime adopts, the drawing's (`self.sn$t`, set by
 * the draw module as it draws, cleared by dom.ts `drawn`'s `p.dz` at the end of that pass: CONTRACT.md "Draw pass"), so
 * `$meta.<name>.loadedAt` and `$now` are the values the draw wrote.
 */
export const now = (): number => (CLOCK && g.sn$t) || (env.now ? env.now() : Date.now());
export const timeout = (fn: () => void, ms = 0, kind?: Parameters<Env['setTimeout']>[2]): unknown =>
  env.setTimeout ? env.setTimeout(fn, ms, kind) : setTimeout(fn, ms);
export const clear = (h: unknown): void => (env.clearTimeout ? env.clearTimeout(h) : clearTimeout(h as number));
export const micro = (fn: () => void): void => (env.queueMicrotask ? env.queueMicrotask(fn) : queueMicrotask(fn));
/**
 * Runs `fn` before the next frame is painted. Overrides without `frame` (main's testing env has none) have no
 * frames: their timer runs it, so a fake clock drives it.
 */
export const frame = (fn: () => void): unknown =>
  env.frame ? env.frame(fn) : env.setTimeout ? timeout(fn, 0, 'task') : requestAnimationFrame(fn);
export const send = (r: Request): Promise<Response> => (env.fetch ? env.fetch(r) : fetch(r));
const store = (f: () => Storage): Storage | null => { try { return f(); } catch { return null; } };
export const storage = (): Storage | null => (env.storage ? env.storage() : store(() => g.localStorage));
export const session = (): Storage | null => (env.session ? env.session() : store(() => g.sessionStorage));
export const href = (): string => (env.href ? env.href() : g.location.href);
export const navigate = (url: string): void => (env.navigate ? env.navigate(url) : g.location.assign(url));
export const replace = (url: string): void => (env.replace ? env.replace(url) : g.location.replace(url));
export const replaceState = (url: string): void => (env.replaceState ? env.replaceState(url) : g.history.replaceState(g.history.state, '', url));
export const pushState = (url: string): void => (env.pushState ? env.pushState(url) : g.history.pushState(null, '', url));
export const random = (): number => (env.random ? env.random() : Math.random());
/** Adds a window-level listener (pagehide, pageshow, popstate, online, visibilitychange); returns the remover. */
export const listen = (type: string, fn: (e: Event) => void): (() => void) =>
  env.listen ? env.listen(type, fn) : (g.addEventListener(type, fn), () => g.removeEventListener(type, fn));
export const hidden = (): boolean => (env.hidden ? env.hidden() : g.document?.visibilityState == 'hidden');
