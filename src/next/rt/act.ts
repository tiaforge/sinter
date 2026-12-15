// Actions (docs/proposals/next-backend.md §1.6; main's `trigger` / `fire` / `send` in src/runtime/app.ts, src/call.ts,
// src/confirm.ts): `data-sn-post|put|patch|delete="url"` and `data-sn-call="fn(args)"` on an element, triggered by its
// `on` binding's event (handlers.ts runs `act(def)` in place of a handler's code). And a resource's `then`, which runs
// the same way after each load that stored a response (`then(f, w)`, an extension of res.ts).
//
// An action: `when` asked first (after a debounce); its URL and body (or a call's arguments) taken as it is triggered;
// a question (`confirm`) before it starts; then per element, by `concurrency`: `block` drops a trigger while one runs,
// `queue` runs them one after the other, `latest` keeps the last waiting one and aborts the one running (main's).
// While it runs the element has `aria-busy`, and a blocking form's enabled controls are disabled. A success runs `then`
// with `$result`; a failure shows on the form (fields.ts, when the page imports it) or runs `catch` with `$error`, else
// a 401 nothing shows goes to its API's sign-in page, else the error is unhandled (`sn-error`, `onError`). `then` and
// `catch` run in the context of the event that triggered the action (url.ts `U.e`). A page gone meanwhile runs neither.
//
// An optimistic change (`o`, res-optimistic.ts `opt`) is made as the action starts (after `when` and the question);
// its request's success commits it, a failure (or a `latest` trigger replacing a waiting one) drops it. On a success,
// write-through (`ap`, res-write.ts `through`) applies the response after the commit and before `then`, so `then`
// has the last word (main's order). Not here yet: `data-sn-retry` (phase 2), refused by the generator (`Cx.later`).
import { C, type Fn, type Page } from './core.js';
import { listen } from './env.js';
import { SinterError, isAbort, send, toError } from './req.js';
import type { Res, ResExt } from './res.js';
import type { CallContext } from './res-call.js';
import { cfg, signIn } from './api.js';
import { unhandled } from './fail.js';
import { B, as, debounce, exec, fns, type Act } from './handlers.js';
import { record } from './res-optimistic.js';
import { U } from './url.js';

/** A form's body (form.ts `form`): the form's own fields, or form encoding. */
export type FormBody = (el: Element, a: ActDef, body: unknown) => unknown;
/** Server errors on a form (fields.ts `fields`): what reports a failure on it, or nothing. */
export type Fields = (pg: Page, el: Element, a: ActDef) => ((e: SinterError, r: { url: string; method: string }) => boolean) | void;

/** What the generator writes for an action (main's `ActionDef`, its functions inlined). */
export interface ActDef {
  /** the method (`CALL`: `data-sn-call`) */
  m: string;
  /** the URL (`ActionDef.u`) */
  u?: Fn;
  /** a call: its arguments (`CallDef.args`) and the call (`CallDef.run`, `($a, $c) => fn(...$a, $c)`) */
  c?: [Fn, (a: any, c: CallContext) => unknown];
  /** the body (`data-sn-body`) */
  b?: Fn;
  /** concurrency: absent `block`, 1 `queue`, 2 `latest` */
  q?: 1 | 2;
  /** `then`, `catch` and the paths they write */
  t?: Fn;
  x?: Fn;
  w?: number[];
  /** the element is a form (its fields are the body; a blocking one is disabled while it runs) */
  f?: 1;
  /** `data-sn-encoding="form"` */
  en?: 1;
  /** form.ts `form`, where the body is the form's fields or form-encoded */
  fm?: FormBody;
  /** fields.ts `fields`, on a page whose forms show server errors on their fields */
  fe?: Fields;
  /** `data-sn-confirm`'s question; `data-sn-when`; `data-sn-debounce` (ms) */
  k?: Fn;
  h?: Fn;
  d?: number;
  /** the optimistic change (res-optimistic.ts `opt`): made as it starts, its `settle(ok)` returned */
  o?: (pg: Page, s: any, el: Element) => Settle;
  /** write-through (res-write.ts `through`): applies a success's response, before `then` */
  ap?: (pg: Page, s: any, m: string, url: string, body: unknown, result: unknown) => void;
}

/** An optimistic change's end: kept (`ok`) or rolled back. */
type Settle = (ok?: unknown) => void;

/** An element's runs: how many are running, the queued ones, the one waiting (`latest`), the controls disabled. */
interface St { n: number; q: Array<() => void>; w: (() => void) | null; off: HTMLInputElement[] | null; d?: Settle }

/** An action function's `signal` on page `pg`: aborted when the page is hidden (pagehide), then a new one. */
function hide(pg: Page & { hd?: AbortController }): AbortSignal {
  if (!pg.hd) {
    pg.hd = new AbortController();
    pg.o.push(listen('pagehide', () => { pg.hd!.abort(); pg.hd = new AbortController(); }));
  }
  return pg.hd.signal;
}

/** The action `a`, as a handler record runs it (handlers.ts `Rec.a`): `rs` its element's scope, `e` the trigger (null: `run()`). */
export function act(a: ActDef): Act {
  return (pg, el, rs, e) => {
    // an action does not end a custom event's walk: it prevents only native defaults
    if (e && !(e instanceof CustomEvent) && (e.type == 'submit' || el.localName == 'a' || (e.type == 'click' && /^(button|input)$/.test(el.localName) && el.closest('form')))) e.preventDefault();
    const u = U.e;
    a.d ? debounce(el, a, a.d, () => as(u, () => fire(pg, a, el, rs, e))) : fire(pg, a, el, rs, e);
  };
}

/** Starts action `a` of element `el` (scope `rs`), triggered by `e`, as its concurrency says. */
function fire(pg: Page, a: ActDef, el: any, rs: any, e: Event | null): void {
  // `then` and `catch` run in the context of what triggered it (a user's event, or not)
  const st: St = (el.sna ??= { n: 0, q: [], w: null, off: null }), u = U.e;
  if (!a.q && st.n) return;
  const s = Object.assign(Object.create(rs), { $el: el, $event: e });
  let url = '', body: unknown;
  try {
    // `data-sn-when`: asked as it would start (after a debounce); a call's arguments taken now, as a URL and body
    if (a.h && !a.h(s)) return;
    if (a.c) body = a.c[0](s);
    else {
      url = a.u!(s);
      if (a.b) body = a.b(s);
      if (a.fm) body = a.fm(el, a, body);
    }
  } catch (x) {
    return unhandled(toError(x), el);
  }
  const go = () => {
    let d: Settle | undefined;
    // the optimistic change reads the trigger's `$event` too: a throw is the page's error, nothing is sent
    try { d = a.o?.(pg, s, el); } catch (x) { return unhandled(toError(x), el); }
    const run = () => void send_(pg, a, el, rs, st, url, body, u, d);
    if (!st.n) run();
    // (`latest`: the waiting one it replaces is rolled back)
    else if (a.q == 2) { st.w ? st.d?.() : B.n++; st.w = run; st.d = d; }
    else { B.n++; st.q.push(run); }
  };
  // a question first: the action runs only when the user agrees (`configure({ confirm })`, else the browser's; a
  // promise is awaited; a falsy question asks nothing)
  const q = a.k?.(s);
  if (!q) return go();
  const y = (cfg.confirm ?? ((x: string) => globalThis.confirm(x)))(String(q));
  y instanceof Promise ? void y.then((v) => v && go()) : y && go();
}

/** Sends action `a` (or calls its function) and runs what follows. */
async function send_(pg: Page, a: ActDef, el: any, rs: any, st: St, url: string, body: unknown, u: Event | null, d?: Settle): Promise<void> {
  // where the element is now: a failure is reported where it still is
  const up: Element[] = [];
  for (let x = el.parentElement; x; x = x.parentElement) up.push(x);
  st.n++;
  // server errors on the form: its marks cleared and its `$error` null while it is sent again
  const fs = a.fe?.(pg, el, a);
  el.setAttribute('aria-busy', 'true');
  if (a.f && !a.q && !st.off) {
    st.off = ([...el.elements] as HTMLInputElement[]).filter((x) => !x.disabled);
    for (const x of st.off) x.disabled = true;
  }
  try {
    let result;
    if (a.c) {
      try { result = await a.c[1](body, { signal: hide(pg), request: send, el }); } catch (x) {
        if (x instanceof SinterError || isAbort(x)) throw x;
        const d = (x instanceof Error ? x.message : typeof x == 'string' ? x : '') || null;
        throw new SinterError(null, x, d ?? String(x), d);
      }
    } else result = await send(url, { method: a.m, body });
    // a success keeps the optimistic change, under what write-through and `then` write
    d?.(1);
    // the page is gone (a navigation): the write went through, but its write-through and `then` were that page's
    if (pg.x) return;
    a.ap?.(pg, rs, a.m, url, body, result);
    if (a.t) as(u, () => exec(pg, a.t!, rs, a.w, el, { $event: null, $result: result }));
  } catch (x) {
    d?.();
    if (isAbort(x)) return;
    const error = toError(x);
    // shown on the form (every message on its field, or its markup reads `$error`): handled
    if (!pg.x && fs?.(error, { url, method: a.m }) && !a.x) return;
    // a 401 nothing shows, from an API with a token: signed out, to its sign-in page. The page gone: only reported
    as(u, () => !pg.x && a.x ? exec(pg, a.x, rs, a.w, el, { $event: null, $error: error })
      : (!pg.x && error.status == 401 && !a.c && signIn(url)) || unhandled(error, el.isConnected ? el : up.find((x) => x.isConnected) ?? pg.n));
  } finally {
    if (!--st.n) {
      for (const x of st.off ?? []) x.disabled = false;
      st.off = null;
      const next = st.q.shift() ?? st.w;
      if (next == st.w) { st.w = null; st.d = void 0; }
      if (next) { B.n--; next(); } else el.removeAttribute('aria-busy');
    }
  }
}

/**
 * A resource's `then` (`ResourceDef.then`), an extension named `after` (an export `then` would make the module a
 * thenable: `await import()` of it would never settle): `f` runs after each load that stored a response, in the
 * scope the resource was made in, with `$result` the data that load stored (a page of a paginated one), then marks
 * the paths `w` it writes. No user event causes a load: its `$url` writes replace. Not for data a cache showed.
 */
export const after = (f: Fn, w?: number[]): ResExt => (r: Res, pg) => {
  const s = C.s ?? pg.$;
  r.ok.push((_, d) => { if (d !== void 0) as(null, () => exec(pg, f, s, w, null, { $result: d })); });
};

/**
 * An action's optimistic change (`ActDef.o`, task 1.11): code `f` (main's compiled `data-sn-optimistic`, which calls the
 * store functions, `$f.merge(…)`) run in a child of scope `s` with `$f`, for element `el` of page `pg`; its writes
 * recorded as layers (res-optimistic.ts `record`). Only pages with such an action import it (and res-optimistic.ts).
 */
export const opt = (f: Fn) => (pg: Page, s: any, el: Element) => record(pg, () => f(Object.assign(Object.create(s), { $f: fns(pg, el) })));
