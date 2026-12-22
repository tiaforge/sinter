// The rest of the swap (swap.ts loads it when a navigation needs it; docs/proposals/swap-navigation.md §4,
// §5): the page's HTML fetched and parsed, its page module imported, what both pages keep paired, the head
// planned, then the commit, one synchronous step: the old app destroyed, the body replaced around the kept
// elements, the head's own nodes exchanged, the new page mounted. Anything unexpected is a load instead.
import type { App, Intent } from './runtime/app.js';
import { instance } from './runtime/app.js';
import { vtTypes } from './vt-types.js';
import { KEPT, type Prepared, type SwapPage, type SwapState, back, entry, free, leave, pageAt, track } from './swap.js';
import { AGE, aim, streams as registry } from './ahead.js';
import { readEntry } from './back.js';
import { type Prefetched, hand } from './runtime/handoff.js';
import type { Window as StreamWindow } from './sse-handover.js';
import { ATTR, KEY, PENDING_MAX, ident } from './transition.js';
import { DRAW, SHARED } from './runtime/flags.js';

/** how long a swap's reveal waits for the page's first responses, for a morph whose element renders from them */
export const REVEAL_MAX = 500;

/**
 * Before a swap's reveal: a morph pending for the page just mounted (transition.ts) whose element is not there yet,
 * while the page has requests out (an article's title inside its `if`, the response neither cached nor prefetched
 * in time; signed in to RealWorld, each article's request waits for its CORS preflight). Unlike a load, a swap can
 * keep the old page on screen meanwhile: until the element renders, the responses are in, or REVEAL_MAX passed.
 * Nothing (undefined) to wait for otherwise. Here, not in transition.ts, so that the pages carry none of it.
 */
export function morphHeld(app: App | undefined): Promise<void> | undefined {
  if (!app) return;
  const env = app.env;
  let v: string | undefined;
  try {
    const e = JSON.parse(env.session()?.getItem(KEY) ?? 'null') as { v: string; t: number } | null;
    if (e && env.now() - e.t <= PENDING_MAX) v = e.v;
  } catch { /* none */ }
  const ready = () => [...app.root.querySelectorAll(`[${ATTR}]`)].some((x) => x.getAttribute(ATTR) == v) || !app.ir.resources.some((r) => app.resource(r.name).meta.loading);
  if (!v || ready()) return;
  return new Promise((res) => {
    const end = () => { const i = app.afterFlush.indexOf(check); if (i >= 0) app.afterFlush.splice(i, 1); env.clearTimeout(timer); res(); };
    const check = () => { if (ready()) end(); };
    const timer = env.setTimeout(end, REVEAL_MAX);
    app.afterFlush.push(check);
  });
}

/** a page module with swaps on, as it registers itself (compiler/index.ts): its mount, and the names it keeps; a page with nothing to run has neither */
interface PageModule { boot?(): App | Promise<App>; kept: string[] }
/** set while the swap imports page modules: they do not mount themselves */
const SWAPPING = Symbol.for('sinter.swapping');
/** where each page module registers itself, by its URL (compiler/index.ts) */
const PAGES = Symbol.for('sinter.pages');
/** what the next page's code adopts, as from the early script (runtime/app.ts): a list's rows, a branch */
const ROWS = Symbol.for('sinter.early.rows'), BRANCH = Symbol.for('sinter.early');

interface Row { first: Node; nodes: Node[] | null; rbs: Bound[] | null }
interface Bound { el: Node & Record<symbol, unknown>; b: { k: string }; rows?: Row[]; end?: Comment; br?: number }

/**
 * The takeover (§3): the lists and branches the old app rendered inside the kept elements are marked on their
 * anchors as the early script marks what it rendered, so the next page's code adopts their nodes (a playing
 * `<audio>` in a row is not built again) instead of rendering them anew.
 */
export function handOver(rbs: unknown[], kept: Element[]) {
  for (const rb of rbs as Bound[]) {
    const { el, end, rows = [] } = rb, k = rb.b.k, nodes = (r: Row) => r.nodes ?? [r.first];
    if (end && kept.some((x) => x.contains(el))) {
      if (k == 'for') el[ROWS] = { rows: rows.map(nodes), end };
      else if (k == 'if' || k == 'ch') el[BRANCH] = { br: rb.br ?? 0, nodes: rows[0] ? nodes(rows[0]) : [], end };
    }
    for (const r of rows) if (r.rbs) handOver(r.rbs, kept);
  }
}

/**
 * The pairs of kept elements: each name both page modules keep, once on each page (the same element). Only
 * the names the page modules list count, so a marker injected into either page keeps nothing; a listed name
 * twice on the page shown, or not once on the next one, is a load (null).
 */
export function pairs(cur: ParentNode, next: ParentNode, was: string[], now: string[]): Array<[Element, Element]> | null {
  const out: Array<[Element, Element]> = [];
  for (const n of now) {
    if (!was.includes(n)) continue;
    const sel = `[${KEPT}="${n}"]`, a = cur.querySelectorAll(sel), b = next.querySelectorAll(sel);
    if (a.length > 1 || b.length != 1) return null;
    if (a[0]?.localName == b[0]!.localName) out.push([a[0]!, b[0]!]);
  }
  // a kept element inside another goes with the outer one (the build reports it: SN346)
  return out.filter(([o]) => !out.some(([x]) => x !== o && x.contains(o)));
}

/**
 * The head nodes that belong to the page shown, grouped (an anchor with what it rendered is one group): what
 * the page's code finds by number (numbered from 0 on every page: a `data-sn` element, an anchor, a `sn-t-N`
 * template, embedded data, the messages), and the title. Always the new page's.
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
      if (el.localName == 'title' || el.hasAttribute('data-sn') || el.hasAttribute('data-sn-url') || el.hasAttribute('data-sn-ns') || (el.localName == 'template' && /^sn-t-/.test(el.id))) out.push(el);
    }
  }
  return out;
}

/** the stylesheets of a head, by what they are: a link's resolved URL, a `<style>`'s text */
const sheets = (els: Iterable<Element>, base: URL) => new Map([...els].flatMap((el): Array<[string, Element]> =>
  el.localName == 'style' ? [['style:' + el.textContent, el]]
  : el.localName == 'link' && /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute('rel') ?? '') && el.hasAttribute('href') ? [[new URL(el.getAttribute('href')!, base).href, el]]
  : []));

/**
 * what only a load applies (a CSP `<meta>`, `<base>`, the page's language: a page in another language,
 * `localePrefix`'s `/de/` from `/en/`): a page that differs here is loaded
 */
export const fixed = (d: Document, base: URL) => JSON.stringify([
  [...d.querySelectorAll('head meta[http-equiv]')].map((m) => [m.getAttribute('http-equiv')!.toLowerCase(), m.getAttribute('content')]),
  [...d.querySelectorAll('head base[href]')].map((b) => new URL(b.getAttribute('href')!, base).href),
  d.documentElement.getAttribute('lang')?.toLowerCase() ?? '',
]);

/**
 * Opens a window for this swap's commit (docs/proposals/stream-handover.md §4): the old page's open streams
 * park in it as its app is destroyed, and the next page takes over those whose URL it declares. A window still
 * open from a swap before (its next page has not had its replay) gives this one its parked connections; the
 * ones that page took over park again, with what they held, as its app goes. Returns its close: what nobody
 * took over closes, the rest is replayed. Closed at the latest after 10 s, or when the page is left.
 */
export function streamWindow(): () => void {
  const r = registry(), prev = r.w, w: StreamWindow = { parked: new Map(prev?.parked), claimed: [] };
  if (prev) { prev.parked.clear(); prev.claimed.length = 0; }
  r.w = w;
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(cap);
    removeEventListener('pagehide', close);
    if (r.w === w) { r.w = null; r.at = r.to = undefined; }
    r.close?.(w);
    if (!r.w) r.old = undefined;
  };
  const cap = setTimeout(close, 10_000);
  addEventListener('pagehide', close);
  return close;
}

/** the built-in messages' state, which every copy of the messages module shares (messages.ts) */
interface I18n { locale?: string; dicts?: Record<string, Record<string, string>> }

/** the built-in messages' state (messages.ts) */
const i18n = () => (globalThis as unknown as Record<symbol, I18n | undefined>)[Symbol.for('sinter.i18n')];

/**
 * A page in its one language: the content namespaces' entries its modules call are in the page (`data-sn-ns`, read once
 * by the first page's `install()`), merged into the messages module's state before its code runs. Both pages are in the
 * same language (`fixed`).
 */
export function inline(doc: Document) {
  // (before any message was called the module has no state: it reads the swapped-in page's script, in the head now)
  const g = i18n();
  if (!g?.locale || !g.dicts) return;
  for (const el of doc.querySelectorAll('script[data-sn-ns]')) {
    let d: Record<string, string>;
    try { d = JSON.parse(el.textContent ?? ''); } catch { continue; }
    g.dicts[g.locale] = { ...g.dicts[g.locale], ...d };
  }
}

/**
 * The web fonts the build moved to after `load` (`<noscript data-sn-fonts>`, docs/first-paint.md#fonts-after-the-load),
 * which the next page's early file, not run by a swap, would add: a stylesheet of its head (parsed without scripting,
 * the `<noscript>` holds the link element), which `heads` brings in with the others (or keeps the page shown's, the same URL).
 * The link the page shown's early file added counts as its HTML's: that came after `load`, when the swap may have read the
 * page's stylesheets (`s.sheets`) already, and the first swap then loaded the fonts' stylesheet a second time and waited for it.
 */
export function fonts(doc: Document, base: URL, s?: SwapState) {
  for (const l of doc.querySelectorAll<HTMLLinkElement>('head noscript[data-sn-fonts] link')) {
    const href = new URL(l.getAttribute('href')!, base).href;
    for (const x of s ? document.head.querySelectorAll<HTMLLinkElement>('link[rel~=stylesheet]') : []) if (x.href == href && !stand.has(x)) s!.sheets.add(x);
    // always: `heads` pairs it with the page shown's link by URL and keeps that one; left out, the page shown's
    // link is dropped by this swap and put back by the next (the font changing on every other swap)
    doc.head.append(l);
  }
}

/**
 * The head: the title and sinter's own nodes are the new page's; its stylesheets that the page shown lacks go
 * in before the swap (loaded, applied from `done()` on), those of the page shown's HTML that it lacks go at
 * `done()`; styles added at run time stay. Everything else (metas, links, scripts) stays as the first page had it: crawlers and link
 * previews load each page. Inserted styles the server gave the page's nonce get the document's (`<meta
 * name="csp-nonce">`): the policy is the first page's. null: what only a load applies differs.
 */
/** a link a commit put in for a held one (the attribute truthful), to the held one it replaces once it has loaded */
const stand = new WeakMap<Element, Element>();

export function heads(s: SwapState, doc: Document, base: URL): { ready: Promise<unknown>; held(): CSSStyleSheet[]; done(): void; undo(): void } | null {
  const here = new URL(location.href);
  if (fixed(document, here) != fixed(doc, base)) return null;
  const nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  const old = owned(document.head), have = sheets(s.sheets, here), keep = new Set<Element>(), added: Element[] = [], loads: Promise<unknown>[] = [], media: Array<[Element, string | null]> = [], held = new Map<Element, CSSStyleSheet>();
  const add = (n: Node) => {
    // (a nonce the fetched page carries as the document's: the server's, see `prepare`; read before it is inserted)
    const ok = nonce && (n as Element).getAttribute?.('nonce') == nonce, x = document.adoptNode(n) as Element;
    if (x.localName == 'link' && x.hasAttribute('href')) x.setAttribute('href', new URL(x.getAttribute('href')!, base).href);
    if (ok) (x as HTMLStyleElement).nonce = nonce;
    document.head.append(x);
    return x;
  };
  for (const [k, el] of sheets(doc.head.children, base)) {
    const same = have.get(k);
    if (same) { keep.add(same); continue; }
    // loaded, but applied only at the commit: the page shown keeps its look until then (each engine loads a
    // stylesheet whose media does not match, as the `media="print"` pattern relies on). A `<style>` takes its media
    // back at the commit. A link's sheet, once loaded, is held: disabled and given its own media through the CSSOM,
    // and the commit enables it, which every engine applies at once. Its attribute stays: changing it reloads the
    // sheet in WebKit and Firefox, and WebKit styles the page without it until that load is done (the next page's
    // elements first styled bare); the commit puts a copy with the right attribute after it instead, which replaces
    // it once loaded (the same rules, both applying meanwhile: an `id` twice until then, and a font its `@font-face`
    // loads without caching is loaded again for the copy, its text in the fallback meanwhile)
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
        // (not loaded; a DOM without the CSSOM's media list; an alternate stylesheet, which enabling would apply in
        // Firefox: the attribute)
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
  const own = owned(doc.head).map(add);
  return {
    ready: Promise.all(loads),
    held: () => [...held.values()],
    done: () => {
      // (a copy kept that failed to load since: the held one it left in its place)
      const kept = new Set([...keep].map((k) => (!k.isConnected && stand.get(k)) || k)), sheets = new Set([...kept, ...added]);
      for (const [x, m] of media) {
        const sheet = held.get(x);
        if (!sheet) { m == null ? x.removeAttribute('media') : x.setAttribute('media', m); continue; }
        sheet.disabled = false;
        const twin = x.cloneNode() as HTMLLinkElement;
        // (a nonce is not copied by every engine: Firefox blocks the copy under a nonce policy without it)
        twin.nonce = (x as HTMLLinkElement).nonce;
        m == null ? twin.removeAttribute('media') : twin.setAttribute('media', m);
        const end = (e: Event) => {
          twin.removeEventListener('load', end);
          twin.removeEventListener('error', end);
          if (e.type == 'load') { stand.delete(twin); return x.remove(); }
          // not loaded: the held one stays, enabled (`stand` still leads a swap that kept the copy to it)
          twin.remove();
          if (s.sheets.delete(twin)) s.sheets.add(x);
        };
        twin.addEventListener('load', end);
        twin.addEventListener('error', end);
        stand.set(twin, x);
        x.after(twin);
        sheets.delete(x);
        sheets.add(twin);
      }
      for (const n of old) (n as ChildNode).remove();
      for (const el of s.sheets) if (!kept.has(el)) { el.remove(); stand.get(el)?.remove(); }
      s.sheets = sheets;
    },
    undo: () => { for (const n of [...added, ...own]) (n as ChildNode).remove(); },
  };
}

/**
 * Whether the app's stylesheets ask for transitions between pages: an `@view-transition` rule with
 * `navigation: auto` whose `@media` conditions hold, as a load would. Where the rule cannot be read (Firefox,
 * which runs no transitions between documents either) or a sheet is another origin's: no.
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
  if (typeof (globalThis as { CSSViewTransitionRule?: unknown }).CSSViewTransitionRule == 'undefined') return false;
  // (and the next page's, held until the commit)
  for (const sheet of [...document.styleSheets, ...held]) {
    try { if ((!sheet.disabled || held.includes(sheet)) && walk(sheet.cssRules)) return true; } catch { /* another origin's */ }
  }
  return false;
}

/** moves the kept element `o` to where `n` is, keeping what a move would reset (without `moveBefore`: focus, selection; its scroll positions: the commit, `scrolled`) */
function keepAt(o: Element, n: Element) {
  const p = n.parentNode as Element & { moveBefore?: (a: Node, b: Node | null) => void };
  if (p.moveBefore && p.isConnected && o.isConnected) {
    p.moveBefore(o, n);
    // Chromium paints the controls of a media element moved this way empty (it plays on) until they are
    // clicked: turned off and on again in the same task, they are drawn again, with nothing painted in between
    for (const m of [o, ...o.querySelectorAll('audio[controls], video[controls]')] as HTMLMediaElement[]) {
      if (m instanceof HTMLMediaElement && m.controls) { m.controls = false; m.controls = true; }
    }
  } else {
    const f = document.activeElement as (HTMLElement & Partial<HTMLInputElement>) | null, inside = !!f && o.contains(f);
    const sel = inside && typeof f!.selectionStart == 'number' ? [f!.selectionStart!, f!.selectionEnd ?? null, f!.selectionDirection] as const : null;
    p.insertBefore(o, n);
    if (inside) {
      f!.focus({ preventScroll: true });
      try { if (sel) f!.setSelectionRange!(sel[0], sel[1], sel[2] ?? undefined); } catch { /* not a text control */ }
    }
  }
  n.remove();
}

/** how long a pointer rests on a link (or it has focus, or a touch is down) before its page is fetched, as for next-page data (prefetch.ts) */
const HOVER = 65;
let timer: ReturnType<typeof setTimeout> | undefined, over: Element | null = null;

/** the writes the page shown has sent: none still running, or never equal */
const writes = () => { try { const r = instance(document).req; return r.writing ? NaN : r.writes; } catch { return 0; } };

/**
 * Gives the next page (at `to`) what `app`, the page shown, requested for it (prefetch.ts) and is still good, where a page
 * load's early file leaves its own (runtime/handoff.ts): the bodies that are there (`d`), its data as it mounts; the
 * responses on their way, or read by several resources, to the request it then sends, if it is the same (a middleware
 * may have changed it). The mount sweeps what it did not take. The streams are told when its loads are older than the swap.
 */
export function give(app: App | undefined, to: string) {
  const d: Record<string, unknown> = {}, s: Prefetched['s'] = new Map(), p = app?.ext.prefetch, l = p?.log?.();
  if (l?.to == to) for (const [url, a] of l.q) {
    a.x = true;
    // (there, but not in the storage any more: the app removed what it stored, a sign-out)
    if (!p!.good!(a) || (a.ok && !readEntry(app!.env, a.k))) continue;
    if (a.ok && a.n < 2) {
      d[url] = a.v;
      try { app!.env.session()!.removeItem(a.k); } catch { /* ignored */ }
    } else if (a.res && a.req) s.set(url, { res: a.res, c: a.c!, cr: a.req.credentials, h: a.req.headers });
  }
  registry().old = s.size > 0;
  hand({ d, s });
}

/**
 * The page's HTML parsed, by the page's Trusted Types where it has them (`require-trusted-types-for 'script'`): the policy
 * `sinter`, made once per document, is given nothing but a page of the app's own origin that a swap fetched
 * (docs/security.md#csp-and-trusted-types). Declarative shadow DOM is attached where the parser can (Chromium's drops
 * comments, sinter's anchors, unless it is given a configuration: e2e/permanent/navigation-api/parse.cjs)
 */
type Policy = { createHTML(h: string): string };
let policy: Policy | null | undefined;
const parse = (h: string): Document => {
  const P = Document as unknown as { parseHTMLUnsafe?: (h: string, o: object) => Document }, html = policy ? policy.createHTML(h) : h;
  return P.parseHTMLUnsafe ? P.parseHTMLUnsafe(html, { sanitizer: {} }) : new DOMParser().parseFromString(html, 'text/html');
};
let can: boolean | undefined;
/** whether a page can be parsed here: not where Trusted Types are required and the policy is refused (`trusted-types` without its name): pages are loaded then, and their HTML is not fetched for a swap */
const parses = () => {
  if (can !== undefined) return can;
  const tt = (globalThis as { trustedTypes?: { createPolicy(n: string, p: Policy): Policy } }).trustedTypes;
  try { policy = tt?.createPolicy('sinter', { createHTML: (h) => h }); } catch { policy = null; }
  // (refused: the names may be limited where the types are not required)
  if (policy === null) try { parse(''); } catch { return (can = false); }
  return (can = true);
};

/** the page's HTML, the request a load sends */
const html = (u: string, signal: AbortSignal) => fetch(u, { headers: { accept: 'text/html' }, signal, credentials: 'same-origin' }).then(async (r): Promise<[Response, string]> => [r, await r.text()]);

/**
 * A link that loads its page was followed a moment ago (`leave`, swap.ts): nothing more is requested ahead, and what is
 * on its way stops. WebKit reports a request that starts as the load does as an error ("due to access control checks").
 */
const leaving = () => Date.now() - leave.t < 1000;
let gone = new AbortController(), doc: AbortController | undefined;
leave.stop = () => { gone.abort(); doc?.abort(); gone = new AbortController(); };

/**
 * The files each page of the list needs beside its HTML, as the build wrote them (`pageFiles`, swap-build.ts), named by the
 * page the document loaded; read with this module, once (again after a load that did not come). None (dev; it did not
 * load): the page's HTML names them.
 */
type List = { at: string; f: string[]; p: number[][]; l?: string[] };
let known: List | undefined;
let got: Promise<List | undefined> | undefined;
const list = () => (got ??= leaving() ? undefined : (async () => {
  const at = document.querySelector<HTMLLinkElement>('link[data-sn-pages]')?.href;
  return (known = at ? { at, ...await (await fetch(at, { priority: 'low', signal: gone.signal } as RequestInit)).json() } : undefined);
})().catch(() => { if (leaving()) got = undefined; return undefined; }));
void list();
/** `page` is in another language than the one shown (`fixed`): it is loaded, so its HTML is not fetched for a swap */
const elsewhere = (s: SwapState, page: SwapPage | undefined) => { const l = known?.l?.[s.list.indexOf(page!)]; return l != null && l != (document.documentElement.getAttribute('lang') ?? '').toLowerCase(); };
const asked = new Set<string>();

/** Requests the files of `page` (module preloads: fetched and parsed, not run; stylesheets), each once per document. */
async function files(s: SwapState, page: SwapPage | undefined, fetchPriority: 'auto' | 'low' = 'auto') {
  const l = await list(), nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  for (const i of l?.p[s.list.indexOf(page!)] ?? []) {
    const href = new URL(l!.f[i]!, l!.at).href, css = /\.css$/.test(href);
    if (asked.has(href) || (css && [...document.styleSheets].some((x) => x.href == href))) continue;
    asked.add(href);
    const x = Object.assign(document.createElement('link'), css ? { rel: 'preload', as: 'style', crossOrigin: '' } : { rel: 'modulepreload' }, { href, fetchPriority, ...(nonce ? { nonce } : {}) });
    // (the head is left as it was)
    x.onload = () => x.remove();
    x.onerror = () => { asked.delete(href); x.remove(); };
    document.head.append(x);
  }
}

/** A link is about to be followed (swap.ts listens): its page's HTML and files are fetched, one page at a time. */
export function intent(s: SwapState, e: Event) {
  const a = (e.target as Element | null)?.closest?.('a[href]') ?? null, m = e as PointerEvent, press = e.type == 'pointerdown' && m.pointerType != 'touch';
  if (a == over && !press && e.type != 'pointercancel') return;
  clearTimeout(timer);
  over = e.type == 'pointercancel' ? null : a;
  // (a menu, a new tab or window, a download, as links.ts tells a click that navigates: that page's code is not run here)
  const down = e.type == 'pointerdown' && !(m.button || m.ctrlKey || m.metaKey || m.shiftKey || m.altKey);
  if (over) press ? go(s, over, down) : timer = setTimeout(go, HOVER, s, over, down);
}

/** whether something may be requested for a next page now */
function able(s: SwapState) {
  const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  // (a swap under way has the connection; a page with nothing to run loads the next one)
  return !leaving() && !net?.saveData && !/2g/.test(net?.effectiveType ?? '') && !s.bare && free(s);
}

/** the page `a` leads to by a swap, unless nothing of it is to be fetched before the click: its URL (no fragment) and its place in the list */
function leads(s: SwapState, a: Element) {
  // (`nofollow`: as the Speculation Rules leave it out)
  if (a.matches('[download],[target]:not([target=_self]),[rel~=external],[rel~=nofollow],[data-sn-swap=off]')) return;
  let u: URL;
  try { u = new URL(a.getAttribute('href')!, document.baseURI); } catch { return; }
  u.hash = '';
  const page = u.origin == location.origin && u.pathname != s.shown ? pageAt(s.list, u.pathname) : undefined;
  return page && !page.o ? { u, page } : undefined;
}

let near: ReturnType<typeof setTimeout> | undefined;
/**
 * The files (not the HTML, not the data) of the pages that links on the screen lead to, at low priority, once the page
 * shown is done: a large one (an article's markdown parser) is not there yet when a click follows the pointer. Each
 * once per document. Called a while after the first page's `load` (swap.ts, unless nothing is fetched before the click), and
 * by itself after each swap; `tries`: how often it still looks again for links a page renders from data on its way.
 */
export function around(s: SwapState, tries = 10) {
  clearTimeout(near);
  near = setTimeout(async () => {
    if (!able(s) || !await list()) return;
    const seen = new Set<SwapPage>();
    try {
      const app = instance(document);
      if (tries && app.ir.resources.some((r) => app.resource(r.name).meta.loading)) return around(s, tries - 1);
    } catch { /* not mounted: the links its HTML has */ }
    for (const a of document.querySelectorAll('a[href]')) {
      const page = leads(s, a)?.page;
      if (!page || seen.has(page)) continue;
      const b = a.getBoundingClientRect();
      if (!b.width || b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) continue;
      seen.add(page);
      void files(s, page, 'low');
    }
  }, LOOK);
}
/** how long after the page is there, and between looks */
const LOOK = 500;

/** `down`: the link is pressed, so the click is a moment away: the page is read, and its code run, while the finger is down */
function go(s: SwapState, a: Element, down?: boolean) {
  const to = able(s) && leads(s, a);
  if (!to) return;
  const { u, page } = to;
  // (for a load too: they are in the browser's cache then)
  void files(s, page);
  if (elsewhere(s, page) || !parses()) return;
  let d = s.doc;
  if (d?.u != u.href || Date.now() - d.t >= AGE || d.w != writes()) {
    d?.c.abort();
    aim(u.href);
    const c = (doc = new AbortController()), p = html(u.href, c.signal), mine = (d = s.doc = { u: u.href, t: Date.now(), w: writes(), c, p });
    // (failed: the swap asks again)
    p.catch(() => { if (s.doc === mine) s.doc = undefined; });
  }
  if (down) d.plan ??= plan(s, u, d.p, d.c).catch(() => false);
}

/** a page read and its code run, not mounted: all a swap needs of it that changes nothing of the page shown */
export interface Plan { final: URL; doc: Document; page: PageModule; foreign: Array<[HTMLScriptElement, HTMLScriptElement]> }

/** plan (§5): the page whose HTML is `p` (at `url`), parsed, its modules run; false: a load instead; null: aborted */
async function plan(s: SwapState, url: URL, p: Promise<[Response, string]>, c: AbortController): Promise<Plan | false | null> {
  const no = () => (c.signal.aborted ? null : false);
  let res: Response, text: string;
  try { [res, text] = await p; } catch { return no(); }
  if (c.signal.aborted) return null;
  const final = new URL(res.url || url.href);
  if (!res.ok || final.origin != location.origin || !/^text\/html\b/.test(res.headers.get('content-type') ?? '')) return false;
  // `<noscript>` would be live (the parse runs without scripting)
  // under a nonce policy, the page's own nonce (its `<meta name="csp-nonce">`) becomes the document's before the
  // parse: what carries it is the server's, trusted as a load of the page would trust it; anything else (an
  // injected `nonce="guess"`) keeps its own and stays blocked, as on a load. Chromium also reports the parsed
  // page's inline styles against the document's policy otherwise (navigation-api/parse-csp.cjs)
  const nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  // (the page's own meta: in its head, before anything injected into the body)
  const top = text.slice(0, text.search(/<\/head\b|<body\b/i) >>> 0);
  const own = /<meta\b(?=[^>]*\bname=["']?csp-nonce\b)[^>]*\bcontent=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(top), theirs = own && (own[1] ?? own[2] ?? own[3]);
  // a nonce policy and a page that names no nonce of its own: nothing in it can be trusted, it is loaded
  if (nonce && !theirs) return false;
  if (nonce && theirs) text = text.replace(/(<(?:style|script|link)\b[^>]*?\snonce=)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, a: string, d?: string, q?: string, b?: string) => ((d ?? q ?? b) == theirs ? `${a}"${nonce.replace(/"/g, '&quot;')}"` : m));
  /** a script the swap may run: under a nonce policy, one the server gave the page's nonce */
  const trusted = (el: Element) => !nonce || el.getAttribute('nonce') == nonce;
  const doc = parse(text);
  if (doc.body.hasAttribute('data-sn-failed') || doc.documentElement.getAttribute('data-sn-swap') == 'off') return false;
  fonts(doc, final, s);
  for (const n of doc.querySelectorAll('noscript')) n.remove();
  // the messages its modules call, then its page module (with the app's other modules: each runs once per
  // document), imported without mounting
  inline(doc);
  const g = globalThis as unknown as Record<symbol, number>;
  let page: PageModule | undefined;
  g[SWAPPING] = (g[SWAPPING] ?? 0) + 1;
  const pre: Element[] = [];
  // another origin's module scripts (analytics, a widget, what a CDN injects): not the app's, so the swap neither
  // waits for them nor fails with them (blocked by an extension, offline); they run after the commit as a load runs
  // them, through elements, with their `integrity` and `crossorigin` (an `import()` would ignore both). The elements are
  // made here: where Trusted Types are required none can be, and the page is loaded
  const foreign: Array<[HTMLScriptElement, HTMLScriptElement]> = [];
  try {
    const urls: string[] = [];
    for (const x of [...doc.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].filter(trusted)) {
      const u = new URL(x.getAttribute('src')!, final);
      if (u.origin == final.origin) { urls.push(u.href); continue; }
      const live = document.createElement('script');
      for (const a of x.attributes) live.setAttribute(a.name, a.name == 'src' ? u.href : a.value);
      // (the nonce is not always copied with the attribute: as for the stylesheets in `heads`)
      if (x.nonce) live.nonce = x.nonce;
      foreign.push([x, live]);
    }
    // a helper module the page shares with its early file, which a swap does not run: the page module waits for the
    // module's own copy, so it loads beside it (docs/first-paint.md#own-copies); the page module reports a failure.
    // Fetched, not run (a module preload): the page module runs it after its dictionary file, which a message the
    // module calls as it runs reads (docs/messages.md#the-pages-dictionary)
    // And the modules of a package the page shares with its draw (`DRAW`), which only the page module's code names
    if (SHARED || DRAW) for (const l of doc.querySelectorAll('link[data-sn-shared][href]')) {
      const u = new URL(l.getAttribute('href')!, final);
      if (u.origin == location.origin) document.head.append(pre[pre.length] = Object.assign(document.createElement('link'), { rel: 'modulepreload', href: u.href }, nonce ? { nonce } : {}));
    }
    await Promise.all(urls.map((u) => import(/* @vite-ignore */ u)));
    const pages = (globalThis as unknown as Record<symbol, Record<string, PageModule> | undefined>)[PAGES] ?? {};
    // a page with no module script ships no JavaScript (a page of constants): swapped in with nothing to mount, so
    // it is requested once; links from it are page loads
    page = urls.length ? urls.map((u) => pages[u]).find(Boolean) : { kept: [] };
  } catch { return no(); }
  // (the preloads go once the page module has loaded: what it needs of them it has; the head is left as it was)
  finally { g[SWAPPING]--; for (const l of pre) l.remove(); }
  return page && !c.signal.aborted ? { final, doc, page, foreign } : no();
}

/** fetch, plan, prepare (§5): the commit, which needs no network, or false (a load instead) or null (aborted) */
export async function prepare(s: SwapState, i: Intent, signal?: AbortSignal): Promise<Prepared> {
  const url = new URL(i.to);
  // aborted while the swap's code loaded: nothing to do
  if (signal?.aborted) return null;
  s.busy?.abort();
  const c = (s.busy = new AbortController());
  signal?.addEventListener('abort', () => c.abort());
  // fetch: the page's files, and its HTML, unless it is there or on its way (`intent`), with no write since
  const listed = pageAt(s.list, url.pathname);
  if (elsewhere(s, listed) || !parses()) return false;
  void files(s, listed);
  const to = url.href.split('#')[0]!, d = s.doc;
  s.doc = undefined;
  let next: Plan | false | null;
  if (d?.u == to && Date.now() - d.t < AGE && d.w == writes()) {
    c.signal.addEventListener('abort', () => d.c.abort());
    // (read once the link was pressed; that failed: once more)
    next = await d.plan || await plan(s, url, d.p, c);
  } else {
    d?.c.abort();
    // the next page's data is as old as its HTML: the streams note which events reach the page shown from now on
    aim(to);
    next = await plan(s, url, html(to, c.signal), c);
  }
  if (c.signal.aborted) return null;
  if (!next) return next;
  const { final, doc, page, foreign } = next;
  // a response's URL has no fragment: the link's stays
  if (!final.hash) final.hash = url.hash;
  const kept = pairs(document, doc, s.kept, page.kept);
  if (!kept) return false;
  // prepare: the head's new stylesheets loaded
  const head = heads(s, doc, final);
  if (!head) return false;
  // aborted before the commit started (a newer navigation, Stop): the head as it was
  let started = false;
  c.signal.addEventListener('abort', () => started || head.undo());
  await head.ready;
  if (c.signal.aborted) return null;

  return async () => {
    let committed = false, booted: App | Promise<App> | undefined, failed = false, streams: (() => void) | undefined;
    const commit = () => {
      // a newer navigation came while the transition waited for this callback: it has the page
      if (c.signal.aborted) return;
      committed = started = true;
      // committed: a history write from here on (the redirect's address below, `sn-page` code) is no reason to
      // navigate again
      s.run = undefined;
      // anything that throws past this point leaves a page half swapped: it is loaded instead (below)
      try { swap(); } catch { failed = true; }
      return booted;
    };
    const swap = () => {
      // where the kept elements are scrolled to, read while the page is laid out as it was. Set again once they are moved:
      // `insertBefore` loses it, and so does Firefox's `moveBefore` (155, not 162) when what stood around the element went first
      const scrolled = kept.flatMap(([o]) => [o, ...o.querySelectorAll('*')]).filter((x) => x.scrollTop || x.scrollLeft).map((x) => [x, x.scrollTop, x.scrollLeft] as const);
      // the browser made the entry (`intercept()`); a redirect gives it another URL
      if (final.href != location.href) history.replaceState(history.state, '', final.href);
      // the old page's open streams park instead of closing, for the next page to take over
      streams = streamWindow();
      let old: App | undefined;
      try { old = instance(document); } catch { /* not mounted */ }
      give(old, to);
      if (old) try {
        if (kept.length) handOver(old.rbs, kept.map(([o]) => o));
        old.destroy();
        // what the old app set on the elements that stay (`<html>`, `<body>`, the kept elements): gone with it
        // (a destroyed app no longer reads them; the next page's code sets its own)
        for (const el of [document.documentElement, document.body, ...kept.flatMap(([o]) => [o, ...o.querySelectorAll('*')])] as Array<Element & Record<symbol, unknown>>) {
          for (const k of Object.getOwnPropertySymbols(el)) if (k.description?.startsWith('sinter.')) delete el[k];
        }
      } catch { /* half gone: the next page's code goes on without it */ }
      // the next page's stylesheets and the body's and <html>'s own attributes first: the steps below can make the
      // browser style the page (Chromium does when the focused element is removed, a menu's opener), and the new
      // content's first style is its before-change style, from which its transitions start (a drawer that slides
      // shut on arrival, styled before the sheet that closes it applied)
      head.done();
      const body = document.body;
      for (const [from, to] of [[doc.body, body], [doc.documentElement, document.documentElement]] as const) {
        for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
        for (const a of from.attributes) to.setAttribute(a.name, a.value);
      }
      // the new content goes in after the old, in this one task: nothing is painted in between, and a playing
      // media element moved within a task does not pause
      // (what holds no kept element goes first, the focused element's part of the page last of it: Chromium styles the whole
      // page as the focused element is removed, which is then next to nothing)
      const was = [...body.childNodes], stay = new Set<Node>(kept.map(([o]) => o)), f = document.activeElement;
      const out = was.filter((n) => !kept.some(([o]) => n.contains(o)));
      for (const last of [false, true]) for (const n of out) if (n.contains(f) == last) n.remove();
      body.append(...[...doc.body.childNodes].map((n) => document.adoptNode(n)));
      for (const [o, n] of kept) keepAt(o, n);
      for (const n of was) if (!stay.has(n)) n.remove();
      // (`instant`: no animation under `scroll-behavior: smooth`)
      for (const [x, top, left] of scrolled) x.scrollTo({ top, left, behavior: 'instant' });
      s.shown = final.pathname;
      s.kept = page!.kept;
      // the top, as after a load, or the entry's position; then a link's `#hash` target, if the page has it
      scrollTo(0, i.kind == 'traverse' ? s.y.get(entry()) ?? 0 : 0);
      const h = final.hash.slice(1);
      let target: Element | null = null;
      if (i.kind != 'traverse' && h) { try { target = document.getElementById(decodeURIComponent(h)); } catch { target = document.getElementById(h); } }
      target?.scrollIntoView();
      // (Back and Forward: the entry keeps the position it had, not the one the page, not rendered yet, could take)
      // (at the top it is 0: read, it would lay out the page before its code has rendered anything)
      if (i.kind != 'traverse') target ? track(s) : s.y.set(entry(), 0);
      // the title, announced as a load would
      const live = (s.live ??= document.createElement('div'));
      live.setAttribute('role', 'status');
      live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
      live.textContent = '';
      body.append(live);
      setTimeout(() => { live.textContent = document.title; }, 100);
      // mount: the new page's code, in the same step (a page with nothing to run has none). Whether it is Back or
      // Forward, for the resources that come back as they were left (cache.ts): the document's own navigation type is its first load's
      (globalThis as any)[Symbol.for('sinter.traverse')] = i.kind == 'traverse';
      booted = page!.boot?.();
      // each run once per document, as the app's modules are (a URL the document already ran does not run again)
      for (const [x, live] of foreign) x.isConnected ? x.replaceWith(live) : document.head.append(live);
      s.bare = !page!.boot;
    };
    type VT = { updateCallbackDone: Promise<void>; ready: Promise<void>; finished: Promise<void> };
    const vt = wanted(head.held()) ? (document as Document & { startViewTransition?: (o: { update: () => unknown; types: string[] }) => VT }).startViewTransition : undefined;
    if (vt) {
      // the moments of a load's transition, for morphs (transition.ts): the page left before its snapshot,
      // the next once it is mounted; each kept element named, so it stays still while the page changes
      const activation = { navigationType: i.kind, entry: { url: final.href, index: i.index } }, none = () => {};
      const moment = (n: string) => dispatchEvent(Object.assign(new Event(n), { viewTransition: t, activation }));
      // a transition another navigation skips rejects all three: nothing to report
      const t: VT = vt.call(document, {
        // (a morph's element may render from the page's first response: morphHeld)
        update: async () => { commit(); if (committed) { await morphHeld(await Promise.resolve(booted).catch(none) || undefined); moment('sn-pagereveal'); } },
        types: vtTypes(i.kind, s.at, i.index),
      });
      t.ready.catch(none);
      const named = kept.map(([o]) => o as HTMLElement);
      for (const el of named) {
        el.style.viewTransitionName = ident('keep ' + el.getAttribute(KEPT));
        el.style.setProperty('view-transition-class', 'sn-keep');
      }
      const off = () => { for (const el of named) { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); } };
      t.finished.then(off, off);
      moment('sn-pageswap');
      await t.updateCallbackDone.catch(none);
    } else commit();
    if (!committed) { head.undo(); return; }
    // a page that did not mount is loaded, rather than left unbound
    let app: App | undefined;
    try { app = await booted; } catch { failed = true; }
    if (failed || (page.boot && !app)) { if (i.kind == 'traverse') back(); location.reload(); return; }
    document.dispatchEvent(new CustomEvent('sn-page', { detail: { from: i.from, to: final.href, kind: i.kind } }));
    if (near) around(s);
    // the next page has taken over the streams it declares (its sse feature, in a microtask of the mount), and
    // what `sn-page` listens to is listening: the rest closes, the events held meanwhile are replayed
    if (streams) setTimeout(streams, 0);
    // Back and Forward: what renders above the position once the page's first data is there moves the content
    // (scroll anchoring keeps the wrong part in view): set again then, at most a second later
    if (i.kind == 'traverse') {
      const key = entry(), y = s.y.get(key);
      for (let t = 0; t < 40 && app?.ir.resources.some((r) => app!.resource(r.name).meta.loading); t++) await new Promise((r) => setTimeout(r, 25));
      if (y != null && !c.signal.aborted && entry() === key) scrollTo(0, y);
    }
  };
}
