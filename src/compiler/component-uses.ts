// What the expansion and the walk ask of a component and its uses: the elements its root renders as and whether it may
// render none (`landingOf`, `mayBeEmpty`), how deep a use is (`useDepth`, `callerEmit`), the props it gives as
// constants, its props declaration, its class's name, whether two placements exclude each other, whether its script may
// fill its root. A leaf: the passes import it, and it imports none of them (the types it reads are compile.ts's).
import type { DefaultTreeAdapterMap } from 'parse5';
import type * as acorn from 'acorn';
import { parseExpression } from './parse.js';
import { isElement, attr, type P5Element, type P5Node } from './dom.js';
import type { Member } from './components.js';
import { CONST_PROP, FALSY_PROP } from './markup-names.js';
import type { RootShape, Use } from './compile.js';

/** how many components a use is inside: the level of its tag's handlers' `emit()` (`emitAt`) and of its root's `change` mark */
export const useDepth = (u: { chain: string[] }) => u.chain.filter((c) => c !== '#').length;
/**
 * a `change` emitted by markup at this use's depth or outside it (`emitAt`): the caller's, not this component's. A
 * handler on its tag, or the caller's slot content placed inside it (passed on through other slots, too)
 */
export const callerEmit = (depth: number) => `e.snAt <= ${depth}`;

/** The elements a root renders as: each branch's, down to the elements (a component tag is not one). */
export function landingOf(s: RootShape): P5Element[] {
  return s.kind === 'el' ? [s.el] : s.kind === 'chain' ? s.branches.flatMap(landingOf) : [];
}

/** Whether a root may render nothing: a chain without an else, at any depth, or a choice. A component tag's is its root's, known when it expands. */
export function mayBeEmpty(s: RootShape): boolean {
  return s.kind === 'chain' ? s.empty || s.branches.some(mayBeEmpty) : s.empty;
}

/** An element or text that is not whitespace. */
export function realNode(c: P5Node): boolean {
  return isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
}

/**
 * The components whose markup starts at a node: `outer` first, then its own, each once (an outer one may
 * reach it twice: through the tags that pass their attributes on, and from the node it took the place of).
 */
export function outerFirst(outer: Use[], own: Use[] | undefined): Use[] {
  return [...outer, ...(own ?? []).filter((u) => !outer.includes(u))];
}

/** The props a use gives as constants (`{ label: true }`), and the optional ones it leaves out (undefined), each as truthy or not. */
export function constantProps(src: string | undefined, props: Member[] | null): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const given = new Set<string>();
  if (src !== undefined && src.trim()) {
    let ast: acorn.Expression | null = null;
    try { ast = parseExpression(src) as acorn.Expression; } catch { ast = null; }
    if (!ast || ast.type !== 'ObjectExpression') return out;
    for (const p of ast.properties) {
      if (p.type !== 'Property' || p.computed) return new Map();
      const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null;
      if (key === null) continue;
      given.add(key);
      const code = src.slice(p.value.start, p.value.end).trim();
      if (CONST_PROP.test(code)) out.set(key, !FALSY_PROP.includes(code));
    }
  }
  for (const m of props ?? []) if (m.optional && !given.has(m.name)) out.set(m.name, false);
  return out;
}

/** `task-ring` → `TaskRing`: the class a component's script exports */
export const pascalName = (name: string) => name.split('-').map((p) => p[0]!.toUpperCase() + p.slice(1)).join('');

/** Whether two placements cannot render together: some if/else chain has them in different branches (paths of `chain:branch`). */
export function exclusive(a: string[], b: string[]): boolean {
  const branch = new Map(a.map((x) => x.split(':') as [string, string]));
  return b.some((x) => { const [c, k] = x.split(':') as [string, string]; return branch.has(c) && branch.get(c) !== k; });
}

/** a component template's props type: `data-sn-props` as written, or the name the compiler gave it (`declaration()`) */
export const propsDecl = (t: P5Element) => attr(t, 'data-sn-props') ?? attr(t, 'data-sn-component');

/** From this many candidates, a `<sn-component use>` choice is a lookup table rather than a chain (`finishChoices`). */
export const CHOICE_TABLE = 8;

/**
 * whether a component's script may write its root's content (SN543): a DOM-writing property or method, an
 * element made, a template cloned, or its root (`this.root`, `root`) handed to a function or a constructor, which
 * may fill it. A script that only listens, measures or sets attributes and state writes none.
 */
export function scriptMayFill(text: string): boolean {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (/\b(?:innerHTML|outerHTML|innerText|textContent|nodeValue)\s*(?:\+?=|\?\?=)(?!=)|\.(?:append|appendChild|prepend|replaceChildren|replaceWith|insertBefore|insertAdjacentHTML|insertAdjacentElement|insertAdjacentText|setHTMLUnsafe|setHTML|attachShadow|before|after)\s*\(|\b(?:createElement|createElementNS|createTextNode|createDocumentFragment|importNode|cloneNode|createContextualFragment|parseFromString)\s*\(/.test(code)) return true;
  // the root as an argument: `f(this.root)`, `new Chart(root, …)`, `mount(…, this.root)`
  return /[(,]\s*(?:this\.)?root\b(?!\s*\.)/.test(code);
}
