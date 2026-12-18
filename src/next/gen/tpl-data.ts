// A template as data for rt/tree.ts (the templates only a page's rest module renders: not in its HTML, and no HTML
// parsed from a string in the browser, Trusted Types): the nodes the HTML parser makes of the template's HTML (parse5,
// as a `<template>`'s content: character references decoded, whitespace text kept, SVG's namespace and adjusted names),
// written as tree.ts reads them. test/next/gen/tpl-data.test.ts: tree.ts's nodes equal the parser's for every template
// of the apps and fixtures.
import * as parse5 from 'parse5';
import type { Data } from '../rt/tree.js';

const HTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg';
/**
 * the names tree.ts makes with `createElement` / `setAttribute` in every browser (an XML name: the parser takes more,
 * `<p @click>`, which those refuse); no digit first (tree.ts reads one as a namespace)
 */
const NAME = /^[A-Za-z_][\w.:-]*$/;

/**
 * Template HTML `html` as tree.ts's data, or null when tree.ts would not make the same nodes (MathML, an attribute in a
 * namespace such as `xlink:href`, a `<template>` inside, a name it cannot create): such a template stays in the page's
 * HTML.
 */
export function tplData(html: string): Data | null {
  let ok = true;
  const list = (n: any, ns: string): Data => (n.childNodes as any[]).map((c) => node(c, ns));
  const node = (n: any, ns: string): any => {
    if (n.nodeName == '#text') return n.value;
    if (n.nodeName == '#comment') return [0, n.data];
    const own = n.namespaceURI as string;
    if ((own != HTML && own != SVG) || n.content || !NAME.test(n.tagName)) ok = false;
    const x: any[] = [own == ns ? n.tagName : (own == SVG ? 1 : 0) + n.tagName];
    for (const a of n.attrs as Array<{ name: string; value: string; namespace?: string }>) {
      if (a.namespace || !NAME.test(a.name)) ok = false;
      x.push(a.name, a.value);
    }
    const c = list(n, own);
    if (c.length) x.push(c);
    return x;
  };
  const d = list(parse5.parseFragment(html), HTML);
  return ok ? d : null;
}
