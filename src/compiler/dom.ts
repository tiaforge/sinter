// The compiler's helpers over parse5 trees: element tests, attributes, finding and copying nodes.
import type { DefaultTreeAdapterMap } from 'parse5';

export type P5Node = DefaultTreeAdapterMap['node'];
export type P5Element = DefaultTreeAdapterMap['element'];
export type P5Parent = DefaultTreeAdapterMap['parentNode'];
export type P5Template = DefaultTreeAdapterMap['template'];

/** Whether the document has a `<base href>` (links then resolve against it). */
export function hasBase(n: P5Parent): boolean {
  return n.childNodes.some((c) => isElement(c) && ((c.tagName === 'base' && attr(c, 'href') != null) || hasBase(c.tagName === 'template' ? (c as any).content : c)));
}

export function findHead(doc: P5Parent): P5Element | null {
  for (const c of doc.childNodes) {
    if (!isElement(c)) continue;
    if (c.tagName === 'head') return c;
    const h = findHead(c);
    if (h) return h;
  }
  return null;
}

export function findBody(doc: P5Parent): P5Element | null {
  for (const c of doc.childNodes) {
    if (!isElement(c)) continue;
    if (c.tagName === 'body') return c;
    const b = findBody(c);
    if (b) return b;
  }
  return null;
}

export function isElement(n: P5Node): n is P5Element {
  return 'tagName' in n;
}

export function attr(el: P5Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

export function setAttr(el: P5Element, name: string, value: string) {
  const a = el.attrs.find((x) => x.name === name);
  if (a) a.value = value; else el.attrs.push({ name, value });
}

export const KEPT_ATTRS = new Set(['data-sn-navigate', 'data-sn-permanent', 'data-sn-swap', 'data-sn-options', 'data-sn-held']);

export function stripSn(el: P5Element) {
  // what stays, for the runtime: `data-sn-navigate` marks an element with a `navigate` handler (navigate.ts),
  // `data-sn-permanent` a kept element, `data-sn-swap` a link the swap leaves to the browser and `data-sn-options`
  // the owner of a list of options (options.ts); `data-sn-held` what the browser does not do before the mount (taps.ts)
  el.attrs = el.attrs.filter((a) => !a.name.startsWith('data-sn-') || KEPT_ATTRS.has(a.name));
}

/** Whether a form's markup reads `$error` (outside `data-sn-catch`, where `$error` is the action's own). */
export function readsFormError(el: P5Element, hostOf: (e: P5Element) => P5Element | undefined): boolean {
  const own = (e: P5Element) => e.attrs.some((a) => a.name.startsWith('data-sn-') && a.name !== 'data-sn-catch' && /\$error\b/.test(a.value));
  // a component's tag, which its root replaced: `data-sn-with="{ error: $error }"`
  const reads = (e: P5Element): boolean => own(e) || (!!hostOf(e) && own(hostOf(e)!))
    || (e.tagName === 'template' ? (e as P5Template).content.childNodes : e.childNodes).some((c) => isElement(c) && reads(c));
  return reads(el);
}

export function hasSnDeep(parent: P5Parent): boolean {
  for (const c of parent.childNodes) {
    if (!isElement(c)) continue;
    if (c.attrs.some((a) => a.name.startsWith('data-sn-'))) return true;
    if (hasSnDeep(c)) return true;
    if (c.tagName === 'template' && hasSnDeep((c as P5Template).content)) return true;
  }
  return false;
}

export function detach(el: P5Element) {
  const p = el.parentNode;
  if (!p) return;
  const i = p.childNodes.indexOf(el as never);
  if (i >= 0) p.childNodes.splice(i, 1);
  el.parentNode = null;
}

/** A copy of parsed markup as the parser made it (source locations shared), with nothing the compiler attached. */
export function freshCopy(n: P5Node | DefaultTreeAdapterMap['documentFragment'], parent: P5Parent | null): P5Node {
  const copy = { ...n, parentNode: parent } as P5Node;
  if ('attrs' in n) (copy as P5Element).attrs = n.attrs.map((a) => ({ ...a }));
  if ('childNodes' in n) (copy as P5Element).childNodes = n.childNodes.map((c) => freshCopy(c, copy as P5Parent)) as never[];
  if ('content' in n && n.content) (copy as P5Template).content = freshCopy(n.content as never, null) as never;
  return copy;
}
