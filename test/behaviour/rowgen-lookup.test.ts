// @vitest-environment jsdom
// Generated rows' handlers (rt.ts `list`, dispatch): a row's element has its record (`$r`), as an element has its
// `$h`, wherever it is and for good (a removed or ended row's too). These cases compare the generated path with the
// table path (rowgen-harness.ts `compare`) where that could differ: rows of three nodes (an element between white
// space), a parent shared with other nodes and another list, events sent while the run moves rows (a custom element
// sends one each time it is connected), outside code that moves rows, and events sent while rows go (a browser blurs
// a focused element as it goes: here a wrapped `remove` / `replaceChildren` sends them, which jsdom does not).
import { afterAll, afterEach, expect, test } from 'vitest';
import { click, compare, writeReport, type Ctx } from './rowgen-harness.js';

afterAll(() => writeReport());
const buttons = (ops: Record<string, string>) => Object.entries(ops).map(([id, h]) => `<button id="${id}" data-sn-on-click="${h}">${id}</button>`).join('');
const press = (id: string) => ({ name: id, run: async (c: Ctx) => { click(c.$('#' + id)); await c.flush(); } });
const clickAll = { name: 'click every row', run: (c: Ctx) => { for (const b of c.$$('li b')) click(b); } };
let n = 0;
const hello = () => {
  const tag = `x-lk-hi${++n}`;
  customElements.define(tag, class extends HTMLElement { connectedCallback() { this.dispatchEvent(new CustomEvent('hello', { bubbles: true })); } });
  return tag;
};

for (const pad of [false, true]) {
  const sp = pad ? '\n        ' : '';
  test(`rows moved by the run send an event as they are connected again${pad ? ' (rows of three nodes)' : ''}`, async () => {
    await compare(`moved rows${pad ? ' padded' : ''}`, {
      html: () => {
        const tag = hello();
        return `<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}], other: [{id: 9}], n: 5 }"><ul><li id="s" data-sn-on-click="rec('static')">s</li><template data-sn-for="r in rows" data-sn-key="r.id">${sp}<li data-sn-on-hello="rec('hello', r.id)" data-sn-on-click="rec('row', r.id)"><${tag}></${tag}><b data-sn-text="r.id"></b></li>${sp}</template><template data-sn-for="o in other" data-sn-key="o.id"><li data-sn-on-click="rec('other', o.id)"><b data-sn-text="o.id"></b></li></template></ul>${buttons({
          rev: 'rows.reverse()', swap: 'rows.splice(0, 4, rows[3], rows[1], rows[2], rows[0])', mid: 'rows.splice(1, 0, {id: n}); n++; rows.push(rows.shift())', more: 'other.push({id: 8}); rows.splice(2, 1)',
        })}</div>`;
      },
      normalize: (l) => l.replace(/x-lk-hi\d+/g, 'x-lk-hi'),
      steps: [clickAll, { ...press('rev'), check: (c: Ctx) => expect(c.calls.filter((x) => x[0] == 'hello').length).toBeGreaterThan(0) }, clickAll, press('swap'), clickAll, press('mid'), clickAll, press('more'), clickAll,
        { name: 'static', run: (c: Ctx) => click(c.$('#s')), check: (c: Ctx) => expect(c.calls).toEqual([['static']]) }],
    });
  });
}

// outside code (a sortable library, say) moves row elements: in their parent, and to another parent. Each row answers
// with its own scope wherever its element is (the table path's `$h` goes with the element; so does a row's record)
test('outside code reorders the row elements in their parent, and moves one to another parent', async () => {
  await compare('outside moves', {
    html: `<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}], n: 5 }"><ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-click="rec('row', r.id)"><b data-sn-text="r.id" data-sn-on-click="rec('b', r.id)"></b></li></template></ul><ol></ol>${buttons({ upd: 'rows.forEach((r) => r.id *= 10)' })}</div>`,
    steps: [
      { name: 'reverse the elements', run: (c: Ctx) => { const ul = c.$('ul'); for (const li of c.$$('ul li')) ul.prepend(li); } },
      clickAll,
      { name: 'move the third to another parent', run: (c: Ctx) => { c.$('ol').append(c.$('ul li', 2)); } },
      { ...clickAll, check: (c: Ctx) => expect(c.calls.map((x) => x[1])).toEqual([4, 3, 1, 2]) },
      press('upd'), clickAll,
    ],
  });
});

// a handler of an inner element removes its row; the row's own element has a handler of the same type: it still runs
// (gathered before any ran, as the table path's `$h` stays on the removed element), in the same order (a bubbling
// custom event: a click would stop at the first element that has a handler for it, on both paths)
test('an inner handler removes its row, the row element\'s handler of the same event still runs', async () => {
  await compare('remove own row', {
    html: `<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}] }"><ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-ping="rec('li', r.id)"><b data-sn-text="r.id" data-sn-on-ping="rec('b', r.id); rows.splice(rows.indexOf(r), 1)"></b></li></template></ul></div>`,
    steps: [{ name: 'ping the second b', run: async (c: Ctx) => { c.$('li b', 1).dispatchEvent(new CustomEvent('ping', { bubbles: true })); await c.flush(); }, check: (c: Ctx) => expect(c.calls).toEqual([['b', 2], ['li', 2]]) },
      { name: 'ping every b', run: async (c: Ctx) => { for (const b of c.$$('li b')) b.dispatchEvent(new CustomEvent('ping', { bubbles: true })); await c.flush(); }, check: (c: Ctx) => expect(c.calls).toEqual([['b', 1], ['li', 1], ['b', 3], ['li', 3]]) }],
  });
});

// a list with handlers at the top of a template's content (an `if` branch's, another list's row; a component's root
// cannot be a list, SN312): its rows' parent is not known while its first rows are made
const TOPS = (who: string) => `<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ on: true, rows: [{id: 1}, {id: 2}], who: '${who}' }"><ul><template data-sn-if="on"><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-click="rec('if', who, r.id)"><b data-sn-text="r.id"></b></li></template></template></ul><div><template data-sn-for="g in [1, 2]"><template data-sn-for="r in rows" data-sn-key="r.id"><p data-sn-on-click="rec('in', who, g, r.id)"><b data-sn-text="r.id"></b></p></template></template></div>${buttons({ tog: 'on = !on', add: 'rows.push({id: rows.length + 1})' })}</aside>`;
const clickRows = { name: 'click every row', run: (c: Ctx) => { for (const b of [...c.$$('aside li b'), ...c.$$('aside p b')]) click(b); } };
test('lists with handlers at the top of an `if` branch and of another list\'s row: clicks, toggles, and rows adopted at a swap', async () => {
  await compare('top of a template', {
    html: TOPS('A'),
    env: { LEAN_KEEP: 'swap' },
    options: { firstFrame: false },
    steps: [
      { ...clickRows, check: (c: Ctx) => expect(c.calls.length).toBe(6) },
      press('tog'), press('tog'), clickRows,
      // (as many rows as the next page's items: adopted)
      { name: 'swap to B', run: (c: Ctx) => c.swap(TOPS('B')) },
      { ...clickRows, check: (c: Ctx) => expect(c.calls.filter((x) => x[1] === 'B').length).toBe(6) },
      press('add'), clickRows,
    ],
  });
});

// events a removal sends while the row is still in the document (as Chromium's blur and focusout of a focused element
// that goes): the element methods wrapped to send, to each input of what goes, a bubbling `gone` and a `blur` first
const fireBefore = (el: Element) => { for (const i of el.querySelectorAll('input')) { i.dispatchEvent(new CustomEvent('gone', { bubbles: true })); i.dispatchEvent(new FocusEvent('blur')); } };
const P = Element.prototype, own = { rm: P.remove, rc: P.replaceChildren };
const unwrap = () => { P.remove = own.rm; P.replaceChildren = own.rc; };
afterEach(unwrap);
const wrap = {
  name: 'what goes sends events first',
  run: () => {
    P.remove = function (this: Element) { if (this.isConnected) fireBefore(this); return own.rm.call(this); };
    P.replaceChildren = function (this: Element, ...a: (Node | string)[]) { if (this.isConnected) for (const c of [...this.children]) fireBefore(c); return own.rc.apply(this, a); };
  },
};
const ROW = `<li data-sn-on-gone="rec('li gone', r.id)"><input data-sn-on-blur="rec('blur', r.id)" data-sn-on-gone="rec('input gone', r.id)"><button data-sn-on-click="rows.splice(rows.indexOf(r), 1)">x</button><b data-sn-text="r.id"></b></li>`;
const GONE = (sibling: boolean) => `<div data-sn-state="{ on: true, rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}] }"><template data-sn-if="on"><ul>${sibling ? '<li id="s">s</li>' : ''}<template data-sn-for="r in rows" data-sn-key="r.id">${ROW}</template></ul></template>${buttons({ one: 'rows.splice(1, 1)', clear: 'rows = []', fill: 'rows = [{id: 5}, {id: 6}]', off: 'on = false' })}</div>`;
const three = (id: number) => [['input gone', id], ['li gone', id], ['blur', id]];
for (const sibling of [false, true]) test(`events sent while rows go: one row, a row's own button, clear, an if that ends the list${sibling ? ' (a sibling in the parent: not the clear fast path)' : ''}`, async () => {
  await compare(`events as rows go${sibling ? ', sibling' : ''}`, {
    html: GONE(sibling),
    steps: [
      wrap,
      { ...press('one'), check: (c: Ctx) => expect(c.calls).toEqual(three(2)) },
      { name: 'a row takes itself out', run: async (c: Ctx) => { click(c.$('li button', 1)); await c.flush(); }, check: (c: Ctx) => expect(c.calls).toEqual(three(3)) },
      { ...press('clear'), check: (c: Ctx) => expect(c.calls).toEqual([...three(1), ...three(4)]) },
      press('fill'),
      { ...press('off'), check: (c: Ctx) => expect(c.calls).toEqual([...three(5), ...three(6)]) },
      { name: 'unwrap', run: unwrap },
    ],
  });
});
test('a destroyed app (the testing API): its rows, still in the document, answer as the table path\'s do', async () => {
  await compare('destroyed app', {
    html: GONE(false),
    steps: [{ name: 'destroy, then events on every row', run: (c: Ctx) => { c.app.destroy(); for (const i of c.$$('li input')) { i.dispatchEvent(new CustomEvent('gone', { bubbles: true })); i.dispatchEvent(new FocusEvent('blur')); } }, check: (c: Ctx) => expect(c.calls).toHaveLength(12) }],
  });
});
