// DOM writers, templates and roots (docs/proposals/next-backend.md §1.1, §1.2), with main's URL / style safety
// (src/shared/safe.ts). See CONTRACT.md.
//
// Every writer is called in the current context (core.ts `C`) and is one `bind(d, …)`: in the paint pass
// it writes once, in the wire pass it becomes an effect. Its value function `f` is evaluated with the current scope;
// a throw keeps the element's old value. A writer does not write a value equal to what the node already shows (a
// painted value is not written again by the wire pass; an unchanged `src` does not reload).
import { C, DRAW, KEEP, PROPS, bind, under, type Fn, type Make, type Owner, type Page } from './core.js';
import { STYLE_BAD, urlAllowed } from '../../shared/safe.js';
import { CLOCK } from './env.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/**
 * The URL schemes `attr` allows: main's default (`schemesOf([])`); the app-facing API adds the configured
 * `urlSchemes` to this set (`schemesOf(extra)` filters them).
 */
export const schemes = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** Whether `n` is an anchor's start comment (`<!--sn-->`, `<!--sn 4-->`). */
const isStart = (n: Node) => n.nodeType == 8 && /^sn( \d+)?$/.test((n as Comment).data);

/**
 * An anchor's end comment: the first `<!--/sn-->` after `start` that closes no anchor nested in between. A start
 * without one (a comment-stripping minifier) gets one right after it (dev warning 31).
 */
export function endOf(start: Node): Node {
  let n = start.nextSibling;
  for (let k = 0; n; n = n.nextSibling) if (n.nodeType == 8) {
    if ((n as Comment).data == '/sn') { if (!k--) return n; } else if (isStart(n)) k++;
  }
  // (warning 31: the dev module's)
  if (DEV) C.p?.dv?.w(31, (start as Comment).data);
  return start.parentNode!.insertBefore(new Comment('/sn'), start.nextSibling);
}

/**
 * Root `id` of the current page: the element with `data-sn="<id>"`, or the anchor's start comment `<!--sn <id>-->`
 * (main's ids, `NodeDef.id`). The page's roots are found at the first call (elements by `querySelectorAll`, comments
 * by a walk over comments only); an id found twice is no root (main's rule: a forged duplicate binds nothing; dev
 * warning 1), nor one not found (dev warning 2: a minifier that strips comments).
 */
export function root(id: number): Node | undefined {
  const p = C.p;
  if (!p.r) {
    if (DRAW) drawn(p);
    // (elements by the selector, comments by a walk that visits comments only: both native, task 1.21; a repeated id
    // is forged, or the page is broken: neither node is bound, as main's)
    const r: Array<Node | undefined> = (p.r = []), w = document.createTreeWalker(p.n as Node, 128 /* comments */),
      put = (a: string, n: Node) => {
        // (warning 1: the dev module's)
        if (DEV && +a in r) p.dv?.w(1, a);
        r[+a] = +a in r ? void 0 : n;
      };
    for (const e of p.n.querySelectorAll('[data-sn]')) put(e.getAttribute('data-sn')!, e);
    for (let n: Node | null, a; (n = w.nextNode());) if ((a = /^sn (\d+)$/.exec((n as Comment).data))) put(a[1]!, n);
  }
  // (a root not found, warning 2: the dev module's; one found twice was warning 1)
  if (DEV && !(id in p.r)) p.dv?.w(2, id);
  return p.r[id];
}

/**
 * Takes the draw pass's queue (CONTRACT.md "Draw pass"; `sn$q`: `t, first, last` per instance, in the order drawn), at
 * the page's first `root()`: `p.dq`, by template, what `clone()` adopts; each instance's first node marked drawn
 * (`snd`: if.ts does not clear it), and `p.dz`, which removes the instances left.
 */
function drawn(p: Page): void {
  const g = globalThis as any, q = g.sn$q, b: any[][] = [];
  // (0 also without a queue: the runtime has started, so a draw that has not run yet never does, "Draw pass" 1)
  g.sn$q = 0;
  if (!q) return;
  for (let i = q.length; (i -= 3) >= 0;) (b[q[i]] ??= []).push(q[i + 2], (q[i + 1].snd = q[i + 1]));
  p.dq = b;
  p.dz = () => {
    for (const l of b) for (let i = 0; l && i < l.length; i += 2) for (let n = l[i + 1], y; n; n = y) { y = n != l[i] && n.nextSibling; n.remove(); }
    p.dq = p.dz = void 0;
    // (and the drawing's time, env.ts `now`)
    if (CLOCK) g.sn$t = void 0;
  };
}

/**
 * Removes the page's CSS-branch variants (`[data-sn-v]`, docs/proposals/next-backend.md §3.2): the build wrote them at
 * anchors the mount renders, for the frames before it. The mount's first call, so they go in the task that renders
 * the anchors (no frame shows both or neither); the wire pass finds none.
 */
export const unvary = (): void => { for (const e of C.p.n.querySelectorAll('[data-sn-v]:not([data-sn-h])')) e.remove(); };

/**
 * Keeps root anchor `id`'s held placeholders (`[data-sn-h="<id>"]`, invisible, §3.2: the space of a branch a stored
 * token's resource will most likely open) until `f` holds (the branch is open, or what it waits for has loaded), then
 * removes them, in the flush that renders the branch.
 */
export const hold = (id: number, f: Fn, d: number[]): void =>
  bind(d, ($) => { if (f($)) for (const e of C.p.n.querySelectorAll(`[data-sn-h="${id}"]`)) e.remove(); });

/**
 * Registers template `id`'s make function on the current page (§1.2's `pg.tpl(id, make)`; the rest module's too);
 * none: a template with nothing bound (`tpl(2)`).
 * `w`: foreign content (`TemplateDef.w`): `T[id]` is an `<svg>` / `<math>` element whose children a clone gives.
 */
export const tpl = (id: number, make: Make = () => {}, w?: 1): void => void ((C.p.M ??= [])[id] = w ? Object.assign(make, { w }) : make);

/**
 * The node at `path` from `first`, the first node of a template's content (main's `NodeDef.path`): the first step
 * counts siblings from `first`, each further step child indexes. An anchor's start and end comments count as a node
 * each and what is rendered between them as none (as the compiler counts them), so a branch or rows painted before
 * a later lookup do not move it.
 */
export function at(n: Node, path: number[]): Node {
  for (let i = 0, k; i < path.length; i++) for (k = path[i]!, i && (n = n.firstChild!); k--;) n = (isStart(n) ? endOf(n) : n.nextSibling)!;
  return n;
}

/**
 * Template `t` of the current page cloned, not inserted yet: the first node of its content (`first` of a make
 * function). Its content: the page's `<template id="sn-t-N">`'s (`C.p.T[t]` 1), or what `C.p.T[t]` makes (a rest
 * module's template, tree.ts), once per page. A template of one node is cloned alone (no fragment); foreign content
 * (registered by `tpl(t, make, 1)`: `T[t]` is its `<svg>` / `<math>`) gives that element's children.
 * The nodes of several are children of one parent (a fragment) until inserted: `put()` inserts them.
 */
export function clone(t: number): Node {
  const p = C.p, l = DRAW && p.dq?.[t];
  // (the draw pass's next instance of `t`, in place and filled: `snz` its last node, until `put`)
  if (l && l.length) {
    const f: any = l.pop();
    f.snd = 0;
    f.snz = l.pop();
    return f;
  }
  let c = (p.c ??= [])[t];
  if (!c) {
    // (the page's `<template id="sn-t-N">`, parsed with the page, or a rest module's template made from its data,
    // tree.ts: no HTML from a string, Trusted Types hold)
    const x = p.T[t] as any;
    c = x.call ? x() : (document.getElementById('sn-t-' + t) as HTMLTemplateElement).content;
    if ((p.M?.[t] as any)?.w) c = c.firstChild!;
    p.c[t] = c;
  }
  return c.childNodes.length == 1 ? c.firstChild!.cloneNode(true) : c.cloneNode(true).firstChild!;
}

/**
 * Inserts before `ref` the nodes of a clone whose first node is `f`, with what its make function added between them
 * (a fragment's in one insertion). A drawn instance `clone` adopted, or a kept element's row list.ts adopted (`snz` set),
 * is in place already.
 */
export function put(f: Node, ref: Node): void {
  const x = f.parentNode, r = ref.parentNode!, z = (DRAW || KEEP) && (f as any).snz;
  // a drawn instance adopted (`clone`), or a kept row (list.ts), stays where it is, unless it is under another parent
  if (z) {
    (f as any).snz = 0;
    if (x != r) for (let n: any = f, y; n; n = y) { y = n != z && n.nextSibling; r.insertBefore(n, ref); }
    return;
  }
  if (x && x.nodeType != 11) while (x.firstChild) r.insertBefore(x.firstChild, ref);
  else r.insertBefore(x ?? f, ref);
}

/**
 * Runs every effect `o` holds again, nested owners' too (a row's item changed, a choice's props): each writes what
 * differs. Once props.ts is in, its own (`C.ag`): not into a component whose props are the same values.
 */
export function again(o: Owner): void {
  // (an owner is an array, an effect has `f`, a cleanup neither)
  if (PROPS && C.ag) return C.ag(o);
  for (const x of [...o] as any[]) x.map ? again(x) : x.f && !x.x && under(x.p, x.s, x.o, x.f);
}

/**
 * The value writers (task 1.21): each writes value `v` (`n`: the attribute, class, style or property name) to `el`
 * and only what differs from what it shows. The binding writers below call them in a `bind`; list.ts's row code calls
 * them directly (`RowCode`), so a row writes exactly what a binding would.
 *
 * `text`: the element's text (one text node, written as `data` when it is the only child); a text run's own text
 * node; or a text run's start comment (`<!--sn--><!----><!--/sn-->`), or with `n` `+` an element a
 * `<template data-sn-text>` follows (main's `W.x`): the text node after it, made in place of the empty placeholder
 * comment.
 */
export function setText(el: Node, v: any, n?: string): void {
  v = '' + (v ?? '');
  const c = el.nodeType == 8 || (!!n && el.nodeType == 1), t = (c ? el.nextSibling : el.nodeType == 3 ? el : el.firstChild) as Text | null;
  if (t && t.nodeType == 3 && (c || t == el || !t.nextSibling)) { if (t.data != v) t.data = v; }
  else if (c) { if (v) t && t.nodeType == 8 && !t.data ? t.replaceWith(v) : el.parentNode!.insertBefore(new Text(v), t); }
  else if (el.textContent != v) el.textContent = v;
}

/** `attr`: `null` / `false` remove it, `true` is empty; URL attributes checked (`urlAllowed`); form state as main does. */
export function setAttr(el: Element, v: any, n: string): void {
  // form state: once the user changed the control, the attribute is only its default
  if (/^(checked|selected|indeterminate|value)$/.test(n) && n in el) (el as any)[n] = n == 'value' ? (v == null || typeof v == 'boolean' ? '' : v) : v != null && v !== false;
  if (v == null || v === false || !urlAllowed(el, n, (v = v === true ? '' : '' + v), document.baseURI, schemes)) {
    // (a refused URL: the dev module's warning 7)
    if (DEV && v != null && v !== false) C.p?.dv?.w(7, n, el.localName, v);
    el.removeAttribute(n);
  } else if (el.getAttribute(n) !== v) el.setAttribute(n, v);
}

/**
 * `class`: with a name `n`, the class toggles on a truthy value; with `n` empty, the value is `[name, on]` (main's
 * `data-sn-class` with a value for its class: the previous name goes when it changes).
 */
export function setClass(el: Element, v: any, n: string): void {
  const e = el as any, t = (c: string, on: any) => (on || el.hasAttribute('class')) && el.classList.toggle(c, !!on);
  // (an element without a class attribute has none to remove: no empty `class=""` where the test DOM would make one)
  if (n) return void t(n, v);
  // (the name shown is kept on the element: the wire pass finds the paint pass's)
  if (e.snc && e.snc != v?.[0]) t(e.snc, 0);
  if ((e.snc = v?.[0])) t(e.snc, v[1]);
}

/** One style property: `null` / `false` remove it, so does a value that could load a URL (`STYLE_BAD`). */
const style = (el: Element, n: string, v: any) => {
  const s = (el as HTMLElement).style;
  // (a refused value: the dev module's warning 8)
  if (DEV && v != null && v !== false && STYLE_BAD.test(v)) C.p?.dv?.w(8, n, v);
  v == null || v === false || STYLE_BAD.test(v) ? s.removeProperty(n) : s.setProperty(n, v);
};

/**
 * `style`: one property `n`, or a group (`n` an array, main's `sg` entry: the value holds the values in that order);
 * `STYLE_BAD` refused. A group writes the entries that changed since its last value (kept on the element); its first
 * write to an element without a `style` attribute only the set ones (main's `W.g`).
 */
export const setStyle = (el: Element, v: any, n: string | string[]): void => {
  if (typeof n == 'string') return style(el, n, v);
  const e = el as any, p = e.sny, f = !p && !el.hasAttribute('style');
  e.sny = v;
  n.forEach((x, i) => { const y = v?.[i]; if (f ? y != null && y !== false : !p || !Object.is(y, p[i])) style(el, x, y); });
};

/** `show`: `hidden` is the value's negation. */
export function setShow(el: Element, v: any): void {
  if ((el as HTMLElement).hidden != !v) (el as HTMLElement).hidden = !v;
}

/**
 * `prop`: the element's property `n`. The values written are kept on the element (`snp`): the same value again is not
 * set (main's binding compares with its last value; a setter-only property reads undefined, and an island's setter
 * may act: fire an event a listener writes on). A custom element not defined yet at its first write, or a clone not
 * upgraded yet, gets the latest values again once it is (deleting the own property a write made, so the class's
 * setter runs), as main does.
 */
export function setProp(el: Element, v: any, n: string): void {
  const e = el as any, x = el.localName, w = e.snp ||= (x.includes('-') && !(el instanceof (customElements.get(x) ?? Boolean)) && customElements.whenDefined(x).then(() => {
    for (const k in w) { delete e[k]; e[k] = w[k]; }
  }), {});
  if (n in w && w[n] === v) return;
  e[n] = w[n] = v;
}

/** A binding of writer `w`: `f`'s value written to `el` (name `n`), in a `bind` on dependencies `d`. */
const writer = <E extends Node, N>(w: (el: E, v: any, n: N) => void) => (el: E, n: N, f: Fn, d: number[]): void => bind(d, ($) => w(el, f($), n));

/** The binding writers: `txt(el, f, d, n?)`, `show(el, f, d)`, `attr` / `cls` / `sty` / `prop(el, n, f, d)`, each writing as its value writer above. */
export const txt = (el: Node, f: Fn, d: number[], n?: string): void => bind(d, ($) => setText(el, f($), n));
export const show = (el: Element, f: Fn, d: number[]): void => bind(d, ($) => setShow(el, f($)));
export const attr = writer(setAttr);
export const cls = writer(setClass);
export const sty = writer(setStyle);
export const prop = writer(setProp);
