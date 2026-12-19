// The request core of the next back end (docs/proposals/next-backend.md §1.5): the app's middleware chain, then
// fetch with a timeout; JSON bodies and replies; the API table (base, credentials, static headers); the origin
// allowlist; the error shape (`SinterError`, as main's). Nothing else: the token, retry, versions, refresh, dedupe and
// the inline script's handover are modules of their own that hook in through `R` when a page imports them.
//
// Extension points, in the order a request meets them:
// - `R.wrap`: around a whole send (`(call, go) => …`), outermost first: req-token.ts puts itself first, a retry policy
//   goes after it (each try then carries the token the token wrap set on `call.h`);
// - `R.mw`: the app's middleware (`configure({ request })`);
// - `R.inner`: the back end's own middleware, after the app's and inside the timeout, so it sees the request as it
//   will be sent (handover.ts takes the inline script's response here; a 401 seen here is seen before the app's
//   `onUnauthorized`);
// - then `R.env.fetch`.
// `R.env` is env.ts's functions (so render()'s `setEnv` reaches requests too); a test may replace it whole.

import { clear, href, send as fetch, session, storage, timeout } from './env.js';

export type Middleware = (request: Request, next: (request: Request) => Promise<Response>) => Promise<Response>;

/** An API's token (`sinter({ apis: { <name>: { token } } })`): storage (`l`ocal, `s`ession), key, header, prefix; GET paths that need it (absent: all), responses that issue one (`f`: operation → path in the JSON), sign-in page (`i`). As main's. */
export interface Token { s: 'l' | 's'; k: string; h: string; p: string; r?: string[]; f?: Record<string, string>; i?: unknown }
/** An API of `sinter({ apis })` at runtime: name, base (`''` the page's origin), credentials, static headers, token. */
export interface Api { n: string; b: string; c?: RequestCredentials; h?: Record<string, string>; t?: Token }

/** What the request modules need of the outside world; main's `Env` names, so the back end's environment fits as it is. */
export interface ReqEnv {
  fetch(request: Request): Promise<Response>;
  href(): string;
  setTimeout(fn: () => void, ms: number, kind?: 'timeout'): unknown;
  clearTimeout(handle: unknown): void;
  storage(): Storage | null;
  session(): Storage | null;
}

export interface SendInit {
  method?: string;
  /** JSON-serialized unless FormData or URLSearchParams (sent form-encoded); dropped from a GET */
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal | null | undefined;
  /** `low`: data nobody can see yet */
  priority?: 'low';
  /** retry.ts: the retry policy (`false`: none, the GET policy neither); `stop` ends the tries */
  retry?: string | false;
  stop?: AbortSignal;
  /** a resource's load (res.ts, res-refresh.ts): a 304 to its versioned URL is "unchanged" (res-refresh.ts `W`), as main's (versions.ts); another request's 304 is the error it is */
  v?: 1;
}

/** One send, as the wraps see it: its API, method, absolute URL, the headers it goes with (a wrap may change them before `go`), the caller's init. */
export interface Call { a: Api | null; m: string; u: string; h: Headers; i: SendInit }
export type Wrap = (call: Call, go: () => Promise<Response>) => Promise<Response>;


/** The request modules' state: the extension points above, the API table, the allowed origins, the environment, requests in flight. */
export const R = {
  wrap: [] as Wrap[],
  mw: [] as Middleware[],
  inner: [] as Middleware[],
  apis: [] as Api[],
  /** origins besides the page's that requests may go to (`configure({ origins })`, `sinter({ origins })`) */
  origins: [] as string[],
  env: { fetch, href, setTimeout: timeout, clearTimeout: clear, storage, session } as ReqEnv,
  inflight: 0,
  /** whether a GET of this URL is not sent, signed out (it needs its API's token and none is stored): req-token.ts sets it, res.ts asks */
  so: null as null | ((url: string) => boolean),
};

/**
 * `R` with a draw module (handover.ts sets `ed`, res.ts asks it at a load's start; compiled out without one, `DRAW`):
 * the inline script's entry for a GET of this URL whose body the draw module read (`b`); `u` set once the request
 * took that response (handover.ts)
 */
export type DrawR = typeof R & { ed?: (url: string) => { b?: unknown; u?: 1 } | undefined | false };

export const TIMEOUT = 30_000;

/**
 * `$error`: a non-2xx response, a network error (status 0), a refused request, or a failed action call (status null).
 * `detail`: the server's message or text, or null (`message` then falls back to the HTTP status); `stale`: lazily
 * loaded code is gone from the server (only a reload helps). The same shape as main's.
 */
export class SinterError extends Error {
  // (declared, set by the constructor: no class fields to write out, the same own properties in the same order)
  declare readonly status: number | null;
  declare readonly body: unknown;
  declare readonly detail: string | null;
  declare readonly stale: boolean;
  constructor(status: number | null, body: unknown, message: string, detail: string | null = null, stale = false) {
    super(message);
    Object.assign(this, { status, body, detail, stale, name: 'SinterError' });
  }
}

/**
 * The one abort reason of a page that is gone (disposed, swapped away): every load's controller is aborted with it,
 * so nothing keeps a closure per abort. An `AbortError`, so `isAbort` (and app code) tells it from a failure.
 */
export const GONE = new DOMException('gone', 'AbortError');

export const isAbort = (e: unknown) => (e as Error)?.name == 'AbortError';

export const toError = (e: unknown) => (e instanceof SinterError ? e : new SinterError(0, null, (e as Error)?.message || 'network error'));

/**
 * Removes every entry of the page-load cache (`sn:c:`, res-cache.ts) when `res` is a 401, or without one; returns
 * `res`. On every page that makes requests, as main's `clearCached`: in the terminal (before the app's middleware,
 * which may answer the 401 itself: RealWorld's public reads, sent again without the token) and around the whole send
 * (a 401 the middleware makes).
 */
export const clearCache = <T extends Response | void>(res?: T): T => {
  // (no storage: `length` undefined, nothing to do; session() catches a refused one)
  const s = !res || res.status == 401 ? session() : null, l: string[] = [];
  for (let i = s?.length!; i--;) l.push(s!.key(i)!);
  for (const k of l) k.startsWith('sn:c:') && s!.removeItem(k);
  return res!;
};

/** `list`'s middleware in order, then `end`. */
const chain = (list: Middleware[], end: (r: Request) => Promise<Response>) => list.reduceRight<(r: Request) => Promise<Response>>((next, mw) => (r: Request) => mw(r, next), end);

/** The end of the app's chain: the back end's own middleware and fetch, under the timeout; the caller's abort rejects with its reason. */
async function terminal(req: Request): Promise<Response> {
  const s = req.signal, c = new AbortController(), on = () => c.abort(s.reason), env = R.env;
  // aborted on the way (as fetch would reject; nothing past here, so the handover never answers an aborted request)
  if (s.aborted) throw s.reason;
  s.addEventListener('abort', on);
  const timer = env.setTimeout(() => c.abort(), TIMEOUT, 'timeout');
  try {
    return clearCache(await chain(R.inner, (r) => env.fetch(r))(new Request(req, { signal: c.signal })));
  } catch (e) {
    if (s.aborted) throw s.reason ?? e;
    if (c.signal.aborted) throw new SinterError(0, null, 'request timed out');
    throw toError(e);
  } finally {
    env.clearTimeout(timer);
    s.removeEventListener('abort', on);
  }
}

/** The API a URL belongs to: the one with the longest base it starts with (main's `apiFor`). */
export function apiFor(url: string): Api | null {
  const here = R.env.href();
  url = new URL(url, here).href;
  let best: Api | null = null, len = -1;
  for (const a of R.apis) {
    const b = new URL(a.b || '/', here).href.replace(/\/$/, ''), next = url[b.length];
    if (url.startsWith(b) && (next == null || /[/?#]/.test(next)) && b.length > len) { best = a; len = b.length; }
  }
  return best;
}

/** Sends a request and returns the raw response; a network error, a timeout or a refused origin rejects with SinterError(0), an abort with its reason. */
export async function raw(url: string, init: SendInit = {}): Promise<Response> {
  const here = R.env.href(), t = new URL(url, here);
  if (![here, ...R.origins].some((o) => new URL(o).origin == t.origin)) {
    throw new SinterError(0, null, `request to ${t.origin} refused: origin not allowed`);
  }
  const m = (init.method ?? 'GET').toUpperCase(), h = new Headers(init.headers), a = apiFor(t.href);
  let b = init.body as BodyInit | null | undefined;
  if (b == null || m == 'GET') b = null;
  else if (b instanceof URLSearchParams) {
    b = '' + b;
    h.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
  } else if (!(b instanceof FormData)) {
    b = JSON.stringify(b);
    h.set('Content-Type', 'application/json');
  }
  h.has('Accept') || h.set('Accept', 'application/json');
  if (a?.h) for (const k in a.h) h.has(k) || h.set(k, a.h[k]!);
  // the caller's init gives `signal` and `priority` (what else it holds, Request ignores); `credentials` left undefined
  // is as if absent: `same-origin`
  // a write outlives the page (a navigation right after a click must not cancel it); keepalive bodies are limited to
  // 64 KiB, so larger ones and uploads go without it
  const keepalive = m != 'GET' && m != 'HEAD' && (b == null || (typeof b == 'string' && new Blob([b]).size < 60_000));
  const once = () => chain(R.mw, terminal)(new Request(t, { ...init, method: m, headers: h, body: b, credentials: a?.c, keepalive } as RequestInit));
  const call: Call = { a, m, u: t.href, h, i: init };
  R.inflight++;
  try {
    return clearCache(await R.wrap.reduceRight<() => Promise<Response>>((go, w) => () => w(call, go), once)());
  } catch (e) {
    throw isAbort(e) ? e : toError(e);
  } finally {
    R.inflight--;
  }
}

/** 204 or empty → null; a JSON content type → parsed; anything else → text. */
export async function parseBody(res: Response): Promise<unknown> {
  const text = res.status == 204 ? '' : await res.text();
  if (!text) return null;
  if (!/[/+]json\b/i.test(res.headers.get('Content-Type') ?? '')) return text;
  try { return JSON.parse(text); } catch { throw new SinterError(res.status, text, 'invalid JSON'); }
}

/** The parsed body of a response; rejects with SinterError unless it is 2xx (`detail`: the server's text or `message` / `error`). */
export async function readBody(res: Response): Promise<unknown> {
  const body: any = await parseBody(res);
  if (!res.ok) {
    const m = typeof body == 'string' ? body.length < 200 && body.trim() : body?.message ?? body?.error;
    const detail = typeof m == 'string' && m ? m : null;
    throw new SinterError(res.status, body, detail ?? `${res.status} ${res.statusText}`.trim(), detail);
  }
  return body;
}

/** Sends a request and returns the parsed body; rejects with SinterError (or the abort's reason). */
export const send = async (url: string, init?: SendInit): Promise<unknown> => readBody(await raw(url, init));
