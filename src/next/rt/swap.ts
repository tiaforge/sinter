// Swaps on the next back end (`sinter({ swap: true })`, docs/navigation.md#swaps; main's src/swap.ts and
// src/swap-run.ts): a navigation to another page of the app fetches that page's HTML (the request a load sends) and swaps
// its body in, keeping the elements both pages name with `data-sn-permanent`; the new page's code mounts in the same
// step. This module is the build's nav file (one per build and origin, plugin.ts `navFile`), loaded after a page's rest
// module (its `<template id="sn-n">` script, cloned: no script URL from a string): a click before it arrives is a page
// load. It holds no page runtime: it talks to the pages through a few globals (CONTRACT.md "Swaps"):
// - `self.sn$p`: the page shown (its first-render file keeps its mount's page; a swap the one it booted), which a swap destroys;
// - `self.sn$w`: what a first-render file hands its mount to (the head file's runs it); set here while the next page's file
//   runs, it takes the mount instead of running it;
// - `self.sn$H`: the head file's functions by page (its `data-sn-head`), run for the next page before it mounts (its
//   CSS-branch facts, sign-in guard and early requests);
// - the draw pass's globals (`sn$q`, `sn$e`, `sn$T`, `sn$si`), reset for the next page: a swap draws nothing, the
//   first-render code renders the page;
// - `Symbol.for('sinter.er')` (handover.ts): the next page's early requests, which the swap sends as the navigation
//   starts (the list's `e`) and hands over at the commit.
// The next page's HTML is parsed by `XMLHttpRequest` (`responseType = 'document'`): no HTML from a string (Trusted
// Types, docs/security.md). Its scripts are inert there; its first-render script is its `<template id="sn-f">`'s, cloned
// as a load's draw file clones it; another origin's module scripts are made again after the commit (`rerun`). A kept
// element's rows and branches go to the next page's code as they are (`handOver`). Where the browser has no Navigation API with `sourceElement`, nothing: every
// navigation stays a page load.

import { destroy, type Page } from './core.js';
import type { StreamHooks } from './swap-streams.js';
import { ATTR, arrive, leave, named, pending, vtTypes } from './transition.js';

/** the early requests' entries (handover.ts), by URL */
type Early = Map<string, { p: Promise<unknown>; c: AbortController; h: object; k?: string }>;
/**
 * one page of the build's list (swap-build.ts): the paths it answers at, the names it keeps, its first-render file
 * (`f`), its early requests as a function of its URL (`e`, gen/inline.ts `EarlyHead.nav`)
 */
export interface SwapPage { m: string[]; k?: string[]; f?: string; e?: (L: URL, M: Early) => void; y?: Array<[string, string[]] | 0> }

const KEPT = 'data-sn-permanent';
/** how long a traversal's position is set again while the page's first data comes */
const SETTLE = 1000;

interface Nav extends EventTarget {
  currentEntry: { key: string; index: number } | null;
  navigate(url: string, o: object): { committed?: Promise<unknown>; finished?: Promise<unknown> };
}
interface NavigateLike extends Event {
  canIntercept: boolean; hashChange: boolean; downloadRequest: string | null; formData: FormData | null; cancelable: boolean;
  navigationType: 'push' | 'replace' | 'traverse' | 'reload'; signal: AbortSignal; sourceElement?: Element | null; info?: unknown;
  destination: { url: string; key: string; index: number; sameDocument: boolean };
  intercept(o: { handler(): Promise<void>; precommitHandler?(): Promise<void>; scroll?: 'manual'; focusReset?: 'manual' | 'after-transition' }): void;
}
/** a navigation the swap takes: where to, its kind, the element that started it */
interface Intent { to: string; from: string; kind: 'push' | 'replace' | 'traverse'; trigger: Element | null; index?: number; m?: Early }
/** the commit, which needs no network; false: a load instead; null: a newer navigation has the page */
type Prepared = false | null | (() => Promise<void>);

interface State {
  list: SwapPage[];
  /** the path the body shows: a traversal within it is the page's own (`$url` history) */
  shown: string;
  /** the names the page shown keeps */
  kept: string[];
  busy: AbortController | null;
  /** each entry's scroll position, by its key */
  y: Map<string, number>;
  /** a URL the swap could not take: the load that follows is the browser's */
  skip: string | null;
  /** the stylesheets the page's HTML brought (not those added at run time) */
  sheets: Set<Element>;
  live?: HTMLElement;
  /** the index of the entry the navigation in progress leaves (a traversal's direction) */
  at?: number;
  run?: object;
  held?: { to: string; c: AbortController; p: Promise<Prepared>; m?: Early };
  /** a page with nothing to run is shown: Back and Forward load their entry */
  bare?: boolean;
  /** the latest `navigate` event (a history write is told from a navigation by it) */
  last?: NavigateLike;
  /** the HTML of a link the visitor is about to follow (`ahead`): its URL, when, the request */
  doc?: { u: string; t: number; x: Promise<XMLHttpRequest>; a: AbortController };
  /** a page of the list has streams: their handover (swap-streams.ts) */
  h?: StreamHooks;
}

const g = globalThis as any;
/** handover.ts's map of the early requests */
const ER = Symbol.for('sinter.er');
/** how long the HTML fetched ahead is used (main's prefetch.ts `MAX_AGE`) */
const AGE = 30000;
/** how long a pointer rests on a link before its page is fetched ahead (main's prefetch.ts `HOVER`) */
const HOVER = 65;
/** the first-render files preloaded */
const loaded = new Set<string>();
/** a page's first-render file, requested now (a `<link rel="preload">`: the script the swap adds then takes it) */
const preload = (f?: string) => {
  if (!f || loaded.has(f)) return;
  loaded.add(f);
  const l = document.createElement('link');
  l.rel = 'preload';
  l.as = 'script';
  l.href = f;
  document.head.append(l);
};
/** aborts what nothing took */
const drop = (m?: Early) => { m?.forEach((e) => e.c.abort()); m?.clear(); };
const segs = (p: string) => p.split('/').filter(Boolean);
/** the page of the list that answers at `path` (a pattern's `:name` is one segment) */
export const pageAt = (list: SwapPage[], path: string): SwapPage | undefined => {
  const h = segs(path);
  return list.find((p) => p.m.some((m) => { const w = segs(m); return w.length == h.length && w.every((x, i) => x[0] == ':' || x == h[i]); }));
};
/** the Navigation API, where its `navigate` event says which element started it (Chromium 135 on, Firefox 147, Safari 26.2) */
const api = (): Nav | undefined => (g.NavigateEvent && 'sourceElement' in g.NavigateEvent.prototype ? g.navigation : undefined);
const entry = () => api()?.currentEntry?.key ?? '';
const track = (s: State) => { s.y.set(entry(), scrollY); };
const none = () => {};
/** a traversal that loads its page: marked for the page that loads (its resources come back as they were left) */
export const back = () => { try { sessionStorage.setItem('sn:back', location.href); } catch { /* no storage: a plain load */ } };

/** Whether the page shown (`sn$p`) has requests out (its resources, res.ts `rs`). */
const loading = () => Object.values((g.sn$p as { rs?: Record<string, { meta: { loading?: boolean } }> } | 0 | undefined || {}).rs ?? {}).some((r) => r.meta.loading);

/** How long a swap holds its reveal at most for the element of a pending morph (main's swap-run.ts). */
export const REVEAL_MAX = 500;

/**
 * Before a swap's reveal: a morph pending for the page just mounted (transition.ts) whose element is not there yet,
 * while the page has requests out. Unlike a load, a swap can keep the old page on screen meanwhile: until the element
 * renders, the responses are in, or REVEAL_MAX passed (main's `morphHeld`).
 */
export async function morphHeld(): Promise<void> {
  const v = pending(1);
  for (let t = 0; v && t < REVEAL_MAX / 25 && !named(document).some((x) => x.getAttribute(ATTR) == v) && loading(); t++) await new Promise((r) => setTimeout(r, 25));
}

/**
 * The pairs of kept elements: each name both pages keep (the build's list), once on each page (the same element).
 * A listed name twice on the page shown, or not once on the next one, is a load (null).
 */
export function pairs(cur: ParentNode, next: ParentNode, was: string[], now: string[]): Array<[Element, Element]> | null {
  const out: Array<[Element, Element]> = [];
  for (const n of now) {
    if (!was.includes(n)) continue;
    const sel = `[${KEPT}="${n}"]`, a = cur.querySelectorAll(sel), b = next.querySelectorAll(sel);
    if (a.length > 1 || b.length != 1) return null;
    if (a[0]?.localName == b[0]!.localName) out.push([a[0]!, b[0]!]);
  }
  return out.filter(([o]) => !out.some(([x]) => x !== o && x.contains(o)));
}

/**
 * The head nodes that belong to the page shown, grouped (an anchor with what it rendered is one group): what the page's
 * code finds by number (`data-sn` elements, embedded data included, and anchors, dom.ts `root`; `sn-t-N` templates),
 * and the title. Always the next page's (main's swap-run.ts `owned`): an anchor of the next page's head left out is a
 * root its mount does not find (a slot's `<template slot="head" data-sn-if>`: if.ts threw, the page stayed unbound).
 */
export function owned(head: HTMLHeadElement): Node[] {
  const out: Node[] = [], kids = [...head.childNodes];
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i]!;
    if (n.nodeType == 8 && /^sn \d+$/.test((n as Comment).data)) {
      out.push(n);
      for (let depth = 1; depth && ++i < kids.length;) {
        const k = kids[i]!;
        out.push(k);
        if (k.nodeType == 8) depth += /^sn \d+$/.test((k as Comment).data) ? 1 : (k as Comment).data == '/sn' ? -1 : 0;
      }
    } else if (n.nodeType == 1) {
      const el = n as Element;
      if (el.localName == 'title' || el.hasAttribute('data-sn') || (el.localName == 'template' && /^sn-t-/.test(el.id))) out.push(el);
    }
  }
  return out;
}

/** the stylesheets of a head, by what they are: a link's resolved URL, a `<style>`'s text */
const sheets = (els: Iterable<Element>, base: URL) => new Map([...els].flatMap((el): Array<[string, Element]> =>
  el.localName == 'style' ? [['style:' + el.textContent, el]]
  : el.localName == 'link' && /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute('rel') ?? '') && el.hasAttribute('href') ? [[new URL(el.getAttribute('href')!, base).href, el]]
  : []));

/** what only a load applies (a CSP `<meta>`, `<base>`, the page's language): a page that differs here is loaded */
export const fixed = (d: Document, base: URL) => JSON.stringify([
  [...d.querySelectorAll('head meta[http-equiv]')].map((m) => [m.getAttribute('http-equiv')!.toLowerCase(), m.getAttribute('content')]),
  [...d.querySelectorAll('head base[href]')].map((b) => new URL(b.getAttribute('href')!, base).href),
  d.documentElement.getAttribute('lang')?.toLowerCase() ?? '',
]);

/** a link a commit put in for a held one, to the held one it replaces once it has loaded */
const stand = new WeakMap<Element, Element>();

/**
 * The head (main's swap-run.ts `heads`): the page's own nodes (`owned`: its title, roots and data) are the new page's; its stylesheets that the page shown lacks go in
 * before the swap (loaded, applied from `done()` on: held, then a copy with the right media), those of the page shown's
 * HTML that it lacks go at `done()`; styles added at run time stay. Everything else stays as the first page had it.
 * null: what only a load applies differs.
 */
function heads(s: State, doc: Document, base: URL): { ready: Promise<unknown>; held(): CSSStyleSheet[]; done(): void; undo(): void } | null {
  const here = new URL(location.href);
  if (fixed(document, here) != fixed(doc, base)) return null;
  const nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  const have = sheets(s.sheets, here), keep = new Set<Element>(), added: Element[] = [], loads: Promise<unknown>[] = [], media: Array<[Element, string | null]> = [], held = new Map<Element, CSSStyleSheet>();
  const add = (n: Element) => {
    const ok = nonce && n.getAttribute('nonce') == nonce, x = document.adoptNode(n);
    if (x.localName == 'link' && x.hasAttribute('href')) x.setAttribute('href', new URL(x.getAttribute('href')!, base).href);
    if (ok) (x as HTMLStyleElement).nonce = nonce;
    document.head.append(x);
    return x;
  };
  for (const [k, el] of sheets(doc.head.children, base)) {
    const same = have.get(k);
    if (same) { keep.add(same); continue; }
    const m = el.getAttribute('media');
    el.setAttribute('media', 'not all');
    const x = add(el) as HTMLLinkElement;
    added.push(x);
    media.push([x, m]);
    if (x.localName != 'link') continue;
    loads.push(new Promise((r) => {
      const end = (e: Event) => {
        x.removeEventListener('load', end);
        x.removeEventListener('error', end);
        const sheet = x.sheet;
        if (e.type == 'load' && typeof sheet?.media == 'object' && !/(^|\s)alternate(\s|$)/i.test(x.rel)) {
          sheet.disabled = true;
          sheet.media.mediaText = m ?? '';
          held.set(x, sheet);
        }
        r(null);
      };
      x.addEventListener('load', end);
      x.addEventListener('error', end);
    }));
  }
  return {
    ready: Promise.all(loads),
    held: () => [...held.values()],
    done: () => {
      const kept = new Set([...keep].map((k) => (!k.isConnected && stand.get(k)) || k)), all = new Set([...kept, ...added]);
      for (const [x, m] of media) {
        const sheet = held.get(x);
        if (!sheet) { m == null ? x.removeAttribute('media') : x.setAttribute('media', m); continue; }
        sheet.disabled = false;
        const twin = x.cloneNode() as HTMLLinkElement;
        twin.nonce = (x as HTMLLinkElement).nonce;
        m == null ? twin.removeAttribute('media') : twin.setAttribute('media', m);
        const end = (e: Event) => {
          twin.removeEventListener('load', end);
          twin.removeEventListener('error', end);
          if (e.type == 'load') { stand.delete(twin); return x.remove(); }
          twin.remove();
          if (s.sheets.delete(twin)) s.sheets.add(x);
        };
        twin.addEventListener('load', end);
        twin.addEventListener('error', end);
        stand.set(twin, x);
        x.after(twin);
        all.delete(x);
        all.add(twin);
      }
      // the page's own head nodes (its title, roots, anchors and embedded data), the next page's
      for (const n of owned(document.head)) (n as ChildNode).remove();
      document.head.append(...owned(doc.head).map((n) => document.adoptNode(n)));
      for (const el of s.sheets) if (!kept.has(el)) { el.remove(); stand.get(el)?.remove(); }
      s.sheets = all;
    },
    undo: () => { for (const n of added) n.remove(); },
  };
}

/** the web fonts the build moved to after `load` (`<noscript data-sn-fonts>`): a stylesheet of the next page's head */
function fonts(doc: Document) {
  for (const l of doc.querySelectorAll('head noscript[data-sn-fonts] link')) doc.head.append(l);
}

/**
 * Whether the app's stylesheets ask for transitions between pages: an `@view-transition` rule with `navigation: auto`
 * whose `@media` conditions hold (main's swap-run.ts `wanted`).
 */
function wanted(held: CSSStyleSheet[]): boolean {
  const walk = (rules: CSSRuleList): boolean => {
    for (const r of rules) {
      if ((r as { navigation?: string }).navigation === 'auto' && r.constructor.name == 'CSSViewTransitionRule') return true;
      if (r instanceof CSSMediaRule && !matchMedia(r.conditionText ?? r.media.mediaText).matches) continue;
      if ((r as CSSGroupingRule).cssRules && walk((r as CSSGroupingRule).cssRules)) return true;
    }
    return false;
  };
  if (typeof g.CSSViewTransitionRule == 'undefined') return false;
  for (const sheet of [...document.styleSheets, ...held]) {
    try { if ((!sheet.disabled || held.includes(sheet)) && walk(sheet.cssRules)) return true; } catch { /* another origin's */ }
  }
  return false;
}

/**
 * What the page shown rendered in kept element `o`, handed over to the next page's code (main's swap-run.ts `handOver`;
 * CONTRACT.md "Swaps"): each anchor's state (if.ts `sni`, list.ts `snl`), which says the page shown's code wired it and
 * would make the next page's take it as its own and bind nothing, becomes what the next page adopts (`snk`, read once
 * at its first render, rt/core.ts `KEEP`): a branch's side shown (if.ts `k`, + 1; its nodes are those between the
 * anchor's comments), a list's rows' first and last nodes in order. No template id: each page has its own. Nothing is
 * removed: the next page's code makes its scopes and runs its writers on the same nodes (a focused field, a scroll
 * position, a playing video in a row stay). An anchor whose page did not say its side (none shown) hands over nothing:
 * the next page renders it as before.
 */
export function handOver(o: Element): void {
  const w = document.createTreeWalker(o, 128 /* comments */);
  for (let n: any; (n = w.nextNode());) {
    const i = n.sni, l = n.snl;
    if (i || l) n.snk = l ? l.r.map((r: { f: Node; z: Node }) => [r.f, r.z]) : i.b > 0 && i.k! >= 0 && i.k + 1;
    delete n.sni;
    delete n.snl;
  }
}

/** moves the kept element `o` to where `n` is, keeping what a move would reset (without `moveBefore`: scroll, focus, selection) */
function keepAt(o: Element, n: Element) {
  const p = n.parentNode as Element & { moveBefore?: (a: Node, b: Node | null) => void };
  if (p.moveBefore && p.isConnected && o.isConnected) {
    p.moveBefore(o, n);
    for (const m of [o, ...o.querySelectorAll('audio[controls], video[controls]')] as HTMLMediaElement[]) {
      if (m instanceof HTMLMediaElement && m.controls) { m.controls = false; m.controls = true; }
    }
  } else {
    const scrolled = [o, ...o.querySelectorAll('*')].filter((x) => x.scrollTop || x.scrollLeft).map((x) => [x, x.scrollTop, x.scrollLeft] as const);
    const f = document.activeElement as (HTMLElement & Partial<HTMLInputElement>) | null, inside = !!f && o.contains(f);
    const sel = inside && typeof f!.selectionStart == 'number' ? [f!.selectionStart!, f!.selectionEnd ?? null, f!.selectionDirection] as const : null;
    p.insertBefore(o, n);
    for (const [x, t, l] of scrolled) { x.scrollTop = t; x.scrollLeft = l; }
    if (inside) {
      f!.focus({ preventScroll: true });
      try { if (sel) f!.setSelectionRange!(sel[0], sel[1], sel[2] ?? undefined); } catch { /* not a text control */ }
    }
  }
  n.remove();
}

/**
 * Another origin's module scripts of the next page (analytics, a widget, what a CDN injects; main's swap-run.ts
 * `foreign`): not the app's, so the swap neither waits for them nor fails with them; after the commit they run as a
 * load runs them, through elements made here with their attributes (`integrity`, `crossorigin`; an `import()` would
 * ignore both), in place of the inert ones the XHR parser made (a head's: appended to the head). Each URL runs once per
 * document (the module map), as main's. The one script element made from code (docs/security.md): its URL is the
 * server's page's, under a nonce policy only one with the page's nonce. Where Trusted Types refuse it (the policy
 * requires them and no default policy allows the URL), it is left out with a warning, not a load instead.
 */
export function rerun(xs: HTMLScriptElement[], base: URL): void {
  for (const x of xs) {
    try {
      const live = document.createElement('script');
      for (const a of x.attributes) live.setAttribute(a.name, a.name == 'src' ? new URL(a.value, base).href : a.value);
      // (the nonce is not always copied with the attribute: as for the stylesheets in `heads`)
      if (x.nonce) live.nonce = x.nonce;
      x.isConnected ? x.replaceWith(live) : document.head.append(live);
    } catch {
      console.warn('sinter: a script of the page swapped in did not run (Trusted Types allow no script URL here)', x.getAttribute('src'));
    }
  }
}

/** The next page's HTML as a document (`XMLHttpRequest`, not an HTML parser fed a string: Trusted Types), the request a load sends. */
const fetchDoc = (url: string, signal: AbortSignal): Promise<XMLHttpRequest> => new Promise((ok, no) => {
  const x = new XMLHttpRequest();
  x.open('GET', url);
  x.responseType = 'document';
  x.setRequestHeader('accept', 'text/html');
  x.onload = () => ok(x);
  x.onerror = x.onabort = x.ontimeout = no;
  signal.addEventListener('abort', () => x.abort());
  x.send();
});

/** the first-render files loading for swaps, each with what takes its mount; `sn$w` as it was before the first */
const runs = new Map<Element | null, (f: () => void) => void>();
let w0: ((f: () => void) => void) | undefined;

/**
 * The next page's first-render file, run without mounting: its `<template id="sn-f">` script cloned into the head; the
 * file hands its mount to `sn$w`. undefined: none (a page with nothing to run); false: it did not load or hand over.
 */
async function code(doc: Document, base: URL): Promise<(() => void) | undefined | false> {
  const t = doc.getElementById('sn-f') as HTMLTemplateElement | null, x = t?.content.firstElementChild;
  // (a page with a script but no template to run it from: a load)
  if (!x) return doc.querySelector('body script[src]') ? false : undefined;
  const src = x.getAttribute('src');
  // (a URL relative to the page that resolves elsewhere from here: the clone keeps the attribute)
  if (!src || new URL(src, base).href != new URL(src, location.href).href) return false;
  let boot: (() => void) | undefined;
  const s = document.importNode(x, true) as HTMLScriptElement;
  // (each file's hand-over its own, by the script running it: two swaps' files may load at once, a navigation started
  // while the one before it waits for its file; restoring `sn$w` as each ends gave a file the other's hook, or the head
  // file's, which mounted it outside the swap)
  if (!runs.size) { w0 = g.sn$w; g.sn$w = (f: () => void) => { const r = runs.get(document.currentScript!); r ? r(f) : w0?.(f); }; }
  runs.set(s, (f) => { boot = f; });
  try {
    await new Promise((ok, no) => { s.onload = ok; s.onerror = no; document.head.append(s); });
  } catch { return false; } finally { runs.delete(s); if (!runs.size) g.sn$w = w0; s.remove(); }
  return boot ?? false;
}

/**
 * The scripts of the next page's `<template>`s (its first-render file `sn-f`, its rest file `sn-r`), replaced by the
 * same files' scripts of the head's `<template id="sn-s">` (html.ts `lib`: the swap list's files), which the parser of
 * the page loaded made. A clone keeps its original's "already started" flag (HTML, the script element's cloning steps),
 * and Gecko sets it on the scripts of a document XMLHttpRequest parsed, template contents' included: a clone of the
 * next page's own never ran in Firefox (the swap waited for it forever). No script element is made from code and no
 * engine is told apart. false: a file the list does not have (a newer build's page): a load. No list (a page loaded
 * before it existed): the next page's own scripts, as before.
 */
export function live(doc: Document, base: URL): boolean {
  const lib = document.getElementById('sn-s') as HTMLTemplateElement | null;
  if (!lib) return true;
  const at = (x: Element, b: string | URL) => new URL(x.getAttribute('src') ?? '', b).href;
  for (const id of ['sn-f', 'sn-r']) {
    const x = (doc.getElementById(id) as HTMLTemplateElement | null)?.content.querySelector('script[src]');
    if (!x) continue;
    // (resolved from here, where the first-render file runs (`code`, before the commit; it also checks the next page's
    // URL resolves it alike, as the rest file runs there). A relative base's list is relative to the page loaded: from
    // a page at another folder depth no script of it may be the file, a load)
    const u = at(x, base), y = [...lib.content.querySelectorAll('script[src]')].find((s) => at(s, location.href) == u);
    if (!y) return false;
    x.replaceWith(document.importNode(y, true));
  }
  return true;
}

/** fetch, plan, prepare (main's swap-run.ts `prepare`): the commit, which needs no network, or false (a load instead) or null (aborted) */
async function prepare(s: State, i: Intent, signal: AbortSignal): Promise<Prepared> {
  const url = new URL(i.to);
  if (signal.aborted) return null;
  s.busy?.abort();
  const c = (s.busy = new AbortController()), no = () => (c.signal.aborted ? null : false);
  signal.addEventListener('abort', () => c.abort());
  let x: XMLHttpRequest;
  // (the HTML fetched ahead, once, while fresh)
  const bare = url.href.split('#')[0]!, d = s.doc?.u == bare && Date.now() - s.doc.t < AGE ? s.doc.x : null;
  if (d) s.doc = undefined;
  try { x = await (d?.catch(() => fetchDoc(url.href, c.signal)) ?? fetchDoc(url.href, c.signal)); } catch { return no(); }
  if (c.signal.aborted) return null;
  const final = new URL(x.responseURL || url.href);
  if (!final.hash) final.hash = url.hash;
  const doc = x.responseXML;
  if (x.status < 200 || x.status > 299 || final.origin != location.origin || !/^text\/html\b/.test(x.getResponseHeader('content-type') ?? '') || !doc?.body) return false;
  // under a nonce policy, the page's own nonce (its `<meta name="csp-nonce">`) becomes the document's: what carries it
  // is the server's, trusted as a load would trust it; anything else keeps its own and stays blocked
  const nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  const theirs = doc.querySelector<HTMLMetaElement>('head meta[name=csp-nonce]')?.content;
  if (nonce && !theirs) return false;
  if (nonce) for (const el of doc.querySelectorAll('style[nonce],script[nonce],link[nonce]')) if (el.getAttribute('nonce') == theirs) el.setAttribute('nonce', nonce);
  if (doc.body.hasAttribute('data-sn-failed') || doc.documentElement.getAttribute('data-sn-swap') == 'off') return false;
  if (!live(doc, final)) return false;
  // (another origin's module scripts: run after the commit, `rerun`; under a nonce policy, those with the page's nonce)
  const foreign = [...doc.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].filter((x) => (!nonce || x.getAttribute('nonce') == nonce) && new URL(x.getAttribute('src')!, final).origin != final.origin);
  fonts(doc);
  for (const n of doc.querySelectorAll('noscript')) n.remove();
  const page = pageAt(s.list, final.pathname);
  if (!page) return false;
  const kept = pairs(document, doc, s.kept, page.k ?? []);
  if (!kept) return false;
  const head = heads(s, doc, final);
  if (!head) return false;
  let started = false;
  c.signal.addEventListener('abort', () => started || head.undo());
  // the next page's early requests' map, before its first-render file runs (handover.ts reads it then): its head
  // file's function fills it at the commit, with the requests the navigation's start sent (`i.m`)
  const er: Early = new Map();
  // (what the page before did not take: aborted, as handover.ts's sweep at `load` would)
  drop(g[ER]);
  g[ER] = er;
  const [boot] = await Promise.all([code(doc, final), head.ready]);
  // (aborted while the page's file ran: what it opened is only there now)
  if (c.signal.aborted) return s.h?.x(signal), null;
  if (boot === false) { head.undo(); return false; }
  // the head file's function of the next page (its `data-sn-head`)
  const key = doc.querySelector<HTMLScriptElement>('script[data-sn-head]')?.dataset.snHead;

  return async () => {
    let committed = false, failed = false;
    const commit = () => {
      if (c.signal.aborted) return;
      committed = started = true;
      s.run = undefined;
      try { swap(); } catch { failed = true; }
    };
    const swap = () => {
      if (final.href != location.href) history.replaceState(history.state, '', final.href);
      // the page shown goes: its effects, listeners and timers (`sn$p`, by core.ts's `destroy`); its streams parked
      // for the next page (swap-streams.ts)
      const gone = () => { try { if (g.sn$p) destroy(g.sn$p as Page); } catch { /* gone already */ } };
      const mounted = s.h ? s.h.d(gone) : (gone(), none);
      g.sn$p = 0;
      // (the head's own nodes, `owned`, the next page's: the page's data in its head, embedded resources and server
      // results, `script[data-sn]`, among them; the page shown's would be read as its own, and their ids are its
      // elements' too: dom.ts `root` binds nothing to an id found twice)
      head.done();
      const body = document.body;
      for (const [from, to] of [[doc.body, body], [doc.documentElement, document.documentElement]] as const) {
        for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
        for (const a of from.attributes) to.setAttribute(a.name, a.value);
      }
      // the new content goes in after the old, in this one task: nothing is painted in between
      const old = [...body.childNodes], stay = new Set<Node>(kept.map(([o]) => o));
      body.append(...[...doc.body.childNodes].map((n) => document.adoptNode(n)));
      for (const [o, n] of kept) keepAt(o, n), handOver(o);
      for (const n of old) if (!stay.has(n)) n.remove();
      s.shown = final.pathname;
      s.kept = page.k ?? [];
      scrollTo(0, i.kind == 'traverse' ? s.y.get(entry()) ?? 0 : 0);
      const h = final.hash.slice(1);
      let target: Element | null = null;
      if (i.kind != 'traverse' && h) { try { target = document.getElementById(decodeURIComponent(h)); } catch { target = document.getElementById(h); } }
      target?.scrollIntoView();
      if (i.kind != 'traverse') track(s);
      // the title, announced as a load would
      const live = (s.live ??= document.createElement('div'));
      live.setAttribute('role', 'status');
      live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
      live.textContent = '';
      body.append(live);
      setTimeout(() => { live.textContent = document.title; }, 100);
      // the next page's own start, as a load runs it: no draw (its globals reset), its templates in its HTML (`sn$T`),
      // its head file's function (facts on <html>, guard, early requests), then its mount; Back or Forward marked
      // for the resources that come back as they were left
      g.sn$q = g.sn$e = 0;
      g.sn$si = void 0;
      const T: number[] = (g.sn$T = []);
      for (const t of document.querySelectorAll('template[id^="sn-t-"]')) T[+t.id.slice(5)] = 1;
      g.sn$b = i.kind == 'traverse';
      // (its requests the navigation's start sent already: the same URL, headers and credentials take that one)
      const F = g.fetch, sent = i.m;
      if (sent?.size) g.fetch = (u: string, o: RequestInit & { signal?: AbortSignal }) => {
        const e = sent.get(u);
        if (!e || JSON.stringify([e.h, e.k]) != JSON.stringify([o?.headers, o?.credentials])) return F(u, o);
        sent.delete(u);
        o.signal?.addEventListener('abort', () => e.c.abort());
        return e.p;
      };
      try { if (key != null) g.sn$H?.[+key]?.(); } finally { g.fetch = F; }
      // (what the function wrote, into the map the page's file read; no function (the page shown loaded no head file):
      // the requests sent, as they are)
      const ran = g[ER] != er;
      (ran ? (g[ER] as Early | undefined) : sent)?.forEach((e, u) => er.set(u, e));
      g[ER] = er;
      ran ? drop(sent) : sent?.clear();
      g.sn$p = g.sn$si ? 0 : boot?.();
      rerun(foreign, final);
      s.bare = !boot;
      mounted(page, final);
    };
    type VT = { updateCallbackDone: Promise<void>; ready: Promise<void>; finished: Promise<void> };
    const vt = wanted(head.held()) ? (document as Document & { startViewTransition?: (o: { update: () => unknown; types: string[] }) => VT }).startViewTransition : undefined;
    if (vt) {
      const activation = { navigationType: i.kind, entry: { url: final.href, index: i.index } };
      const moment = (n: string) => dispatchEvent(Object.assign(new Event(n), { viewTransition: t, activation }));
      const t: VT = vt.call(document, {
        // the pair of a morph named (transition.ts), the next page's once its element is there (`morphHeld`)
        update: async () => { commit(); if (committed) { await morphHeld(); moment('sn-pagereveal'); arrive(document, t); } },
        types: vtTypes(i.kind, s.at, i.index),
      });
      t.ready.catch(none);
      const named = kept.map(([o]) => o as HTMLElement);
      for (const el of named) {
        el.style.viewTransitionName = 'sn-keep-' + el.getAttribute(KEPT)!.replace(/[^\w-]/g, '_');
        el.style.setProperty('view-transition-class', 'sn-keep');
      }
      const off = () => { for (const el of named) { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); } };
      t.finished.then(off, off);
      leave(document, i.trigger, final.href, i.kind, t);
      moment('sn-pageswap');
      await t.updateCallbackDone.catch(none);
    } else commit();
    if (!committed) { head.undo(); return; }
    // a page that did not mount is loaded, rather than left unbound
    if (failed) { if (i.kind == 'traverse') back(); location.reload(); return; }
    document.dispatchEvent(new CustomEvent('sn-page', { detail: { from: i.from, to: final.href, kind: i.kind } }));
    // Back and Forward: what renders above the position once the page's first data is there moves the content: set
    // again then (requests out), at most a second later
    if (i.kind == 'traverse') {
      const k = entry(), y = s.y.get(k);
      for (let t = 0; t < SETTLE / 25 && loading(); t++) await new Promise((r) => setTimeout(r, 25));
      if (y != null && !c.signal.aborted && entry() === k) scrollTo(0, y);
    }
  };
}

/**
 * Swaps for the pages of `list` (the build's), once per document: one `navigate` listener that intercepts each
 * navigation to a page of the list (a link, `navigate()`, `location.assign()`, Back and Forward), main's chain and
 * swap stub in one.
 */
export function swap(list: SwapPage[], h?: StreamHooks): void {
  const N = api();
  if (g.sn$N || !N) return;
  g.sn$N = 1;
  const s: State = {
    list, h, shown: location.pathname, kept: pageAt(list, location.pathname)?.k ?? [], busy: null, y: new Map(), skip: null,
    sheets: new Set(document.head.querySelectorAll('link[rel~=stylesheet],style:not([data-vite-dev-id])')),
  };
  // the swap's own navigation again (its fallback, or after a history write aborted it): the guards were asked (nav.ts `ask`)
  const go = (to: string, kind: Intent['kind'], trigger: Element | null) => {
    g.sn$a = [to, Date.now()];
    const r = N.navigate(to, { history: kind == 'replace' ? 'replace' : 'push', info: { t: trigger } });
    r.committed?.catch(none);
    r.finished?.catch(none);
  };
  N.addEventListener('navigate', (ev) => {
    const e = (s.last = ev as NavigateLike), kind = e.navigationType;
    // the page's chain first (nav.ts): its guards, its same-page links
    if (g.sn$c?.t(e)) return;
    if (e.hashChange || e.downloadRequest != null || e.formData || kind == 'reload') return;
    // `history.pushState` (a `$url` write) fires it too: no navigation
    if (e.destination.sameDocument && kind != 'traverse') return;
    const from = e.sourceElement;
    if (from && (from.localName == 'form' || (from as HTMLButtonElement).form || from.matches('[download],[target]:not([target=_self])'))) return;
    if (!e.canIntercept || from?.matches('[rel~=external]')) return;
    // a page with nothing to run is shown: Back and Forward load their entry, anything else is the browser's
    if (s.bare) {
      if (kind == 'traverse') e.intercept({ async handler() { back(); location.reload(); } });
      return;
    }
    const u = new URL(e.destination.url), trigger = from ?? (e.info as { t?: Element } | undefined)?.t ?? null;
    if (u.origin != location.origin) return;
    if (s.skip == u.href) { s.skip = null; return; }
    if (trigger?.matches('[data-sn-swap=off]') || (kind == 'traverse' && u.pathname == s.shown)) return;
    const pg = pageAt(s.list, u.pathname);
    if (!pg) return;
    const i: Intent = { to: u.href, from: location.href, kind, trigger, index: e.destination.index };
    track(s);
    s.at = N.currentEntry?.index;
    const me = (s.run = {});
    const held = s.held?.to == i.to ? s.held : undefined, c = held?.c ?? new AbortController();
    let p = held?.p;
    s.held = undefined;
    // what a load of the page requests first, now, with its HTML: its first-render file, its early requests (its head
    // file's, from its URL; the commit hands them over, `prepare`)
    preload(pg.f);
    // (its streams' events from now on: what its data, asked now or with the HTML fetched ahead, may not have)
    // (and, when it does not commit, the streams its page's file opened close: swap-streams.ts `x`)
    if (!held) s.h?.a(pg, u, s.doc?.u == u.href.split('#')[0] && Date.now() - s.doc.t < AGE ? s.doc.t : Date.now(), c.signal);
    if (held) i.m = held.m;
    else if (pg.e) {
      const m: Early = (i.m = new Map());
      try { pg.e(u, m); } catch { /* none */ }
      c.signal.addEventListener('abort', () => drop(m));
    }
    // aborted by a history write (a `$url` write, a script's `replaceState`), not by another navigation: the swap goes
    // on, as a load would; before the URL committed, the navigation again, which takes on what this one fetched
    e.signal.addEventListener('abort', () => setTimeout(() => {
      const l = s.last;
      if (s.run !== me || !l?.destination.sameDocument || l.navigationType == 'traverse') return c.abort();
      if (location.pathname != s.shown) location.reload();
      else {
        s.held = p && { to: i.to, c, p, m: i.m };
        go(i.to, kind, trigger);
      }
    }));
    // a load instead, once: before the URL committed, of the URL; after, a reload
    const fail = () => {
      s.skip = u.href;
      setTimeout(() => (location.href == u.href ? location.reload() : go(u.href, kind, trigger)));
      throw Error('sinter: loaded instead');
    };
    const ready = () => (p ??= prepare(s, i, c.signal).catch(() => (c.signal.aborted ? null : false)));
    e.intercept({
      scroll: 'manual',
      focusReset: document.activeElement?.closest(`[${KEPT}]`) ? 'manual' : 'after-transition',
      // (before the URL commits, the load starts at once and aborts this navigation quietly. Firefox reported a
      // precommitHandler that throws as the page's uncaught error while the page was still there: CI, e2e/swap-csp
      // "errors: [\"sinter: loaded instead\"]". It throws only where the load did not take over)
      ...(kind != 'traverse' && e.cancelable ? { async precommitHandler() {
        if ((await ready()) !== false || e.signal.aborted) return;
        s.skip = u.href;
        go(u.href, kind, trigger);
        if (!e.signal.aborted) throw Error('sinter: loaded instead');
      } } : {}),
      async handler() {
        const commit = await ready();
        if (commit === false && !e.signal.aborted) fail();
        if (commit) await commit();
      },
    });
  });
  // a link the visitor is about to follow (a pointer resting on it, pressed, focused): its page's HTML and first-render
  // file fetched ahead, as the Speculation Rules' `moderate` would fetch its document for a load (one at a time; not
  // on a data-saving connection)
  let wait = 0;
  const ahead = (ev: Event) => {
    clearTimeout(wait);
    const a = (ev.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.matches('[download],[target]:not([target=_self]),[rel~=external],[data-sn-swap=off]') || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const go = () => {
      const u = new URL(a.href);
      u.hash = '';
      const pg = u.origin == location.origin && u.pathname != s.shown ? pageAt(s.list, u.pathname) : undefined;
      if (!pg || s.bare) return;
      preload(pg.f);
      if (s.doc?.u == u.href && Date.now() - s.doc.t < AGE) return;
      s.h?.a(pg, u);
      // (one at a time: the one before, unless it is in, stops)
      s.doc?.a.abort();
      const c = new AbortController(), x = fetchDoc(u.href, c.signal);
      x.catch(none);
      s.doc = { u: u.href, t: Date.now(), x, a: c };
    };
    if (ev.type == 'pointerover') wait = setTimeout(go, HOVER) as unknown as number; else go();
  };
  for (const t of ['pointerover', 'pointerdown', 'focusin']) document.addEventListener(t, ahead, { passive: true });
  document.addEventListener('pointerout', () => clearTimeout(wait), { passive: true });
  // per-page app code listens for `sn-page`: after each mount, the first one included
  document.dispatchEvent(new CustomEvent('sn-page', { detail: { to: location.href, kind: 'load' } }));
}
