// The dev warnings' pure parts, shared by main's dev module (src/dev.ts) and the next back end's (src/next/rt/dev.ts):
// the messages by code, the sink strict mode and the dev server's relay read, and the write check's snapshots.
// Nothing here runs in a production build of either back end.
/** Messages for the core's warning codes; `%` takes the next argument. */
export const MESSAGES: Record<number, string> = {
  1: 'node % is on the page twice (a `data-sn` element or an anchor comment `<!--sn …-->`); not bound',
  2: 'node % is missing (a `data-sn` element or an anchor comment `<!--sn …-->`); not bound. A minifier or CDN that strips HTML comments removes the anchors of lists and branches: turn comment stripping off for sinter pages',
  3: 'node % is <%>, expected <%> (`#`: an anchor comment `<!--sn …-->`); not bound',
  4: 'embedded data for `%` must be a <script> in <head>; ignored',
  5: 'embedded data for `%` is not valid JSON; ignored',
  6: 'binding `%` on <%>% threw: %',
  7: 'refused URL in `%` on <%>: %',
  8: 'refused style value for `%`: %',
  9: 'model on <%>% could not be set: %',
  11: 'duplicate key in `data-sn-for`: %',
  12: 'resource `%`: `select` path `%` is not an array',
  13: 'resource `%`: duplicate key `%`; the last one wins',
  14: 'resource `%`: item is missing key field `%`',
  15: 'state `%` changed outside sinter: write it from a handler, or a component script\'s `this.state`',
  16: 'unhandled error%: %',
  17: 'resource `%`: src could not be resolved: %',
  18: 'stream `%` is served over HTTP/1.1, where browsers allow 6 connections per origin: with more than 5 tabs of this app open, pages stop loading. Serve it over HTTP/2 (any TLS reverse proxy such as nginx or Caddy), or use the WebSocket transport',
  19: 'resource `%`: % KB of data is over the page-load cache limit of 256 KB per entry; not cached',
  20: "`run('%')`: no element with that id and an action is on the page (a `data-sn-if` branch that is not rendered?); nothing ran",
  21: 'write-through after `%`: %',
  23: '`data-sn-retry="%"`: no such retry policy in `configure({ retry })`; the action fails when triggered',
  26: 'the browser refused to write the URL `%` (history calls made too often?): %; `$url` keeps the value',
  27: 'an object was written to `$url.%`: the URL holds strings, so the parameter is removed',
  28: 'event `%` could not be applied: %',
  29: 'event `%` payload is missing key field(s) % for `%`',
  30: "page(%, 'last') needs a known total",
  35: "the build formatted this page's dates and numbers in its `<html lang>` (`%`), but the app's locale is `%`: the build found no `configure({ locale })` in the config or early module or what they import. Put it there (a `locale` key in `src/sinter.config.js`), so the build leaves formatting to the browser",
  33: '`%` of resource `%`, which has no `key` and holds a list, changes the whole list, not one item (SN542): add `key` with the field that identifies an item',
  31: 'anchor `<!--%-->` has no end comment `<!--/sn-->` after it: one was added. A minifier or CDN that strips HTML comments breaks lists and branches: turn comment stripping off for sinter pages',
  32: 'the early script requested `%`, and a request middleware changed the request (a header, its credentials): the response is not used, and the page sent it again. Add what the middleware adds in `sinter({ apis })` (`headers`, `credentials`, `token`) instead, or answer it from the middleware with `early="off"` on the resource',
  25: 'font % is preloaded (sinter({ fonts: { preload } })), but the page did not render with it in its first % frames: the preload competes with what the first paint needs, and when the font is slow it can hold the first paint. Preload a face the first view uses, or remove it',
  36: 'a write changed `%`, which nothing it marked reaches (it marked %): what reads it shows the old value until something else renders it. A write sinter cannot see changed one of the page\'s objects (a custom element or a library that changes an object it was handed, a timer), or sinter\'s write analysis missed an alias: report it.%',
  38: 'helper `%` was called % times while the page rendered, % of them with the same arguments as an earlier call of the same render, and those repeats took % ms.% A `data-sn-let` or a prop is its expression at every read, so every binding and every row that reads it calls the helper again. Keep its results with `memo()` from `@tiaforge-ui/sinter/memo`, in the module that declares it: `export const % = memo(%Impl)` (docs/expressions.md#memoized-helpers). `memo()` keys a call by arguments that are primitives, or plain objects or arrays of primitives, and calls through for any other (an array of objects): if `%` takes one, wrap the expensive function it calls instead.% A memoized result is frozen and shared: nothing may change one in place',
  37: 'helper `%` changed %, which a helper may not do: it changes none of its arguments, and the page does not show what it changed. In the handler, change the state with the method itself (`tasks.sort(cmp)`, `ys[0].n++`), or return a new value from the helper and assign it (`tasks = sorted(tasks)`).%',
  40: "`on('%')`: the page's streams opened before it took them over (CONTRACT.md \"Streams\") did not keep this name's events until then, as the build finds only a name written as a string literal in the `.on(…)` call: write the name as one, or the events sent before the page's rest module ran are not delivered",
  39: 'the result the server wrote into the page for `%(…)` (`sinter({ compute })`) is not usable: not JSON, or not `{"k": …, "v": …}`; ignored, and the browser runs the helper itself (docs/compute.md)',
  22: "the page's Content-Security-Policy blocked an inline script (%): sinter's Speculation Rules are one, so the next page's HTML is not prefetched. If the policy comes from a response header, add 'inline-speculation-rules' to its script-src (a CSP in a <meta> gets their hash from the build), or set sinter({ prefetch: { html: { delivery: 'header' } } }). See docs/navigation.md",
};

/**
 * Runtime warnings that depend on the server, the browser or timing rather than on the page (an
 * HTTP/1.1 stream, a large response, a CSP header, a font's timing, the browser refusing a history
 * write): strict mode reports them but does not fail on them.
 */
export const ENVIRONMENT_WARNINGS: ReadonlySet<number> = new Set([18, 19, 22, 25, 26, 38]);
/**
 * Warning 38's limits and clock (a test sets them): a helper is reported when, over renders less than `gap` milliseconds
 * apart (a quarter of a second: the renders one click causes, not the next click's), at least `calls` of its calls had
 * the arguments of an earlier call of the same render, those repeats alone took `ms` milliseconds or more, and `each`
 * or more a call (5 microseconds: `memo()`'s own lookup takes about one, so it cannot help a cheaper helper).
 * On Caley's month view (a helper behind a let read by 42 rows) the repeats take 20 to 25 ms a click, 33 microseconds
 * each; with the helper's expensive part memoized, 2 to 5 ms and under 3 microseconds each; the most any other helper
 * of its pages reaches in a click is 2.3 ms, most under 1.
 */
export const REPEATS = { calls: 20, ms: 5, each: 0.005, gap: 250, now: (): number => performance.now() };

/** One runtime warning, as strict mode's listeners get it (the dev server's relay, `render()` in tests). */
export interface RuntimeWarning {
  /** the core's warning number, or `null` for a message without one */
  code: number | null;
  message: string;
  /** an error (a handler or binding threw, an unhandled error) rather than a warning */
  error: boolean;
  /** depends on the environment: reported, never failed on (`ENVIRONMENT_WARNINGS`) */
  environment: boolean;
}

/**
 * Where runtime warnings go besides the console: kept from the start (the relay may load after the
 * page has mounted), and passed to `on` once something listens.
 */
export interface WarningSink {
  list: RuntimeWarning[];
  on: ((w: RuntimeWarning) => void) | null;
}

export const SINK = Symbol.for('sinter.warnings');

export function warningSink(): WarningSink {
  const g = globalThis as { [SINK]?: WarningSink };
  return (g[SINK] ??= { list: [], on: null });
}

export function report(w: RuntimeWarning) {
  const sink = warningSink();
  if (sink.list.length < 200) sink.list.push(w);
  sink.on?.(w);
}

/** The frames after mount within which a preloaded font must have been used (warning 25). */
export const FONT_FRAMES = 3;

export function deepFreeze<T>(v: T): T {
  if (v && typeof v == 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

/**
 * The state as the dev module last saw it, per scope: each value by its path, and inside a plain object or array (not a
 * frozen one: a resource's item never changes), what it held. A frozen value, a function, a DOM node, a `Date`, a
 * `Map` is compared by identity. Bounded: a snapshot stops at `LIMIT` values.
 */
export interface Snap { v: unknown; kids?: Map<string, Snap> }
export const LIMIT = 20000;
export const plain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v != 'object' || Object.isFrozen(v)) return false;
  const p = Object.getPrototypeOf(v);
  return Array.isArray(v) || p === Object.prototype || p === null;
};
/** an own property's value, or its getter (read without calling it: reading is no part of a check) */
export const own = (o: object, k: string): unknown => { const d = Object.getOwnPropertyDescriptor(o, k); return d && ('value' in d ? d.value : d.get); };
export function snapshot(v: unknown, budget: { n: number }, up: Set<unknown> = new Set()): Snap {
  if (--budget.n < 0 || !plain(v) || up.has(v)) return { v };
  up.add(v);
  const kids = new Map<string, Snap>();
  for (const k of Object.keys(v)) kids.set(k, snapshot(own(v, k), budget, up));
  up.delete(v);
  return { v, kids };
}
/** the paths below `at` whose value changed since `s` (a value replaced, a key added or removed), not looked into further */
export function changes(s: Snap, now: unknown, at: string[], out: string[][]) {
  if (!Object.is(s.v, now)) { out.push(at); return; }
  if (!s.kids || !plain(now)) return;
  for (const [k, c] of s.kids) if (!Object.prototype.hasOwnProperty.call(now, k)) out.push([...at, k]); else changes(c, own(now, k), [...at, k], out);
  for (const k of Object.keys(now)) if (!s.kids.has(k)) out.push([...at, k]);
}
/**
 * Whether written path `w` (its segments, the `{name}` ones filled as the writer's scope had them) reaches the changed
 * path `p`: `p` is `w` or below it, where `*`, `#`, `~` and an unfilled `{name}` stand for any segment and `**` for any
 * rest, as the runtime's reach does (paths.ts `staticReach`: a write reaches what reads below it).
 */
export function covers(w: string[], p: string[]): boolean {
  for (let i = 0; i < w.length; i++) {
    const s = w[i]!;
    if (s == '**') return true;
    if (i >= p.length) return false;
    if (s == '*' || s == '#' || s == '~' || (s[0] == '{' && s.endsWith('}')) || s == p[i]) continue;
    return false;
  }
  // a change below the written path, in place: not through a list's element, which the runtime's reach does not go
  // into from above (a row renders again when its item is another, not when the list was written as a whole)
  return !p.slice(w.length).some((x) => /^\d+$/.test(x));
}

/** a key as it reads after an expression: `[0]`, `.n`, `["a b"]` */
export const step = (k: string) => (/^\d+$/.test(k) ? `[${k}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);

/**
 * The HTTP version the origin of `url` was reached over, from Resource Timing: the page's
 * navigation for a same-origin URL, else the latest request to that origin. An open stream has
 * no entry of its own until it ends. Null when unknown (no request yet, or a cross-origin
 * server without `Timing-Allow-Origin`).
 */
export function protocolOf(url: string, base: string, perf: Pick<Performance, 'getEntriesByType'> | undefined = globalThis.performance): string | null {
  let origin: string;
  try { origin = new URL(url, base).origin; } catch { return null; }
  const entries = [...(perf?.getEntriesByType?.('navigation') ?? []), ...(perf?.getEntriesByType?.('resource') ?? []).slice().reverse()] as PerformanceResourceTiming[];
  for (const e of entries) {
    let o: string;
    try { o = new URL(e.name).origin; } catch { continue; }
    if (o === origin && e.nextHopProtocol) return e.nextHopProtocol;
  }
  return null;
}
