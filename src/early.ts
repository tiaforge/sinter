// @tiaforge-ui/sinter/runtime/early: what a page's early file runs before the first paint. It starts the
// requests of the resources whose URL is known before any data (the page module's request layer
// takes the responses), and renders, once, the bindings the compiler found renderable before any data: page-level values from state
// (persisted values read from storage) and helpers, and the branch of each such `data-sn-if`.
// No reactivity: the page module mounts later and takes the rendered DOM over (an early branch is
// adopted, not rendered again). The early file and the page bundle are bundled apart (they share
// one chunk, `runtime/security` and `url`, and hold copies of the rest), so what they
// share goes through a global: `start` (early file) and `rendered` (page module, from the core) meet there.
import { config, signInTarget } from './runtime/config.js';
import { CONFIG, DRAWING, EMBEDDED, OBSERVING, SERVED, WAITING } from './runtime/early-flags.js';
import { parsed, type Env } from './runtime/env.js';
import { handoff, meeting, prefetched, type EarlyApi, type Prefetched } from './runtime/handoff.js';
import { schemesOf, STYLE_BAD, urlAllowed } from './runtime/security.js';
import { readUrl } from './runtime/url.js';
import { results, type ComputeSlots } from './compute-key.js';
import { otherTimes } from './runtime/zone.js';
import type { lists } from './runtime/lists.js';

export { lists } from './runtime/lists.js';
export { taps } from './taps.js';
/** a numbered list's page (`model`), for a page whose early requests start one at the page its URL names */
export { toPage } from './runtime/pages.js';
import type { EarlyIR } from './ir.js';

/** What the early requests read from the outside world: the clock, the location, fetch. */
type EarlyEnv = Pick<Env, 'now' | 'href' | 'fetch'>;
/** `setEnv()`'s environment once `configured` has read it (tests): the token's storage and the guard's redirect use it; else the browser's */
let io: Partial<Env> | null = null;
/** the browser's: before the first paint only an app early module could have configured another */
const browser = (): EarlyEnv => ({ now: Date.now, href: () => location.href, fetch: (r) => fetch(r) });
/**
 * `setEnv()` (tests), else the browser: for a page whose app has an early module (the compiler
 * passes it to `requests`), and for tests; only then does the early file carry the config.
 */
export const configured = (): EarlyEnv => {
  const e = (io = config.env);
  return { now: e?.now ?? Date.now, href: e?.href ?? (() => location.href), fetch: e?.fetch ?? ((r) => fetch(r)) };
};

export { $k } from './runtime/keys.js';
/** for a page whose early requests include a paginated resource's first page (the compiler passes it to `requests`) */
export { $rq, withParams } from './runtime/url.js';
/** a URL template (`data-sn-href`, an early request's `src`) the early file fills, compiled (compile.ts `urlCode`) */
export { $href, $hq, $hv } from './runtime/url.js';

/** On the start comment of a `data-sn-if` (or a choice) the early chunk rendered: the branch, its nodes and the end comment, for the runtime to adopt. */
export const EARLY = Symbol.for('sinter.early');
export interface EarlyBranch { br: number; nodes: Node[]; end: Comment }

/** an anchor's start comment, exactly: `<!--sn 4-->` at the page's top level, `<!--sn-->` in a row (`<!--snippet-->` is not) */
const isStart = (n: Node | null) => n?.nodeType == 8 && /^sn(?: \d+)?$/.test((n as Comment).data);
/** a root's id: a `data-sn` element's, a root anchor's (`<!--sn 4-->`); null for any other node */
const idOf = (n: Node) => (n.nodeType == 1
  ? (n as Element).hasAttribute('data-sn') ? +(n as Element).getAttribute('data-sn')! : null
  : n.nodeType == 8 && (n as Comment).data.length > 3 && isStart(n) ? +(n as Comment).data.slice(3) : null);
/** an anchor's end comment: the first `<!--/sn-->` after its start that closes no anchor nested in between (null: not parsed yet) */
const endOf = (start: Node): Comment | null => {
  let d = 0;
  for (let n = start.nextSibling; n; n = n.nextSibling) if (n.nodeType == 8) {
    const t = (n as Comment).data;
    if (t == '/sn') { if (!d--) return n as Comment; } else if (isStart(n)) d++;
  }
  return null;
};
/** the page's roots: `data-sn` elements and anchors' start comments, under `top`, by id */
const rootsIn = (top: Node, f: (id: number, n: Node) => void) => {
  const tw = (top.ownerDocument ?? (top as Document)).createTreeWalker(top, 129 /* SHOW_ELEMENT | SHOW_COMMENT */);
  for (let n: Node | null = tw.currentNode; n; n = tw.nextNode()) {
    const id = idOf(n);
    if (id != null) f(id, n);
  }
};
/**
 * A head template's nodes, cloned: `<template id="sn-t-<id>">`; a negative `id` (`-1 - id`) is one
 * inside `<svg>` or `<math>`, whose head template holds that element: its children are the row
 */
const tplOf = (id: number) => document.getElementById('sn-t-' + (id < 0 ? -1 - id : id)) as HTMLTemplateElement | null;
/**
 * What an anchor's writer returns while one of its templates is not parsed yet: an anchor in the head comes
 * before the head templates, which are last in the head. The observer tries it again in a later pass.
 */
const WAIT = Symbol('wait');

type Fn = (...a: any[]) => any;

/**
 * The page's early part, built when the early file starts: the early requests (`ir.res`), the
 * function table, and its compiled renderer (compiler/early-render.ts): `scopes` over the base
 * scope, then `render` with them.
 */
export type EarlyPage = () => { ir: Pick<EarlyIR, 'path' | 'urlArrays' | 'emb' | 'si'>; fns: Fn[]; scopes(base: any): any[]; render(doc: Document, scopes: any[], base: any): void; req?: Requests; locale?: typeof locale; lists?: typeof lists; away?: (o: any, base: any) => boolean };
/** The page's draw (compiler `EarlyParts.draw`, its draw file): its resources (`ir.dr`), and its renderer as the early page's. */
export interface DrawPage { ir: Pick<EarlyIR, 'dr'>; scopes(base: any): any[]; render(doc: Document, scopes: any[], base: any): void }

/**
 * The page's early requests, compiled (compiler/index.ts `earlyRequests`, from `EarlyIR.res`): `q` once per request,
 * over the root scopes and the base scope. `u` makes its URL as the page module will (or throws, or is false: not
 * known early, or its `when` is false); `a`: its API's credentials, static headers and token; `r`: it needs the token;
 * `lo`: low priority.
 */
export type Requests = (q: (u: () => string | false, a?: EarlyApi, r?: 0 | 1, lo?: 0 | 1, n?: string) => void, scopes: any[], base: any) => void;

/** the configured locale source, for a page whose early functions read `$locale` (others carry no config) */
export const locale = () => config.locale;

/**
 * The dev server's early module (builds use `observe`): renders the page's early part. A deferred, render-blocking
 * module: it runs after the parse, and the first paint waits for it where the browser supports `blocking` (dev only;
 * Firefox paints first).
 */
export function start(page: EarlyPage | null, req: EarlyRequests | null = null, doc: Document = document): void {
  prime(page, req, doc)();
}

/** Starts the page's early requests at once and returns the render step. */
function prime(page: EarlyPage | null, req: EarlyRequests | null = null, doc: Document = document): () => void {
  let p: ReturnType<typeof prepare> = null, gone = false;
  // the requests need no DOM: they start before anything waits
  try { if (page) { p = prepare(page(), req); gone = !p; p?.fetch(); } } catch (e) { fail(e); }
  let ran = false;
  return () => {
    // sent to sign in: the page module does not mount
    if (ran || gone) return;
    ran = true;
    // started only now: a render stub that failed to load leaves the page module to mount by itself
    const m = meeting();
    m.started = true;
    // a failure is reported, and the page module mounts all the same
    try { p?.render(doc); } catch (e) { fail(e); }
    m.finish();
  };
}

/**
 * The early file's entry for a page without early requests: renders at once (the early
 * file is a deferred module, run after the parse and before the first paint), and tells the page module.
 */
export function run(page: EarlyPage, doc: Document = document): void {
  const m = meeting();
  m.started = true;
  // a failure is reported, and the page module mounts all the same
  try { const p = page(), $ = scope(p, null); if (p.away?.(p, $)) return; p.render(doc, p.scopes($), $); } catch (e) { fail(e); }
  m.finish();
}

const fail = (e: unknown) => { setTimeout(() => { throw e; }); };

/**
 * The early script's entry in builds: a classic script in the head, run while the head is parsed,
 * before any of the body exists. It starts the early requests at once
 * and renders each early root as the parser closes it, from a MutationObserver: its callback is a
 * microtask at the end of the parser's task, so it runs before the browser can paint that element,
 * in every browser and with no `blocking` attribute. Nothing waits for the network.
 * At DOMContentLoaded a last pass renders what is left, and the page module may mount. Each pass
 * looks only at the elements the parser has added since: no query over the whole document.
 */
export function observe(page: EarlyPage | null, req: EarlyRequests | null = null, doc: Document = document): void {
  const m = meeting();
  m.started = true;
  let p: ReturnType<typeof prepare> = null, gone = false;
  try { if (page) { p = prepare(page(), req); gone = !p; p?.fetch(); } } catch (e) { fail(e); }
  // sent to sign in: the page module does not mount
  if (gone) return;
  if (!p) { m.finish(); return; }
  const prep = p;
  /** every root seen, by id: `data-sn` elements and anchors' start comments; `fresh`: any since the last pass */
  const roots = new Map<number, Node>(), done: boolean[] = [];
  let fresh = false, held = 0;
  let left: Set<string> | null = null;
  // the anchors: every comment once, in document order. The iterator stops where the document ends so far and goes on
  // from there in the next pass (it follows a removal of the node it stands on), so no pass looks at a comment twice,
  // nor at the rows and branches a pass inserted, which hold no root and are before it. The elements: the few with
  // `data-sn`, which the browser finds without handing every element of the page to the script
  const it = doc.createNodeIterator(doc.documentElement, 128 /* SHOW_COMMENT */);
  const root = (n: Node) => { const id = idOf(n); if (id != null && roots.get(id) != n) { roots.set(id, n); fresh = true; } };
  const scan = () => {
    for (let n: Node | null; (n = it.nextNode());) root(n);
    doc.querySelectorAll('[data-sn]').forEach(root);
  };
  const pass = (all: boolean) => {
    // every root seen so far: its attribute-like bindings are written at once (its attributes are all there when the
    // parser inserts it), its content bindings once the parser has closed it (`w`, each binding once). A pass runs
    // when roots were added or a content binding is still waiting
    if (!all && !fresh && !held) return;
    fresh = false;
    // (it is in the head before every root of the page's content)
    if (SERVED) left ??= leftOf(doc, page!().ir.emb);
    const cur = (live = { pick: roots, all, done, i: 0, held: 0, left });
    try { prep.render(doc); } catch (e) { fail(e); }
    live = null;
    held = cur.held;
  };
  let ended = false;
  // the records are not read: the callback is the moment (the end of the parser's task), the iterator finds the nodes
  const o = new MutationObserver(() => { if (ended) return; scan(); pass(false); });
  o.observe(doc.documentElement, { childList: true, subtree: true });
  // what is parsed already (`<html>`, the head so far: its anchors too)
  scan();
  pass(false);
  const end = () => {
    if (ended) return;
    o.disconnect();
    scan();
    pass(true);
    ended = true;
    m.finish();
    // the draw: what the requests' data shows, once it is there and the page module has not mounted yet (`dw`)
    try { prep.drawAt(doc); } catch (e) { fail(e); }
  };
  if (doc.readyState != 'loading') end(); else doc.addEventListener('DOMContentLoaded', end, { once: true });
}

/**
 * During an observing pass, at the page's top level: the roots it renders, by id (`pick`); `all`: the last pass;
 * `done`: the bindings already written, by their place in the renderer's order (`i`: the next one's), which is the
 * same in every pass; `held`: the content bindings that still wait. Null while a row or a branch is rendered: its
 * clone is whole, and each of its bindings is written once. `left`: of a page a server wrote, the roots this script draws.
 */
let live: { pick: Map<number, Node>; all: boolean; done: boolean[]; i: number; held: number; left: Set<string> | null } | null = null;
/**
 * A page a server wrote (`sinter({ embed: { html } })`, src/server-template.ts) shows its content already: only the roots it
 * names are drawn, with what the browser alone knows. All of them, and nothing is taken over, where the page is
 * not this visitor's: a token is stored (its data is the signed-out answer), or it has other times than theirs
 * (`*`: it has no data to draw them from, and they stay until the page module has it)
 */
const leftOf = (doc: Document, emb: EarlyIR['emb']): Set<string> | null => {
  const h = doc.querySelector('[data-sn-left]'), ids = h?.getAttribute('data-sn-left'), zone = h?.getAttribute('data-sn-zone');
  if (!h || ids == null) return null;
  if ((zone?.[0] != '*' && otherTimes(zone)) || Object.values(emb ?? {}).some((e) => e.t && token(e.t) != null)) { h.removeAttribute('data-sn-left'); return null; }
  return new Set(ids.split(' '));
};
/** a content binding (text, a control's value, an anchor) waits for the parser to close its element, or to parse the anchor's end */
const content = (el: Node, wr: unknown) => el.nodeType == 8 || !!(wr as { c?: 1 }).c;

/** whether the parser has moved past `el`: it, or an ancestor, has a following node */
const closed = (el: Node): boolean => {
  for (let n: Node | null = el; n && n.nodeType == 1; n = n.parentNode) if (n.nextSibling) return true;
  return false;
};
/**
 * A root to render now: an element closed, an anchor whose end comment is parsed. `<html>` and
 * `<body>` at once: their attributes are all there when they are created, and no early binding
 * writes their content. Any other comment is a text's own marker (`<!---->` before a `<template data-sn-text>`
 * that no element precedes), which only a row's or branch's clone has: whole when it is inserted, so at once.
 */
const ready = (el: Node) => {
  if (el.nodeType == 8) return !isStart(el) || !!endOf(el);
  const n = (el as Element).localName;
  return n == 'html' || n == 'body' || closed(el);
};

/** the JSON of the head's embedded data element `data-sn="<id>"`, parsed */
const json = (id: number) => JSON.parse(document.querySelector(`head > script[data-sn="${id}"]`)!.textContent!);

/** `$r` over the page's embedded data: each resource's data (by its `select` path), parsed once; another resource throws */
function embedded(emb: NonNullable<EarlyIR['emb']>): any {
  const got = new Map<string, unknown>();
  return new Proxy(Object.create(null), {
    get(_, name) {
      const e = typeof name == 'string' ? emb[name] : undefined;
      if (!e) throw Error('sinter: not available early');
      // the signed-out answer, with a token stored: not this visitor's (the page module renders theirs)
      if (e.t && token(e.t) != null) throw Error('sinter: not available early');
      if (!got.has(name as string)) {
        let v: any = json(e.id);
        for (const k of e.select ? e.select.split('.') : []) v = v?.[k];
        // a list without `key` (`ls`) is `[]` when empty, as in the page module
        got.set(name as string, v ?? (e.ls ? [] : v));
      }
      return got.get(name as string);
    },
  });
}

/**
 * Helpers the server runs (`sinter({ compute })`, docs/compute.md), on a page whose early bindings call one: the
 * waiting let's wrapper and its call (the page module's `$w` and `$q`, compiler/early-parts.ts writes them `$cw` and
 * `$cq`), over the results the server wrote into the page. A hit is the value the page module finds there too. A miss
 * (no result, a result for other arguments, a placeholder the parser has not reached) has no loader here: it throws,
 * so what reads the let is the page module's, as it is without compute. (Painting the let `undefined` instead would
 * let a component's early renderer fill its root for no data, which its script then kept once the let had a value.)
 * Bundled into the early files of those pages only (vite.ts `PAGE_OWN`).
 */
export function cz(slots: ComputeSlots): [(f: () => unknown) => unknown, (i: number, name: string, a: () => unknown[]) => unknown] {
  const r = results(slots, (id) => {
    const el = document.querySelector(`head > script[data-sn="${id}"]`);
    if (!el) throw Error('sinter: not available early');
    return el.textContent;
  }, () => {});
  return [
    (f) => f(),
    (i, name, a) => { const h = r.has(i, name) && r.hit(i, name, a()); if (h) return h.v; throw Error('sinter: not available early'); },
  ];
}

/** The base scope: what is not available before data throws, and the binding (or request) is left to the page module. */
function scope(o: ReturnType<EarlyPage>, req: EarlyRequests | null): any {
  let emb: any = null, url: any = null;
  // array parameters as lists: only a page that has them passes `lists` (and carries it)
  const more = (h: string, u: any) => (o.lists ? o.lists(h, o.ir.urlArrays!, u) : u);
  return new Proxy(Object.create(null), {
    get(_, k) {
      // a state field the build computed, embedded in the head: parsed when the early script runs (the compiler writes
      // the ones this file reads first in the head, and the early script, a build's or the dev server's, comes after them)
      if (k == '$d') return json;
      // `$locale`: `configure({ locale })` from the app's early module, on pages whose early functions read it
      const l = k == '$locale' ? o.locale?.() : null;
      if (l) return l.get();
      // the resources whose data is embedded in the page: read from it (the head is parsed before any binding)
      // (`EMBEDDED`: off in the head script of a site none of whose pages has embedded data, which then holds no reader)
      if (EMBEDDED && k == '$r' && o.ir.emb) return (emb ??= embedded(o.ir.emb));
      // the URL, as the page module reads it (a page with early requests reads it there, once for both)
      if (k == '$url' && !req) return (url ??= more(location.href, readUrl(location.href, o.ir.path)));
      // the clock is for requests only: no early binding reads it
      if (req) return req.read(k, o.ir.path, more);
      throw Error('sinter: not available early');
    },
  });
}

/**
 * The early requests: the compiler has the early file import this only when the page has resources
 * to request early, so a page without them carries none of it (nor the URL templates). `read`: what
 * only requests may read (`$now`, `$url`); `send`: starts the requests whose URL is known.
 */
export interface EarlyRequests {
  read(key: PropertyKey, path: string[] | undefined, more?: (href: string, url: any) => any): unknown;
  send(req: Requests, scopes: any[], base: any): void;
}

/** `envOf`: where the environment comes from (`configured` where an app early module may set it) */
export function requests(envOf: () => EarlyEnv = browser): EarlyRequests {
  let url: Record<string, string | string[]> | null = null, now: Date | null = null, e: EarlyEnv | null = null;
  // the environment only requests read (the clock, the location, fetch): read when first needed, after the app's early module ran
  const env = () => (e ??= envOf());
  return {
    read(k, path, more = (_, u) => u) {
      if (k == '$now') return (now ??= new Date(env().now()));
      if (k == '$url') { const h = env().href(); return (url ??= more(h, readUrl(h, path))); }
      throw Error('sinter: not available early');
    },
    /**
     * the resources whose URL is known now: `when` holds and every value is there (a paginated one: its first page).
     * Each URL's origin is the build's: a path, or an origin of `sinter({ origins })` (compile.ts `earlyOrigin`)
     */
    send(req, scopes, base) {
      const e = env();
      send((u, i) => e.fetch(new Request(u, i)), e.href(), req, scopes, base);
    },
  };
}

/** a GET: the page's own `fetch`, or the environment's (`configured`) */
type Go = (url: string, init: RequestInit) => Promise<Response>;
/** starts the requests whose URL is known; `here`: the page's */
function send(go: Go, here: string, req: Requests, scopes: any[], base: any): void {
  const P = handoff();
  req((u, a, r, lo, n) => {
    try {
      const x = u();
      if (!x) return;
      const h = new URL(x, here).href;
      add(P.s, go, h, lo, a, r);
      // a resource the draw reads: its URL by its name
      if (n != null) (P.n ??= new Map()).set(n, h);
    } catch { /* not known early: the page module requests it */ }
  }, scopes, base);
}

/**
 * What a page's request script does (`ask`), compiled: `q` once per request, over the base scope (`$url`, `$now`): its
 * URL (throws, or false: not known early, or its `when` is false), its headers, the name of a resource the draw reads,
 * low priority, credentials. True: nothing was asked for, since the head script sends the visitor to sign in
 */
export type Ask = (q: (u: () => string | false, h: Record<string, string>, n?: string | 0, lo?: 0 | 1, cr?: RequestCredentials) => void, base: any) => true | void;
/**
 * A page's request script in builds (compiler/index.ts `askLines`): a classic script of its own, first in the head and
 * small, so the page's requests leave before the head scripts that render are there. For a page whose requests read only
 * the URL, the clock and constants, in an app without an early module; any other page's leave from its head script
 * (`observe`). It also asks for the page's draw file (in a `<template data-sn-draw>` before it): from here that arrives with the data,
 * and shares the connection with none of what the first paint waits for. For a
 * visitor the head script sends to sign in it asks for nothing.
 */
export function ask(req: Ask, path?: string[], more?: typeof lists, arrays?: string[]): void {
  const here = location.href, s = handoff().s, u = readUrl(here, path);
  try {
    if (req((u, h, n, lo, cr = 'same-origin') => {
      try {
        const x = u(), c = new AbortController();
        if (!x) return;
        const url = new URL(x, here).href, H = new Headers(h);
        // (each URL once, as `add`)
        if (!s.has(url)) {
          const res = fetch(url, { headers: H, credentials: cr, signal: c.signal, priority: lo ? 'low' : 'auto' });
          res.catch(() => {});
          s.set(url, { res, c, cr, h: H });
        }
        if (n) (handoff().n ??= new Map()).set(n, url);
      } catch { /* not known early: the page module requests it */ }
    }, { $url: more ? more(here, arrays!, u) : u, $now: new Date() })) return;
  } catch { /* the guard's condition is not known early: the page module's requests */ }
  // nothing for the draw to wait for (signed out, on a page that reads the user alone)
  if (!handoff().n) return;
  // the draw's script, out of its template: a node the parser made, so no URL is written here (Trusted Types), and with
  // the nonce the server gave it
  const t = document.querySelector<HTMLTemplateElement>('template[data-sn-draw]');
  t?.replaceWith(t.content);
}

/**
 * Starts the request for a URL (once), as the request layer sends a GET with no middleware (Accept JSON, its API's
 * credentials and static headers, `a`, and its token): taken once by a request that is the same at the end of the
 * middleware chain (handoff.ts `takeEarly`). `lo`: with low priority; `need`: the operation needs the token.
 */
function add(s: Prefetched['s'], go: Go, url: string, lo?: 0 | 1, a?: EarlyApi, need?: 0 | 1): void {
  if (s.has(url)) return;
  const h = new Headers(a?.h), cr = a?.c ?? 'same-origin', t = a?.t, v = t ? token(t) : null;
  // signed out: an operation that needs the token is not requested (the page module reads it as signed out)
  if (t && v == null && need) return;
  h.has('Accept') || h.set('Accept', 'application/json');
  // the API's token, as the request layer adds it: the page's request is then the same, and takes this response
  if (v != null) h.has(t!.h) || h.set(t!.h, t!.p + v);
  const c = new AbortController(), res = go(url, { headers: h, credentials: cr, signal: c.signal, ...(lo ? { priority: 'low' } : {}) } as RequestInit);
  res.catch(() => {});
  s.set(url, { res, c, cr, h });
}

/** set while the draw renders: branches and rows the early pass left are kept or replaced, not rendered over */
let drawing = false;
/**
 * The draw, at an anchor: the branch the early pass left there is kept when it is branch `br` (true: nothing to render),
 * else removed (false: render `br`, if any)
 */
const redraw = (start: Comment, br: number): boolean => {
  const pre = (start as any)[EARLY] as EarlyBranch | undefined;
  if (!pre) return false;
  if (pre.br == br) return true;
  clear(start, pre.end);
  delete (start as any)[EARLY];
  return false;
};
/** removes what was rendered at an anchor (its nodes, and what is at the anchors among them), up to its end comment */
const clear = (start: Comment, end: Comment) => { for (let n; (n = start.nextSibling) && n != end;) n.remove(); };
/** renders the bindings of a branch or a row again, over the nodes it has */
const again = (nodes: Node[], r: Branch | 0 | undefined, s: any) => { if (r) { r((nodes as Fixed).raw ?? nodes, s); fixer?.(nodes); } };
/**
 * The draw (docs/first-paint.md#the-draw): when the response of an early request the page's draw reads arrives, before
 * the page module mounts, its data is read (a copy of the response, which the page module still takes), handed over
 * for the page module to mount with, and the draw's bindings render again over what has arrived: the rows of its lists,
 * the branches over its data and status. A binding over data not there yet throws, and waits for a later response or the
 * page module. A branch rendered before stays when it is the one to show, and so do a list's rows while it has as many items:
 * their bindings render again over them, as at the page module's takeover.
 *
 * It is the page's draw file, an async script with all it needs in it: it may run before the head scripts, and draws
 * once the parse has ended (now, if it has), over the early page's base scope.
 */
export function dw(page: () => DrawPage, load?: () => Promise<unknown>): void {
  // the handoff: the requests, where the head script says the parse has ended (`b`), where the draw hands the page module
  // the data it read (`d`), and where the page module says it has mounted (`m`)
  const P = prefetched();
  if (WAITING && P && load) { P.u = uncover; later(() => load().then(() => { uncover(); P.r?.(); }, () => { uncover(); covered = null; })); }
  if (P?.b) draw(page(), P, ...P.b); else if (P) P.q = (base, doc) => draw(page(), P, base, doc);
}
function draw(d: DrawPage, P: Prefetched, base: any, doc: Document): void {
  const got = new Map<string, unknown>(), dr = d.ir.dr ?? {};
  const unknown = () => { throw Error('sinter: not available early'); };
  const scope = Object.create(base, {
    // one time for the whole draw; what reads it is evaluated again as the page module mounts
    $now: { value: new Date() },
    // (`e`: one with a `for`, an empty list as the page module mounts; not drawn: embedded in the page, or it throws there)
    $r: { value: new Proxy(Object.create(null), { get: (_, n) => (got.has(n as string) ? got.get(n as string) : n in dr ? ('e' in dr[n as string]! ? [] : unknown()) : base.$r[n]) }) },
    $meta: { value: new Proxy(Object.create(null), {
      get: (_, n) => (got.has(n as string)
        // (what the page module adds from the response's other fields, a pager's pages or a total, is not known here)
        ? new Proxy({ loading: false, error: null, loadedAt: new Date() } as Record<PropertyKey, unknown>, { get: (o, k) => (k in o ? o[k] : unknown()) })
        : unknown()),
    }) },
  });
  const run = () => {
    if (P.m) return;
    drawing = true;
    if (WAITING) { gap = null; P.r = run; }
    try { d.render(doc, d.scopes(scope), scope); } catch (e) { fail(e); } finally { drawing = false; }
  };
  for (const [n, x] of Object.entries(dr)) {
    if ('e' in x) continue;
    // signed out: loaded, empty, with no request, as at mount
    if (x.t && token({ s: x.t[0], k: x.t[1], h: '', p: '' }) == null) { got.set(n, x.ls ? [] : null); continue; }
    const u = P.n?.get(n), res = u != null ? P.s.get(u)?.res : undefined;
    if (!res) continue;
    res.then((r) => (r.ok && !P.m ? r.clone().json() : undefined)).then((j) => {
      if (j === undefined || P.m) return;
      (P.d ??= Object.create(null))[u!] = j;
      let v = j;
      for (const k of x.select ? x.select.split('.') : []) v = v?.[k];
      got.set(n, v ?? (x.ls ? [] : v));
      run();
    }, () => {});
  }
}

/**
 * A draw that calls a package's helpers renders twice (docs/first-paint.md#the-draw): as soon as the data is there, and
 * again once the package is. Until then `miss` stands for each of its helpers: the binding that calls one is left, and what
 * comes after it in a branch or a row rendered now is covered (it keeps its place, unseen), so that nothing the visitor sees moves when
 * the binding is written. `lacks`: a helper was called for the value being read; `gap`: where the pass met the first such
 * binding; `deep`: a clone is being rendered, not yet in the document
 */
let lacks = false, gap: Node | null = null, deep = 0;
export const miss = (): never => { lacks = true; throw Error('sinter: not loaded yet'); };
/** what `cover` hid, with its own inline `visibility`; null once the package has failed to load: nothing is covered for it any more */
let covered: Array<[HTMLElement, string]> | null = [];
/** covers what comes after `n` in the clone `top` */
const cover = (n: Node, top: Node) => {
  for (let p: Node | null = n; p && p != top; p = p.parentNode) for (let x = p.nextSibling; x; x = x.nextSibling) {
    const css = (x as HTMLElement).style;
    if (css && covered) { covered.push([x as HTMLElement, css.visibility]); css.visibility = 'hidden'; }
  }
};
const uncover = () => {
  for (const [el, was] of covered ?? []) { el.style.visibility = was; if (!el.getAttribute('style')) el.removeAttribute('style'); }
  covered &&= [];
};

/**
 * a draw that calls a package's helper: `f`, which loads the package, once the first frame is on the screen. On a repeat
 * visit all of it is in the browser's cache, and the package would run before that frame (its page module may have
 * mounted by then, and nothing is left to draw)
 */
export const later = (f: () => void): void => { requestAnimationFrame(() => setTimeout(() => { if (!prefetched()?.m) f(); })); };

/** whether no token is stored under `k` (`s`: `l`ocal or `s`ession storage): the resources that need it are loaded, empty, at mount */
export const $so = (s: 'l' | 's', k: string): boolean => token({ s, k, h: '', p: '' }) == null;

/** the token stored under `k`, for a page's request script (`ask`); null when none is */
export const $tk = (s: 'l' | 's', k: string): string | null => token({ s, k, h: '', p: '' });
/** an API's token, from its storage (`setEnv()`'s in tests), as the request layer reads it; null when none is stored */
const token = (t: NonNullable<EarlyApi['t']>): string | null => {
  // (`CONFIG`: off in a build of an app without an early module, where nothing can have configured an environment)
  const e = CONFIG ? io : null;
  try { return (t.s == 's' ? (e?.session ? e.session() : sessionStorage) : (e?.storage ? e.storage() : localStorage))?.getItem(t.k) || null; } catch { return null; }
};

/** Renders a page's early part (tests; the early file goes through `start`). */
export function early(doc: Document, page: ReturnType<EarlyPage>): void {
  configured();
  prepare(page, requests(configured))?.render(doc);
}

/**
 * Before `dw`, in the draw file of a page with no head script (`EarlyParts.alone`: nothing to do before its first paint but what the
 * HTML preloads): `req` starts the requests (`ask`; they take the preloads' responses), and once the page is parsed the
 * draw has the page's base scope. Not when the page module, which waits for neither, has mounted first.
 */
export function solo(page: EarlyPage, req: () => void): void {
  const P = handoff();
  if (P.m) return;
  req();
  parsed().then(() => { if (!P.m) prepare(page(), null)?.drawAt(document); });
}

/**
 * `data-sn-signed-in`: with no token stored (and the condition true), the visitor goes to sign in now, in the current
 * history entry, and nothing is requested or rendered (the page is hidden meanwhile, and the page module never
 * mounts). A prerendered page renders: the page module sends the visitor on once it is shown. Only a page with the
 * guard passes it (`away` on its early page object), so a site without one carries none of it.
 */
export function away(o: ReturnType<EarlyPage>, base: any, out: typeof $so, to: (i: any, href: string, session: Storage | null) => string = toPath): boolean {
  const g = o.ir.si;
  if (!g || (document as Document & { prerendering?: boolean }).prerendering) return false;
  // `out`: `$so`, which the page passes (the shared head script's, when every page reads a token: no second copy here)
  try { if (!out(g.t.s, g.t.k) || (g.f != null && !o.fns[g.f]!(base))) return false; } catch { return false; }
  const e = CONFIG ? io : null;
  if (!e) document.documentElement.hidden = true;
  let session: Storage | null = null;
  try { session = e?.session ? e.session() : sessionStorage; } catch { /* none */ }
  (e?.replace ?? ((u: string) => location.replace(u)))(to(g.i, e?.href ? e.href() : location.href, session));
  return true;
}
/** `signIn` a path (signInTarget's path form): the return URL stored, any same-origin path; the path */
const toPath = (i: string, href: string, s: Storage | null) => {
  const u = new URL(href);
  try { s?.setItem('sn:return', u.pathname + u.search + u.hash); } catch { /* ignored */ }
  return i;
};
/** the guard of an API whose `signIn` is loginRedirect's options (`{ to, returnUrl }`) */
export const awayVia = (o: ReturnType<EarlyPage>, base: any, out: typeof $so) => away(o, base, out, signInTarget);

function prepare(o: ReturnType<EarlyPage>, req: EarlyRequests | null) {
  const base = scope(o, req);
  if (o.away?.(o, base)) return null;
  const roots = o.scopes(base);
  return {
    fetch() { if (o.req) req?.send(o.req, roots, base); },
    render(doc: Document) { o.render(doc, roots, base); },
    drawAt(doc: Document) { const P = prefetched(); if (P) { P.b = [base, doc]; P.q?.(base, doc); } },
  };
}

// ---- what the compiled renderer calls (compiler/early-render.ts); a page's early file bundles only those it uses

/** a persisted value (`sn:<key>`), parsed; undefined when there is none or it cannot be read */
const read = (key: string): unknown => {
  try {
    const v = (CONFIG && config.env?.storage ? config.env.storage() : globalThis.localStorage)?.getItem('sn:' + key);
    return v == null ? undefined : JSON.parse(v);
  } catch { return undefined; }
};

/** a state scope over `s`: the state's fields */
export function st(s: any, init: Fn, sid: number, obj?: any): any {
  if (!obj) try { obj = init(s); } catch { obj = WAITING && lacks ? new Proxy({}, { get: miss }) : {}; /* a field that throws: none known */ }
  return Object.assign(Object.create(s), { ['$s' + sid]: obj });
}

/** a persisted state's scope: its fields, the stored values applied (as the persist feature does at mount) */
export function sp(s: any, init: Fn, sid: number, persist: string): any {
  let obj: any = {};
  try { obj = init(s); } catch { /* a field that throws: none known */ }
  const v = read(persist);
  if (v && typeof v == 'object') for (const k of Object.keys(obj)) if (Object.hasOwn(v, k)) obj[k] = (v as any)[k];
  return st(s, init, sid, obj);
}

/** a persisted model's stored value, set through its setter before anything is written */
export function pm(s: any, key: string, set: Fn): void {
  const v = read(key);
  if (v !== undefined) try { set(s, v); } catch { /* ignored */ }
}

/** the roots by id (`data-sn` elements, anchors' start comments), in the order given */
export function byId(doc: Document, ids: Array<number | undefined>): Array<Node | null> {
  // observing: the roots seen so far. The last pass looks through the whole document when one is missing: a node
  // the parser moved to before the place the iterator had reached (an element it put in front of its table)
  const l = OBSERVING && live, m = l ? l.pick : new Map<number, Node>();
  if (!l || (l.all && ids.some((i) => !m.has(i!)))) rootsIn(doc.documentElement, (id, n) => m.set(id, n));
  return ids.map((i) => m.get(i!) ?? null);
}

/**
 * one step of a path among siblings: an anchor's start and end are a node each, what is rendered between them none (as
 * app.ts `step`). The draw walks a branch again, whose anchors the early pass or an earlier response filled
 */
const step = (n: Node): Node | null => (DRAWING && isStart(n) ? endOf(n) ?? n.nextSibling : n.nextSibling);
/** a branch's node: the runtime's path walk (path[0] a node of the clone, the rest descend), checked against its tag (`#`: an anchor's start comment) */
export function at(nodes: Node[], path: number[], tag: string): Node | null {
  let n: Node | null = nodes[path[0]!] ?? null;
  for (let k = 1; k < path.length && n; k++) {
    n = n.firstChild;
    for (let c = path[k]!; c-- && n;) n = step(n);
  }
  return n && (n.nodeType == 8 ? '#' : (n as Element).localName) == tag ? n : null;
}

/** one binding's first write: its value in `s` (one that throws is the page module's), written by `wr` */
export function w(el: Node | null, f: Fn, s: any, wr: (el: any, v: any, n: string) => unknown, n = ''): void {
  // observing: each binding once (the renderer calls `w` for the same bindings in the same order in every pass); a
  // content binding of an element the parser has not closed yet waits
  const l = OBSERVING ? live : null, i = l ? l.i++ : 0;
  if (!el || (l && l.done[i])) return;
  // (the draw writes again what it or the head script wrote: not over what the visitor is typing)
  if (DRAWING && drawing && 'value' in el && (el as Node) == document.activeElement) return;
  // (nor over what a server wrote, which the page module takes over)
  if (SERVED && DRAWING && drawing && isStart(el) && !(el as any)[EARLY] && !(el as any)[EARLY_ROWS] && document.querySelector('[data-sn-left]') && el.nextSibling != endOf(el)) return;
  if (l) {
    if (SERVED && l.left && !l.left.has('' + idOf(el))) { l.done[i] = true; return; }
    if (!l.all && content(el, wr) && !ready(el)) { l.held++; return; }
    l.done[i] = true;
    // what the server wrote at the anchor goes, whether this script draws there or leaves it to the page module
    const end = SERVED && el.nodeType == 8 && !(wr as { c?: 1 }).c && endOf(el);
    if (end) clear(el as Comment, end);
  }
  // (past the gap, in what the document already shows: left for the next pass, which has the package)
  if (WAITING && gap && !deep) return;
  let v: any, ok = true;
  if (WAITING) lacks = false;
  try { v = f(s); } catch { ok = false; }
  if (WAITING && lacks) { gap ??= el; return; }
  if (!ok) return;
  // an anchor whose template the parser has not reached yet (one in the head): the next pass tries it again
  if (wr(el, v, n) === WAIT && l) { l.done[i] = false; l.held++; }
}

/**
 * A template's clones, each rendered by `r` over its scope before it is in the document (no pass is observing
 * meanwhile: a clone is whole), then inserted before `end` together: one insertion, whatever the number of rows.
 * `x`: the template's id as the compiler writes it (negative: one inside `<svg>` or `<math>`, see `tplOf`).
 */
function clones(t: HTMLTemplateElement, x: number, end: Comment, r: Branch | 0 | undefined, scopes: any[], whole?: 1): Node[][] | null {
  const src = x < 0 ? t.content.firstChild! : t.content, all = document.createDocumentFragment(), l = OBSERVING ? live : null;
  const before = gap;
  let gaps = false;
  if (OBSERVING) live = null;
  const rows = scopes.map((s) => {
    const c = src.cloneNode(true), nodes = [...c.childNodes];
    if (WAITING) { gap = null; deep++; }
    if (r) { r(nodes, s); fixer?.(nodes); }
    if (WAITING) { deep--; if (gap) { gaps = true; if (!whole) cover(gap, c); } }
    // (a fragment gives its children; the clone of the `<svg>` or `<math>` that holds a row is left behind)
    if (x < 0) all.append(...c.childNodes); else all.append(c);
    return nodes;
  });
  if (OBSERVING) live = l;
  if (WAITING) {
    gap = before ?? (gaps ? end : null);
    // (rows are rendered once: a list that calls the package waits for it)
    if (gaps && whole) return null;
  }
  end.before(all);
  return rows;
}

/** A branch at its start comment: template `tid` cloned before the end comment, left on the start for the runtime to adopt, rendered by `r` over `s`. */
function branch(start: Comment, br: number, tid: number, r: Branch | 0 | undefined, s: any): void | typeof WAIT {
  const end = endOf(start), t = end && tplOf(tid);
  if (!end) return;
  // the draw: a branch rendered before stays when it is the one to show (its bindings render again over its nodes: data
  // that arrived since, rows inside it), else it goes first
  if (DRAWING && drawing && redraw(start, br)) { again((start as any)[EARLY].nodes, r, s); return; }
  if (!t) return WAIT;
  (start as any)[EARLY] = { br, nodes: clones(t, tid, end, r, [s])![0]!, end } satisfies EarlyBranch;
}
type Branch = (nodes: Node[], s: any) => void;

/**
 * A `data-sn-if` at its start comment: the branch to show (1 template `x`, 2 its `data-sn-else` template
 * `z`, none), cloned before the end comment and left on the start for the runtime to adopt; `a`/`b`
 * render the branch's bindings over its nodes.
 */
export function iff(start: Comment, v: unknown, x: number, z: number | null, a: Branch | 0, b: Branch | 0, s: any): void | typeof WAIT {
  if (DRAWING && drawing && !v && z == null) { redraw(start, 0); return; }
  if (v || z != null) return branch(start, v ? 1 : 2, v ? x : z!, v ? a : b, Object.create(s));
}

/**
 * A choice (`<sn-component use>`) at its start comment: `v` is `[case, props]` or null; the case's
 * definition (template `ts[case]`) is cloned before the end comment with the props as its row's item
 * `item[case]`, and left on the start for the runtime to adopt (`br`: the case + 1).
 */
export function ch(start: Comment, v: [number, unknown] | null, ts: number[], items: string[], rs: Array<Branch | 0>, s: any): void | typeof WAIT {
  if (!v || ts[v[0]] == null) { if (DRAWING && drawing) redraw(start, 0); return; }
  const k = v[0], sc = Object.create(s);
  // a case is a shared definition: its props also as `$pp`, as the page module's rows have them
  sc[items[k]!] = sc.$pp = v[1];
  return branch(start, k + 1, ts[k]!, rs[k], sc);
}

/** set on the start comment of a `data-sn-for` whose rows `each` rendered: each row's nodes and the end comment, for the page module to adopt */
export const EARLY_ROWS = Symbol.for('sinter.early.rows');
export interface EarlyRows { rows: Node[][]; end: Comment }

/**
 * A `data-sn-for` over embedded data, at its start comment: a clone of template `x` per item, before the end
 * comment, each rendered by `r` over a scope with the loop variable (and index). The rows are left on the start:
 * the page module adopts them (binds them instead of new clones) when its list has the same number of items,
 * else removes them.
 */
export function each(start: Comment, list: unknown, x: number, r: Branch | 0, item: string, index: string | null, s: any): void | typeof WAIT {
  const scopes: any[] = [];
  // (a row without bindings needs no scope; `forEach`: a hole in the list is no row, as before)
  if (Array.isArray(list)) list.forEach((v, i) => {
    const sc = r ? Object.create(s) : null;
    if (sc) { sc[item] = v; if (item[1] == 'p' && item[0] == '$') sc.$pp = v; if (index) sc[index] = i; }
    scopes.push(sc);
  });
  // the draw: rows that are there render again (data that arrived since, in them or in a list inside them); another number of them, anew
  const pre = DRAWING && drawing ? (start as any)[EARLY_ROWS] as EarlyRows | undefined : undefined;
  if (pre) {
    if (pre.rows.length == scopes.length) return pre.rows.forEach((nodes, i) => again(nodes, r, scopes[i]));
    clear(start, pre.end);
    delete (start as any)[EARLY_ROWS];
  }
  const end = endOf(start);
  if (!scopes.length || !end) return;
  const t = tplOf(x);
  if (!t) return WAIT;
  const rows = clones(t, x, end, r, scopes, 1);
  if (rows) (start as any)[EARLY_ROWS] = { rows, end } satisfies EarlyRows;
}

/**
 * The texts `slot` wrote: in place of a placeholder (`TEXT`, on the placeholder: the text), or after the node that is the placeholder itself (`TEXT`, on the text: itself; a
 * row or case whose first node is the text). A rendered row's or branch's node list takes them, as what the page
 * module removes or adopts; `raw`: the list before, by which its bindings find their nodes when they render again. (Kept on
 * the nodes: the draw renders again what the head script rendered.)
 */
const TEXT = Symbol.for('sinter.early.text');
type Fixed = Node[] & { raw?: Node[] };
/**
 * `fix`, once `slot` has written a text (a row's or branch's list needs no fixing before): reached only from
 * `slot`, so a site whose early bindings write no text node bundles none of it
 */
let fixer: typeof fix | undefined;
const fix = (nodes: Fixed) => {
  const raw = (nodes.raw ??= [...nodes]);
  const out = raw.flatMap((n) => { const x = (n as any)[TEXT] ?? n, t = x.nextSibling; return t && t[TEXT] == t && !raw.includes(t) ? [x, t] : [x]; });
  nodes.splice(0, nodes.length, ...out);
};

// the writers, as the runtime's first write
/** (a content binding, `c`: `content`) */
export const text = /* @__PURE__ */ Object.assign((el: HTMLElement, v: any) => { el.textContent = '' + (v ?? ''); }, { c: 1 as const });
/** `<template data-sn-text>` (a content binding, `c`): the text node after `el` (the start of its anchor, or the node before it in a row), in place of its empty comment */
export const slot = /* @__PURE__ */ Object.assign((el: ChildNode, v: any) => {
  fixer = fix;
  const s = el.nextSibling as CharacterData | null;
  v = '' + (v ?? '');
  if (s?.nodeType == 3) s.data = v;
  else if (v) { const t = new Text(v); if (s?.nodeType == 8 && !s.data) { s.replaceWith(t); (s as any)[TEXT] = t; } else { el.after(t); (t as any)[TEXT] = t; } }
}, { c: 1 as const });
export const show = (el: HTMLElement, v: any) => { el.hidden = !v; };
/**
 * On the root of a component instance whose early renderer filled it (`<name>.early.ts`, docs/components.md#early-renderers):
 * the components feature reads it when it creates the instance (`this.early`), and leaves the root to it
 */
export const EARLY_CMP = Symbol.for('sinter.early.cmp');
/** the props each root was filled from (`cr`, the draw's) */
const given = /* @__PURE__ */ new WeakMap<Element, any>();
/**
 * A component's early renderer `r` as a writer: it fills the root (a content binding: once the parser has closed it) from
 * the use's props. One that returns `false` (it left something out) or throws (reported) leaves the root to the script.
 */
export const cr = (r: (root: Element, props: any) => unknown) => Object.assign((el: Element, v: any) => {
  // the draw renders again for each response: the same props again, and what they made stays
  if (DRAWING) {
    const was = given.get(el);
    if (v) given.set(el, v);
    // (filled by the head script, in a row it rendered: from what is still there)
    if (was ? v && Object.keys(v).every((k) => Object.is(v[k], was[k])) : (el as any)[EARLY_CMP]) return;
  }
  try { if (r(el, v) !== false) (el as any)[EARLY_CMP] = true; } catch (e) { fail(e); }
}, { c: 1 as const });
export const cls = (el: HTMLElement, v: any, n: string) => { if (v || el.hasAttribute('class')) el.classList.toggle(n, !!v); };
/** a class binding without a name: `[name, on]` */
export const pair = (el: HTMLElement, v: any) => { if (v?.[0]) el.classList.toggle(v[0], !!v[1]); };
/** an attribute the compiler found needs no URL check: not a URL attribute, or a value whose scheme is fixed (`'/a/' + x`) */
export const set = (el: HTMLElement, v: any, n: string) => {
  if (/^(checked|selected|indeterminate|value)$/.test(n) && n in el) (el as any)[n] = n == 'value' ? (v == null || v === false || v === true ? '' : v) : v != null && v !== false;
  if (v == null || v === false) el.removeAttribute(n);
  else el.setAttribute(n, v === true ? '' : '' + v);
};
/** a URL attribute whose value may have any scheme: written only if the scheme is allowed */
export const attr = (el: HTMLElement, v: any, n: string) => {
  if (v == null || v === false || urlAllowed(el, n, v === true ? '' : '' + v, document.baseURI, schemesOf(CONFIG ? config.urlSchemes : []))) set(el, v, n);
};
export const style = (el: HTMLElement, v: any, n: string) => {
  if (v == null || v === false) el.style.removeProperty(n);
  else if (!STYLE_BAD.test(v)) el.style.setProperty(n, v);
};
/** (a content binding, `c`: a select's options, a control's value) */
export const model = /* @__PURE__ */ Object.assign((el: HTMLInputElement & HTMLSelectElement, v: any, n: string) => {
  const has = (x: string) => Array.isArray(v) && v.map(String).includes(x);
  if (n == 'checkbox') el.checked = Array.isArray(v) ? has(el.value) : !!v;
  else if (n == 'radio') el.checked = v != null && '' + v == el.value;
  else if (n == 'multi') for (const opt of el.options) opt.selected = has(opt.value);
  else if (el.value != (v ?? '')) el.value = v ?? '';
}, { c: 1 as const });

/**
 * Web fonts after the window's `load` (docs/first-paint.md#fonts-after-the-load): the build moved the page's
 * deferred faces (`font-display: swap`, and text fonts' faces without one) out of its render-blocking stylesheets
 * into one of their own, linked in `<noscript data-sn-fonts="href">` at the start of the head, before the early
 * file (a visitor without scripts gets it as a plain stylesheet; the attribute repeats its href, and its
 * `crossorigin`, for this). Until it is linked the text is in the fitted fallback families the build left in the
 * page's stylesheet. Once the page has loaded (or 2 s after its first paint, when the load takes longer), its
 * first-paint resources (the LCP image among them) have had the connection without the font files: a
 * `<link rel=stylesheet>` for it goes in after the `<noscript>`, and the text swaps as each face arrives. A reader
 * who has had the fonts (the stylesheet's name, which changes with its faces, noted in `localStorage` once they
 * loaded) most likely has the files cached and gets the link at once. An element and its properties, no inline
 * script or style: `script-src 'self'; style-src 'self'` allows it. Called by the early file of each page the build
 * deferred faces for (vite.ts, `fontPages`).
 */
export function fonts(doc: Document = document): void {
  const n = doc.querySelector('noscript[data-sn-fonts]'), href = n?.getAttribute('data-sn-fonts');
  if (!href) return;
  let done = 0;
  const add = () => {
    if (done++) return;
    const l = doc.createElement('link');
    l.rel = 'stylesheet';
    if (n!.hasAttribute('crossorigin')) l.crossOrigin = '';
    l.href = href;
    // (the faces start loading when the stylesheet applies)
    l.onload = () => setTimeout(() => doc.fonts.ready.then(() => { try { localStorage['sn-fonts'] = href; } catch { /* no storage */ } }), 100);
    n!.after(l);
  };
  try { if (doc.readyState == 'complete' || localStorage['sn-fonts'] == href) return add(); } catch { /* no storage: as a first visit */ }
  addEventListener('load', add);
  // a load that takes long after the first paint (a slow image, a third party) does not hold the fonts with it
  try { new PerformanceObserver((_, o) => { o.disconnect(); setTimeout(add, 2000); }).observe({ type: 'paint', buffered: true }); } catch { /* no paint timing: the load */ }
}
