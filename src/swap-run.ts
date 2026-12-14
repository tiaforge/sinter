// What the rest of the swap (src/lean/swap-run.ts, which swap.ts loads when a navigation needs it;
// docs/proposals/swap-navigation.md §4, §5) plans with: what both pages keep paired, the head's own nodes and
// stylesheets, the next page's script run.
import { KEPT, type SwapState } from './swap.js';

/** how long a swap's reveal waits for the page's first responses, for a morph whose element renders from them */
export const REVEAL_MAX = 500;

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
      if (el.localName == 'title' || el.hasAttribute('data-sn') || el.hasAttribute('data-sn-ns') || (el.localName == 'template' && /^sn-t-/.test(el.id))) out.push(el);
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
 */
export function fonts(doc: Document, base: URL) {
  for (const l of doc.querySelectorAll<HTMLLinkElement>('head noscript[data-sn-fonts] link')) {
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
  // (the page's templates at the commit: until then the page shown finds its own by id, the new page's
  // `sn-t-N` being earlier in the document than templates at the end of its body)
  const tpl = (n: Node) => (n as Element).localName == 'template' && /^sn-t-/.test((n as Element).id), later = owned(doc.head).filter(tpl);
  const own = owned(doc.head).filter((n) => !tpl(n)).map(add);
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
      own.push(...later.map(add));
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
export function wanted(held: CSSStyleSheet[]): boolean {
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

/** moves the kept element `o` to where `n` is, keeping what a move would reset (without `moveBefore`: scroll, focus, selection) */
export function keepAt(o: Element, n: Element) {
  const p = n.parentNode as Element & { moveBefore?: (a: Node, b: Node | null) => void };
  if (p.moveBefore && p.isConnected && o.isConnected) {
    p.moveBefore(o, n);
    // Chromium paints the controls of a media element moved this way empty (it plays on) until they are
    // clicked: turned off and on again in the same task, they are drawn again, with nothing painted in between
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
 * A lean page's classic script, run: it registers its mount (src/lean rt.ts `boot`). The app's modules in it run
 * again (each page's script carries its own copy): a custom element its first run defined is not defined twice
 */
export function classic(src: string, nonce?: string): Promise<void> {
  const CE = customElements, define = CE.define;
  CE.define = function (this: CustomElementRegistry, n: string, ...a: unknown[]) { if (!CE.get(n)) (define as (...x: unknown[]) => void).call(CE, n, ...a); } as typeof define;
  return new Promise<void>((ok, bad) => {
    const x = Object.assign(document.createElement('script'), { src }, nonce ? { nonce } : {});
    const end = (f: () => void) => () => { CE.define = define; x.remove(); f(); };
    x.onload = end(ok);
    x.onerror = end(() => bad(Error(`sinter: ${src} did not load`)));
    document.head.append(x);
  });
}
