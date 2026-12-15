// @vitest-environment jsdom
// Independent review of the generated-rows patch (S/rows-review): differential cases (rowgen-harness.ts `compare`)
// aimed at the places where the generated path does not do what the table path does. Each case's own `check` states
// the table path's answer; the comparison shows the generated path's.
import { afterAll, expect, test } from 'vitest';
import { click, compare, key, writeReport, type Ctx } from './rowgen-harness.js';

const T = (html: string) => html.replace(/>\s+</g, '><').trim();
const buttons = (ops: Record<string, string>) => Object.entries(ops).map(([id, h]) => `<button id="${id}" data-sn-on-click="${h}">${id}</button>`).join('');
const press = (id: string) => ({ name: id, run: async (c: Ctx) => { click(c.$('#' + id)); await c.flush(); } });
afterAll(() => writeReport());

// R1: a relative URL attribute (`rattr`): the table's binder looks at the document's base once, when the row is made;
// the generated update looks at it at every write
test('R1 a relative URL attribute when the document\'s base changes after the rows are made', async () => {
  let base: HTMLBaseElement | null = null;
  await compare('rattr base', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows">
      <li><a data-sn-attr="{href: '/p/' + r.id}">x</a></li>
    </template></ul>${buttons({ bump: 'rows.forEach((x) => x.id += 10)' })}</div>`),
    first: (c) => expect(c.$('a').getAttribute('href')).toBe('/p/1'),
    steps: [
      { name: 'base ftp:', run: () => { base = document.createElement('base'); base.href = 'ftp://example.com/'; document.head.append(base); } },
      // (table path: the rows were made under an http(s) base, their binders keep writing the value)
      { ...press('bump'), check: (c) => expect(c.$$('a').map((a) => a.getAttribute('href'))).toEqual(['/p/11', '/p/12']) },
      { name: 'base gone', run: () => { base?.remove(); } },
      press('bump'),
    ],
  });
});

// R2: rows a kept element hands over (a swap): the table path binds each element in binding order, so an element's
// row element's handler is there when a binding of an element inside it runs; a custom element whose setter sends an event (the
// runtime's own comment on `prop`) is heard. The generated path's rows are found by dispatch only once the list's run
// is over (`order`), and the type is listened for only then (`ear`)
let ceN = 0;
test('R2 a kept row\'s custom element that sends an event when the next page sets its property', async () => {
  const page = (who: string, tag: string) => T(`<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}], who: '${who}' }"><ul><template data-sn-for="r in rows">
    <li data-sn-on-ping="rec('ping', who, r.id)"><${tag} data-sn-with="{item: r.t + who}"></${tag}></li>
  </template></ul></aside>`);
  let tag = '';
  await compare('adopt ping', {
    html: () => { tag = `x-rv-ping${++ceN}`; customElements.define(tag, class extends HTMLElement { #v: unknown; get item() { return this.#v; } set item(v) { this.#v = v; this.dispatchEvent(new CustomEvent('ping', { bubbles: true })); } }); return page('A', tag); },
    normalize: (l) => l.replace(/x-rv-ping\d+/g, 'x-rv-ping'),
    env: { LEAN_KEEP: 'swap' },
    options: { firstFrame: false },
    steps: [
      // (table path: the new page's handler hears each row's event, as its binding sets the new value)
      { name: 'swap to B', run: (c) => c.swap(page('B', tag)), check: (c) => expect(c.calls.map((x) => x.slice(0, 3))).toEqual([['ping', 'B', 1], ['ping', 'B', 2]]) },
    ],
  });
});

// R3: more than 30 value bindings share the last bit: a change that reaches the 32nd also evaluates the 31st, whose
// expression has an effect the page can see (a helper call); the table path evaluates only the one reached
test('R3 a row with 32 value bindings: a mark of the 32nd evaluates only the 32nd', async () => {
  const spans = Array.from({ length: 30 }, (_, i) => `<span data-sn-text="r.f${i}"></span>`).join('');
  await compare('32 bindings, evaluations', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, a: 'a', b: 'b'}] }"><ul><template data-sn-for="r in rows">
      <li>${spans}<i data-sn-text="rec('eval a', r.id) && r.a"></i><s data-sn-text="r.b"></s></li>
    </template></ul>${buttons({ b: "rows[0].b += '!'" })}</div>`),
    steps: [
      { ...press('b'), check: (c) => { expect(c.$('s').textContent).toBe('b!'); expect(c.calls).toEqual([]); } },
    ],
  });
});

// R4: twenty swaps there and back: the kept list's parent holds one finder (`$R`), nothing grows on the kept elements
test('R4 twenty swaps: no growth of $R or of anything else on the kept elements', async () => {
  const page = (who: string) => T(`<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}], who: '${who}' }"><ul><template data-sn-for="r in rows">
    <li data-sn-on-click="rec('li', who, r.id)"><b data-sn-text="r.t"></b></li>
  </template></ul></aside>`);
  const props = (c: Ctx) => [c.$('aside'), ...c.$$('aside *')].map((e) => Object.keys(e).filter((k) => k.startsWith('$')).map((k) => `${k}:${Array.isArray((e as any)[k]) ? (e as any)[k].length : typeof (e as any)[k]}`).join(','));
  let first: string[] = [];
  const steps = [];
  for (let i = 0; i < 20; i++) steps.push({ name: `swap ${i}`, run: async (c: Ctx) => { await c.swap(page(i % 2 ? 'A' : 'B')); click(c.$('li b', 1)); }, check: (c: Ctx) => { if (i == 1) first = props(c); if (i > 1) expect(props(c)).toEqual(first); expect(c.calls.length).toBe(1); } });
  await compare('twenty swaps', { html: page('A'), env: { LEAN_KEEP: 'swap' }, options: { firstFrame: false }, steps });
});

// R5: rows written with white space around their element (`os`, three nodes per row): a kept element's rows adopted
// at a swap, clicked, then every list operation, the clear fast path and a refill
const PAD = (who: string) => `<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}], who: '${who}', n: 4 }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
    <li data-sn-on-click="rec('li', who, r.id, $el)" data-sn-class="{odd: r.id % 2}"><b data-sn-text="r.t"></b> <button data-sn-on-click="r.t += who; rec('btn', who, r.id, $el)">x</button></li>
  </template></ul>${buttons({ add: "rows.push({id: n, t: 'n' + n}); n++", rev: 'rows.reverse()', mid: "rows.splice(1, 1)", sw: 'rows.splice(0, 1, rows.splice(rows.length - 1, 1, rows[0])[0])', clear: 'rows = []', fill: "rows = [{id: 7, t: 'g'}, {id: 8, t: 'h'}]" })}</aside>`;
test('R5 white-space rows: adopted at a swap, every operation, the clear fast path, a refill', async () => {
  const clickAll = (name: string) => ({ name, run: async (c: Ctx) => { for (const e of c.$$('aside li b')) click(e); for (const e of c.$$('aside li button')) click(e); await c.flush(); } });
  await compare('padded adopt', {
    html: PAD('A'), env: { LEAN_KEEP: 'swap' }, options: { firstFrame: false },
    steps: [
      clickAll('on A'),
      { name: 'swap to B', run: (c) => c.swap(PAD('B')) },
      clickAll('on B'),
      ...['add', 'rev', 'mid', 'sw'].flatMap((x) => [press(x), clickAll('after ' + x)]),
      { name: 'focus a button, rev', run: async (c) => { c.$('aside li button', 1).focus(); click(c.$('#rev')); await c.flush(); } },
      { name: 'focus a button, remove its row', run: async (c) => { c.$('aside li button', 1).focus(); click(c.$('#mid')); await c.flush(); } },
      press('clear'), press('fill'), clickAll('after fill'),
      { name: 'back to A', run: (c) => c.swap(PAD('A')) },
      clickAll('on A again'),
    ],
  });
});

// R6: a static element beside the rows, the list's parent with its own handler, two generated lists and a table list
// in one parent
test('R6 one parent: a static sibling, its own handler, two generated lists and one on the table path', async () => {
  await compare('one parent', {
    html: T(`<div data-sn-state="{ a: [{id: 1}, {id: 2}], b: [{id: 3}], c: [{id: 5}] }"><ul data-sn-on-click="rec('ul', $event.target.localName)">
      <li id="st" data-sn-on-click="rec('static')"><i>static</i></li>
      <template data-sn-for="r in a"><li data-sn-on-click="rec('a', r.id)"><i data-sn-text="r.id"></i></li></template>
      <li id="plain"><i>plain</i></li>
      <template data-sn-for="r in b"><li data-sn-on-click="rec('b', r.id)"><i data-sn-text="r.id"></i></li></template>
      <template data-sn-for="r in c"><li data-sn-on-click="rec('c', r.id)"><i data-sn-text="r.id"></i><input data-sn-model="r.v"></li></template>
    </ul>${buttons({ more: 'a.push({id: 9}); b.unshift({id: 8}); c.push({id: 6})', none: 'a = []; b = []' })}</div>`),
    steps: [
      { name: 'clicks', run: (c) => { for (const e of c.$$('ul i')) click(e); click(c.$('ul')); } },
      press('more'),
      { name: 'clicks 2', run: (c) => { for (const e of c.$$('ul i')) click(e); } },
      press('none'),
      { name: 'clicks 3', run: (c) => { for (const e of c.$$('ul i')) click(e); } },
    ],
  });
});

// R7: a custom element in a row that sends an event when it is connected (a common web-component pattern): the rows
// are inserted before the list's `order` names them, so the generated rows' handlers are not found for it
test('R7 a custom element in a row that sends an event when connected: heard at the first render and for an added row', async () => {
  let tag = '';
  await compare('connected event', {
    html: () => {
      tag = `x-rv-hi${++ceN}`;
      customElements.define(tag, class extends HTMLElement { connectedCallback() { this.dispatchEvent(new CustomEvent('hello', { bubbles: true, detail: this.parentElement?.id })); } });
      return T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}], n: 3 }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
        <li data-sn-on-hello="rec('hello', r.id)"><${tag}></${tag}><b data-sn-text="r.id"></b></li>
      </template></ul>${buttons({ add: 'rows.push({id: n}); n++' })}</div>`);
    },
    normalize: (l) => l.replace(/x-rv-hi\d+/g, 'x-rv-hi'),
    // (table path: each row's handler hears its element's event as the row goes in)
    first: (c) => expect(c.calls).toEqual([['hello', 1], ['hello', 2]]),
    steps: [{ ...press('add'), check: (c) => expect(c.calls).toEqual([['hello', 3]]) }],
  });
});

// R8: a list re-created by an `if` around its parent, three times; the old parent's finder goes with its list
test('R8 a list whose parent an `if` re-creates: each time its rows answer once, the old parent keeps no finder', async () => {
  let old: HTMLElement | null = null;
  await compare('if around the parent', {
    html: T(`<div data-sn-state="{ on: true, rows: [{id: 1}, {id: 2}] }"><template data-sn-if="on"><ul><template data-sn-for="r in rows"><li data-sn-on-click="rec('li', r.id)"><b data-sn-text="r.id"></b></li></template></ul></template>${buttons({ tog: 'on = !on' })}</div>`),
    steps: [
      ...[0, 1, 2].flatMap((i) => [
        { name: `off ${i}`, run: async (c: Ctx) => { old = c.$('ul'); click(c.$('#tog')); await c.flush(); }, check: () => expect(((old as any).$R ?? []).length).toBe(0) },
        { name: `on ${i}`, run: async (c: Ctx) => { click(c.$('#tog')); await c.flush(); for (const b of c.$$('li b')) click(b); }, check: (c: Ctx) => expect(c.calls).toEqual([['li', 1], ['li', 2]]) },
      ]),
    ],
  });
});

// R9: one component with a generated list, used twice on a page; its rows answer with their own instance's scope
test('R9 a component with a generated list, used twice', async () => {
  await compare('component twice', {
    html: T(`<div data-sn-state="{ a: [{id: 1}], b: [{id: 2}, {id: 3}] }"><x-l data-sn-with="{ name: 'A', items: a }"></x-l><x-l data-sn-with="{ name: 'B', items: b }"></x-l>${buttons({ more: 'a.push({id: 4}); b.splice(0, 1)' })}</div>`),
    options: { components: { 'x-l': `<template data-sn-props="{ name: string; items: any[] }"><ul><template data-sn-for="r in items"><li data-sn-on-click="rec(name, r.id)"><b data-sn-text="name + r.id"></b></li></template></ul></template>` } },
    steps: [
      { name: 'clicks', run: (c) => { for (const b of c.$$('li b')) click(b); } },
      press('more'),
      { name: 'clicks 2', run: (c) => { for (const b of c.$$('li b')) click(b); }, check: (c) => expect(c.calls).toEqual([['A', 1], ['A', 4], ['B', 3]]) },
    ],
  });
});

// R10: rows moved or removed by code outside sinter (a drag-and-drop library reorders the row elements; a handler
// removes its own row's element without changing the list): the other rows' handlers still answer, as their `$h` do
// on the table path (a lookup that assumes the rows are where the list put them, in document order, may not find them)
test('R10 rows reordered and removed by outside code: every remaining row still answers', async () => {
  const clickAll = (name: string) => ({ name, run: (c: Ctx) => { for (const b of c.$$('li b')) click(b); } });
  await compare('outside moves', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}, {id: 5}, {id: 6}, {id: 7}, {id: 8}] }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
      <li data-sn-on-click="rec('li', r.id)"><b data-sn-text="r.id"></b><i data-sn-on-click="$el.parentNode.remove()">x</i></li>
    </template></ul>${buttons({ touch: 'rows = rows.slice()' })}</div>`),
    steps: [
      { name: 'reverse the row elements (outside)', run: (c) => { const ul = c.$('ul'); for (const li of c.$$('li')) ul.prepend(li); } },
      { ...clickAll('clicks after reverse'), check: (c) => expect(c.calls.map((x) => x[1])).toEqual([8, 7, 6, 5, 4, 3, 2, 1]) },
      { name: 'move the first row element to the end (outside)', run: (c) => { c.$('ul').append(c.$('li')); } },
      { ...clickAll('clicks after move'), check: (c) => expect(c.calls.length).toBe(8) },
      { name: 'a row removes its own element (no list change)', run: (c) => { click(c.$('li i', 3)); } },
      { ...clickAll('clicks after remove'), check: (c) => expect(c.calls.length).toBe(7) },
      press('touch'),
      clickAll('clicks after the list runs again'),
    ],
  });
});

// ---- for the record-on-the-row-element design (snapshot2): behaviour only, the table path as the reference

/** no element under the root holds a dead row's record (`$r` whose update was dropped); none out of the document is checked here */
const noDead = (c: Ctx) => expect(c.$$('*').filter((e) => (e as any).$r && !(e as any).$r.fx).map((e) => e.localName)).toEqual([]);
const live = (steps: Array<{ name: string; run: (c: Ctx) => unknown; check?: (c: Ctx) => unknown }>) => steps.map((s) => ({ ...s, check: (c: Ctx) => { s.check?.(c); noDead(c); } }));

// R11 (brief 1): outside code moves row elements: to another parent, into a detached fragment and back, then removes one
test('R11 a row element moved to another parent, into a fragment and back, removed: clicks, then the list updates', async () => {
  const clickAll = (name: string) => ({ name, run: (c: Ctx) => { for (const b of c.$$('li b')) click(b); } });
  let frag: DocumentFragment | null = null;
  await compare('outside parents', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}] }"><ul id="u"><template data-sn-for="r in rows" data-sn-key="r.id">
      <li data-sn-on-click="rec('li', r.id)"><b data-sn-text="r.id"></b></li>
    </template></ul><ol id="o"></ol>${buttons({ touch: 'rows = rows.slice()', drop2: 'rows = rows.filter((x) => x.id != 2)', add: 'rows.push({id: 9})' })}</div>`),
    steps: live([
      { name: 'move row 2 to another parent', run: (c) => { c.$('#o').append(c.$('#u li', 1)); } },
      { ...clickAll('clicks'), check: (c) => expect(c.calls.map((x) => x[1]).sort()).toEqual([1, 2, 3, 4]) },
      { name: 'row 3 into a fragment and back', run: (c) => { frag = document.createDocumentFragment(); frag.append(c.$('#u li', 1)); c.$('#u').prepend(frag); } },
      clickAll('clicks 2'),
      { name: 'remove row 1 (outside)', run: (c) => { c.$('#u li', 1).remove(); } },
      clickAll('clicks 3'),
      press('touch'), clickAll('after touch'), press('drop2'), clickAll('after drop2'), press('add'), clickAll('after add'),
    ]),
  });
});

// R12 (brief 2): an inner handler changes the list while the row's root has a handler of the same type; stop rule,
// stopPropagation, a prevented custom event
test('R12 inner handlers that remove their row, clear, replace the list; the row root has the same type', async () => {
  await compare('change while going up', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}] }" data-sn-on-ping="rec('outer-ping')" data-sn-on-keydown="rec('outer-key', $event.key)"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
      <li data-sn-on-click="rec('li', r.id)" data-sn-on-ping="rec('li-ping', r.id)" data-sn-on-keydown="rec('li-key', r.id)">
        <b data-sn-on-click="rows.splice(rows.indexOf(r), 1); rec('rm', r.id)" data-sn-on-keydown="rows.splice(rows.indexOf(r), 1); rec('rm-key', r.id)" data-sn-on-ping="rows = []; rec('clear-ping', r.id)" data-sn-text="r.id"></b>
        <i data-sn-on-click="rows = [{id: 7}, {id: 8}]; $event.stopPropagation(); rec('repl', r.id)" data-sn-on-ping="$event.preventDefault(); rec('prevent', r.id)">i</i>
      </li>
    </template></ul></div>`),
    steps: live([
      { name: 'click b (removes its row)', run: (c) => { click(c.$('li b', 1)); } },
      { name: 'flush', run: (c) => c.flush() },
      { name: 'key on b (removes its row, goes up)', run: async (c) => { key(c.$('li b', 0), 'x'); await c.flush(); } },
      { name: 'ping on i (prevented)', run: async (c) => { c.$('li i', 0).dispatchEvent(new CustomEvent('ping', { bubbles: true, cancelable: true })); await c.flush(); } },
      { name: 'ping on b (clears, goes up)', run: async (c) => { c.$('li b', 0).dispatchEvent(new CustomEvent('ping', { bubbles: true, cancelable: true })); await c.flush(); } },
    ]),
  });
  await compare('replace while going up', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
      <li data-sn-on-click="rec('li', r.id)"><i data-sn-on-click="rows = [{id: 7}, {id: 8}]; rec('repl', r.id)">i</i><b data-sn-text="r.id"></b></li>
    </template></ul></div>`),
    steps: live([{ name: 'click i (replaces the array)', run: async (c) => { click(c.$('li i', 1)); await c.flush(); click(c.$('li i', 0)); await c.flush(); } }]),
  });
});

// R13 (brief 3): two generated rows on one event path: the public API cannot nest them (a generated row has no list,
// component or anchor), so outside code builds it: a row of list B moved into a row element of list A
test('R13 two generated rows on one path (a row of one list moved into a row of another by outside code)', async () => {
  await compare('two rows on a path', {
    html: T(`<div data-sn-state="{ a: [{id: 1}], b: [{id: 5}] }"><ul id="a"><template data-sn-for="r in a"><li data-sn-on-click="rec('a', r.id)" data-sn-on-keydown="rec('a-key', r.id)"><b data-sn-text="r.id"></b></li></template></ul>
      <ul id="b"><template data-sn-for="r in b"><p data-sn-on-click="rec('b', r.id)" data-sn-on-keydown="rec('b-key', r.id)"><i data-sn-text="r.id"></i></p></template></ul></div>`),
    steps: live([
      { name: 'move b row into a row', run: (c) => { c.$('#a li').append(c.$('#b p')); } },
      { name: 'click, key', run: (c) => { click(c.$('#a li p i')); key(c.$('#a li p i'), 'x'); } },
    ]),
  });
});

// R14 (brief 4): lists with handlers at the top of an `if` branch, a choice's branch, a component's template
const TOPS = {
  // (a component's root renders one element (SN312): a list cannot be at the top of a component's or a choice case's
  // template; these have it right under their root element)
  'x-top': `<template data-sn-props="{ items: any[]; tag: string }"><section><template data-sn-for="r in items"><li data-sn-on-click="rec(tag, r.id)"><b data-sn-text="tag + r.id"></b></li></template></section></template>`,
  'x-one': `<template data-sn-props="{ items: any[] }"><div><template data-sn-for="r in items"><p data-sn-on-click="rec('one', r.id)"><b data-sn-text="r.id"></b></p></template></div></template>`,
  'x-two': `<template data-sn-props="{ items: any[] }"><div><template data-sn-for="r in items"><p data-sn-on-click="rec('two', r.id)"><i data-sn-text="r.id"></i></p></template></div></template>`,
};
const TOPPAGE = (who: string) => T(`<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ on: true, which: 'one', rows: [{id: 1}, {id: 2}], who: '${who}' }">
  <ul id="if"><template data-sn-if="on"><template data-sn-for="r in rows"><li data-sn-on-click="rec('if', who, r.id)"><b data-sn-text="r.id"></b></li></template></template></ul>
  <ul id="cmp"><x-top data-sn-with="{ items: rows, tag: who }"></x-top></ul>
  <div id="ch"><sn-component use="{ one: \'x-one\', two: \'x-two\' }[which]" data-sn-with="{ items: rows }"></sn-component></div>
  ${buttons({ tog: 'on = !on', sw: "which = which == 'one' ? 'two' : 'one'", add: 'rows.push({id: rows.length + 1})' })}</aside>`);
test('R14 lists with handlers at the top of an if branch, a choice and a component: toggles, swaps with a kept parent', async () => {
  const clickAll = (name: string) => ({ name, run: (c: Ctx) => { for (const b of c.$$('aside li b, aside p b, aside p i')) click(b); } });
  await compare('top of a template', {
    html: TOPPAGE('A'), env: { LEAN_KEEP: 'swap' }, options: { firstFrame: false, components: TOPS },
    steps: live([
      clickAll('first'),
      ...[0, 1, 2].flatMap((i) => [press('tog'), press('sw'), clickAll(`toggled ${i}`), press('tog'), clickAll(`back ${i}`)]),
      press('add'), clickAll('after add'),
      { name: 'swap to B', run: (c) => c.swap(TOPPAGE('B')) }, clickAll('on B'),
      press('tog'), press('tog'), press('sw'), clickAll('on B toggled'),
      { name: 'swap to A', run: (c) => c.swap(TOPPAGE('A')) }, clickAll('on A'),
      { name: 'swap to B again', run: (c) => c.swap(TOPPAGE('B')) }, clickAll('on B again'),
    ]),
  });
});

// R15 (brief 5): records after clear, after the list ends, after twenty swaps: none dead in the document
test('R15 no dead record on any element: clear, the list ended by an if, twenty swaps', async () => {
  const page = (who: string) => T(`<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ rows: [{id: 1}, {id: 2}], on: true, who: '${who}' }"><div><template data-sn-if="on"><ul><template data-sn-for="r in rows"><li data-sn-on-click="rec('li', who, r.id)"><b data-sn-text="r.id"></b></li></template></ul></template></div>
    <ol><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-click="rec('ol', who, r.id)"><i data-sn-text="r.id"></i></li></template></ol>${buttons({ clear: 'rows = []', fill: 'rows = [{id: 3}, {id: 4}]', tog: 'on = !on' })}</aside>`);
  const steps: Array<{ name: string; run: (c: Ctx) => unknown }> = [press('clear'), press('fill'), press('tog'), press('tog')];
  for (let i = 0; i < 20; i++) steps.push({ name: `swap ${i}`, run: async (c: Ctx) => { await c.swap(page(i % 2 ? 'A' : 'B')); for (const e of c.$$('aside li i, aside li b')) click(e); } });
  await compare('no dead records', { html: page('A'), env: { LEAN_KEEP: 'swap' }, options: { firstFrame: false }, steps: live(steps) });
});

// R16 (brief 6): focus events the list's own moves and removals cause, with focusin/focusout/blur/focus handlers on rows
test('R16 focus handlers on rows while the list moves and removes the focused row', async () => {
  await compare('focus during runs', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}] }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
      <li data-sn-on-focusin="rec('in', r.id)" data-sn-on-focusout="rec('out', r.id)"><button data-sn-on-focus="rec('focus', r.id)" data-sn-on-blur="rec('blur', r.id)" data-sn-text="r.id"></button></li>
    </template></ul>${buttons({ rev: 'rows.reverse()', rm: 'rows.splice(1, 1)', rm0: 'rows.splice(0, 1)' })}</div>`),
    steps: live([
      { name: 'focus row 2', run: (c) => c.$('li button', 1).focus() },
      { name: 'rev', run: async (c) => { click(c.$('#rev')); await c.flush(); } },
      { name: 'focus middle, remove it', run: async (c) => { c.$('li button', 1).focus(); click(c.$('#rm')); await c.flush(); } },
      { name: 'focus first, remove it', run: async (c) => { c.$('li button', 0).focus(); click(c.$('#rm0')); await c.flush(); } },
    ]),
  });
});
