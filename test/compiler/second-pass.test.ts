// The second pass (compileTwice): a page whose first pass decided branches, rendered rows or found build-time values is
// compiled again with those decisions in place. What the page then is: its markup, its code, its diagnostics.
// (Kept from the tests of a route since removed, docs/proposals/redesign-notes/stage5-b1.md: what the pages compile to.)
import { afterEach, describe, expect, test } from 'vitest';
import { compileParts, withoutEmptySlots } from '../../src/compiler/passes.js';
import { RENDER_STATS } from '../../src/compiler/evaluation.js';
import { type CompiledParts, type CompileOptions } from '../../src/compiler/types.js';

const C: Record<string, string> = {
  'x-card': '<template data-sn-props="{ t: string }"><article class="card"><h3 data-sn-text="t"></h3><slot></slot></article></template><style>.card { margin: 0 }</style>',
  'x-em': '<template data-sn-props="{ v: string }"><em class="e" data-sn-text="v"></em></template><style>.e { color: red }</style>',
  'x-strong': '<template data-sn-props="{ v: string }"><strong data-sn-text="v"></strong></template>',
  'x-img': '<template data-sn-props="{ v: string }"><img alt="i" data-sn-attr="{ src: v }"></template>',
  'x-id':'<template data-sn-props="{ v: string }"><p id="one" data-sn-text="v"></p></template>',
  'x-btn': '<template data-sn-props="{ v: string }"><div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="v + n"></button></div></template>',
  'x-tree': '<template data-sn-props="{ n: any }"><li><span data-sn-text="n.name"></span><template data-sn-if="n.kids"><ul><template data-sn-for="k in n.kids"><x-tree data-sn-with="{ n: k }"></x-tree></template></ul></template></li></template>',
};

function options(extra: Partial<CompileOptions> = {}): CompileOptions {
  const files: Record<string, string> = {};
  for (const [k, s] of Object.entries(C)) files[`/p/src/components/${k}.html`] = s;
  files['/p/content/post.json'] = JSON.stringify({ title: 'Hello', tags: ['a', 'b'], draft: false });
  for (const [k, v] of Object.entries({ a: { title: 'Alpha', tags: ['x', 'y'], draft: true }, b: { title: 'Beta', tags: [], draft: false }, c: { title: 'Gamma', tags: ['z'], draft: false } })) files[`/p/content/posts/${k}.json`] = JSON.stringify({ slug: k, ...v });
  return {
    file: '/p/index.html', root: '/p', dev: false, prerender: true, componentNames: Object.keys(C),
    helpers: { module: null, names: [], namespaces: {} }, readFile: (f) => { if (f in files) return files[f]!; throw new Error(f); },
    listFiles: (d) => Object.keys(files).filter((f) => f.startsWith(d.replace(/\/$/, '') + '/')),
    ...extra,
  };
}
const page = (body: string) => `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`;

describe('a page with decisions at its level', () => {
  test('a branch over state nothing writes, kept, with bindings that are constants and live ones', () => {
    const r = compileParts(page('<main data-sn-state="{ open: true, q: \'\' }"><input data-sn-model="q"><template data-sn-if="open"><p data-sn-text="\'x\' + q"></p><b data-sn-text="open"></b></template><p data-sn-text="q"></p></main>'), options());
    expect(r.html).toContain('<b>true</b>');
  });

  test('a branch dropped, its else kept; and a branch kept, its else dropped', () => {
    const r = compileParts(page('<div data-sn-state="{ a: false, b: 1 }"><template data-sn-if="a"><i data-sn-text="b"></i></template><template data-sn-else><s data-sn-text="b + 1"></s></template><template data-sn-if="b"><em>yes</em></template><template data-sn-else><em>no</em></template></div>'), options());
    expect(r.html).toContain('<s>2</s>');
    expect(r.html).not.toContain('no');
  });

  test('many sections, each with live parts and a branch decided (bench/page-compile): ids in document order', () => {
    const sec = (i: number) => `<section data-sn-state="{ q${i}: '', n${i}: ${i} }"><input data-sn-model="q${i}"><x-card data-sn-with="{ t: 'Card ${i}' }"><em data-sn-text="q${i}.length"></em></x-card><template data-sn-if="n${i} % 2 === 0"><p>even <span data-sn-text="q${i}"></span></p></template><p data-sn-text="q${i}"></p></section>`;
    const r = compileParts(page(Array.from({ length: 6 }, (_, i) => sec(i)).join('\n')), options());
    // (the gaps are bindings the build wrote and dropped)
    const ids = [...r.html.matchAll(/data-sn="(\d+)"/g)].map((m) => +m[1]!);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  test('`$build`, a link and a component in the branch, a branch decided inside it', () => {
    const r = compileParts(page('<template data-sn-if="$build"><nav><a href="/a">a</a><x-card data-sn-with="{ t: \'c\' }"><template data-sn-if="1 + 1 === 2"><u>in</u></template></x-card></nav></template>'), options());
    // (decided: the branch's content is the page's, the component expanded in it, no template left)
    expect(r.html).toContain('<nav><a href="/a">a</a><article class="card" data-sn-c="x-card"><h3>c</h3><u data-sn-s="">in</u></article></nav>');
    expect(r.html).not.toContain('<template');
  });

  test('rendered rows with images: the page\'s first image is the eager one, before the rows or in them', () => {
    const host = { info: () => ({ width: 800, height: 600, format: 'jpeg' }), url: (v: { width: number }) => `/i-${v.width}.jpg`, stylesheet: '/@img/i.css' };
    const body = '<sn-resource name="posts" src="file:/content/posts/*.json"></sn-resource><img src="/hero.jpg" alt="h"><ul><template data-sn-for="p in posts"><li><img data-sn-attr="{ src: \'/\' + p.slug + \'.jpg\', alt: p.title }"></li></template></ul>';
    const lazy = (html: string) => [...html.matchAll(/<img [^>]*alt="(\w+)"[^>]*>/g)].filter((m) => m[0].includes('loading="lazy"')).map((m) => m[1]);
    const r = compileParts(page(body), options({ images: host } as unknown as Partial<CompileOptions>));
    expect(lazy(r.html)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(r.html).toMatch(/<img [^>]*alt="h"[^>]*>/);
    // (no image before the rows: the first row's is the page's first)
    const r2 = compileParts(page(body.replace('<img src="/hero.jpg" alt="h">', '')), options({ images: host } as unknown as Partial<CompileOptions>));
    expect(lazy(r2.html)).toEqual(['Beta', 'Gamma']);
  });

  test('an embedded resource before rendered rows: its id is no element\'s', () => {
    const r = compileParts(page('<sn-resource name="cart" src="/api/cart"></sn-resource><script type="application/json" data-sn-resource="cart">{"n":1}</script><ul><template data-sn-for="x in [1, 2]"><li data-sn-text="x"></li></template></ul><p data-sn-text="cart.n"></p>'), options());
    expect(r.html).toContain('<ul><li>1</li><li>2</li></ul>');
    const ids = [...r.html.matchAll(/ data-sn="(\d+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(2);
    expect(new Set(ids).size).toBe(2);
  });

  test('a cycle of definitions in a component\'s root chain: compiled, both ends kept for the browser', () => {
    const files: Record<string, string> = {
      '/p/src/components/x-ping.html': '<template data-sn-props="{ n: number }"><template data-sn-if="n > 0"><x-pong data-sn-with="{ n: n - 1 }"></x-pong></template><template data-sn-else><i>ping</i></template></template>',
      '/p/src/components/x-pong.html': '<template data-sn-props="{ n: number }"><template data-sn-if="n > 0"><x-ping data-sn-with="{ n: n - 1 }"></x-ping></template><template data-sn-else><b>pong</b></template></template>',
    };
    const base = options();
    const r = compileParts(page('<x-ping data-sn-with="{ n: 3 }"></x-ping>'), options({ componentNames: [...base.componentNames!, 'x-ping', 'x-pong'], readFile: (f) => files[f] ?? base.readFile!(f) }));
    expect(r.diagnostics).toEqual([]);
    expect(r.html).toContain('<b>pong</b>');
    expect(r.html).toContain('<i>ping</i>');
  });

  test('a loop rendered at the page\'s level, and one in a decided branch', () => {
    const r = compileParts(page('<ul><template data-sn-for="x in [1, 2]"><li data-sn-text="x"></li></template></ul><div data-sn-state="{ a: true, n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button><template data-sn-if="a"><ol><template data-sn-for="y in [3, 4]"><li data-sn-text="y"></li></template></ol></template><p data-sn-text="n"></p></div>'), options());
    expect(r.html).toContain('<ol><li>3</li><li>4</li></ol>');
  });

  test('a build-time resource decides the branch, and its values are folded into the code that ships', () => {
    // (a live binding reads `post.title`, which the second pass writes into its code)
    const r = compileParts(page('<sn-resource name="post" src="file:/content/post.json"></sn-resource><div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="post.title + n"></button></div><template data-sn-if="!post.draft"><p data-sn-text="post.tags.join(\', \')"></p></template>'), options());
    expect(r.fns.join('\n')).toContain('"Hello"');
  });

  test('diagnostics in a decided branch: reported once each', () => {
    const r = compileParts(page('<div data-sn-state="{ a: true }"><template data-sn-if="a"><p data-sn-text="a" data-sn-key="x"></p></template><b data-sn-text="\'b\' + a" data-sn-key="y"></b></div>'), options());
    expect(r.diagnostics.length).toBe(2);
  });

  test('a resource read only in the branch dropped: SN501', () => {
    const r = compileParts(page('<sn-resource name="user" src="/api/user"></sn-resource><div data-sn-state="{ a: false }"><template data-sn-if="a"><p data-sn-text="user.name"></p></template></div>'), options());
    expect(r.diagnostics.map((d) => d.code)).toContain('SN501');
  });
});

describe('a template\'s entries', () => {
  const template = (body: string) => `<!doctype html><html lang="en" data-sn-path="/blog/:slug" data-sn-for="p in posts"><head><title data-sn-text="p.title"></title></head><body><sn-resource name="posts" src="file:/content/posts/*.json"></sn-resource>${body}</body></html>`;

  test('a branch over the entry decided another way per entry, and a loop over it rendered', () => {
    const html = template('<h1 data-sn-text="p.title"></h1><template data-sn-if="p.draft"><p class="draft">Draft</p></template><template data-sn-else><ul><template data-sn-for="t in p.tags"><li data-sn-text="t"></li></template></ul></template>');
    const o = options({ file: '/p/blog/post.html' });
    const list = compileParts(html, o).pages!.entries;
    const templates = new Map();
    const out = list.map((e) => compileParts(html, { ...o, page: e, templates }));
    expect(out.map((x) => x.html).join('')).toContain('<li>z</li>');
  });

  test('an entry compiled alone whose finish reports an error (`$url` read on a page per entry): SN345', () => {
    const html = template('<ul><template data-sn-for="t in p.tags"><li data-sn-text="t"></li></template></ul><template data-sn-if="!p.draft"><b>live</b></template>');
    const o = options({ file: '/p/blog/post.html' });
    const [e] = compileParts(html, o).pages!.entries;
    const bad = template('<p data-sn-text="$url.slug"></p><ul><template data-sn-for="t in p.tags"><li data-sn-text="t"></li></template></ul>');
    expect(compileParts(bad, { ...o, page: e }).diagnostics.map((d) => d.code)).toContain('SN345');
  });
});

describe('choices decided at the page\'s level', () => {
  test('its case rendered', () => {
    const r = compileParts(page('<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div><p><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[\'s\']" data-sn-with="{ v: \'hi\' }"></sn-component></p>'), options());
    // (the styled candidate decided away, the page has no scoped styles: no marks, as with rendering off)
    expect(r.html).toContain('<p><strong>hi</strong></p>');
  });

  test('a value outside its candidates: nothing, and the `data-sn-else` after it kept', () => {
    const r = compileParts(page('<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div><p><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[\'q\']" data-sn-with="{ v: \'hi\' }"></sn-component><template data-sn-else><i>none</i></template></p>'), options());
    expect(r.html).toContain('<p><i>none</i></p>');
  });

  test('two choices, each its case rendered: both components\' files are the page\'s', () => {
    const r = compileParts(page('<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div><p><sn-component use="{ s: \'x-strong\', e: \'x-em\' }[\'s\']" data-sn-with="{ v: \'a\' }"></sn-component></p><p><sn-component use="{ s: \'x-strong\', e: \'x-em\' }[\'e\']" data-sn-with="{ v: \'b\' }"></sn-component></p>'), options());
    expect(r.html).toContain('<p><strong data-sn-c="x-strong">a</strong></p><p><em class="e" data-sn-c="x-em">b</em></p>');
    expect([...r.files].sort()).toEqual(['/p/src/components/x-em.html', '/p/src/components/x-strong.html']);
  });

  test('the candidate decided away is gone; the one left has a handler, so it stays the browser\'s', () => {
    const r = compileParts(page('<p><sn-component use="{ e: \'x-em\', b: \'x-btn\' }[\'b\']" data-sn-with="{ v: \'hi\' }"></sn-component></p>'), options());
    expect(r.html).not.toContain('<em');
    expect(r.html).toMatch(/<template id="[^"]+"><div><button><\/button><\/div><\/template>/);
  });
});

// the marks of scoped styles (`data-sn-c`/`-r`/`-s`) on a case rendered at build time: the first pass's walk marks
// with every candidate of a choice a use, the page's second pass with the ones left. A page whose only styled
// component (`x-em`) is decided away has no scoped styles, and no marks, as with rendering off (`SN_RENDER=0`)
describe('scoped-style marks on rendered cases', () => {
  const was = process.env.SN_RENDER;
  afterEach(() => { if (was === undefined) delete process.env.SN_RENDER; else process.env.SN_RENDER = was; });
  const text = (r: CompiledParts) => JSON.stringify(r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
  /** the page compiled with rendering off and on: the same result, field by field (a dev build's tables without their empty slots, as the render audit compares them); the rendered one's body */
  function both(body: string, extra: Partial<CompileOptions> = {}) {
    process.env.SN_RENDER = '0';
    const off = compileParts(page(body), options(extra));
    delete process.env.SN_RENDER;
    const n = RENDER_STATS.spliced, on = compileParts(page(body), options(extra));
    expect(RENDER_STATS.spliced).toBeGreaterThan(n);
    const [a, b] = extra.dev ? [withoutEmptySlots(on), withoutEmptySlots(off)] : [on, off];
    expect(text(a)).toBe(text(b));
    return /<body>([\s\S]*?)<\/body>/.exec(on.html)![1]!;
  }
  const BTN = '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button></div>';

  test('a choice alone, the styled candidate decided away: no marks', () => {
    expect(both('<p><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[\'s\']" data-sn-with="{ v: \'hi\' }"></sn-component></p>')).toBe('<p><strong>hi</strong></p>');
  });

  test('rows of a choice that never picks the styled candidate: no marks', () => {
    expect(both(BTN + '<ul><template data-sn-for="t in [\'s\', \'s\']"><li><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[t]" data-sn-with="{ v: t }"></sn-component></li></template></ul>'))
      .toBe('<div data-sn="0"><button data-sn="1" data-sn-click="">0</button></div><ul><li><strong>s</strong></li><li><strong>s</strong></li></ul>');
  });

  test('a choice in a decided branch, the styled candidate decided away: no marks', () => {
    expect(both('<div data-sn-state="{ a: true, n: 0 }"><button data-sn-on-click="n++" data-sn-text="n"></button><template data-sn-if="a"><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[\'s\']" data-sn-with="{ v: \'hi\' }"></sn-component></template></div>'))
      .toBe('<div data-sn="0"><button data-sn="1" data-sn-click="">0</button><strong>hi</strong></div>');
  });

  test('rows of a choice whose case is an image, the styled candidate decided away: no marks (an image\'s are written after the image pipeline)', () => {
    expect(both(BTN + '<ul><template data-sn-for="t in [\'/a.png\', \'/b.png\']"><li><sn-component use="{ e: \'x-em\', i: \'x-img\' }[\'i\']" data-sn-with="{ v: t }"></sn-component></li></template></ul>'))
      .toBe('<div data-sn="0"><button data-sn="1" data-sn-click="">0</button></div><ul><li><img alt="i" src="/a.png"></li><li><img alt="i" src="/b.png"></li></ul>');
  });

  test('the styled candidate picked: the page has scoped styles, every root marked', () => {
    expect(both(BTN + '<ul><template data-sn-for="t in [\'s\', \'e\']"><li><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[t]" data-sn-with="{ v: t }"></sn-component></li></template></ul>'))
      .toContain('<ul><li><strong data-sn-c="x-strong">s</strong></li><li><em class="e" data-sn-c="x-em">e</em></li></ul>');
  });

  test('a dev build: every root marked, the styled candidate decided away or not', () => {
    expect(both('<p><sn-component use="{ e: \'x-em\', s: \'x-strong\' }[\'s\']" data-sn-with="{ v: \'hi\' }"></sn-component></p>', { dev: true })).toContain('<p><strong data-sn-c="x-strong">hi</strong></p>');
  });
});

// pages through a build's units (units.ts): the first page makes the unit, whose objects the others share
// (`SN_UNITS_VERIFY=1` checks every object of the unit after every page)
describe('pages with a unit placed', () => {
  const U: Record<string, string> = {
    'x-doc': '<template data-sn-props="{ doc: any }"><div class="doc"><template data-sn-for="n in doc.children"><sn-component use="{ text: \'x-text\', em: \'x-em\' }[n.type]" data-sn-with="{ node: n }"></sn-component></template></div></template>',
    'x-text': '<template data-sn-props="{ node: any }"><span data-sn-text="node.value"></span></template>',
    'x-em': '<template data-sn-props="{ node: any }"><em><template data-sn-for="n in node.children"><sn-component use="{ text: \'x-text\', em: \'x-em\' }[n.type]" data-sn-with="{ node: n }"></sn-component></template></em></template>',
  };
  const doc = { children: [{ type: 'text', value: 'see ' }, { type: 'em', children: [{ type: 'text', value: 'this' }] }] };
  const opts = (name: string, units: Map<string, unknown>): CompileOptions => options({
    file: `/p/${name}.html`, componentNames: [...Object.keys(C), ...Object.keys(U)], units,
    readFile: (f) => { const k = /\/components\/([\w-]+)\.html$/.exec(f)?.[1]; if (k && U[k]) return U[k]!; if (k && C[k]) return C[k]!; if (f === '/p/doc.json') return JSON.stringify(doc); throw new Error(f); },
  });
  const PAGES: Record<string, string> = {
    'a tree from a file': '<sn-resource name="doc" src="file:/doc.json"></sn-resource><x-doc data-sn-with="{ doc }"></x-doc>',
    'a tree in a decided branch, live state beside it': '<sn-resource name="doc" src="file:/doc.json"></sn-resource><div data-sn-state="{ n: 0, a: true }"><button data-sn-on-click="n++" data-sn-text="n"></button><template data-sn-if="a"><x-doc data-sn-with="{ doc }"></x-doc></template></div>',
    'a tree over live data (its definitions ship)': '<sn-resource name="live" src="/api/doc"></sn-resource><div data-sn-state="{ a: true }"><template data-sn-if="a"><b>x</b></template></div><x-doc data-sn-with="{ doc: live }"></x-doc>',
  };
  test('a tree rendered from a file, in a decided branch, and over live data: every page through one unit store, twice', () => {
    const was = process.env.SN_UNITS_VERIFY;
    process.env.SN_UNITS_VERIFY = '1';
    try {
      const units = new Map<string, unknown>(), out: Record<string, ReturnType<typeof compileParts>> = {};
      for (let round = 0; round < 2; round++) for (const [name, body] of Object.entries(PAGES)) out[`${name} ${round}`] = compileParts(page(body), opts(name.replace(/\W+/g, '-'), units));
      expect(out['a tree from a file 1']!.html).toContain('<em><span>this</span></em>');
    } finally { if (was === undefined) delete process.env.SN_UNITS_VERIFY; else process.env.SN_UNITS_VERIFY = was; }
  });
});
