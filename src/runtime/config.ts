// App-wide configuration and the request middleware helpers. Configuration
// comes only from configure() in JavaScript, never from the DOM.
import { envOf, type Env } from './env.js';
import type { Transport } from './app.js';
import type { Retry } from './request.js';
// the build's: `APIS`, whether it has `sinter({ apis })` (src/runtime/flags.ts)
import * as F from './flags.js';

export type Middleware = (request: Request, next: (request: Request) => Promise<Response>) => Promise<Response>;

export interface Config {
  request: Middleware[];
  sessionProbe: string | null;
  onError: ((error: SinterError, element: Element | null) => void) | null;
  locale: { get(): string; set(locale: string): void } | null;
  urlSchemes: string[];
  origins: string[];
  /** `sinter({ apis })`: each API's name, base and static request settings (the page module sets them, `$apis`) */
  apis: ApiSettings[];
  /** the transport for a `<sn-sync>` stream URL; `undefined` (or no function) means EventSource */
  transport: ((url: string) => Transport | undefined) | null;
  /** `data-sn-confirm`: asks the question; the action runs on true (window.confirm by default) */
  confirm: ((question: string) => boolean | Promise<boolean>) | null;
  /**
   * server validation errors of a failed form action (`request`: what was sent, to tell APIs apart):
   * `{ <control name>: message | message[] }`; null marks no field; undefined leaves it to the default
   * (fields.ts: a 4xx whose JSON body has an `errors` object)
   */
  fieldErrors?: ((error: SinterError, request: { url: string; method: string }) => Record<string, unknown> | null | undefined) | null;
  /** retry policies: `retry({ policies, get })` from `@tiaforge-ui/sinter/retry`; null: nothing is sent again */
  retry: Retry | null;
  /** what `setEnv()` overrides of the default environment (see `envOf`); the testing module sets a whole one */
  env: Partial<Env> | null;
}

export const config: Config = {
  request: [], sessionProbe: null, onError: null, locale: null, urlSchemes: [], origins: [], apis: [], transport: null, retry: null,
  confirm: null, fieldErrors: null, env: null,
};

export function configure(options: Partial<Omit<Config, 'env' | 'apis'>>): void {
  // a typo fails instead of doing nothing, as in `sinter({...})`; `env` is the tests' (`setEnv`), and `apis` the
  // build's (`sinter({ apis })`, which every page module sets after the config module ran): not options
  for (const k in options) if (!(k in config) || k == 'env' || k == 'apis') throw new Error(`configure({ ${k} }) is not an option${k == 'apis' ? ': the APIs are `sinter({ apis })`' : ''}`);
  Object.assign(config, options);
}

/** The tests' seam: overrides parts of the environment (clock, storage, fetch, …); not part of `configure()`. */
export function setEnv(env: Partial<Env> | null): void {
  config.env = env ? { ...config.env, ...env } : null;
}

/**
 * Adds origins to the allowlist (`configure({ origins })` replaces it): the page module calls this
 * with the build's `sinter({ origins })` after the app's config module has run, so an app lists its
 * API origins once, in the Vite config.
 */
export function $origins(list: string[]): void {
  config.origins = [...new Set([...config.origins, ...list])];
}

/** An API of `sinter({ apis })` at runtime: name, base (`''` the page's origin), credentials, static headers, token (src/token.ts). */
export interface ApiSettings {
  n: string; b: string; c?: RequestCredentials; h?: Record<string, string>;
  /** `token`: its storage (`l`ocal, `s`ession) and key, header, what goes before it, the GET paths that need it (absent: all), issue it (`f`), and the sign-in page (`i`) */
  t?: { s: 'l' | 's'; k: string; h: string; p: string; r?: string[]; f?: Record<string, string>; i?: string | LoginRedirectOptions };
}

/** The page module: the build's APIs. */
export function $apis(list: ApiSettings[]): void {
  // a page module of a build with APIs, on a core built without them (the request layer would not send their settings)
  if (!F.APIS) throw Error("sinter: no APIS in this build's core");
  config.apis = list;
}

/** The API of `sinter({ apis })` a URL belongs to: the one with the longest base it starts with. */
export function apiFor(url: string, href: string): ApiSettings | null {
  // a URL on an API at a relative base (`/api`) may come relative: compared as the page resolves it
  url = new URL(url, href).href;
  let best: ApiSettings | null = null, len = -1;
  for (const a of config.apis) {
    const b = new URL(a.b || '/', href).href.replace(/\/$/, '');
    const next = url[b.length];
    if (url.startsWith(b) && (next == null || next == '/' || next == '?' || next == '#') && b.length > len) { best = a; len = b.length; }
  }
  return best;
}

/**
 * The name of the API (`sinter({ apis })`) a request goes to, or null: for a middleware that treats
 * APIs differently, `apiOf(request.url) == 'billing'`, instead of comparing URLs.
 */
export function apiOf(url: string): string | null {
  return apiFor(new URL(url, location.href).href, location.href)?.n ?? null;
}

/** `$error`: a non-2xx response, a network error (status 0), a refused request, or a failed action call (status null). */
export class SinterError extends Error {
  /**
   * @param detail what went wrong in words: the server's message or text, or a thrown error's
   *   message; null when there is none (`message` then falls back to the HTTP status)
   * @param stale the page is out of date: code it loads lazily is gone from the server (a deploy
   *   replaced it), so only a reload helps (docs/lazy.md)
   */
  constructor(readonly status: number | null, readonly body: unknown, message: string, readonly detail: string | null = null, readonly stale: boolean = false) {
    super(message);
    this.name = 'SinterError';
  }
}

const PERSIST_PREFIX = 'sn:';
const RETURN_KEY = 'sn:return';
/** page-load cache entries (`cache` on `<sn-resource>`), in sessionStorage */
export const CACHE_PREFIX = 'sn:c:';
/** next-page data (the `prefetch` feature): requested when a link to another page is about to be followed, in sessionStorage */
export const PREFETCH_PREFIX = 'sn:p:';
/**
 * Marks a next-page prefetch on its way through the middleware chain (a header survives
 * `new Request(req, { headers })`, which middleware uses to add its own). Removed before the
 * request is sent; a prefetch answered with an error rejects there, and `onUnauthorized` passes
 * a marked request by, so no login redirect starts from a request the user did not make.
 */
export const PREFETCH_MARK = 'x-sinter-prefetch';

/** removes every key of `s` under `prefix` (storage failures are ignored) */
export function removeKeys(s: Storage | null, prefix: string) {
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch { /* storage failures are ignored */ }
}

/** Removes the page-load cache and the next-page data; sinter calls it on every 401. */
export function clearCached(env: Env = envOf(config)): void {
  removeKeys(env.session(), CACHE_PREFIX);
  clearPrefetched(env);
}

/** Removes the next-page data; sinter calls it after every mutation, which may have changed it. */
export function clearPrefetched(env: Env): void {
  removeKeys(env.session(), PREFETCH_PREFIX);
}

/**
 * Removes everything sinter stored in the browser for whoever is signed in: the `data-sn-persist`
 * values (`sn:` keys), the page-load cache and the next-page data. An app calls it on sign-in and sign-out.
 */
export function clearStored(): void {
  removeKeys(envOf(config).storage(), PERSIST_PREFIX);
  clearCached();
}

// ---- middleware

/**
 * Adds a header to same-origin requests, or to requests to `options.origin` only: for a value the browser knows
 * (a token from storage). `value` is a string, or a function called for each request, so the value is the current
 * one (a token set after sign-in, also with swapped pages, where the config module does not run again); a
 * function that returns null or undefined sends no header (signed out). A fixed value goes on the API,
 * `sinter({ apis: { … headers } })`.
 */
export function header(name: string, value: string | (() => string | null | undefined), options: { origin?: string } = {}): Middleware {
  return (req, next) => {
    const target = new URL(req.url).origin;
    const allowed = options.origin ? target === new URL(options.origin).origin : target === new URL(envOf(config).href()).origin;
    const v = allowed ? (typeof value == 'function' ? value() : value) : null;
    if (v == null) return next(req);
    const headers = new Headers(req.headers);
    headers.set(name, v);
    return next(new Request(req, { headers }));
  };
}

export function onUnauthorized(handler: (request: Request, response: Response) => Promise<Response>): Middleware {
  return async (req, next) => {
    const res = await next(req);
    return res.status === 401 && !req.headers.has(PREFETCH_MARK) ? handler(req, res) : res;
  };
}

export interface LoginRedirectOptions {
  to: string;
  returnUrl?: { allow: string[]; param?: string };
}

/**
 * Stores the return URL (same-origin, allowlisted prefixes only), clears
 * persisted state, navigates to login and never resolves.
 */
export function loginRedirect(options: LoginRedirectOptions) {
  return (): Promise<Response> => {
    const env = envOf(config), target = signInTarget(options, env.href(), env.session());
    clearStored();
    env.navigate(target);
    return new Promise<Response>(() => {});
  };
}

/**
 * Where `loginRedirect` goes from `href`: `to`, with the return URL stored in `session` (same-origin, under an allowed
 * prefix) and, with `param`, in that query parameter. Also the sign-in guard's (`data-sn-signed-in`), in the early script.
 */
export function signInTarget(o: string | LoginRedirectOptions, href: string, session: Storage | null): string {
  // a path alone (an API's `token.signIn`): the return URL stored, any same-origin path
  const options = typeof o == 'string' ? { to: o, returnUrl: { allow: ['/'] } } : o;
  const here = new URL(href);
  const path = here.pathname + here.search + here.hash;
  let target = options.to;
  if (options.returnUrl && options.returnUrl.allow.some((p) => here.pathname.startsWith(p))) {
    try { session?.setItem(RETURN_KEY, path); } catch { /* ignored */ }
    if (options.returnUrl.param) {
      const u = new URL(options.to, here);
      u.searchParams.set(options.returnUrl.param, path);
      target = u.origin === here.origin ? u.pathname + u.search + u.hash : options.to;
    }
  }
  return target;
}

/** The return URL stored by loginRedirect, if it is same-origin and allowlisted; removes it. */
export function takeReturnUrl(allow: string[]): string | null {
  const env = envOf(config);
  let v: string | null = null;
  try {
    const s = env.session();
    v = s?.getItem(RETURN_KEY) ?? null;
    s?.removeItem(RETURN_KEY);
  } catch { return null; }
  if (!v || !v.startsWith('/') || v.startsWith('//')) return null;
  const u = new URL(v, env.href());
  if (u.origin !== new URL(env.href()).origin) return null;
  return allow.some((p) => u.pathname.startsWith(p)) ? u.pathname + u.search + u.hash : null;
}
