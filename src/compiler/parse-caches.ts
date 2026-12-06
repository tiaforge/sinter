// What the compiler parses or reads once per process and shares between compiles, each by its text: component files'
// markup (`parsedText`) and every node of it (`SHARED`, which a copy of a compile's state shares), pages' and layouts'
// documents (`parsedDocument`), whether a component's markup is quiet (`quietMarkup`), and a component script's
// `freshState` (`SCRIPT_STATE`). A leaf: the passes import it, and it imports none of them.
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { parseDocument } from './head.js';
import { isElement, type P5Element, type P5Node, type P5Parent, type P5Template } from './dom.js';
import { USER_EVENTS } from './markup-names.js';

/** `freshState` of a component script, by its file and text */
export const SCRIPT_STATE = new Map<string, string | null>();

/**
 * Component files' markup, parsed once per process and shared by every compile: by text (an edited file is another
 * key), and only read (each use takes a `freshCopy`). Cleared when it holds many texts: the editor and the dev
 * server see one per edit.
 */
const PARSED = new Map<string, DefaultTreeAdapterMap['documentFragment']>();
export function parsedText(text: string): DefaultTreeAdapterMap['documentFragment'] {
  let f = PARSED.get(text);
  if (!f) {
    if (PARSED.size >= 2000) PARSED.clear();
    PARSED.set(text, (f = parse5.parseFragment(text, { sourceCodeLocationInfo: true })));
    shareTree(f);
  }
  return f;
}

/**
 * What a compile reads and never changes, which a copy of its state shares (`copyState`): component files' parsed
 * markup (`parsedText`; each use takes a `freshCopy`), every node of it and its attributes and positions.
 */
export const SHARED = new WeakSet<object>();
function shareTree(n: object) {
  SHARED.add(n);
  const x = n as { attrs?: object[]; childNodes?: object[]; content?: object; sourceCodeLocation?: object | null };
  if (x.sourceCodeLocation) SHARED.add(x.sourceCodeLocation);
  for (const a of x.attrs ?? []) SHARED.add(a);
  if (x.attrs) SHARED.add(x.attrs);
  if (x.childNodes) { SHARED.add(x.childNodes); for (const c of x.childNodes) shareTree(c); }
  if (x.content) shareTree(x.content);
}

/**
 * Pages' and layouts' documents (`parseDocument`), parsed once per process by text, as `parsedText` keeps
 * components': each compile takes a copy (`copyParsed`), which it may change. A template's entries, and the passes
 * and the description of one page, parse the same text.
 */
const PARSED_DOCS = new Map<string, DefaultTreeAdapterMap['document']>();
export function parsedDocument(html: string): DefaultTreeAdapterMap['document'] {
  let d = PARSED_DOCS.get(html);
  if (!d) {
    if (PARSED_DOCS.size >= 500) PARSED_DOCS.clear();
    PARSED_DOCS.set(html, (d = parseDocument(html)));
  }
  return copyParsed(d, null) as unknown as DefaultTreeAdapterMap['document'];
}

/**
 * A parsed tree as the parser gives it, again: every node and attribute a new object (the positions shared, which
 * nothing changes), each property where the parser put one (a fragment or a document has no `parentNode`).
 */
function copyParsed(n: P5Node | P5Parent, parent: P5Parent | null): P5Node {
  const copy = { ...n } as P5Node;
  if ('parentNode' in n) (copy as { parentNode: P5Parent | null }).parentNode = parent;
  if ('attrs' in n) (copy as P5Element).attrs = n.attrs.map((a) => ({ ...a }));
  if ('childNodes' in n) (copy as P5Element).childNodes = n.childNodes.map((c) => copyParsed(c, copy as P5Parent)) as never[];
  if ('content' in n && n.content) (copy as P5Template).content = copyParsed(n.content as never, null) as never;
  return copy;
}

/**
 * Whether an attribute can add to a page's description (`describesNothing`): a handler (`data-sn-on-<event>`, a key
 * filter's `keydown-…` counting as `keydown`) or an action's `data-sn-trigger` of an event no visitor causes, which
 * `loadEffects` reports (an event in `USER_EVENTS` it does not); `data-sn-import`, `data-sn-ref`, `data-sn-permanent`
 * and `data-sn-signed-in`, and the attributes of their families.
 */
export function describedAttr(name: string, value: string): boolean {
  if (/^data-sn-(import|ref|permanent|signed-in)(-|$)/.test(name)) return true;
  if (name.startsWith('data-sn-on-')) {
    const event = name.slice('data-sn-on-'.length), kf = /^(key(?:down|up))-/.exec(event);
    return !USER_EVENTS.has(kf ? kf[1]! : event);
  }
  if (name === 'data-sn-trigger') return !USER_EVENTS.has(value.trim());
  return false;
}

/** An element that by itself adds nothing to a description: no `<script>`, no `sn-` element but `<sn-component>`, no attribute `describedAttr` counts. */
export function quietElement(el: P5Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag.startsWith('sn-') && tag !== 'sn-component') return false;
  return !el.attrs.some((a) => describedAttr(a.name, a.value));
}

/**
 * A component's markup, every element of it quiet (`quietElement`, in templates' content too): the custom elements it
 * uses (each must be a component), or null when one is not quiet or it does not parse. By its text, for the process
 * (as `parsedText`): a build's descriptions ask it once per component, not once per page.
 */
export function quietMarkup(text: string): Set<string> | null {
  const known = QUIET_MARKUP.get(text);
  if (known !== undefined) return known;
  let frag: P5Parent | null;
  try { frag = parsedText(text); } catch { frag = null; }
  const tags = new Set<string>();
  const walk = (n: P5Parent): boolean => n.childNodes.every((c) => {
    if (!isElement(c)) return true;
    if (!quietElement(c)) return false;
    const tag = c.tagName.toLowerCase();
    if (tag.includes('-') && tag !== 'sn-component') tags.add(tag);
    const t = (c as P5Element & { content?: P5Parent }).content;
    return walk(c) && (!t || walk(t));
  });
  const r = frag && walk(frag) ? tags : null;
  if (QUIET_MARKUP.size >= 2000) QUIET_MARKUP.clear();
  QUIET_MARKUP.set(text, r);
  return r;
}
const QUIET_MARKUP = new Map<string, Set<string> | null>();
