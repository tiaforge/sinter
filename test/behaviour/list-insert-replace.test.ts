// @vitest-environment jsdom
// How a list's rows go into the document and out of it (rt.ts `list`): a first render puts every row, made and written,
// into the parent in item order; when no row is kept and the list is all its parent holds, the old rows go at once; a
// list with a sibling in its parent leaves the sibling as it is. Where the focus ends after a replace and a clear.
// Each test runs with rows generated and with the table's (`SN_ROWGEN=0` while the page compiles), in a production
// and a dev build.
import { afterEach, expect, test, vi } from 'vitest';
import { render } from '../../src/testing/index.js';

type App = Awaited<ReturnType<typeof render>>;
const g = globalThis as any;

function each(name: string, html: string | (() => string), go: (a: App) => Promise<void>, o: { firstFrame?: boolean } = {}) {
  for (const mode of ['generated', 'table'] as const) for (const dev of [false, true]) test(`${name} [${mode}${dev ? ', dev' : ''}]`, async () => {
    const was = process.env.SN_ROWGEN;
    process.env.SN_ROWGEN = mode == 'table' ? '0' : 'all';
    try {
      const a = await render(typeof html == 'string' ? html : html(), { dev, ...o });
      expect(g.__snNo_rg ? 'table' : 'generated').toBe(mode);
      await go(a);
    } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
  });
}

const ids = (a: App, sel = 'li') => [...a.root.querySelectorAll(sel)].map((e) => e.textContent!.trim());
const press = async (a: App, id: string) => { (a.root.querySelector('#' + id) as HTMLElement).click(); await a.flush(); };

// ---- first render

each('first render: the rows in item order; option rows with two `selected` items select the last one, as the parser does', `
  <div data-sn-state="{ opts: [{v: 'a', s: false}, {v: 'b', s: true}, {v: 'c', s: false}, {v: 'd', s: true}, {v: 'e', s: false}], on: false }"><select id="s"><template data-sn-for="o in opts" data-sn-key="o.v"><option data-sn-attr="{value: o.v, selected: o.s}" data-sn-text="o.v"></option></template></select>
    <button id="w" data-sn-on-click="opts = opts.slice()">w</button></div>`, async (a) => {
  expect(ids(a, 'option')).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect((a.root.querySelector('#s') as HTMLSelectElement).value).toBe('d');
});

let ceN = 0;
const seen: string[] = [];
// a custom element in a row: at its `connectedCallback` its attributes and text are written, and the event it sends
// there reaches its row's handler (also rowgen-review.test.ts 'connected event': the handler alone, in the differential)
each('first render: a custom element in a row has its attributes and text at connectedCallback, its event reaches the row', () => {
  const tag = `x-lir-ce${++ceN}`;
  customElements.define(tag, class extends HTMLElement {
    connectedCallback() { seen.push(`${this.getAttribute('data-id')}:${this.textContent}:${this.className}`); this.dispatchEvent(new CustomEvent('hello', { bubbles: true })); }
  });
  seen.length = 0;
  return `<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}], hits: '' }"><ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-hello="hits += r.id"><${tag} data-sn-attr="{'data-id': r.id}" data-sn-class="{odd: r.id % 2}" data-sn-text="r.t"></${tag}></li></template></ul><p data-sn-text="hits"></p>
    <button id="add" data-sn-on-click="rows.push({id: 4, t: 'd'})">add</button></div>`;
}, async (a) => {
  expect(seen).toEqual(['1:a:odd', '2:b:', '3:c:odd']);
  expect(a.root.querySelector('p')!.textContent).toBe('123');
  await press(a, 'add');
  expect(seen).toEqual(['1:a:odd', '2:b:', '3:c:odd', '4:d:']);
  expect(a.root.querySelector('p')!.textContent).toBe('1234');
  // (the events at the first render change the page's state: no first frame to compare with it)
}, { firstFrame: false });

// ---- full replace, the list all its parent holds

const ALONE = `<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}], n: 4 }">
  <ul id="ul"><template data-sn-for="r in rows" data-sn-key="r.id"><li><input class="i"><button class="b" data-sn-on-click="rows.splice(rows.indexOf(r), 1)" data-sn-text="r.id"></button></li></template></ul>
  <input id="out">
  <button id="all" data-sn-on-click="rows = [{id: n}, {id: n + 1}, {id: n + 2}]; n += 3">all</button>
  <button id="add" data-sn-on-click="rows.push({id: n}); n++">add</button>
  <button id="clear" data-sn-on-click="rows = []">clear</button></div>`;

each('full replace, the list all its parent holds: the new rows; the list works after it (append, remove, clear, fill)', ALONE, async (a) => {
  const ul = a.root.querySelector('#ul')!;
  await press(a, 'all');
  expect(ids(a)).toEqual(['4', '5', '6']);
  expect([...ul.childNodes].filter((n) => n.nodeType == 1).length).toBe(3);
  await press(a, 'add');
  expect(ids(a)).toEqual(['4', '5', '6', '7']);
  (a.root.querySelectorAll('li .b')[1] as HTMLElement).click();
  await a.flush();
  expect(ids(a)).toEqual(['4', '6', '7']);
  await press(a, 'clear');
  expect(ids(a)).toEqual([]);
  await press(a, 'all');
  expect(ids(a)).toEqual(['8', '9', '10']);
  await press(a, 'all');
  expect(ids(a)).toEqual(['11', '12', '13']);
  // handlers of the new rows
  (a.root.querySelectorAll('li .b')[0] as HTMLElement).click();
  await a.flush();
  expect(ids(a)).toEqual(['12', '13']);
});

each('full replace: the focus in a row goes to the same control of the first new row; on the list\'s parent or outside it stays', ALONE, async (a) => {
  const doc = a.root.ownerDocument, ul = a.root.querySelector('#ul') as HTMLElement;
  (a.root.querySelectorAll('li .i')[1] as HTMLElement).focus();
  await press(a, 'all');
  expect(doc.activeElement).toBe(a.root.querySelectorAll('li .i')[0]);
  (a.root.querySelectorAll('li .b')[2] as HTMLElement).focus();
  await press(a, 'all');
  expect(doc.activeElement).toBe(a.root.querySelectorAll('li .b')[0]);
  ul.tabIndex = -1;
  ul.focus();
  await press(a, 'all');
  expect(doc.activeElement).toBe(ul);
  const out = a.root.querySelector('#out') as HTMLElement;
  out.focus();
  await press(a, 'all');
  expect(doc.activeElement).toBe(out);
  expect(ids(a)).toEqual(['13', '14', '15']);
});

// ---- clear

each('clear: the focus in a row goes to the list\'s parent (made focusable); elsewhere it stays', ALONE, async (a) => {
  const doc = a.root.ownerDocument, ul = a.root.querySelector('#ul') as HTMLElement;
  expect(ul.hasAttribute('tabindex')).toBe(false);
  (a.root.querySelectorAll('li .b')[1] as HTMLElement).focus();
  await press(a, 'clear');
  expect(ids(a)).toEqual([]);
  expect(doc.activeElement).toBe(ul);
  expect(ul.tabIndex).toBe(-1);
  await press(a, 'all');
  const out = a.root.querySelector('#out') as HTMLElement;
  out.focus();
  await press(a, 'clear');
  expect(doc.activeElement).toBe(out);
  await press(a, 'all');
  expect(ids(a)).toEqual(['7', '8', '9']);
});

// ---- full replace, the list with a sibling in its parent

for (const [where, html] of [
  ['a header row before it', (rows: string) => `<table><tbody id="box"><tr id="sib"><th>h</th></tr>${rows}</tbody></table>`],
  ['a footer row after it', (rows: string) => `<table><tbody id="box">${rows}<tr id="sib"><th>h</th></tr></tbody></table>`],
  ['a text node before it', (rows: string) => `<table><tbody id="box">${rows}</tbody></table>`.replace('<tbody id="box">', '<tbody id="box">\n  ')],
] as Array<[string, (rows: string) => string]>) {
  const ROWS = `<template data-sn-for="r in rows" data-sn-key="r.id"><tr><td><button data-sn-text="r.id"></button></td></tr></template>`;
  each(`full replace with ${where}: the sibling stays as it is, the rows are replaced`, `<div data-sn-state="{ rows: [{id: 1}, {id: 2}], n: 3 }">${html(ROWS)}
    <button id="all" data-sn-on-click="rows = [{id: n}, {id: n + 1}, {id: n + 2}]; n += 3">all</button><button id="clear" data-sn-on-click="rows = []">clear</button></div>`, async (a) => {
    const box = a.root.querySelector('#box')!, sib = box.querySelector('#sib') ?? box.firstChild!;
    const text = () => [...box.childNodes].filter((n) => n.nodeType != 8).map((n) => (n.nodeType == 3 ? 'text' : (n as Element).id || n.textContent));
    const before = text();
    expect(before.filter((x) => x == '1' || x == '2')).toEqual(['1', '2']);
    (box.querySelector('td button') as HTMLElement).focus();
    await press(a, 'all');
    expect(box.contains(sib)).toBe(true);
    expect(text()).toEqual(before.flatMap((x) => (x == '1' ? ['3', '4', '5'] : x == '2' ? [] : [x])));
    expect(a.root.ownerDocument.activeElement).toBe(box.querySelector('td button'));
    await press(a, 'clear');
    expect(box.contains(sib)).toBe(true);
    expect(text()).toEqual(before.filter((x) => x != '1' && x != '2'));
    await press(a, 'all');
    expect(text()).toEqual(before.flatMap((x) => (x == '1' ? ['6', '7', '8'] : x == '2' ? [] : [x])));
  });
}

// ---- the one-step removal (`replaceChildren`): a feature, pinned so that a change that never takes it fails here.
// Production build, rows generated and the table's. Counted on the list's parent only, during the run under test.

afterEach(() => { vi.restoreAllMocks(); });

/** spies on `replaceChildren` (calls on `box`) and `remove` (calls on the given old nodes), from now on */
function watch(a: App, box: Element, old: Node[] = []) {
  const W = a.root.ownerDocument.defaultView as any, set = new Set(old);
  let one = 0, removed = 0;
  const rc = W.Element.prototype.replaceChildren, rm = W.Element.prototype.remove;
  vi.spyOn(W.Element.prototype, 'replaceChildren').mockImplementation(function (this: Element, ...ns: any[]) { if (this === box) one++; return rc.apply(this, ns); });
  vi.spyOn(W.Element.prototype, 'remove').mockImplementation(function (this: Element) { if (set.has(this)) removed++; return rm.call(this); });
  return { calls: () => one, removed: () => removed };
}

function prod(name: string, html: string | (() => string), go: (a: App) => Promise<void>, o: Record<string, unknown> = {}) {
  for (const mode of ['generated', 'table'] as const) test(`${name} [${mode}]`, async () => {
    const was = process.env.SN_ROWGEN;
    process.env.SN_ROWGEN = mode == 'table' ? '0' : 'all';
    try {
      const a = await render(typeof html == 'string' ? html : html(), { dev: false, ...o });
      expect(g.__snNo_rg ? 'table' : 'generated').toBe(mode);
      await go(a);
    } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
  });
}

const ONE = ALONE.replace('<button id="clear"', '<button id="keep" data-sn-on-click="rows = [rows[1], {id: n}]; n++">keep</button>\n  <button id="clear"');

prod('one step: a full replace (every key new) of a list that is all its parent holds: replaceChildren once, no old row removed one by one', ONE, async (a) => {
  const ul = a.root.querySelector('#ul')!, old = [...ul.children];
  const w = watch(a, ul, old);
  await press(a, 'all');
  expect(ids(a)).toEqual(['4', '5', '6']);
  expect(w.calls()).toBe(1);
  expect(w.removed()).toBe(0);
  expect(old.some((e) => e.isConnected)).toBe(false);
});

prod('one step: a clear of a list that is all its parent holds: replaceChildren once', ONE, async (a) => {
  const ul = a.root.querySelector('#ul')!;
  const w = watch(a, ul, [...ul.children]);
  await press(a, 'clear');
  expect(ids(a)).toEqual([]);
  expect(w.calls()).toBe(1);
  expect(w.removed()).toBe(0);
});

prod('one step: not when a row is kept (the list all its parent holds)', ONE, async (a) => {
  const ul = a.root.querySelector('#ul')!;
  const w = watch(a, ul);
  await press(a, 'keep');
  expect(ids(a)).toEqual(['2', '4']);
  expect(w.calls()).toBe(0);
});

prod('one step: not on a first render (the page\'s, and a fill after a clear)', ONE, async (a) => {
  const ul = a.root.querySelector('#ul')!;
  // (the page's first render ran before any spy could be set on this parent: it is counted through the prototype on
  // a second page below; here, the fill after a clear)
  await press(a, 'clear');
  const w = watch(a, ul);
  await press(a, 'all');
  expect(ids(a)).toEqual(['4', '5', '6']);
  expect(w.calls()).toBe(0);
});

for (const mode of ['generated', 'table'] as const) test(`one step: not on the page's first render [${mode}]`, async () => {
  const was = process.env.SN_ROWGEN;
  process.env.SN_ROWGEN = mode == 'table' ? '0' : 'all';
  let one = 0;
  const rc = Element.prototype.replaceChildren;
  vi.spyOn(Element.prototype, 'replaceChildren').mockImplementation(function (this: Element, ...ns: any[]) { if (this.id == 'ul') one++; return rc.apply(this, ns); });
  try {
    const a = await render(ONE, { dev: false });
    expect(g.__snNo_rg ? 'table' : 'generated').toBe(mode);
    expect(ids(a)).toEqual(['1', '2', '3']);
    expect(one).toBe(0);
    // (the spy sees this page's parent: a clear goes through it)
    await press(a, 'clear');
    expect(one).toBe(1);
  } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
});

for (const [where, html] of [
  ['a header row before it', (rows: string) => `<table><tbody id="box"><tr id="sib"><th>h</th></tr>${rows}</tbody></table>`],
  ['a footer row after it', (rows: string) => `<table><tbody id="box">${rows}<tr id="sib"><th>h</th></tr></tbody></table>`],
] as Array<[string, (rows: string) => string]>) {
  const ROWS = `<template data-sn-for="r in rows" data-sn-key="r.id"><tr><td data-sn-text="r.id"></td></tr></template>`;
  prod(`one step: not with ${where}, on a full replace and a clear; the sibling stays the same node`, `<div data-sn-state="{ rows: [{id: 1}, {id: 2}], n: 3 }">${html(ROWS)}
    <button id="all" data-sn-on-click="rows = [{id: n}, {id: n + 1}]; n += 2">all</button><button id="clear" data-sn-on-click="rows = []">clear</button></div>`, async (a) => {
    const box = a.root.querySelector('#box')!, sib = box.querySelector('#sib')!;
    const w = watch(a, box);
    await press(a, 'all');
    expect([...box.querySelectorAll('td')].map((e) => e.textContent)).toEqual(['3', '4']);
    await press(a, 'clear');
    expect(box.querySelectorAll('td').length).toBe(0);
    expect(w.calls()).toBe(0);
    expect(box.querySelector('#sib')).toBe(sib);
  });
}

// ---- the one step disposes the old rows: what a removed row registered ends (a row with a scope: an `if` and a nested
// list in it), a removed row of a simple template is not written again (generated: `o` -1; the table's: no updaters)

const log: string[] = [];
/** `see(tag, v)`: v, and the tag logged (which binding ran, for which row) */
const see = (t: string, v: unknown) => { log.push(String(t)); return v; };
const old = (a: App, sel: string) => [...a.root.querySelectorAll(sel)].map((e) => [e, e.outerHTML] as const);

const SCOPED = `<div data-sn-state="{ rows: [{id: 1, xs: [7, 8]}, {id: 2, xs: [9]}], g: 0, n: 3 }">
  <ul id="ul"><template data-sn-for="r in rows" data-sn-key="r.id"><li><b data-sn-text="see('b' + r.id, r.id + ':' + g)"></b><template data-sn-if="g >= 0"><i data-sn-text="see('i' + r.id, g)"></i></template><ol><template data-sn-for="x in r.xs"><em data-sn-text="see('x' + x, x + g)"></em></template></ol></li></template></ul>
  <button id="all" data-sn-on-click="rows = [{id: n, xs: [n]}]; n++">all</button>
  <button id="clear" data-sn-on-click="rows = []">clear</button>
  <button id="bump" data-sn-on-click="g++">bump</button></div>`;

const SIMPLE = `<div data-sn-state="{ rows: [{id: 1}, {id: 2}], g: 0, n: 3 }">
  <ul id="ul"><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-attr="{'data-g': see('a' + r.id, g)}" data-sn-text="see('t' + r.id, r.id + ':' + g)"></li></template></ul>
  <button id="all" data-sn-on-click="rows = [{id: n}]; n++">all</button>
  <button id="clear" data-sn-on-click="rows = []">clear</button>
  <button id="bump" data-sn-on-click="g++">bump</button></div>`;

for (const [what, page, sel] of [['a row with a scope (an `if`, a nested list)', SCOPED, 'li, li *'], ['a simple row', SIMPLE, 'li']] as const) for (const op of ['all', 'clear']) {
  prod(`one step disposes: ${what}, after a ${op == 'all' ? 'full replace' : 'clear'}: a later write runs none of its bindings and writes nothing into it`, page, async (a) => {
    const ul = a.root.querySelector('#ul')!, els = old(a, sel).map(([e]) => e);
    expect(els.length).toBeGreaterThan(0);
    const w = watch(a, ul);
    await press(a, op);
    expect(w.calls()).toBe(1);
    expect(els.every((e) => !e.isConnected)).toBe(true);
    // (a row with a scope: its `if` branch and its nested list's rows ended with it, their content gone)
    if (page == SCOPED) expect(els.filter((e) => e.localName == 'li').map((e) => e.querySelectorAll('i, em').length)).toEqual([0, 0]);
    const before = els.map((e) => [e, e.outerHTML] as const);
    log.length = 0;
    await press(a, 'bump');
    await press(a, 'bump');
    // the old rows' bindings did not run; the new rows' did
    expect(log.filter((t) => /^[btia][12]$|^x[789]$/.test(t))).toEqual([]);
    if (op == 'all') expect(log.length).toBeGreaterThan(0);
    for (const [e, html] of before) expect(e.outerHTML).toBe(html);
  }, { helpers: { see } });
}

// a simple row is reached after it went only by a mark made before the run (its index taken then): a handler that
// writes a row's field and then replaces or clears the list. The removed row must not be written nor its binding run.
const STALE = `<div data-sn-state="{ rows: [{id: 1, v: 0}, {id: 2, v: 0}], n: 3 }">
  <ul id="ul"><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-attr="{'data-v': see('a' + r.id, r.v)}" data-sn-text="see('t' + r.id, r.id + ':' + r.v)"></li></template></ul>
  <button id="all" data-sn-on-click="rows[0].v = 9; rows = [{id: n, v: 0}]; n++">all</button>
  <button id="clear" data-sn-on-click="rows[0].v = 9; rows = []">clear</button></div>`;
for (const op of ['all', 'clear']) prod(`one step disposes: a simple row written and then ${op == 'all' ? 'replaced' : 'cleared'} in one handler: the removed row is not written`, STALE, async (a) => {
  const ul = a.root.querySelector('#ul')!, li = a.root.querySelector('li')!, html = li.outerHTML;
  const w = watch(a, ul);
  log.length = 0;
  await press(a, op);
  expect(w.calls()).toBe(1);
  expect(li.isConnected).toBe(false);
  expect(li.outerHTML).toBe(html);
  expect(log.filter((t) => /[12]$/.test(t))).toEqual([]);
}, { helpers: { see } });

// ---- the one step keeps the list's own markers: its start (`at.$s`) and its end (`at`) are the parent's first and last
// child, the same nodes, after a full replace and a clear; the list goes on working and takes the one step again

const MARK = ALONE.replace('<button id="clear"', '<button id="swap" data-sn-on-click="rows.splice(0, 2, rows[1], rows[0])">swap</button>\n  <button id="clear"');

prod('one step keeps the start and end markers (the same nodes); the list works after it and takes the one step again', MARK, async (a) => {
  const ul = a.root.querySelector('#ul')!, first = ul.firstChild!, last = ul.lastChild!;
  expect(first.nodeType).toBe(8);
  expect(last.nodeType).toBe(8);
  const same = () => { expect(ul.firstChild).toBe(first); expect(ul.lastChild).toBe(last); };
  let w = watch(a, ul, [...ul.children]);
  await press(a, 'all');
  expect(w.calls()).toBe(1);
  same();
  await press(a, 'clear');
  expect(w.calls()).toBe(2);
  same();
  await press(a, 'all');
  same();
  expect(ids(a)).toEqual(['7', '8', '9']);
  await press(a, 'add');
  expect(ids(a)).toEqual(['7', '8', '9', '10']);
  // a row removed with the focus in it: the focus goes to the next row's same control
  const b = a.root.querySelectorAll('li .b')[1] as HTMLElement;
  b.focus();
  b.click();
  await a.flush();
  expect(ids(a)).toEqual(['7', '9', '10']);
  expect(a.root.ownerDocument.activeElement).toBe(a.root.querySelectorAll('li .b')[1]);
  await press(a, 'swap');
  expect(ids(a)).toEqual(['9', '7', '10']);
  same();
  vi.restoreAllMocks();
  w = watch(a, ul, [...ul.children]);
  await press(a, 'all');
  expect(ids(a)).toEqual(['11', '12', '13']);
  expect(w.calls()).toBe(1);
  expect(w.removed()).toBe(0);
  same();
});

// ---- a first render inserts the rows one by one into the live parent: a MutationObserver sees a record per row, a
// custom element in row i sees at its connectedCallback the rows before it and none after it

let ce2 = 0;
const at: number[][] = [];
for (const sib of [false, true]) {
  const page = () => {
    const tag = `x-lir-at${++ce2}`;
    customElements.define(tag, class extends HTMLElement {
      connectedCallback() {
        const box = this.closest('ul')!, rows = [...box.children].filter((e) => e.localName == 'li');
        at.push([Number(this.textContent), rows.length, rows.indexOf(this.parentElement!)]);
      }
    });
    at.length = 0;
    return `<div data-sn-state="{ rows: [{id: 0}, {id: 1}, {id: 2}, {id: 3}], n: 0 }"><ul id="ul">${sib ? '<p id="sib">s</p>' : ''}<template data-sn-for="r in rows" data-sn-key="r.id"><li><${tag} data-sn-text="r.id"></${tag}></li></template></ul>
      <button id="clear" data-sn-on-click="rows = []">clear</button><button id="fill" data-sn-on-click="rows = [{id: 0}, {id: 1}, {id: 2}, {id: 3}, {id: 4}]">fill</button></div>`;
  };
  prod(`first render, one row at a time${sib ? ' (a sibling before the list)' : ''}: a custom element in row i sees the rows before it and none after; a record per row`, page, async (a) => {
    // the page's first render
    expect(at).toEqual([[0, 1, 0], [1, 2, 1], [2, 3, 2], [3, 4, 3]]);
    await press(a, 'clear');
    at.length = 0;
    const ul = a.root.querySelector('#ul')!, recs: MutationRecord[] = [];
    const W = a.root.ownerDocument.defaultView as any, mo = new W.MutationObserver((l: MutationRecord[]) => recs.push(...l));
    mo.observe(ul, { childList: true });
    // a first render again (the list had no row)
    await press(a, 'fill');
    recs.push(...mo.takeRecords());
    mo.disconnect();
    expect(at).toEqual([[0, 1, 0], [1, 2, 1], [2, 3, 2], [3, 4, 3], [4, 5, 4]]);
    expect(recs.length).toBe(5);
    expect(recs.every((r) => r.addedNodes.length == 1 && (r.addedNodes[0] as Element).localName == 'li' && !r.removedNodes.length)).toBe(true);
    if (sib) expect(ul.firstElementChild!.id).toBe('sib');
  }, { firstFrame: false });
}

// ---- a value or key there more than once: its renamed key made free (`while`), whatever the other items' keys are

const DUPS: Array<[string, string, string]> = [
  // [name, list attribute part, items as JS (each row shows its text)]
  ['a keyless list of strings', 'data-sn-for="s in xs"', ''],
  ['a key expression', 'data-sn-for="s in xs" data-sn-key="s.k"', 'k'],
];
for (const [what, list, byKey] of DUPS) for (const sib of [false, true]) {
  const item = (k: string, t: string) => (byKey ? `{k: '${k}', t: '${t}'}` : `'${t}'`);
  // keys: X = 'a\u00001', A = 'a' (twice); keyless: the strings are the keys
  const X = item('a\\u00001', byKey ? 'X' : 'a\\u00001'), A1 = item('a', byKey ? 'A1' : 'a'), A2 = item('a', byKey ? 'A2' : 'a');
  const text = byKey ? 's.t' : 's';
  const html = `<div data-sn-state="{ xs: [${X}, ${A1}, ${A2}], g: 0 }"><ul id="ul">${sib ? '<p id="sib">s</p>' : ''}<template ${list}><li data-sn-text="${text} + ':' + g"></li></template></ul>
    <button id="bump" data-sn-on-click="g++">bump</button><button id="flip" data-sn-on-click="xs = [${A1}, ${A2}, ${X}]">flip</button><button id="back" data-sn-on-click="xs = [${X}, ${A1}, ${A2}]">back</button>
    <button id="other" data-sn-on-click="xs = [${item('b', 'B')}]">other</button></div>`;
  const x = byKey ? 'X' : 'a\u00001', a1 = byKey ? 'A1' : 'a', a2 = byKey ? 'A2' : 'a';
  prod(`a renamed key that another item has: three rows, each bound, none left behind (${what}${sib ? ', a sibling before the list' : ''})`, html, async (a) => {
    const li = () => [...a.root.querySelectorAll('li')].map((e) => e.textContent);
    expect(li()).toEqual([`${x}:0`, `${a1}:0`, `${a2}:0`]);
    await press(a, 'bump');
    expect(li()).toEqual([`${x}:1`, `${a1}:1`, `${a2}:1`]);
    await press(a, 'flip');
    expect(li()).toEqual([`${a1}:1`, `${a2}:1`, `${x}:1`]);
    await press(a, 'bump');
    expect(li()).toEqual([`${a1}:2`, `${a2}:2`, `${x}:2`]);
    await press(a, 'back');
    expect(li()).toEqual([`${x}:2`, `${a1}:2`, `${a2}:2`]);
    await press(a, 'other');
    expect(li()).toEqual(['B:2']);
    if (sib) expect(a.root.querySelector('#ul')!.firstElementChild!.id).toBe('sib');
  });
}
