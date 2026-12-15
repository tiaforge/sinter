// The request layer: every request (resources, actions, the session probe,
// islands) goes through one middleware chain, then fetch with a timeout. Nothing
// is sent again unless a retry policy says so (`configure({ retry })`, the retry module).
import { SinterError, type ApiSettings } from './config.js';
import type { Env } from './env.js';
import type { App, ResourceLoader } from './app.js';

export const TIMEOUT = 30_000;

export interface SendInit {
  method?: string;
  /** JSON-serialized unless FormData or URLSearchParams (sent form-encoded) */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal | undefined;
  /** `low`: the browser schedules it after the default-priority requests (data nobody can see yet) */
  priority?: 'low';
  /**
   * The retry policy (the retry module): a policy name, or `false` for none. A write without one is
   * sent once; a GET without one uses the policy `retry.get` names, if any.
   */
  retry?: string | false;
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
/** set by `$tokens()` (src/token.ts); unset in apps without a token. `out`: `signOut()` ran on this page, so its sign-in guard (src/signed-in.ts) leaves the visitor to the handler */
export const tokens: { on?: TokenHooks; out?: boolean } = {};

export const isAbort = (e: unknown) => (e as Error)?.name == 'AbortError';

export const toError = (e: unknown) => (e instanceof SinterError ? e : new SinterError(0, null, (e as Error)?.message || 'network error'));

/** The parsed body of a response; rejects with SinterError unless it is 2xx. */
export async function readBody(res: Response): Promise<unknown> {
  const body = await parseBody(res);
  if (!res.ok) {
    const b = body as any, m = typeof body == 'string' ? body.length < 200 && body.trim() : b?.message ?? b?.error;
    const detail = typeof m == 'string' && m ? m : null;
    throw new SinterError(res.status, body, detail ?? `${res.status} ${res.statusText}`.trim(), detail);
  }
  return body;
}

/** 204 or empty → null; JSON content type → parsed; anything else → text. */
export async function parseBody(res: Response): Promise<unknown> {
  const text = res.status == 204 ? '' : await res.text();
  if (!text) return null;
  if (!/[/+]json\b/i.test(res.headers.get('Content-Type') ?? '')) return text;
  try { return JSON.parse(text); } catch { throw new SinterError(res.status, text, 'invalid JSON'); }
}
