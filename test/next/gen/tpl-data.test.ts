// gen/tpl-data.ts + rt/tree.ts: a template the rest module carries as data (Trusted Types: no HTML from a string) is
// made into the nodes the HTML parser makes of its HTML (`<template>` content: namespaces and adjusted names, whitespace
// text, character references decoded, a `<template>`'s content). Every template of RealWorld, weather and the
// generator's fixtures, and the edge cases below: tree.ts's nodes (happy-dom) against parse5's tree (the HTML parsing
// spec's), and in Chromium against `innerHTML` of a `<template>`, the browser's own parser.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as parse5 from 'parse5';
import { describe, expect, test } from 'vitest';
import { compileParts } from '../../../src/compiler/index.js';
import { tplData } from '../../../src/next/gen/tpl-data.js';
import { tree } from '../../../src/next/rt/tree.js';
import { chromium, engines } from '../../browser.js';
import { compileFixture, FIXTURES } from './fixtures.js';

const repo = resolve(__dirname, '../../..');

/** a page's head templates' HTML (the compiler's `<template id="sn-t-N">`), by name */
function headTemplates(html: string, name: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const visit = (n: any) => {
    const id = n.nodeName == 'template' ? /^sn-t-(\d+)$/.exec(n.attrs.find((a: any) => a.name == 'id')?.value ?? '')?.[1] : null;
    if (id) { const l = n.sourceCodeLocation; out.push([`${name} #${id}`, html.slice(l.startTag.endOffset, l.endTag.startOffset)]); return; }
    for (const c of n.childNodes ?? []) visit(c);
    if (n.content) visit(n.content);
  };
  visit(parse5.parse(html, { sourceCodeLocationInfo: true }));
  return out;
}

/** every template of an example app's pages, compiled with the next back end (the app's helpers left out: names only) */
function appTemplates(app: string): Array<[string, string]> {
  const root = join(repo, 'examples', app);
  let comps: string[] = [];
  try { comps = readdirSync(join(root, 'src/components')).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5)); } catch { /* none */ }
  return readdirSync(root).filter((f) => f.endsWith('.html')).flatMap((f) => {
    const file = join(root, f);
    const parts = compileParts(readFileSync(file, 'utf8'), {
      file, root, dev: false, backend: 'next', moduleSrc: '/x.js', helpers: { module: null, names: [], namespaces: {} }, componentNames: comps,
      readFile: (p: string) => readFileSync(p, 'utf8'),
    } as Parameters<typeof compileParts>[1]);
    return headTemplates(parts.html, `${app}/${f}`);
  });
}

const fixtureTemplates = (): Array<[string, string]> => Object.keys(FIXTURES).flatMap((name) => {
  let parts;
  try { parts = compileFixture(name); } catch { return []; }
  return headTemplates(parts.html, `fixture ${name}`);
});

/** what the parser makes that tree.ts must make too */
const EDGES: Array<[string, string]> = [
  ['entities', '<p title="a &amp; b &lt;c&gt; &quot;q&quot; &nbsp;x">&amp; &copy; &#x41;&#66; &notit;</p>'],
  ['whitespace', '\n  <ul>\n    <li> a </li>\n\n  </ul>\t'],
  ['comments', '<!--sn--><!--/sn--><!----><!--sn 3--><b>x</b><!-- c="d" -->'],
  ['svg', '<svg viewBox="0 0 10 10" preserveAspectRatio="none"><defs><linearGradient id="g" gradientUnits="x"></linearGradient></defs><use href="#a"></use><foreignObject><div class="h"><svg><circle r="1"/></svg></div></foreignObject><path d="M0 0"/><desc><b>d</b></desc></svg><p>after</p>'],
  ['svg root (foreign content template)', '<svg><circle cx="1"></circle><text lang="en">t</text></svg>'],
  ['table parts', '<tr><td colspan="2">a</td></tr><tr><th>b</th></tr>'],
  ['raw text', '<textarea>&lt;b&gt;\n x</textarea><title>a &amp; b</title><style>p > b { }</style><pre>\n\nx</pre>'],
  ['void and boolean', '<input disabled value="" type=checkbox><br><img alt="a"/><select><option selected>o</option></select>'],
  ['duplicate attribute', '<p class="a" class="b" id="x">t</p>'],
  ['custom element', '<md-view data-x="1"><x-y></x-y></md-view>'],
  ['text only', 'plain text'],
];

/** A node's tree as a comparable value: tree.ts's (DOM) or parse5's. */
function dom(n: Node): unknown[] {
  return [...n.childNodes].map((c) => {
    if (c.nodeType == 3) return (c as Text).data;
    if (c.nodeType == 8) return ['#comment', (c as Comment).data];
    const e = c as Element;
    return [e.namespaceURI, e.localName, [...e.attributes].map((a) => [a.namespaceURI, a.prefix, a.localName, a.value]),
      dom(e.namespaceURI == 'http://www.w3.org/1999/xhtml' && e.localName == 'template' ? (e as HTMLTemplateElement).content : e)];
  });
}
function p5(n: any): unknown[] {
  return (n.childNodes as any[]).map((c) => {
    if (c.nodeName == '#text') return c.value;
    if (c.nodeName == '#comment') return ['#comment', c.data];
    return [c.namespaceURI, c.tagName, c.attrs.map((a: any) => [a.namespace ?? null, a.prefix || null, a.name, a.value]),
      p5(c.namespaceURI == 'http://www.w3.org/1999/xhtml' && c.tagName == 'template' ? c.content : c)];
  });
}

/** What tree.ts makes of template HTML `html` (through its data). */
function made(html: string): DocumentFragment {
  const T: Array<() => Node> = [];
  tree(T, { 0: tplData(html)! });
  return T[0]!() as DocumentFragment;
}

const all = (): Array<[string, string]> => [...EDGES.map(([n, h]): [string, string] => [`edge: ${n}`, h]), ...fixtureTemplates(), ...appTemplates('realworld'), ...appTemplates('weather')];

describe('every template as data makes the nodes the parser makes', () => {
  const cases = all();
  test('the apps and fixtures have templates', () => {
    expect(cases.filter(([n]) => n.startsWith('realworld/')).length).toBeGreaterThan(50);
    expect(cases.filter(([n]) => n.startsWith('weather/')).length).toBeGreaterThan(0);
    expect(cases.filter(([n]) => n.startsWith('fixture ')).length).toBeGreaterThan(20);
  });
  test('against parse5 (happy-dom builds)', () => {
    for (const [name, html] of cases) {
      // (a template tree.ts does not make stays in the HTML: none of these)
      expect(tplData(html), name).not.toBeNull();
      expect(dom(made(html)), name).toEqual(p5(parse5.parseFragment(html)));
    }
  });
  // (each engine installed: CI has Chromium, Firefox and WebKit, test/browser.ts)
  test.skipIf(!chromium)('against each browser\'s own parser', async () => {
    // (tree.ts as the browser runs it: its source without types)
    const { transformWithOxc } = await import('vite');
    const src = (await transformWithOxc(readFileSync(join(repo, 'src/next/rt/tree.ts'), 'utf8'), 'tree.ts')).code;
    for (const { name, type, executablePath } of await engines()) {
      const browser = await type.launch(executablePath ? { executablePath } : {});
      try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><html><head></head><body></body></html>');
        await page.addScriptTag({ type: 'module', content: src.replace(/export /g, '') + '\nwindow.tree = tree;' });
        await page.waitForFunction(() => (window as any).tree);
        const data = JSON.stringify(cases.map(([n, h]) => [n, h, tplData(h)]));
        const bad = await page.evaluate((cs) => {
          const ser = (n: Node): unknown[] => [...n.childNodes].map((c) => {
            if (c.nodeType == 3) return (c as Text).data;
            if (c.nodeType == 8) return ['#comment', (c as Comment).data];
            const e = c as Element;
            return [e.namespaceURI, e.localName, [...e.attributes].map((a) => [a.namespaceURI, a.prefix, a.localName, a.value]), ser(e.localName == 'template' && e.namespaceURI == 'http://www.w3.org/1999/xhtml' ? (e as HTMLTemplateElement).content : e)];
          });
          const out: string[] = [];
          for (const [n, h, d] of JSON.parse(cs) as Array<[string, string, unknown]>) {
            const t = document.createElement('template');
            t.innerHTML = h;
            const T: Array<() => Node> = [];
            (window as any).tree(T, { 0: d });
            if (JSON.stringify(ser(T[0]!())) != JSON.stringify(ser(t.content))) out.push(n);
          }
          // (made in a template's content document, as a parsed template's: no custom element upgraded before an insertion)
          const T: Array<() => Node> = [];
          customElements.define('x-up', class extends HTMLElement { constructor() { super(); out.push('upgraded'); } });
          (window as any).tree(T, { 0: [['x-up']] });
          const f = T[0]!();
          if (f.ownerDocument == document || f.firstChild!.ownerDocument != f.ownerDocument) out.push('not inert');
          document.body.append(f.cloneNode(true));
          if (out.at(-1) != 'upgraded') out.push('not upgraded once inserted'); else out.pop();
          return out;
        }, data);
        expect(bad, name).toEqual([]);
      } finally { await browser.close(); }
    }
  }, 120_000);
});

describe('tplData', () => {
  test('what tree.ts does not make: null (the template stays in the HTML)', () => {
    for (const h of ['<p @click="x">a</p>', '<p 1a="x">a</p>', '<p :x="1">a</p>', '<math><mi>x</mi></math>', '<svg><use xlink:href="#a"/></svg>', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<b><template><i></i></template></b>'])
      expect(tplData(h), h).toBeNull();
  });
  test('the form tree.ts reads', () => {
    expect(tplData('<li class="a" hidden=""><b>x</b><!--sn--></li> t')).toEqual([['li', 'class', 'a', 'hidden', '', [['b', ['x']], [0, 'sn']]], ' t']);
    expect(tplData('<svg viewBox="0 0 1 1"><use href="#i"/><foreignObject><p>h</p></foreignObject></svg>')).toEqual([
      ['1svg', 'viewBox', '0 0 1 1', [['use', 'href', '#i'], ['foreignObject', [['0p', ['h']]]]]],
    ]);
  });
});
