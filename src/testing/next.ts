// render() on the next back end (docs/proposals/next-backend.md §4.1): the page compiled as render() compiles it
// (index.ts `compilePage`), generated as a build generates it (`generatePage`, in `function` form: the imports are
// `sn$im(specifier)` calls, as happy-dom has no module loader) and run with `new Function` on the real rt modules,
// with render()'s environment (fake clock, storage, history: env.ts `setEnv`) and its request mock (req.ts's app
// middleware). What render() drives of the page (`isDirty`, `flush`, `req.inflight`, `busy`, `mark`, `destroy`;
// `page`, `resource(name)`, `env` for the tests) is given by `TestApp` over it.
//
// The app's configuration (`configure()` of `@tiaforge-ui/sinter`, api.ts's `cfg`, which the tests set) is read at each
// render: render() adds its request mock to the middleware and the page's API origins to the allowlist, and sets the
// locale and URL schemes the configuration names. Both passes are wired before
// render() returns (the page's rows too), unless `wire: 'late'`: the test then sees the window between the passes,
// and `flush()` (or an event) wires the page as in a browser.
//
// Node and the test DOM only: this module is `@tiaforge-ui/sinter/testing`'s, never a page's.
import type { ApisDef } from '../compiler/apis.js';
import type { CompileOptions, CompiledParts, HelperManifest } from '../compiler/types.js';
import { generatePage } from '../next/gen/index.js';
import { LAZY_LOADER, LOAD } from '../next/gen/emit-lazy.js';
import type { Env } from '../next/rt/types.js';
import type { Middleware } from '../next/rt/api.js';
import * as core from '../next/rt/core.js';
import * as dom from '../next/rt/dom.js';
import * as iff from '../next/rt/if.js';
import * as list from '../next/rt/list.js';
import * as scope from '../next/rt/scope.js';
import * as url from '../next/rt/url.js';
import * as urlWrite from '../next/rt/url-write.js';
import * as reqToken from '../next/rt/req-token.js';
import * as reqDedupe from '../next/rt/req-dedupe.js';
import * as nestedRt from '../next/rt/nested.js';
import * as reqTokenIssue from '../next/rt/req-token-issue.js';
import * as api from '../next/rt/api.js';
import * as fail from '../next/rt/fail.js';
import * as res from '../next/rt/res.js';
import * as resCall from '../next/rt/res-call.js';
import * as resPager from '../next/rt/res-pager.js';
import * as resKeyset from '../next/rt/res-keyset.js';
import * as resPage from '../next/rt/res-page.js';
import * as resCacheWrite from '../next/rt/res-cache-write.js';
import * as resEmbed from '../next/rt/res-embed.js';
import * as resCache from '../next/rt/res-cache.js';
import * as resBack from '../next/rt/res-back.js';
import * as helpersRt from '../next/rt/helpers.js';
import * as events from '../next/rt/events.js';
import * as model from '../next/rt/model.js';
import * as handlers from '../next/rt/handlers.js';
import * as exec from '../next/rt/exec.js';
import { B as handlersB } from '../next/rt/fns.js';
import * as act from '../next/rt/act.js';
import * as form from '../next/rt/form.js';
import * as fields from '../next/rt/fields.js';
import * as items from '../next/rt/items.js';
import * as typing from '../next/rt/typing.js';
import * as signedIn from '../next/rt/signed-in.js';
import * as components from '../next/rt/components.js';
import * as lazyRt from '../next/rt/lazy.js';
import * as localeRt from '../next/rt/locale.js';
import * as clockRt from '../next/rt/clock.js';
import * as resRefresh from '../next/rt/res-refresh.js';
import * as retryRt from '../next/rt/retry.js';
import * as resReturn from '../next/rt/res-return.js';
import * as resPost from '../next/rt/res-post.js';
import * as resEach from '../next/rt/res-each.js';
import * as messageFormat from '../messages/format.js';
import * as computed from '../next/rt/computed.js';
import * as persist from '../next/rt/persist.js';
import * as resWrite from '../next/rt/res-write.js';
import * as resOptimistic from '../next/rt/res-optimistic.js';
import * as devRt from '../next/rt/dev.js';
// (app code's writes, `request()` and `optimistic()`: a build imports it with app code that calls them, render() always)
import '../next/rt/api-writes.js';
import '../next/rt/api-on.js';
import * as split from '../next/rt/split.js';
import * as options from '../next/rt/options.js';
import * as queryLinks from '../next/rt/query-links.js';
import * as navRt from '../next/rt/nav.js';
import * as prefetchRt from '../next/rt/prefetch.js';
import * as resAhead from '../next/rt/res-ahead.js';
import { prefetch as prefetchPages } from '../next/rt/prefetch-pages.js';
import * as transitionRt from '../next/rt/transition.js';
import * as focusRt from '../next/rt/focus.js';
import * as dialogRt from '../next/rt/dialog.js';
import * as remoteRt from '../next/rt/remote.js';
import * as treeRt from '../next/rt/tree.js';
import * as propsRt from '../next/rt/props.js';
import * as syncRt from '../next/rt/sync.js';
import * as syncOpenRt from '../next/rt/sync-open.js';
import { env as rtEnv, setEnv } from '../next/rt/env.js';
import { R, type Wrap } from '../next/rt/req.js';
import { schemesOf } from '../shared/safe.js';
import type { RuntimeWarning } from '../shared/dev.js';
import type { Transport } from '../next/rt/types.js';

const RT = '@tiaforge-ui/sinter/next/';
/** The modules generated code imports, by specifier (gen/imports.ts `RT_MODULES`). */
const RT_MODULES: Record<string, object> = {
  core, dom, if: iff, list, scope, url, 'url-write': urlWrite, 'req-token': reqToken, 'req-token-issue': reqTokenIssue, api, fail, res, 'res-call': resCall, 'res-pager': resPager, 'res-keyset': resKeyset, 'res-page': resPage, 'res-cache': resCache, 'res-back': resBack, 'res-ahead': resAhead, 'res-cache-write': resCacheWrite, 'res-embed': resEmbed, 'req-dedupe': reqDedupe, helpers: helpersRt,
  events, split, model, exec, handlers, act, form, fields, items, typing, 'signed-in': signedIn, persist, 'res-write': resWrite, 'res-optimistic': resOptimistic, nested: nestedRt,
  components, lazy: lazyRt, computed, locale: localeRt, clock: clockRt, 'res-refresh': resRefresh, 'res-return': resReturn, 'res-post': resPost, 'res-each': resEach, dev: devRt, options, 'query-links': queryLinks, nav: navRt, prefetch: prefetchRt, transition: transitionRt, focus: focusRt, dialog: dialogRt, remote: remoteRt, tree: treeRt, props: propsRt, sync: syncRt, 'sync-open': syncOpenRt,
};
/** Where the test's own helpers, namespaces and action functions are imported from (no path a page could have). */
const HELPERS = 'sinter-test:helpers', NS = 'sinter-test:ns:', ACTIONS = 'sinter-test:actions', ACTION_NS = 'sinter-test:actions:';

/** What `render()` drives of the page, and what a test reads of it (`Rendered.app`). */
export interface TestApp {
  readonly root: Document;
  /** the page scope (`$r`, `$meta`, `$url`, …) */
  readonly page: any;
  /** the environment in force (env.ts's overrides: a test may replace one of its functions) */
  readonly env: Partial<Env>;
  readonly req: { readonly inflight: number; readonly waiting: number };
  /** action functions (`<sn-resource call>`) running */
  readonly busy: number;
  readonly isDirty: boolean;
  /** called after each flush: render()'s, and on a dev page (render()'s default) the page's own too */
  readonly afterFlush: Array<(dirty: unknown[]) => void>;
  flush(): void;
  /** runs the wire pass now (and wires the painted rows), if it has not run: `render(html, { wire: 'late' })` */
  wire(): void;
  /**
   * delivers the page's rest module (task 1.12) now, as its script arriving: it runs if the first render has settled or
   * something asked for it (an event queued), else once that happens. `render(html, { split: 'late' })`; with
   * `'eager'` (the default) it ran as the page mounted
   */
  rest(): void;
  /** marks a fixed path (`$s<sid>.**`, `$r.<name>`, `$url`…); a path the page does not have marks nothing (node -1) */
  mark(path: string): void;
  /**
   * a dev build: the dev module's warnings by code (a test may replace it); without the
   * dev module, nothing
   */
  warn: (code: number, ...args: unknown[]) => void;
  destroy(): void;
  /** the app's view of resource `name` (api.ts), with the optimistic layers still waiting and the base under them (tests) */
  resource(name: string): ReturnType<ReturnType<typeof api.instance>['resource']> & { waiting(): number; base(): { items: any; total: any } };
  /** api.ts's `request` and `optimistic` (the islands' `app.…`) */
  request(url: string, init?: object): Promise<unknown>;
  optimistic<T>(change: () => void, run: () => Promise<T>): Promise<T>;
  /** api.ts's `on` (the islands' `app.on(event, fn)`: server events) */
  on(event: string, fn: (payload: any) => void): () => void;
  /** the nearest `data-sn-state` scope of `el`: `[sid, state]` */
  scope(el: Element): [number, any] | null;
  /** the page (core.ts), for tests of the next back end */
  readonly pg: core.Page;
}

export interface NextMount {
  parts: CompiledParts;
  /** the test's helpers and namespaces, and the manifest compilePage made of them */
  helpers: Record<string, unknown>;
  manifest: HelperManifest;
  /** the test's action functions (`<sn-resource call>`) */
  actions: Record<string, unknown>;
  /** with messages: the page's one language and its content namespace (`m`), as a build compiles them */
  locale?: CompileOptions['locale'];
  contentNs?: CompileOptions['contentNs'];
  /** the test sets the locale itself (`CompileOptions.appLocale`), as an app's `configure({ locale })` */
  appLocale?: boolean;
  /**
   * what the page's functions name that the test gives by their local name (render()'s function table): component
   * scripts' classes (or a lazy script's loader), `data-sn-import`'s loaders, lazy helper modules' loaders
   */
  locals?: Record<string, unknown>;
  /**
   * render()'s and firstPaint()'s `earlyRenderers`: by component name, the module or its default export, which the draw
   * module imports from the component's `<name>.early.ts` (CONTRACT.md "Draw pass" 13); one not given leaves the root
   * to the script (returns false)
   */
  renderers?: Record<string, unknown>;
  apis: ApisDef | null;
  /** the origins requests may go to besides the page's: the configured ones and the page's APIs' */
  origins: string[];
  /** render()'s environment (env.ts's overrides), and its request mock (the app's middleware chain ends with it) */
  env: Partial<Env>;
  requests?: Middleware;
  /** `'late'`: the wire pass waits for a flush, an event or `wire()` (the window between the passes) */
  wire?: 'now' | 'late';
  /**
   * the page's rest module (task 1.12, §2.1): `'eager'` (default) runs it as the page mounts; `'late'` holds it until
   * `rest()`: events on elements with handlers queue until then
   */
  split?: 'eager' | 'late' | 'demand';
  /**
   * `render({ firstPaint })`: the page is generated as a build generates it with its draw module (CONTRACT.md "Draw
   * pass"; `shareT`), which draws the first frame over the HTML before the first module mounts and adopts it. (The
   * app's early module, `src/sinter.early.ts`, is not run: SN550.) `after` runs between the draw and the mount; the draw reads
   * `storage`, `session` and `href` as the browser's `localStorage`, `sessionStorage` and `location`. A page the draw
   * emitter does not cover gets none: its first frame is the HTML, as in a build.
   */
  draw?: { after?: () => void; storage: Storage; session: Storage; href: string };
  /** a binding or mount threw (render() keeps it as a runtime warning) */
  warn(w: RuntimeWarning): void;
  /** stream transports by URL (render()'s mock streams, then `configure({ transport })`): sync.ts's `cfg.transport` while the page is mounted */
  transport?: (url: string) => Transport | undefined;
  /**
   * render()'s `pages`, described as a build describes them (next-page data, rt/prefetch.ts: on by default in a build; on in
   * render(), whose pages take what was prefetched, rt/res-ahead.ts), and the array parameters' reader when one has some
   */
  prefetch?: { pages: prefetchRt.PrefetchPage[]; lists?: Parameters<typeof prefetchPages>[1] };
}

/**
 * What the generator does with what a later task generates: `throw` (the test fails, naming the task), or `skip` (left
 * out) for a test that sets `globalThis[TODO]` (test/next/testing.test.ts), or for a whole run with
 * `SINTER_NEXT_TODO=skip`.
 */
export const TODO = Symbol.for('sinter.next.todo');
const todoMode = (): 'throw' | 'skip' =>
  (globalThis as { [TODO]?: 'skip' })[TODO] ?? (globalThis.process?.env?.SINTER_NEXT_TODO === 'skip' ? 'skip' : 'throw');

/** The error a page that needs what the next back end does not generate yet throws. */
export class NotGenerated extends Error {}

/**
 * Generates `parts` as a page module and mounts it on the document (render() wrote the page's HTML into it already;
 * the head templates the generator moves into the module are removed from it here).
 */
export function mountNext(doc: Document, o: NextMount): TestApp {
  return start(doc, o, false)!;
}

/**
 * `firstPaint()` on the next back end: the page generated with its draw module and drawn over the HTML (`o.draw`), as
 * the browser shows it before the first-render script runs; nothing mounted. Returns the page's HTML as generated.
 */
export function drawNext(doc: Document, o: NextMount & { draw: NonNullable<NextMount['draw']> }): { html: string } {
  let html = '';
  start(doc, o, true, (h) => { html = h; });
  return { html };
}

function start(doc: Document, o: NextMount, only: boolean, gen?: (html: string) => void): TestApp | null {
  const { parts, helpers, actions } = o;
  // the test's helpers, namespaces and actions as modules of their own (index.ts gave each namespace a module of its name)
  const genHelpers: HelperManifest = { module: HELPERS, names: o.manifest.names, namespaces: {} };
  for (const [ns, v] of Object.entries(o.manifest.namespaces)) genHelpers.namespaces[ns] = { ...v, module: v.module.startsWith('sinter:content/') ? v.module : NS + ns };
  const genActions: HelperManifest = { module: ACTIONS, names: [], namespaces: {} };
  for (const [k, v] of Object.entries(actions)) {
    if (typeof v == 'function') genActions.names.push(k);
    else if (v && typeof v == 'object') genActions.namespaces[k] = { module: ACTION_NS + k, members: Object.keys(v) };
  }
  // (the draw pass's globals: an earlier test's page leaves none)
  const gl = globalThis as { sn$q?: unknown; sn$T?: unknown; sn$e?: unknown; sn$si?: unknown; sn$t?: unknown };
  gl.sn$q = gl.sn$T = gl.sn$e = gl.sn$si = gl.sn$t = undefined;
  let g;
  try {
    g = generatePage(parts, { format: 'function', helpers: genHelpers, actions: genActions, apis: o.apis, origins: o.origins, todo: todoMode(), split: true, ahead: true, ...(o.draw ? { draw: true, shareT: true } : {}), ...(o.locale ? { locale: o.locale } : {}), ...(o.appLocale ? { appLocale: true } : {}), ...(o.contentNs ? { contentNs: o.contentNs } : {}) });
  } catch (e) {
    const m = (e as Error).message;
    if (/does not generate .* yet/.test(m)) throw new NotGenerated(`${m}\n(render() on the next back end: docs/proposals/next-backend.md §4.1)`);
    throw e;
  }
  // the templates the page's HTML holds, as a build's page has them (`<template id="sn-t-N">`; a build's are at the
  // end of the body, here in the head: no test sees them among the body's children); the rest module carries the
  // others as data (rt/tree.ts)
  for (const t of doc.querySelectorAll('template[id^="sn-t-"]')) t.remove();
  g.templates.forEach((x, i) => {
    if (x == null || g.dataT?.includes(i)) return;
    const e = doc.createElement('template');
    e.id = `sn-t-${i}`;
    e.innerHTML = x;
    doc.head.append(e);
  });

  // the app's configuration (api.ts `cfg`, which `configure()` wrote), with render()'s request mock at the end of the
  // middleware and the page's API origins in the allowlist; the rest the modules read from `cfg` as they run
  setEnv(o.env);
  R.mw = [...api.cfg.request, ...(o.requests ? [o.requests] : [])];
  R.origins = [...o.origins];
  R.apis = [];
  // stream transports: render()'s (its mock streams, then the configured one), while this page is mounted
  transports.render = o.transport ?? null;
  retryRt.use();
  const locale = api.cfg.locale;
  helpersRt.L.get = locale ? () => locale.get() : undefined;
  dom.schemes.clear();
  for (const x of schemesOf(api.cfg.urlSchemes)) dom.schemes.add(x);

  // requests of this page (a request of an earlier test's page that never ends is not counted)
  let inflight = 0, busy = 0;
  // (lazy loads of an earlier test's page that never end, a gate never opened, are not counted either: lazy.ts's count
  // is every page's)
  const lazyB = lazyRt.L.b;
  const count: Wrap = async (_, go) => { inflight++; try { return await go(); } finally { inflight--; } };
  R.wrap.unshift(count);
  // the action functions a `call` resource runs, counted while they run (`busy`)
  const counted = (f: unknown) => (typeof f != 'function' ? f : (...a: unknown[]) => {
    busy++;
    // (while it is inside a request, the request counts it; a request waiting between retries is not busy)
    const c = a.at(-1) as { request?: (...x: unknown[]) => Promise<unknown> } | undefined;
    if (c && typeof c.request == 'function') {
      const q = c.request;
      a[a.length - 1] = { ...c, request: async (...x: unknown[]) => { busy--; try { return await q(...x); } finally { busy++; } } };
    }
    let r: unknown;
    try { r = (f as (...a: unknown[]) => unknown)(...a); } catch (e) { busy--; throw e; }
    if (r && typeof (r as Promise<unknown>).then == 'function') return (r as Promise<unknown>).finally(() => { busy--; });
    busy--;
    return r;
  });
  const sids = new WeakMap<Node, number>();
  const modules: Record<string, object> = { '@tiaforge-ui/sinter/messages/format': messageFormat, [HELPERS]: helpers, [ACTIONS]: Object.fromEntries(Object.entries(actions).map(([k, v]) => [k, counted(v)])) };
  for (const ns of Object.keys(o.manifest.namespaces)) modules[NS + ns] = (helpers[ns] ?? {}) as object;
  // component scripts, lazy packages' loaders, lazy helper modules' loaders: by the specifiers the generator imports them from
  const given = o.locals ?? {};
  const put = (spec: string, name: string, v: unknown) => { modules[spec] = { ...modules[spec], [name]: v }; };
  // a component script's constructor that throws while the page mounts: the runtime goes on (D10), render() rejects
  // with it, as a page that failed to mount (a binding's throw stays a runtime warning)
  let mounting: unknown[] | null = [];
  const made = (v: unknown) => typeof v != 'function' ? v : new Proxy(v, {
    construct(t, a, n) { try { return Reflect.construct(t, a, n); } catch (e) { mounting?.push(e); throw e; } },
  });
  for (const x of parts.scripts) if (x.local in given) put(x.module, x.export, made(given[x.local]));
  for (const x of parts.scripts) if (x.early) {
    const r = o.renderers?.[x.name] as { default?: unknown } | undefined;
    put(x.early, 'default', (typeof r == 'function' ? r : r?.default) ?? (() => false));
  }
  for (const x of parts.lazy) put(`${LAZY_LOADER}${x.spec}.js`, 'load', given[x.local] ?? (() => Promise.resolve()));
  for (const x of parts.lazyHelpers) if (x.local in given) put(x.module, LOAD, given[x.local]);
  for (const ns of Object.keys(genActions.namespaces)) modules[ACTION_NS + ns] = Object.fromEntries(Object.entries(actions[ns] as object).map(([k, v]) => [k, counted(v)]));
  // scope.ts's `state`, noting each state element's sid (render()'s `state(el)` marks `$s<sid>.**`)
  modules[RT + 'scope'] = { ...scope, state: (el: Node, sid: number, init: ($: any) => object, body: () => void) => { sids.set(el, sid); scope.state(el, sid, init, body); } };
  const im = (spec: string) => {
    const m = modules[spec] ?? (spec.startsWith(RT) ? RT_MODULES[spec.slice(RT.length)] : undefined);
    if (!m) throw new Error(`render() on the next back end: the page imports ${spec}, which the test does not give`);
    return m;
  };

  // (a dev build: what the dev module reported with its place in the markup is not reported again)
  const err = (e: unknown) => (e && typeof e == 'object' && devRt.told.has(e)) || o.warn({ code: 6, message: `sinter: ${(e as Error)?.message ?? String(e)}`, error: true, environment: false });
  // the draw module (`render({ firstPaint })`): the first frame drawn over the HTML (no early module: SN550)
  if (o.draw) {
    const d = o.draw;
    if (g.draw) {
      const loc = Object.assign(new URL(d.href), { replace() {}, assign() {} });
      // eslint-disable-next-line no-new-func -- tests only; a build loads the draw script
      (new Function('sn$im', 'localStorage', 'sessionStorage', 'location', '"use strict";\n' + g.draw)(im, d.storage, d.session, loc) as (r: ParentNode) => unknown)(doc);
    }
    d.after?.();
  }
  if (only) {
    // (nothing mounts: the drawing's time is no clock of a later page, env.ts `now`)
    gl.sn$t = undefined;
    // (nothing mounts: the request count goes with the call)
    const i = R.wrap.indexOf(count);
    if (i >= 0) R.wrap.splice(i, 1);
    gen?.(g.html);
    return null;
  }
  let pg: core.Page;
  if (g.code == null) {
    // a page with nothing to run: an empty page, so the adapter has one
    pg = core.page({ p: [], r: [], x: {} }, [], () => {}, { root: doc, wire: 'now' });
  } else {
    // eslint-disable-next-line no-new-func -- tests only; a build loads the generated module
    pg = new Function('sn$im', 'sn$o', '"use strict";\n' + g.code)(im, { root: doc, wire: o.wire ?? 'now', err }) as core.Page;
  }
  pg.err = err;
  // the rest module: run now (eager), or when the test delivers it (`rest()`)
  let rest: split.Rest | null = null;
  if (g.rest) {
    split.split(pg, null);
    // (a page whose same-page links are the rest module's: held until it ran, as a build's first module does)
    if (g.hold) split.hold(pg);
    // eslint-disable-next-line no-new-func -- tests only
    rest = new Function('sn$im', '"use strict";\n' + g.rest)(im) as split.Rest;
    if ((o.split ?? process.env.SINTER_NEXT_SPLIT) == 'demand') {
      // (the suite's check of the queue: it arrives when something first asks for it, an event or a branch)
      const p = pg as core.Page & { nd: () => void }, nd = p.nd, f = rest;
      p.nd = () => { split.arrive(pg, f); nd(); };
    } else if (o.split != 'late') split.arrive(pg, rest, true);
  }
  if (o.prefetch?.pages.length) prefetchRt.ahead(pg, prefetchPages(o.prefetch.pages, o.prefetch.lists));
  if (o.wire != 'late') wireRows(pg);
  const failed = mounting;
  mounting = null;
  if (failed.length) { core.destroy(pg); throw failed[0]; }

  const afterFlush: TestApp['afterFlush'] = [];
  // (a dev page: after each of its flushes, its own microtask's and a stream's frame's too)
  const dv = pg.dv;
  if (dv) { const a = dv.a; dv.a = () => { a(); if (!pg.x) for (const h of afterFlush) h([]); }; }
  // the page's resources, as app code got them while it was mounted (a test reads them after `destroy()` too)
  let inst: ReturnType<typeof api.instance> | undefined;
  try { inst = api.instance(doc); } catch { /* a page without resources */ }
  return {
    root: doc, pg, afterFlush,
    get page() { return pg.$; },
    get env() { return rtEnv; },
    // (requests waiting between retries: retry.ts's count)
    req: { get inflight() { return inflight; }, get waiting() { return retryRt.L.waiting; } },
    // (debounced runs and queued actions too: handlers.ts's count, every page's; lazy loads in flight: lazy.ts's)
    get busy() { return busy + handlersB.n + Math.max(0, lazyRt.L.b - lazyB); },
    get isDirty() { return !pg.x && pg.q.length > 0; },
    wire: () => wireRows(pg),
    rest: () => { if (rest) split.arrive(pg, rest); },
    flush() {
      // a page gone flushes nothing
      if (pg.x) return;
      core.flush(pg);
      if (!dv) for (const h of afterFlush) h([]);
    },
    mark(path) { core.mark(pg, pg.ps.x[path] ?? -1); },
    get warn() { return pg.dv?.w ?? (() => {}); },
    set warn(f) { if (pg.dv) pg.dv.w = f; },
    destroy() {
      core.destroy(pg);
      if (transports.render == o.transport) transports.render = null;
      const i = R.wrap.indexOf(count);
      if (i >= 0) R.wrap.splice(i, 1);
    },
    resource(name) {
      const v = (inst ?? api.instance(doc)).resource(name), r = (pg as core.Page & { rs: Record<string, res.Res> }).rs[name]!;
      return { ...v, waiting: () => resOptimistic.waiting(r), base: () => resOptimistic.base(r) };
    },
    request: (u, i) => (inst ?? api.instance(doc)).request(u, i),
    optimistic: (c, run) => (inst ?? api.instance(doc)).optimistic(c, run),
    on: (n, f) => (inst ?? api.instance(doc)).on(n, f),
    scope(el) {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = scope.stateOf(e), sid = sids.get(e) ?? scope.sidOf(e);
        if (s && sid != null) return [sid, s];
      }
      return null;
    },
  };
}

/**
 * `cfg.transport` as sync.ts reads it: render()'s (its mock streams, then the configured one) while a page of render()
 * is mounted, else the configured one (`configure({ transport })` writes `app`)
 */
const transports: { app: api.Config['transport']; render: api.Config['transport'] } = { app: api.cfg.transport, render: null };
Object.defineProperty(api.cfg, 'transport', {
  get: () => transports.render ?? transports.app,
  // (a snapshot of `cfg` taken while a page of render() is mounted holds render()'s: restoring it changes nothing)
  set: (v: api.Config['transport']) => { if (v == null || v !== transports.render) transports.app = v; },
  configurable: true, enumerable: true,
});

/** The transport `configure({ transport })` set (render()'s stream lookup asks it after the test's mock streams). */
export const configuredTransport = (url: string): Transport | undefined => transports.app?.(url);

/** The rows list.ts painted and waits to wire after the first paint: wired now, and rows made from now on are wired at once. */
function wireRows(pg: core.Page): void {
  if (!pg.w) core.wire(pg);
  while (pg.l && pg.l.length) pg.l.shift()!();
  pg.l = 0;
}
