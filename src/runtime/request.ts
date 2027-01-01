// The request layer: every request (resources, actions, the session probe,
// islands) goes through one middleware chain, then fetch with a timeout. Nothing
// is sent again unless a retry policy says so (`configure({ retry })`, the retry module).
import { apiFor, clearCached, clearPrefetched, config, PREFETCH_MARK, SinterError, type ApiSettings, type Middleware } from './config.js';
import type { Env } from './env.js';
import type { App, ResourceLoader } from './app.js';
import { takeEarly } from './handoff.js';
import * as F from './flags.js';

/** how long a read waits, and each try of a write that a retry policy sends again; any other write waits for its answer */
export const TIMEOUT = 30_000;

export interface SendInit {
  method?: string;
  /** JSON-serialized unless FormData, a Blob or File (sent as it is, with its type) or URLSearchParams (sent form-encoded) */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal | undefined;
  /** `low`: the browser schedules it after the default-priority requests (data nobody can see yet) */
  priority?: 'low' | undefined;
  /**
   * The retry policy (the retry module): a policy name, or `false` for none. A write without one is
   * sent once; a GET without one uses the policy `retry.get` names, if any.
   */
  retry?: string | false | undefined;
  /** a request that only loads data, whatever its method (a POST resource): it has the time limit. @internal */
  read?: boolean;
  /** a write's retry: no further try once this aborts (a newer `latest` trigger replaced it); a running try is never aborted */
  stop?: AbortSignal;
}

/**
 * What the retry module gives `configure({ retry })`: `wrap` returns the function that sends a
 * request (`once`, a try through the whole middleware chain) as the policy says, or null when no
 * policy applies; for a write it adds the idempotency key to `headers`.
 */
export interface Retry {
  wrap(method: string, url: string, init: SendInit, headers: Headers, layer: RequestLayer, env: Env): ((once: () => Promise<Response>) => Promise<Response>) | null;
  has(name: string): boolean;
}

export interface RequestLayer {
  /** Sends a request and returns the parsed body; rejects with SinterError. */
  send(url: string, init?: SendInit): Promise<unknown>;
  /** Sends a request and returns the raw response; network errors reject with SinterError(0). */
  raw(url: string, init?: SendInit): Promise<Response>;
  /** Requests in flight. */
  readonly inflight: number;
  /** mutations (not GET/HEAD) settled so far, and in flight: a prefetch that overlapped one is dropped */
  readonly writes: number;
  readonly writing: number;
  /** requests in flight that wait between retries (no try is running), for the testing module's settle; set by the retry module */
  waiting?: number;
  /** with swaps on (prefetch.ts): each prefetch as it is sent, the middleware run: its request, its response, what aborts it */
  ahead?: ((req: Request, res: Promise<Response>, c: AbortController) => void) | undefined;
  /** dev builds: retries are logged here */
  log?: ((message: string) => void) | undefined;
  /** dev builds: a request the early script sent, changed by a middleware, so sent again */
  resent?: ((url: string) => void) | undefined;
}

/** What src/token.ts gives the request layer and the loaders, for an app whose APIs have a token (`$tokens()`). */
export interface TokenHooks {
  /** signed out: a load of `l` (its request `req`, page `m`) that needs the token is not sent, and the resource is loaded, empty, now (true) */
  skip(l: ResourceLoader, req: string, m: unknown): boolean;
  /** sends a request of API `a` (`go`, the whole chain) with its token in `headers`, and reads what the response says of it */
  send(a: ApiSettings, method: string, url: string, headers: Headers, go: () => Promise<Response>, env: Env): Promise<Response>;
  /** whether a token is stored for the API of `url`: a resource embedded signed out (`ResourceDef.so`) is then requested, its embedded data not used */
  signedIn(url: string, env: Env): boolean;
  /** an action's 401 that nothing on the page showed: to the sign-in page of the URL's API, if it has one (true) */
  signIn(url: string, env: Env): boolean;
  /** removes every API's token, and what the page kept with it; `app`'s resources of those APIs load again */
  signOut(env: Env, app?: App): void;
}
/** set by `$tokens()` (src/token.ts); unset in apps without a token. `out`: `signOut()` ran on this page, so its sign-in guard (src/signed-in.ts) leaves the visitor to the handler. `keep`: the guard's, called for an action's 401 that the page shows: the visitor stays */
export const tokens: { on?: TokenHooks; out?: boolean; keep?: () => void } = {};

export const isAbort = (e: unknown) => (e as Error)?.name == 'AbortError';

export const toError = (e: unknown) => (e instanceof SinterError ? e : new SinterError(0, null, (e as Error)?.message || 'network error'));

export function createRequestLayer(env: Env, chain: Middleware[]): RequestLayer {
  let inflight = 0, writes = 0, writing = 0;

  const terminal = async (req: Request, waits: boolean): Promise<Response> => {
    const signal = req.signal, c = new AbortController(), abort = () => c.abort(signal.reason);
    signal.aborted ? abort() : signal.addEventListener('abort', abort);
    const timer = waits ? 0 : env.setTimeout(() => c.abort(), TIMEOUT, 'timeout');
    try {
      const ahead = req.headers.has(PREFETCH_MARK);
      let out = req;
      if (ahead) (out = new Request(req)).headers.delete(PREFETCH_MARK);
      // the response the early file already requested for exactly this request, else a fetch; a
      // failed early request fails this one (a retry policy's next try fetches: it is taken once)
      const early = ahead || !F.EARLY_REQ ? undefined : takeEarly(req, c.signal);
      if (early === null) layer.resent?.(req.url);
      const sent = early || env.fetch(new Request(out, { signal: c.signal }));
      if (F.SWAP && ahead) layer.ahead?.(out, sent, c);
      const res = await sent;
      // the session is gone: cached data must not outlive it, whatever the app does next
      if (res.status == 401) clearCached(env);
      if (ahead && !res.ok) throw new SinterError(res.status, null, 'prefetch failed');
      return res;
    } catch (e) {
      if (signal.aborted) throw signal.reason ?? e;
      if (c.signal.aborted) throw new SinterError(0, null, 'request timed out');
      throw toError(e);
    } finally {
      env.clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };

  async function raw(url: string, init: SendInit = {}): Promise<Response> {
    const target = new URL(url, env.href());
    if ([env.href(), ...config.origins].every((o) => new URL(o).origin != target.origin)) {
      throw new SinterError(0, null, `request to ${target.origin} refused: origin not allowed`);
    }
    const method = (init.method ?? 'GET').toUpperCase(), headers = new Headers(init.headers);
    let body = init.body as BodyInit | undefined;
    // sent as they are, typed by the browser
    const files = body instanceof FormData || body instanceof Blob;
    if (body == null || method == 'GET') body = undefined;
    else if (body instanceof URLSearchParams) {
      body = body.toString();
      headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
    } else if (!files) {
      body = JSON.stringify(body);
      headers.set('Content-Type', 'application/json');
    }
    headers.has('Accept') || headers.set('Accept', 'application/json');
    // `sinter({ apis })`: the API's credentials and static headers, before the middleware sees the request (only in a
    // build with APIs, `APIS`: the page modules' `$apis` is their only source)
    const api = F.APIS && config.apis.length ? apiFor(target.href, env.href()) : null;
    if (F.APIS && api?.h) for (const k in api.h) headers.has(k) || headers.set(k, api.h[k]!);
    const credentials = (F.APIS && api?.c) || 'same-origin';
    const write = method != 'GET' && method != 'HEAD';
    // mutations outlive the page: a navigation right after a click must not cancel the write
    // (keepalive bodies are limited to 64 KiB; larger ones and uploads go without it)
    const keepalive = write && (body == null || (typeof body == 'string' && bytes(body) < 60_000));
    // no retry module configured: sent once (dev builds warn about a `data-sn-retry` naming no policy)
    const retry = init.retry === false ? null : config.retry?.wrap(method, url, init, headers, layer, env);
    // giving up on a write does not stop the server: it waits for its answer, unless a limit is what starts its next try.
    // Files take as long as they take, and fetch does not tell whether they move
    const waits = files || (write && !init.read && !retry);
    const run = chain.reduceRight<(r: Request) => Promise<Response>>((next, mw) => (r) => mw(r, next), (r) => terminal(r, waits));
    const once = async () => {
      const res = await run(new Request(target, { method, headers, body, credentials, signal: init.signal, keepalive, priority: init.priority } as RequestInit));
      // also a 401 that middleware answered itself (fetch above clears before onUnauthorized runs)
      if (res.status == 401) clearCached(env);
      return res;
    };
    inflight++;
    if (write) writing++;
    try {
      const go = () => (retry ? retry(once) : once());
      // the API's token, read now (src/token.ts)
      return await (F.TOKEN && api?.t && tokens.on ? tokens.on.send(api, method, target.href, headers, go, env) : go());
    } catch (e) {
      throw isAbort(e) ? e : toError(e);
    } finally {
      inflight--;
      // what a mutation changed is not what was prefetched before it
      if (write) { writing--; writes++; clearPrefetched(env); }
    }
  }

  async function send(url: string, init?: SendInit): Promise<unknown> {
    return readBody(await raw(url, init));
  }

  const layer: RequestLayer = { send, raw, get inflight() { return inflight; }, get writes() { return writes; }, get writing() { return writing; } };
  return layer;
}

/** UTF-8 size of a string; a short one cannot reach the limit (at most 3 bytes per UTF-16 unit). */
const bytes = (s: string) => (s.length < 20_000 ? s.length : new TextEncoder().encode(s).length);

/** The parsed body of a response; rejects with SinterError unless it is 2xx. */
export async function readBody(res: Response): Promise<unknown> {
  const body = await parseBody(res);
  if (!res.ok) {
    const b = body as any, m = typeof body == 'string' ? body.length < 200 && body.trim() : b?.message ?? b?.error;
    const detail = (typeof m == 'string' && m) || null;
    throw new SinterError(res.status, body, detail ?? `${res.status} ${res.statusText}`.trim(), detail);
  }
  return body;
}

/** 204 or empty → null; JSON content type → parsed; anything else → text. */
export async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  if (!/[/+]json\b/i.test(res.headers.get('Content-Type') ?? '')) return text;
  try { return JSON.parse(text); } catch { throw new SinterError(res.status, text, 'invalid JSON'); }
}
