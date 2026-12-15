// The types sinter's feature modules and an app's code see of a mounted page (`App`, `Feature`, `Transport`, ...), and
// the package's `navigate()`, `signOut()` and `instance()` for app code. A build resolves the package to the lean
// runtime (src/lean/rt.ts), which has its own; here they reach the testing module's mounted page (src/testing/lean.ts).
import type { ActionDef, Binding, Fn, IR, PathRef, ResourceDef, TemplateDef } from '../ir.js';
import { config, type SinterError } from './config.js';
import { envOf, type Env } from './env.js';
import { tokens, type RequestLayer, type SendInit } from './request.js';
import type { Resource } from './store.js';
export { withParams } from './url.js';

export interface Got { res: Response; body(): Promise<unknown> }
export interface Feature {
  name: string;
  install(app: App): void;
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

/**
 * A binding attached to one element in one scope. An `if`, `for` or choice is bound to its anchor's
 * start comment (`<!--sn 4-->`), which `el` then holds: those bindings never reach a feature module.
 */
export interface BoundBinding {
  b: Binding;
  el: Element;
  s: any;
}

/** Pagination state of one resource; a "move" is one page request, repeated exactly by reload. */
export interface Pager {
  /**
   * the resource's URL changed: back to the first page. With `model` (paginate), `why` says what changed it:
   * 0 its first URL after mount (the URL's page, restored), 2 anything later (page 1 and the parameter
   * deleted, unless Back or Forward caused it: then the URL's page)
   */
  reset(why?: number): void;
  /** `model` (paginate): the parameter may have changed (the URL did not): loads the page it names */
  follow?(): void;
  current(): unknown;
  params(move: unknown): Record<string, string> | null;
  appends(move: unknown): boolean;
  /** `more`: the response's `more` path (paginate), read as a boolean; null without one, and for data from a cache */
  received(items: unknown[], total: number | null, move: unknown, more: boolean | null): void;
}

/**
 * A navigation, as every way in describes it: where from and to, how (`kind`), what started it (`trigger`:
 * the link, the element of a `navigate()` handler), the destination's history index on a traversal, the
 * signal that aborts it when a newer one comes, and its `source`: a click on a link (`link`), `navigate()`
 * (`call`), the core's `popstate` (`popstate`), or the browser's `navigate` event (`event`, which carries
 * the event, for the handler that intercepts it).
 */
export interface Intent {
  /** where from: the page's URL, set by `go` when the source leaves it out */
  from?: string; to: string; kind: 'push' | 'replace' | 'traverse';
  source: 'link' | 'call' | 'popstate' | 'event';
  trigger?: Element | null; index?: number; signal?: AbortSignal; event?: Event;
  /** what the source does when no handler can (the core runs it): a call loads `to`; an event says its own */
  load?(): void;
}
/**
 * What a handler decides for an intent: its name (`same`, `swap`) and what it does, run by the core once
 * every handler was asked. `run` returning false: it could not (the core loads the page). No `run`: it is
 * done elsewhere (the swap, for the `popstate` of a traversal it intercepted).
 */
export interface Decision { name: string; run?(): boolean | void | Promise<boolean | void> }
/** A navigation handler (links.ts `chain(app).add`): its decision, or nothing when the intent is not its. It acts only in `run`. */
export type Navigator = (i: Intent) => Decision | void | undefined;

/** The last argument of an action function (`data-sn-call`, `<sn-resource call>`). */
export interface CallContext {
  /** aborts when the page is hidden (pagehide) or, for a resource, when its inputs change */
  signal: AbortSignal;
  /** a request through the app's middleware chain (401 handling, origins, timeout); with the action's `data-sn-retry`, sent again as its policy says (its own `init.retry` wins) */
  request(url: string, init?: SendInit): Promise<unknown>;
  /** the element whose action this is; null for a resource */
  el: Element | null;
}

export interface ResourceLoader {
  def: ResourceDef;
  res: Resource;
  app: App;
  pager: Pager | null;
  /** first load (or embedded/cached data) */
  start(): void;
  /** `src`, `when` (or an `each` list) may have changed; `typing`: the change comes from a text field, so it waits for a pause */
  changed(typing?: boolean): void;
  /** the resolved URL of the current load (null: `when` is false, or not resolved yet) */
  url(): string | null;
  /** `quiet`: a background reload (`refresh`): `$meta.loading` stays false, and a failure while already failing is not reported again */
  load(move?: unknown, quiet?: boolean): Promise<void>;
  refresh(hint?: object, quiet?: boolean): Promise<void>;
  /** whether a load is in flight */
  inflight(): boolean;
  /** called after each load settles (true: it succeeded, its content changed or not); feature modules add to it */
  readonly settled: Array<(ok: boolean) => void>;
  /** a load settled: calls `settled` (for feature modules that load themselves, as `each`) */
  settle(ok: boolean): void;
  /** for feature modules: the scope `src` and `when` are evaluated in */
  scope(): any;
  /**
   * a shared GET's body (concurrent loads of one URL share one request); a feature module may replace it.
   * `lo`: flags, 1: low priority (a resource only dialogs read), 2: a background load (no retry policy: `refresh` retries by itself)
   */
  get(url: string, signal: AbortSignal, lo?: number): Promise<unknown>;
  /** for feature modules: the shared GET's response, before its body is read */
  got(url: string, signal: AbortSignal, lo?: number): Promise<Got>;
  /** for feature modules: the collection items of a response body (`select` path, checked, cleaned) */
  items(body: unknown): any[];
  /** for feature modules: a failed load: `$meta.error`, then the unhandled-error path (`quiet`: only if it was not failing already) */
  failed(e: unknown, quiet?: boolean): void;
  loading(on: boolean): void;
  /** for feature modules: a load stored `result` (what `select` selects): runs `then` */
  done(result: unknown): void;
}

export interface App {
  readonly ir: IR;
  readonly fns: Fn[];
  readonly env: Env;
  /** the element or document this instance is mounted on */
  readonly root: Document | Element;
  readonly req: RequestLayer;
  /** the base scope: resources, status, magic names */
  readonly page: any;
  readonly transport: (url: string) => Transport | undefined;
  readonly ext: {
    optimistic?: { begin(fn: number, scope: any): (ok?: boolean) => void };
    each?: { fanOut(loader: ResourceLoader): void };
    paginate?: { pager(loader: ResourceLoader): Pager; page(name: string, target: string | number): void };
    persist?: {
      model(rb: BoundBinding, set: (v: unknown) => void): void;
      /** restores a persisted state object, and saves it after each flush that changed its scope `sid` */
      state(key: string, obj: Record<string, unknown>, sid: number): void;
    };
    cache?: {
      /** the cached data for a request, if any and not older than the resource allows; without `cache`, only on Back or Forward */
      read(def: ResourceDef, url: string): { t: number; items: unknown; total: number | null } | null;
      /** a load (or embedded data) stored `items`: cache them, and the resource's later changes */
      loaded(def: ResourceDef, r: Resource, url: string, items: unknown, total: number | null, appended: boolean): void;
      /** the resource was emptied (`when` is false): nothing to write until the next load */
      cleared(def: ResourceDef): void;
    };
    /** `refresh` on a resource: reloads it when its last load is that old */
    refresh?: { watch(loader: ResourceLoader): void };
    /** unchanged reloads (`ETag`, `Last-Modified`): a reload with the version of the data shown stores nothing */
    versions?: { watch(loader: ResourceLoader): void };
    /** next-page data the previous page requested for this request (taken once), if any and recent */
    prefetch?: { take(def: ResourceDef, url: string): { t: number; items: unknown; total: number | null } | null };
    /** a key filter's handler (`b.q`): whether this key event is for it (a match prevents its default) */
    keys?: (rb: BoundBinding, e: KeyboardEvent) => boolean;
    /** write-through: a mutation's 2xx response, applied to the resources it is about (before `then`) */
    apply?: (a: ActionDef, scope: any, url: string, body: unknown, result: unknown) => void;
    /** an action is sent: the form's marks and `$error` are cleared; the function reports a failure, true when the form shows it */
    /** action functions (call.ts): runs one with its context (an action's signal aborts on pagehide); what one throws as an `$error` */
    /** `retry`: the action's `data-sn-retry`, for each request the function sends (`ctx.request`), `stop` ending its tries */
    call?: { run(f: number, args: unknown, el: Element | null, signal?: AbortSignal, retry?: { retry: string; stop: AbortSignal }): Promise<unknown>; error(e: unknown): SinterError };
    /** debounced handlers and actions (debounce.ts): runs `run` once, `ms` after the last call for `key` */
    debounce?: (key: object, ms: number, run: () => void) => void;
    /** `data-sn-confirm` (confirm.ts): runs `go` once the user agrees to `question` (at once when it is falsy) */
    confirm?: (question: unknown, go: () => void) => void;
    /** models of controls other than text fields (models.ts) */
    models?: (inner: ModelInner) => Models;
    /**
     * `$url` written (location.ts): each write records the changed parameter and the history entry it
     * asks for (1 replace, 2 typing, 3 a number field's burst, 4 push; the strongest of a flush pass wins),
     * `kind` the strongest so far, `commit` writes the history now (false: the query did not change);
     * `back`: the flush running follows Back or Forward (`popstate`), so nothing it causes writes the URL
     */
    location?: {
      commit(kind: number): boolean;
      readonly kind: number;
      readonly back: boolean;
      /** `model` (paginate) (paginate.ts): sets a parameter (null deletes it) and writes it with `kind` */
      set(name: string, value: string | null, kind: number): void;
      /**
       * a same-page link was followed to `href` (query-links.ts): its entry is pushed, `$url` read again from `href`
       * (the page does not depend on when the browser commits the URL); the flush is as after Back
       */
      arrive(href: string): void;
      /** the page's URL: `env.href()`, or a same-page navigation's URL until `env.href()` shows it */
      href(): string;
      /** a new history entry (`Env.pushState`, else `history.pushState`) */
      push(url: string): void;
    };
    /**
     * typing and a number field's steps on `$url` (typing.ts): `flush` takes a pass's typing or burst,
     * `waits` whether a commit waits for its pause, `stop` drops it and ends the run
     */
    typing?: { flush(kind: number): void; waits(): boolean; stop(): void; finish(): void };
    /** the shared link listener is installed (links.ts) */
    links?: true;
    /** page loads' transitions get sinter's types (links.ts `loadTypes`) */
    types?: true;
    /** a form action's body (form.ts): the form's fields without `data-sn-body`, and `data-sn-encoding="form"` */
    form?: (el: Element, a: ActionDef, body: unknown) => unknown;
    /**
     * selection bindings (select.ts): given the renderer's internals, the check for a list whose rows
     * no other change reaches. `free`: the index may be used (no row was reconciled this round, none
     * waits in a closed dialog). 0: no selection's outer side changed; 1: the rows concerned were
     * rendered; 3: every row renders, the index not used (not 2: `walk` reads that as a change written through a row index)
     */
    select?: (inner: Inner) => (rb: BoundBinding, free: boolean) => number;
    /** nested items (nested.ts): changes an item under a resource's rows, through `fields`; the list `upsert(c.replies, x)` gives */
    nested?: {
      /** applies one change to an item from `names`; for write-through, one under `r` through `fields` (true when found) */
      change(res: (n: string) => Resource, op: 'merge' | 'remove', names: string[], item: unknown, set: any): void;
      apply(r: Resource, fields: string[], op: 'merge' | 'remove', item: unknown, set: any, byId: boolean): boolean;
      /** `upsert(c.replies, x)`: `owner` (from `names`) gets its list `field` with `item` in it */
      upsert(res: (n: string) => Resource, names: string[], owner: any, field: string, item: unknown): void;
    };
    /** components with a script (components.ts): a root's `cmp` binding, `v` its class module, props and class name */
    components?: (rb: BoundBinding, v: unknown) => void;
    fields?: { sent(el: Element, a: ActionDef): ((error: SinterError, request: { url: string; method: string }) => boolean) | undefined };
  };
  readonly beforeFlush: Array<(dirty: Dirty[]) => void>;
  readonly afterFlush: Array<(dirty: Dirty[]) => void>;
  readonly onListen: Array<(event: string) => void>;
  /** root state scopes: [sid, state object] */
  readonly states: Array<[number, any]>;
  /** pending debounce timers and waiting actions, for the testing module */
  busy: number;
  /**
   * the event whose handlers run, and what they cause (an action's `then`/`catch`, a debounced run,
   * `emit`): location.ts pushes a history entry for a `$url` write when it is the user's
   */
  readonly ev: Event | null;
  readonly isDirty: boolean;
  /** dev hooks: dev-only checks on, warnings by code (or text), and item preparation (freezing) */
  dev: boolean;
  /** for feature modules: the unhandled-error path (`sn-error` from `el`, then `onError`, then the dev console) */
  unhandled(error: SinterError, el: Element | null): void;
  /** dev builds: returns true for a handler's error (code 24) it reported; the core logs it otherwise */
  warn(code: number | string, ...args: unknown[]): unknown;
  prep?: <T>(item: T) => T;
  /** dev: a list's row keys, checked for duplicates */
  dupes?: (keys: unknown[]) => void;
  /** dev: an EventSource stream opened (its connection counts against HTTP/1.1's 6 per origin) */
  streamOpened?: (url: string) => void;

  resource<T extends object = any>(name: string): Resource<T>;
  request(url: string, init?: SendInit): Promise<unknown>;
  optimistic<T>(change: () => void, run: () => Promise<T>): Promise<T>;
  on(event: string, fn: (payload: any) => void): () => void;
  destroy(): void;

  /** a resource's, a stream's or an action's URL in `scope`: its template, compiled (`u`, compile.ts `urlCode`) */
  url(def: { u?: number }, scope: any): string;
  /** the scope of root node `i` (its state), or the page scope for -1 */
  scopeOf(i: number): any;
  /** the bindings at the page's level, with their rows' (the swap hands kept elements' rows and branches to the next page) */
  readonly rbs: unknown[];
  /**
   * `path`: a node of the page's path table, or one of the paths the runtime marks itself by name
   * (`$locale`, `$r.<name>`, `$s<sid>.$error`, …: the table's `x`). `typing`: the change is a keystroke
   * in a text field, so a resource URL it changes waits for a pause
   */
  mark(path: number | string, scope?: any, typing?: boolean): void;
  flush(): void;
  /**
   * Runs `fn`, a server event's changes: what it marks is rendered before the next frame is painted
   * rather than in a microtask, so many events in one frame render once. Anything else that marks
   * (a handler, a response) still flushes at once, with these changes. Hidden pages and environments
   * without frames (the testing module) flush in a microtask, as for any change.
   */
  streamed(fn: () => void): void;
  /** records `change` as optimistic layers; the returned function settles them: committed when `ok`, else rolled back */
  record(change: () => void): (ok?: boolean) => void;
  storeFns(el: Element | null): Record<string, (...a: any[]) => unknown>;
  serverEvent(name: string, payload: unknown): void;
  /** runs handler `f` in `scope` and invalidates the paths it writes; `o`: the binding it runs for (dev builds name its place) */
  exec(f: number, scope: any, writes?: PathRef[], o?: { at?: Record<number, string> }): void;
  addCleanup(fn: () => void): void;
  /**
   * The navigation chain (links.ts: `chain(app)`, one per document, every app's handlers in their rank), on
   * pages with a feature that decides on navigations (same-page links, transitions, the swap): this app's
   * observers of what goes, `decide` (asks every handler, runs nothing) and `go` (runs the first decision,
   * else the source's fallback). Absent: `navigate()` loads the page and Back reads `$url`, as before.
   */
  onGo?: Array<(i: Intent) => void>;
  decide?(i: Intent): Decision | undefined;
  go?(i: Intent): Decision | undefined;

  /** runs `fn` now, or, on a page the browser prerenders (Speculation Rules), once it is shown */
  shown(fn: () => void): void;
}

/** The renderer's internals the models of controls other than text fields (models.ts) use. */
export interface ModelInner { evaluate(rb: any): any; deferred: Set<any>; waits(el: Element | null): boolean }
export interface Models { write(rb: any, v: unknown): void; read(rb: any): unknown; bound(rb: any): void; forget(rb: any): void; sync(): void }

/** The renderer's internals the selection index (select.ts) uses. */
export interface Inner {
  hit(deps: PathRef[] | undefined, s?: any): boolean;
  isSimple(t: TemplateDef): { vals: Array<[number, Binding]> } | null;
  walkSimple(x: any, t: TemplateDef, meta: any, force: number, only?: number): void;
  process(rb: any, level: number): boolean;
}

export interface Dirty { w: number; v: string[] }

/** an element's own `data-sn-state`: `[sid, state object]` (for feature modules: a form's `$error`) */
export const STATE = Symbol.for('sinter.state');
export type Tagged = Element & { [STATE]?: [number, any] };

/** the testing module's page, while one is mounted: its `navigate` and `signOut` (src/testing/lean.ts) */
export const leanApp: { navigate?: (url: string, o?: { replace?: boolean }) => void; signOut?: () => void } = {};

/**
 * Goes to `url` as `navigate(url)` in a handler does, for app code (a redirect after a form, an island): the
 * page's navigation handlers first (a same-page link, a swap), else the page loads. Nothing mounted: it loads.
 */
export function navigate(url: string, o?: { replace?: boolean }): void {
  if (leanApp.navigate) leanApp.navigate(url, o);
  else if (o?.replace) location.replace(url); else location.assign(url);
}

/** Signs out as `signOut()` in a handler does, for app code (an island): every API's token goes, with what the page kept. */
export function signOut(): void {
  if (leanApp.signOut) leanApp.signOut();
  else tokens.on?.signOut(envOf(config));
}

/** A resource as an island sees it (`instance(document).resource(name)`): its data and status, writes to it, a reload */
export type IslandResource<T extends object = any> = Pick<Resource<T>, 'name' | 'meta' | 'key' | 'isCollection' | 'get' | 'has' | 'all' | 'value'
  | 'replace' | 'upsert' | 'merge' | 'remove' | 'refresh' | 'keyOf'>;

/** What an island reaches of the page (docs/islands.md#instance-api). */
export interface Instance {
  resource<T extends object = any>(name: string): IslandResource<T>;
  /** a request through the app's middleware chain (401 handling, origins, timeout): the parsed body */
  request(url: string, init?: SendInit): Promise<unknown>;
  /** a server event by name, mapped or not; returns the unsubscribe function */
  on(event: string, fn: (payload: any) => void): () => void;
}

/** The page mounted on `root`; throws if none (a build's is the lean runtime's, src/lean/rt.ts). */
export function instance(_root: Document | Element): Instance {
  throw Error('sinter: not mounted');
}
