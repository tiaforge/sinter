// The types app code and the testing module name (`Env`, `Transport`, `CallContext`, `Change`, `Meta`, `Resource`):
// types only, no code. Main's runtime (src/runtime/{env,app,store}.ts) re-exports them from here until it is removed.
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

/**
 * A server event transport (EventSource, WebSocket, SignalR, …). It delivers named events with
 * their parsed payload and reports `open` once connected and `error` when the connection is lost;
 * reconnecting (session probe, backoff, reload) is the caller's job, so a transport never
 * reconnects by itself. `names` are the event names the page maps; deliver at least those.
 */
export interface Transport {
  connect(url: string, onEvent: (name: string, payload: unknown) => void, onState: (state: 'open' | 'error') => void, names: string[]): void;
  /** start delivering another event name (islands subscribing later) */
  listen?(name: string): void;
  close(): void;
}

/** The options of `CallContext.request` (main's `SendInit`, src/runtime/request.ts; next's req.ts takes them as they are). */
export interface CallInit {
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

/** The last argument of an action function (`data-sn-call`, `<sn-resource call>`). */
export interface CallContext {
  /** aborts when the page is hidden (pagehide) or, for a resource, when its inputs change */
  signal: AbortSignal;
  /** a request through the app's middleware chain (401 handling, origins, timeout); with the action's `data-sn-retry`, sent again as its policy says (its own `init.retry` wins) */
  request(url: string, init?: CallInit): Promise<unknown>;
  /** the element whose action this is; null for a resource */
  el: Element | null;
}

export type Change<T = any> =
  | { resource: string; op: 'upsert'; item: T }
  | { resource: string; op: 'merge'; key: string; fields: Partial<T> }
  | { resource: string; op: 'remove'; key: string }
  | { resource: string; op: 'refresh' };

export interface Meta {
  loading: boolean;
  /** as `$error`: `message` is the server's words, else the HTTP status; `detail` the server's words or null */
  error: { status: number | null; body: unknown; message: string; detail: string | null } | null;
  /** when the server last answered, as a `Date` (like `$now`); null before the first load */
  loadedAt: Date | null;
  total: number | null;
  /** the server-event stream(s) feeding this resource: null when none does, else the worst state among them */
  live: 'connecting' | 'open' | 'retrying' | null;
  page?: number | null;
  pages?: number | null;
  from?: number | null;
  to?: number | null;
  hasPrev?: boolean;
  hasNext?: boolean;
}

/** A resource as the app sees it (`app.resource(name)`): its data, status and the store's changes. */
export interface Resource<T extends object = any> {
  readonly name: string;
  readonly meta: Meta;
  readonly key: string[] | null;
  readonly isCollection: boolean;
  get(key: string | T): T | undefined;
  has(key: string | T): boolean;
  all(): readonly T[];
  /** what expressions see: the ordered array, or the single object (null when absent; `[]` for a list without `key`) */
  value(): readonly T[] | T | null;
  replace(items: T[] | T | null): void;
  upsert(item: T): void;
  merge(key: string | T, fields: Partial<T>): void;
  remove(key: string | T): void;
  /** `hint`: a server event's payload; an `each` resource reloads only the source it names */
  refresh(hint?: object): Promise<void>;
  subscribe(fn: (change: Change<T>) => void): () => void;
  keyOf(item: string | T): string;
}
