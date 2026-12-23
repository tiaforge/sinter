// `md.highlight(doc, highlighter)`: a tree of md.parse with its code blocks split into coloured pieces by the highlighter the
// app passes in, which md-code renders as spans with a class. The library has no highlighter of its own, and a page
// that does not call this ships none. An app calls it in a helper of its own, where it can name its highlighter:
//
//   export const article = (source: string) => md.highlight(md.parse(source), highlighter);
import type { Block, CodeToken, Highlighted, Highlighter, Root } from './sinter.types.js';

/** the trees made so far, by highlighter and by the tree they are of (md.parse's, frozen): one per pair, as md.parse keeps its own */
const KEPT = new WeakMap<Highlighter, WeakMap<Root, Root>>();

/** `doc` with `highlighted` on every code block that `highlighter` has pieces for; the same tree when there is none */
export function highlight(doc: Root, highlighter: Highlighter): Root;
export function highlight(doc: Root | null | undefined, highlighter: Highlighter): Root | null | undefined;
export function highlight(doc: Root | null | undefined, highlighter: Highlighter): Root | null | undefined {
  if (!doc) return doc;
  let trees = KEPT.get(highlighter);
  if (!trees) KEPT.set(highlighter, trees = new WeakMap());
  let tree = trees.get(doc);
  if (!tree) {
    const children = blocks(doc.children, highlighter);
    tree = children === doc.children ? doc : Object.freeze({ ...doc, children });
    // a tree that is not frozen may still change (an app's own copy): made again at each call
    if (Object.isFrozen(doc)) trees.set(doc, tree);
  }
  return tree;
}

/** the blocks with their code highlighted; the same list when there is none in it */
function blocks(list: Block[], h: Highlighter): Block[] {
  let out: Block[] | null = null;
  list.forEach((b, i) => { const n = block(b, h); if (n !== b) (out ??= list.slice())[i] = n; });
  return out ? Object.freeze(out) as Block[] : list;
}
function block(b: Block, h: Highlighter): Block {
  switch (b.type) {
    case 'code': {
      const highlighted = b.lang ? pieces(h(b.value, b.lang)) : null;
      return highlighted ? Object.freeze({ ...b, highlighted }) : b;
    }
    case 'blockquote': case 'details': {
      const children = blocks(b.children, h);
      return children === b.children ? b : Object.freeze({ ...b, children });
    }
    case 'list': {
      let items = b.children;
      b.children.forEach((item, i) => {
        const children = blocks(item.children, h);
        if (children === item.children) return;
        if (items === b.children) items = b.children.slice();
        items[i] = Object.freeze({ ...item, children });
      });
      return items === b.children ? b : Object.freeze({ ...b, children: Object.freeze(items) as typeof items });
    }
    default: return b;
  }
}

/**
 * A highlighter's pieces as md-code renders them, or null when none is coloured. Each coloured piece takes the plain text
 * after it along: one row per element, half as many as a row per piece, and no choice in it.
 */
function pieces(tokens: readonly CodeToken[] | null | undefined): Highlighted | null {
  let lead = '';
  const spans: [string, string, string][] = [];
  for (const [kind, text] of tokens ?? []) {
    if (!text) continue;
    if (kind) spans.push([kind, text, '']);
    else if (spans.length) spans[spans.length - 1]![2] += text;
    else lead += text;
  }
  return spans.length ? Object.freeze({ lead, spans: Object.freeze(spans.map((s) => Object.freeze(s))) }) : null;
}
