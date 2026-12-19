// The app-facing API of the next back end (docs/proposals/next-backend.md §1.7): what `@tiaforge-ui/sinter` is
// resolved to under `backend: 'next'`, with main's signatures (src/index.ts), so an app's config module and islands
// do not change. Small and tree-shaken: each export pulls in only what it uses. What it wires lives elsewhere: the
// middleware and origins in req.ts (`R.mw`, `R.origins`), what a token change clears in stored.ts (req-token.ts's
// `T.changed`). A failed load's report (`sn-error`, `onError`) is fail.ts's (task 1.12: the rest module's). No
// top-level statement.
//
// The formatters `date`, `relative`, `number`, `bytes` are helpers.ts's (task 1.8): `configure({ locale })` is their
// locale (`L.get`). A resource's writes (`upsert`, `merge`, `remove`), `request()` and `optimistic()` (task 1.11) are
// api-writes.ts's, through `W`: items.ts and res-optimistic.ts would otherwise ride along in every page whose app code
// calls `instance()` (RealWorld's islands do, for reads), in its first render. The build imports api-writes.ts with an
// app module that calls one of them (src/next/build/plugin.ts `writesHook`); render() always does. Not here yet (later
// phases; each throws a clear error if called): `subscribe` (phase 3, with the streams' changes); the
// `/retry`, `/ws`, `/messages` entries are modules of their own (phases 2 and 3). `configure()` keeps every option
// main has (and `early`, §3.1), stored in `cfg` for the modules that read them (sync.ts: `transport`, `sessionProbe`;
// retry.ts, act.ts, …). `on(event, fn)` is api-on.ts's (app code's server-event listeners, sync.ts delivers them).
//
// Types only from main (the imports rule allows them): the ones app code names (`CallContext`, `Transport`,
// `Change`, `Meta`) are main's own, so a JSDoc `@type` in an app checks the same on both back ends.
import type { CallContext, Transport } from '../../runtime/app.js';
import type { Change, Meta, Resource as StoreResource } from '../../runtime/store.js';
import { schemesOf, STYLE_BAD, urlAllowed } from '../../shared/safe.js';
import type { Page } from './core.js';
import { schemes } from './dom.js';
import { href, navigate as go, replace, session, storage } from './env.js';
import { R, SinterError, apiFor, type Api, type Middleware, type SendInit, type Token } from './req.js';
import { L } from './helpers.js';
import { pages, type Res } from './res.js';
import { clearStored } from './stored.js';

export { SinterError, clearStored };
export { date, relative, number, bytes } from './helpers.js';
export type { CallContext, Change, Meta, Middleware, Transport };

/** `configure({ early })` (§3.1): the middleware passes the inline script's GETs on unchanged, or only adds these constant headers. */
export type Early = { safe: true } | { headers: Record<string, string> };

export interface LoginRedirectOptions {
  to: string;
  returnUrl?: { allow: string[]; param?: string };
}

/** The app's configuration (main's `Config`, plus `early`). */
export interface Config {
  request: Middleware[];
  sessionProbe: string | null;
  onError: ((error: SinterError, element: Element | null) => void) | null;
  locale: { get(): string; set(locale: string): void } | null;
  urlSchemes: string[];
  origins: string[];
  transport: ((url: string) => Transport | undefined) | null;
  confirm: ((question: string) => boolean | Promise<boolean>) | null;
  fieldErrors?: ((error: SinterError, request: { url: string; method: string }) => Record<string, unknown> | null | undefined) | null;
  /** `retry({ … })` of `@tiaforge-ui/sinter/retry` */
  retry: object | null;
  early: Early | null;
}

/** The configuration in force: `configure()` writes it, the modules that use an option read it. */
export const cfg: Config = {
  request: [], sessionProbe: null, onError: null, locale: null, urlSchemes: [], origins: [], transport: null,
  confirm: null, fieldErrors: null, retry: null, early: null,
};

/**
 * Configures the app (main's options; `apis` and `origins` of the build come from `sinter({ … })`). `request` replaces
 * the middleware; `origins` are added to the allowlist (the page code adds the build's, before or after: the union);
 * `early` declares what the middleware does to the inline script's requests (the build reads it statically).
 */
export function configure(options: Partial<Config>): void {
  for (const k in options) if (!(k in cfg)) throw Error(`configure({ ${k} }) is not an option${k == 'apis' ? ': the APIs are `sinter({ apis })`' : ''}`);
  const e: any = options.early;
  if (e && (e.safe !== true) == !e.headers) throw Error('configure({ early }) is { safe: true } or { headers: { … } }');
  Object.assign(cfg, options);
  if (options.request) R.mw = [...options.request];
  if (options.origins) R.origins = [...new Set([...R.origins, ...options.origins])];
  // the formatters' locale (helpers.ts): the app's source wins over the page's `$lang`
  if (options.locale !== undefined) { const l = options.locale; L.get = l ? () => l.get() : undefined; }
  // the schemes dom.ts's `attr` (and `attrAllowed`) allows: main's default and these (replaced, as main's option)
  if (options.urlSchemes) { schemes.clear(); for (const x of schemesOf(options.urlSchemes)) schemes.add(x); }
}

// ---- the instance

/** A resource as the app sees it (main's `Resource`): its data, status and the store's changes. */
export type Resource<T extends object = any> = Pick<StoreResource<T>, 'name' | 'meta' | 'key' | 'isCollection' | 'get' | 'has' | 'all' | 'value'
  | 'replace' | 'upsert' | 'merge' | 'remove' | 'refresh' | 'subscribe' | 'keyOf'>;

/** What `instance(root)` gives app code: the root, the page scope and its resources. */
export interface App {
  readonly root: Document | Element;
  /** the page scope: `$r`, `$meta`, … */
  readonly page: any;
  resource<T extends object = any>(name: string): Resource<T>;
  /** a request through the app's middleware (main's `app.request`) */
  request(url: string, init?: SendInit): Promise<unknown>;
  /** `change` (writes to resources) shown at once as an optimistic layer: kept when `run()` resolves, rolled back when it throws */
  optimistic<T>(change: () => void, run: () => Promise<T>): Promise<T>;
  /**
   * `fn` for each server event `event` of the page's streams (`<sn-sync>`), mapped or not; returns the remover
   * (api-on.ts, which the build imports with an app module that calls `.on(`: kept on the page, `sl`; sync.ts
   * subscribes the name on every connect, and at once on an open one)
   */
  on(event: string, fn: (payload: any) => void): () => void;
}

/** A call of something the next back end does not have yet. */
const later = (what: string) => (): never => { throw Error(`sinter: ${what} is not in the next back end yet`); };

/** What api-writes.ts gives: a resource's writes (items.ts), `request` (req.ts `send`), `optimistic` (res-optimistic.ts). */
export interface Writes {
  u(r: Res, x: any): void;
  m(r: Res, k: any, f: any): void;
  x(r: Res, k: any): void;
  q(url: string, init?: SendInit): Promise<unknown>;
  o<T>(pg: Page, change: () => void, run: () => Promise<T>): Promise<T>;
}
/** api-writes.ts's functions, once it is imported (`w`). */
export const W: { w?: Writes } = {};
declare const __SN_DEV__: boolean | undefined;
/**
 * api-writes.ts's functions, or a clear error (why it is missing in a dev build only: a build imports the module with
 * an app module that calls one of them, so a production page that throws this has a build problem, not an app one).
 */
const w = (what: string): Writes => {
  if (!W.w) throw Error(`sinter: ${what} needs @tiaforge-ui/sinter/next/api-writes${typeof __SN_DEV__ == 'undefined' || __SN_DEV__ ? ' (the build imports it with an app module that calls it)' : ''}`);
  return W.w;
};

/** The app's view of resource `r` (read, reload, replace, write). */
function view(r: Res): Resource {
  const key = r.o.k ?? null, list = () => (key ? r.data as any[] : []),
    keyOf = (x: any): string => (typeof x == 'string' ? x : (key ?? []).map((f) => x[f]).join('\x1f')),
    get = (k: any) => (key ? list().find((x) => keyOf(x) == keyOf(k)) : r.data ?? void 0);
  return {
    name: r.name, meta: r.meta as Meta, key, isCollection: !!key, keyOf, get,
    has: (k) => get(k) !== void 0,
    all: list,
    value: () => r.data,
    // copy-on-write: a new list, one row per key (a duplicate replaces the first), as a load stores it
    replace: (d) => r.set(key ? [...new Map((Array.isArray(d) ? d : []).map((x) => [keyOf(x), x])).values()] : d, r.meta.total),
    refresh: () => r.load(),
    // (items.ts's: cleaned of `__proto__` / `constructor` / `prototype` there, under optimistic layers)
    upsert: (x) => w('resource().upsert()').u(r, x), merge: (k, f) => w('resource().merge()').m(r, k, f), remove: (k) => w('resource().remove()').x(r, k),
    subscribe: later('resource().subscribe()'),
  };
}

/** The page mounted on `root` (the document, or render()'s element); throws if none. */
export function instance(root: Document | Element): App {
  const pg: Page | undefined = pages.get(root);
  // (only pages with resources are found: nothing else of an instance is for app code yet)
  if (!pg) throw Error('sinter: not mounted');
  return {
    root, page: pg.$,
    resource(name) {
      const r: Res | undefined = (pg as any).rs[name];
      if (!r) throw Error(`sinter: no resource ${name}`);
      return view(r);
    },
    request: (u, i) => w('request()').q(u, i),
    optimistic: (c, run) => w('optimistic()').o(pg, c, run),
    // `on` (api-on.ts's, imported with an app module that calls it; it finds the page by `root`): kept on `pages`, which
    // this reads anyway (`W` here renames the build's names: bytes)
    ...((pages as { n?: Pick<App, 'on'> }).n as Pick<App, 'on'>),
  };
}

// ---- navigation and the token

/** Goes to `url` (a new history entry, or with `replace` this one). */
export function navigate(url: string, o?: { replace?: boolean }): void {
  // the navigation chain of the page shown (nav.ts), if it has one
  const c = (globalThis as any).sn$c;
  c ? c.n(url, o) : o?.replace ? replace(url) : go(url);
}

const tokenStore = (t: Token) => (t.s == 's' ? session : storage)();
const tokenOf = (url: string) => apiFor(url)?.t;

/** Whether the API of `url` has a token and one is stored (main's token hook `signedIn`; for runtime modules). */
export const signedIn = (url: string): boolean => {
  const t = tokenOf(url);
  try { return !!t && !!tokenStore(t)?.getItem(t.k); } catch { return false; }
};

/**
 * Sends the visitor to the sign-in page of the API of `url` (its token's `signIn`), as `loginRedirect` does: the return
 * URL stored, what sinter kept dropped. False when that API has none (main's token hook `signIn`: an action's 401).
 */
export const signIn = (url: string): boolean => {
  const i = tokenOf(url)?.i as string | LoginRedirectOptions | undefined;
  if (!i) return false;
  const u = signInTarget(i, href(), session());
  clearStored();
  go(u);
  return true;
};

/** Signs out as `signOut()` in a handler does: every API's token goes, with what sinter kept; their resources load again, signed out. */
export function signOut(): void {
  for (const a of R.apis) if (a.t) try { tokenStore(a.t)?.removeItem(a.t.k); } catch { /* refused */ }
  clearStored();
  for (const pg of pages.values()) for (const r of Object.values((pg as any).rs as Record<string, Res>)) if (r.u && apiFor(r.u)?.t) void r.load();
}

// ---- middleware helpers

/**
 * Adds a header to same-origin requests, or to requests to `options.origin` only. `value`: a string, or a function
 * called for each request (null or undefined: no header).
 */
export function header(name: string, value: string | (() => string | null | undefined), options: { origin?: string } = {}): Middleware {
  return (req, next) => {
    const v = new URL(req.url).origin == new URL(options.origin ?? href()).origin ? (typeof value == 'function' ? value() : value) : null;
    if (v == null) return next(req);
    const h = new Headers(req.headers);
    h.set(name, v);
    return next(new Request(req, { headers: h }));
  };
}

/** Calls `handler` for a 401 response (not for next-page data the visitor did not ask for). */
export function onUnauthorized(handler: (request: Request, response: Response) => Promise<Response>): Middleware {
  return async (req, next) => {
    const res = await next(req);
    return res.status == 401 && !req.headers.has('x-sinter-prefetch') ? handler(req, res) : res;
  };
}

const RETURN = 'sn:return';

/**
 * Where a sign-in goes from `here`: `to`, with the return URL stored in `s` (same-origin, under an allowed prefix) and,
 * with `param`, in that query parameter. A path alone: the return URL stored, any same-origin path.
 */
export function signInTarget(o: string | LoginRedirectOptions, here: string, s: Storage | null): string {
  const { to, returnUrl: r } = typeof o == 'string' ? { to: o, returnUrl: { allow: ['/'] } as LoginRedirectOptions['returnUrl'] } : o;
  const h = new URL(here), path = h.pathname + h.search + h.hash;
  if (!r || !r.allow.some((p) => h.pathname.startsWith(p))) return to;
  try { s?.setItem(RETURN, path); } catch { /* refused */ }
  if (!r.param) return to;
  const u = new URL(to, h);
  u.searchParams.set(r.param, path);
  return u.origin == h.origin ? u.pathname + u.search + u.hash : to;
}

/** A middleware's handler (for `onUnauthorized`): stores the return URL, clears what sinter kept, goes to sign in; never resolves. */
export function loginRedirect(options: LoginRedirectOptions) {
  return (): Promise<Response> => {
    const u = signInTarget(options, href(), session());
    clearStored();
    go(u);
    return new Promise<Response>(() => {});
  };
}

/** The return URL `loginRedirect` stored, if it is same-origin and under an allowed prefix; removes it. */
export function takeReturnUrl(allow: string[]): string | null {
  let v: string | null;
  try {
    const s = session();
    v = s?.getItem(RETURN) ?? null;
    s?.removeItem(RETURN);
  } catch { return null; }
  if (!v || v[0] != '/' || v[1] == '/') return null;
  const here = href(), u = new URL(v, here);
  return u.origin == new URL(here).origin && allow.some((p) => u.pathname.startsWith(p)) ? u.pathname + u.search + u.hash : null;
}

/** The name of the API (`sinter({ apis })`) a request goes to, or null. */
export const apiOf = (url: string): string | null => apiFor(url)?.n ?? null;

// ---- for component scripts that write elements themselves (docs/islands.md)

/** Whether `value` may be written to attribute `name` of `el`, as `data-sn-attr` would write it. */
export const attrAllowed = (el: Element, name: string, value: string): boolean => urlAllowed(el, name, value, document.baseURI, schemes);

/** Whether `value` may be set as a style property, as `data-sn-style` would set it. */
export const styleAllowed = (value: string): boolean => !STYLE_BAD.test(value);

// ---- for generated page code

/**
 * The page's API table and the build's origins (main's `$apis(...)` and `$origins(...)` in its page module): the
 * generator writes it first in the mount of a page that requests (CONTRACT.md); the origins join the allowlist.
 */
export function $apis(table: Api[], origins: string[] = []): void {
  R.apis = table;
  if (origins.length) R.origins = [...new Set([...R.origins, ...origins])];
}
