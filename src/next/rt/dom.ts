// DOM writers, templates and roots (docs/proposals/next-backend.md §1.1, §1.2). `root()`, `tpl()` and `at()` are
// implemented (task 1.1: the generator codes against them); the writers are SIGNATURES ONLY, implemented by task 1.2
// with main's URL / style safety (src/shared/safe.ts). See CONTRACT.md.
//
// Every writer is called in the current context (core.ts `C`) and is one `bind(d, …)`: in the paint pass
// it writes once, in the wire pass it becomes an effect. Its value function `f` is evaluated with the current scope;
// a throw keeps the element's old value. A writer does not write a value equal to what the node already shows (a
// painted value is not written again by the wire pass; an unchanged `src` does not reload).
import { C, type Fn, type Make } from './core.js';

const todo = (what: string): never => { throw new Error(`sinter: next/dom ${what} is not implemented yet (task 1.2)`); };

/**
 * Root `id` of the current page: the element with `data-sn="<id>"`, or the anchor's start comment `<!--sn <id>-->`
 * (main's ids, `NodeDef.id`). The page's roots are found by one walk of its root, at the first call; a repeated id
 * keeps its first node.
 */
export function root(id: number): Node | undefined {
  const p = C.p;
  if (!p.r) {
    p.r = [];
    const w = ((p.n as Node).ownerDocument ?? (p.n as Document)).createTreeWalker(p.n as Node, 129 /* elements, comments */);
    for (let n: Node | null; (n = w.nextNode());) {
      const a = n.nodeType == 8 ? /^sn (\d+)$/.exec((n as Comment).data)?.[1] : (n as Element).getAttribute('data-sn');
      if (a) p.r[+a] ??= n;
    }
  }
  return p.r[id];
}

/** Registers template `id`'s make function on the current page (§1.2's `pg.tpl(id, make)`; the rest module's too). */
export const tpl = (id: number, make: Make): void => void ((C.p.M ??= [])[id] = make);

/**
 * The node at `path` from `first`, the first node of a template's content (main's `NodeDef.path`): the first step
 * counts siblings from `first`, each further step child indexes (an anchor counts as its start comment).
 */
export function at(first: Node, path: number[]): Node {
  let n = first;
  path.forEach((k, i) => { if (i) n = n.firstChild!; while (k--) n = n.nextSibling!; });
  return n;
}

/**
 * Template `t` of the current page (`C.p.T[t]`, parsed once per page) cloned: its content's nodes, not inserted yet.
 * `first` of a make function is `nodes[0]`. Foreign content (`TemplateDef.w`) and one-element templates (`o`) are
 * dom.ts's to handle (task 1.2); the caller does not know the difference.
 */
export function clone(t: number): Node[] { return todo(`clone(${t})`); }

/** `text`: the element's text (one text node, written as `data` when it is the only child), or a text run's own node. */
export function txt(el: Node, f: Fn, d: number[]): void { todo('txt'); }

/** `attr`: `null` / `false` remove it, `true` is empty; URL attributes checked (`urlAllowed`); form state as main does. */
export function attr(el: Element, n: string, f: Fn, d: number[]): void { todo('attr'); }

/**
 * `class`: with a name `n`, the class toggles on a truthy value; with `n` empty, the value is `[name, on]` (main's
 * `data-sn-class` with a value for its class: the previous name goes when it changes).
 */
export function cls(el: Element, n: string, f: Fn, d: number[]): void { todo('cls'); }

/** `style`: one property `n`, or a group (`n` an array, main's `sg` entry: `f` returns the values in that order); `STYLE_BAD` refused. */
export function sty(el: Element, n: string | string[], f: Fn, d: number[]): void { todo('sty'); }

/** `show`: `hidden` is the value's negation. */
export function show(el: Element, f: Fn, d: number[]): void { todo('show'); }

/** `prop`: the element's property `n` (a custom element not upgraded yet gets it when it is, as main does). */
export function prop(el: Element, n: string, f: Fn, d: number[]): void { todo('prop'); }
