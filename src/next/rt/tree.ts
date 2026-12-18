// Templates as data (Trusted Types, docs/security.md: no HTML from a string): the templates only a page's rest module
// can render are not in its HTML (they would hold up the first frame); the build writes each as nested arrays
// (gen/tpl-data.ts, from the HTML parser's tree of its HTML) and this builder makes the same nodes, once per page, the
// first time one is cloned (dom.ts `clone` keeps it, as it keeps a `<template id="sn-t-N">`'s content).
//
// A node list is an array of nodes; a node is a string (a text node), `[0, data]` (a comment) or an element:
// `[tag, name, value, …, children?]`, its attributes in order, its children last (a node list) when it has any. A tag
// written with a digit first changes the namespace, for it and its descendants: 1 SVG (`<svg>`), 0 HTML (an element in
// `<foreignObject>`). The nodes are made in a `<template>`'s content document, as the parser makes a template's: no
// custom element is upgraded before a clone is inserted. What the builder does not make (MathML, an attribute in a
// namespace, a `<template>` inside, a name `setAttribute` refuses) the build leaves in the page's HTML (tpl-data.ts).

/** a node list (see above) */
export type Data = Array<string | [0, string] | Array<string | Data>>;

/** Appends the nodes of `d` to `p`, SVG ones if `svg`. */
function add(p: Node, d: Data, svg: number): Node {
  const o = p.ownerDocument!;
  for (const x of d as any[]) {
    let e = x, t = x[0], n = svg, i = 1;
    if (t === 0) e = o.createComment(x[1]);
    else if (x.pop) {
      if (+t[0] >= 0) { n = +t[0]; t = t.slice(1); }
      e = n ? o.createElementNS('http://www.w3.org/2000/svg', t) : o.createElement(t);
      for (; i + 1 < x.length; i += 2) e.setAttribute(x[i], x[i + 1]);
      if (x[i]) add(e, x[i], n);
    }
    // (a string: a text node)
    (p as ParentNode).append(e);
  }
  return p;
}

/**
 * Templates `o` (data by template id) into the page's `T` (core.ts `Page.T`): each a function that makes its content
 * (a fragment), which dom.ts `clone` calls once.
 */
export function tree(T: unknown[], o: Record<number, Data>): void {
  for (const k in o) T[k] = () => add(document.createElement('template').content, o[k]!, 0);
}
