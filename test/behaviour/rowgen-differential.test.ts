// @vitest-environment jsdom
// Generated rows against the table path, case by case (rowgen-harness.ts): every page here renders with row
// generation off (SN_ROWGEN=0) and on, in a production and a dev build, and the two ways must give the same DOM,
// handler calls, focus and console after every step. Each case also checks the right answer itself where it is
// clear, so that a bug both ways share is caught too.
import { afterAll, expect, test } from 'vitest';
import { mockRequests } from '../../src/testing/index.js';
import { unmount } from '../../src/lean/rt.js';
import { NOT_GENERATED, REPORT, click, compare, key, writeReport, type Ctx } from './rowgen-harness.js';

const ids = (c: { texts: (s: string) => string[] }, sel: string) => c.texts(sel);
/** markup without the whitespace between tags: a row template whose content is its element and nothing else (`t.o`) */
const T = (html: string) => html.replace(/>\s+</g, '><').trim();

// which cases the switch changed on this tree (SN_ROWGEN_REPORT=<file>): those it did not passed without comparing anything
afterAll(() => writeReport());

// ---------------------------------------------------------------------------------------------------------------
// the benchmark's row: text, a named class, handlers

const BENCH = `
  <div data-sn-state="{ rows: [{id: 1, label: 'a'}, {id: 2, label: 'b'}, {id: 3, label: 'c'}], sel: 0, next: 4 }">
    <table><tbody><template data-sn-for="r in rows" data-sn-key="r.id">
      <tr data-sn-class="{danger: r.id === sel}">
        <td class="id" data-sn-text="r.id"></td>
        <td class="l"><a data-sn-on-click="sel = r.id; rec('select', r.id, $el, $event.type)" data-sn-text="r.label"></a></td>
        <td><a class="x" data-sn-on-click="rows.splice(rows.indexOf(r), 1); rec('remove', r.id, $el)"><span>x</span></a></td>
      </tr>
    </template></tbody></table>
    <button id="add" data-sn-on-click="rows.push({id: next, label: 'n' + next}); next++">add</button>
    <button id="pre" data-sn-on-click="rows.unshift({id: next, label: 'p' + next}); next++">pre</button>
    <button id="mid" data-sn-on-click="rows.splice(1, 0, {id: next, label: 'm' + next}); next++">mid</button>
    <button id="swap" data-sn-on-click="rows.splice(0, 1, rows.splice(rows.length - 1, 1, rows[0])[0])">swap</button>
    <button id="rev" data-sn-on-click="rows.reverse()">rev</button>
    <button id="sort" data-sn-on-click="rows.sort((a, b) => a.label < b.label ? -1 : 1)">sort</button>
    <button id="upd" data-sn-on-click="rows.forEach((x) => x.label += '!')">upd</button>
    <button id="all" data-sn-on-click="rows = [{id: 10, label: 'z'}, {id: 2, label: 'y'}]">all</button>
    <button id="clear" data-sn-on-click="rows = []">clear</button>
    <button id="same" data-sn-on-click="rows[0] = {id: rows[0].id, label: 'new'}">same</button>
  </div>`;

// the helper itself: a difference of each kind it compares, made on purpose on the generated way only, fails it
// (so that a case passing on a tree means the two ways agreed, not that the helper looked at nothing)
const SELF = T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}] }"><ul><template data-sn-for="r in rows"><li><input><b data-sn-text="r.t"></b></li></template></ul>
  <button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`);
for (const [what, act] of [
  ['an attribute', (c) => c.$('li').setAttribute('data-x', '1')],
  ['a class', (c) => c.$('li').classList.add('x')],
  ['a node replaced by an equal one (identity)', (c) => { const b = c.$('b'); b.replaceWith(b.cloneNode(true)); }],
  ['a text node split (same text)', (c) => (c.$('b').firstChild as Text).splitText(0)],
  ['a comment', (c) => c.$('ul').append(document.createComment('x'))],
  ['a live property (input value)', (c) => { (c.$('input') as HTMLInputElement).value = 'typed'; }],
  ['a handler call', (c) => { c.calls.push(['x']); }],
  ['the focus', (c) => c.$('input').focus()],
  ['the console', () => console.warn('x')],
  ['a step that throws', () => { throw new Error('x'); }],
] as Array<[string, (c: Ctx) => void]>) {
  test(`the helper fails when the two ways differ in ${what}`, async () => {
    const n = REPORT.length, m = NOT_GENERATED.length;
    for (const dev of [false, true]) {
      await expect(compare('self check', { html: SELF, devs: [dev], steps: [{ name: 'differ', run: (c) => { if (c.mode.gen) act(c); } }] })).rejects.toThrow(/generated rows \(right\) against the table path/);
    }
    REPORT.length = n; NOT_GENERATED.length = m;
  });
}

for (const [label, html] of [['', T(BENCH)], [', whitespace around the row element (as pages are written)', BENCH]]) test(`the benchmark row${label}: select, remove, add, prepend, insert, swap, reverse, sort, update, replace, clear and fill`, async () => {
  const b = (id: string) => ({ name: id, run: async (c: any) => { click(c.$('#' + id)); await c.flush(); } });
  await compare('bench row' + label, {
    html,
    first: (c) => expect(ids(c, 'td.id')).toEqual(['1', '2', '3']),
    steps: [
      { name: 'select 2', run: async (c) => { click(c.$('td.l a', 1)); await c.flush(); }, check: (c) => expect(c.$$('tr').map((t) => t.className)).toEqual(['', 'danger', '']) },
      { name: 'click the span inside remove of 3', run: async (c) => { click(c.$('a.x span', 2)); await c.flush(); }, check: (c) => expect(ids(c, 'td.id')).toEqual(['1', '2']) },
      b('add'), b('pre'), b('mid'),
      { name: 'check order', run: () => {}, check: (c) => expect(ids(c, 'td.id')).toEqual(['5', '6', '1', '2', '4']) },
      b('swap'), b('rev'), b('sort'), b('upd'),
      { name: 'select first', run: async (c) => { click(c.$('td.l a', 0)); await c.flush(); } },
      b('same'), b('all'),
      { name: 'check all', run: () => {}, check: (c) => expect(c.texts('td.l')).toEqual(['z', 'y']) },
      { name: 'select 2 after replace', run: async (c) => { click(c.$('td.l a', 1)); await c.flush(); }, check: (c) => expect(c.$$('tr').map((t) => t.className)).toEqual(['', 'danger']) },
      b('clear'), b('add'), b('add'),
      { name: 'remove first', run: async (c) => { click(c.$('a.x', 0)); await c.flush(); } },
    ],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// handlers: nesting, stop rules, key filters, custom events

test('nested handlers of one type: the inner one handles a click, the outer does not run; the outer answers its own', async () => {
  await compare('nested handlers', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="(r, i) in rows" data-sn-key="r.id">
      <li data-sn-on-click="rec('li', r.id, $el, i)"><p><b data-sn-on-click="rec('b', r.id, $el, i)"><i data-sn-text="r.id"></i></b></p><s>s</s></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [
      { name: 'click i in row 2', run: (c) => { click(c.$('i', 1)); }, check: (c) => expect(c.calls).toEqual([['b', 2, 'div0/ul0/li1/p0/b0', 1]]) },
      { name: 'click s in row 1', run: (c) => { click(c.$('s', 0)); }, check: (c) => expect(c.calls).toEqual([['li', 1, 'div0/ul0/li0', 0]]) },
      { name: 'click p in row 2', run: (c) => { click(c.$('p', 1)); }, check: (c) => expect(c.calls).toEqual([['li', 2, 'div0/ul0/li1', 1]]) },
    ],
  });
});

test('a bubbling CustomEvent goes on up through the row until a handler prevents it', async () => {
  await compare('custom event', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}] }" data-sn-on-ping="rec('outer', $event.detail)"><ul><template data-sn-for="r in rows">
      <li data-sn-on-ping="rec('li', r.id, $event.detail); $event.detail == 'stop' && $event.preventDefault()"><b data-sn-on-ping="rec('b', r.id, $event.detail)"><i>i</i></b></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [
      { name: 'ping from i', run: (c) => { c.$('i').dispatchEvent(new CustomEvent('ping', { bubbles: true, cancelable: true, detail: 'go' })); }, check: (c) => expect(c.calls).toEqual([['b', 1, 'go'], ['li', 1, 'go'], ['outer', 'go']]) },
      { name: 'ping stopped at li', run: (c) => { c.$('i').dispatchEvent(new CustomEvent('ping', { bubbles: true, cancelable: true, detail: 'stop' })); }, check: (c) => expect(c.calls).toEqual([['b', 1, 'stop'], ['li', 1, 'stop']]) },
    ],
  });
});

test('key filters: a key event goes on up unless prevented or the filter matched (rt.ts dispatch stop rule)', async () => {
  await compare('key filters', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }" data-sn-on-keydown="rec('outer', $event.key)"><ul><template data-sn-for="r in rows">
      <li data-sn-on-keydown-escape="rec('li-esc', r.id)" data-sn-on-keydown="rec('li-any', r.id, $event.key)"><input data-sn-on-keydown-enter="rec('enter', r.id, $el)" data-sn-on-keyup-a="rec('up-a', r.id)"></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [
      { name: 'Enter on input 1', run: (c) => { key(c.$('input', 0), 'Enter'); } },
      { name: 'Escape on input 2', run: (c) => { key(c.$('input', 1), 'Escape'); } },
      { name: 'x on input 2', run: (c) => { key(c.$('input', 1), 'x'); } },
      { name: 'keyup a', run: (c) => { key(c.$('input', 0), 'a', 'keyup'); } },
      { name: 'keydown on li', run: (c) => { key(c.$('li', 0), 'Escape'); } },
      { name: 'prevented Enter', run: (c) => { const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); e.preventDefault(); c.$('input', 0).dispatchEvent(e); } },
    ],
  });
});

test('a debounced handler: one timer per element across events, two rows do not share it', async () => {
  await compare('debounce', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows">
      <li><input data-sn-on-input="rec('in', r.id, $el.value)" data-sn-debounce-input="100"></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [
      { name: 'type in 1', run: async (c) => { const i = c.$('input', 0) as HTMLInputElement; i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })); await c.advance(50); } },
      { name: 'type in 2', run: async (c) => { const i = c.$('input', 1) as HTMLInputElement; i.value = 'b'; i.dispatchEvent(new Event('input', { bubbles: true })); await c.advance(50); } },
      { name: 'type in 1 again', run: async (c) => { const i = c.$('input', 0) as HTMLInputElement; i.value = 'ab'; i.dispatchEvent(new Event('input', { bubbles: true })); await c.advance(60); }, check: (c) => expect(c.calls).toEqual([['in', 2, 'b']]) },
      { name: 'wait', run: async (c) => { await c.advance(200); }, check: (c) => expect(c.calls).toEqual([['in', 1, 'ab']]) },
    ],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// value bindings

test('text on an element, text after an element, text first in its parent, a text run (<template data-sn-text> rows)', async () => {
  await compare('text kinds', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}], words: ['x', 'y'] }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">
      <li><b data-sn-text="r.t"></b><i>i</i><template data-sn-text="r.t + '!'"></template> <s><template data-sn-text="'#' + r.id"></template>-<u data-sn-text="r.t"></u></s></li>
    </template></ul><p><template data-sn-for="w in words"><template data-sn-text="w + ','"></template></template></p>
    <button data-sn-on-click="rows[0].t = 'x'; rows.push({id: 3, t: 'c'}); words.push('z'); words[0] = 'w'">go</button></div>`),
    first: (c) => { expect(c.texts('li')).toEqual(['aia!#1-a', 'bib!#2-b']); expect(c.texts('p')).toEqual(['x,y,']); },
    steps: [{ name: 'change', run: async (c) => { click(c.$('button')); await c.flush(); }, check: (c) => { expect(c.texts('li')).toEqual(['xix!#1-x', 'bib!#2-b', 'cic!#3-c']); expect(c.texts('p')).toEqual(['w,y,z,']); } }],
  });
});

test('handler on the row root, on a nested element, $event, $el, item and index', async () => {
  await compare('handler args', {
    html: T(`<div data-sn-state="{ rows: ['a', 'b', 'c'] }"><ul><template data-sn-for="(r, i) in rows">
      <li data-sn-on-click="rec('li', r, i, $el, $event.target)"><span data-sn-text="r + i"></span><em data-sn-on-mousedown="rec('em', r, i, $el)">e</em></li>
    </template></ul><button data-sn-on-click="rows.reverse()">rev</button></div>`),
    steps: [
      { name: 'click span 1', run: (c) => { click(c.$('span', 1)); } },
      { name: 'mousedown em 2', run: (c) => { c.$('em', 2).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); } },
      { name: 'reverse', run: async (c) => { click(c.$('button')); await c.flush(); }, check: (c) => expect(c.texts('span')).toEqual(['c0', 'b1', 'a2']) },
      { name: 'click span 0', run: (c) => { click(c.$('span', 0)); }, check: (c) => expect(c.calls).toEqual([['li', 'c', 0, 'div0/ul0/li0', 'div0/ul0/li0/span0']]) },
    ],
  });
});

test('a handler that throws: the console, and the next event still works', async () => {
  await compare('handler throws', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows">
      <li><button data-sn-on-click="rec('b', r.id); r.id == 1 && r.no.x">b</button><span data-sn-text="r.id"></span></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [
      { name: 'click 1 (throws)', run: async (c) => { click(c.$('button', 0)); await c.flush(); } },
      { name: 'click 2', run: async (c) => { click(c.$('button', 1)); await c.flush(); }, check: (c) => expect(c.calls).toEqual([['b', 2]]) },
      { name: 'click 1 again', run: async (c) => { click(c.$('button', 0)); await c.flush(); }, check: (c) => expect(c.calls).toEqual([['b', 1]]) },
    ],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// value binding kinds, each changed by a step

const FLIP = `<button id="flip" data-sn-on-click="rows.forEach((x) => x.on = !x.on); rows[0].n++">flip</button>`;

test('data-sn-attr: plain, boolean, null/false, numbers', async () => {
  await compare('attr plain', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, on: true, n: 0}, {id: 2, on: false, n: 5}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-attr="{title: 't' + r.n, 'aria-pressed': r.on, 'data-n': r.n, 'data-off': r.on ? 'x' : null, 'data-f': r.on && 'y', 'aria-hidden': r.on ? false : true}"><b>b</b></li>
    </template></ul>${FLIP}</div>`),
    first: (c) => { expect(c.$('li', 0).getAttribute('title')).toBe('t0'); expect(c.$('li', 1).hasAttribute('data-off')).toBe(false); expect(c.$('li', 0).getAttribute('data-off')).toBe('x'); },
    steps: [{ name: 'flip', run: async (c) => { click(c.$('#flip')); await c.flush(); }, check: (c) => { expect(c.$('li', 0).hasAttribute('data-off')).toBe(false); expect(c.$('li', 1).getAttribute('data-off')).toBe('x'); expect(c.$('li', 0).getAttribute('title')).toBe('t1'); } }],
  });
});

test('data-sn-attr on URL attributes: relative, a value the build cannot judge, javascript:', async () => {
  await compare('attr url', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, u: 'https://example.com/a'}, {id: 2, u: 'javascript:alert(1)'}, {id: 3, u: 'rel/x'}] }"><ul><template data-sn-for="r in rows">
      <li><a class="rel" data-sn-attr="{href: '/p/' + r.id}">a</a><a class="any" data-sn-attr="{href: r.u}">b</a><img data-sn-attr="{src: r.u, alt: r.id}"></li>
    </template></ul><button id="go" data-sn-on-click="rows[0].u = 'JavaScript:void(0)'; rows[1].u = '/ok'; rows[2].u = 'data:text/html,x'">go</button></div>`),
    first: (c) => { expect(c.$('a.rel', 1).getAttribute('href')).toBe('/p/2'); expect(c.$('a.any', 1).getAttribute('href') ?? '').not.toMatch(/^javascript/i); },
    steps: [{ name: 'change urls', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => { expect(c.$('a.any', 0).getAttribute('href') ?? '').not.toMatch(/^javascript/i); expect(c.$('a.any', 1).getAttribute('href')).toBe('/ok'); } }],
  });
});

test('data-sn-attr value/checked/selected on form controls (the live property too)', async () => {
  await compare('attr form', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, v: 'a', on: true}, {id: 2, v: 'b', on: false}] }"><ul><template data-sn-for="r in rows">
      <li><input class="t" data-sn-attr="{value: r.v}"><input class="c" type="checkbox" data-sn-attr="{checked: r.on}"><select><option value="x">x</option><option value="y" data-sn-attr="{selected: r.on}">y</option></select></li>
    </template></ul><button id="go" data-sn-on-click="rows.forEach((x) => { x.on = !x.on; x.v += '!' })">go</button></div>`),
    first: (c) => { expect((c.$('input.c', 0) as HTMLInputElement).checked).toBe(true); expect((c.$('select', 0) as HTMLSelectElement).value).toBe('y'); },
    steps: [
      { name: 'user types and unticks', run: async (c) => { (c.$('input.t', 0) as HTMLInputElement).value = 'typed'; (c.$('input.c', 0) as HTMLInputElement).checked = false; } },
      { name: 'change', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => { expect((c.$('input.t', 0) as HTMLInputElement).value).toBe('a!'); expect((c.$('input.c', 1) as HTMLInputElement).checked).toBe(true); expect((c.$('select', 1) as HTMLSelectElement).value).toBe('y'); } },
      { name: 'change back', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => { expect((c.$('input.c', 0) as HTMLInputElement).checked).toBe(true); } },
    ],
  });
});

const cls = (c: { $$: (s: string) => HTMLElement[] }) => c.$$('li').map((e) => [...e.classList].sort().join(' '));

test('data-sn-class: a fixed name, a computed name, with a static class attribute', async () => {
  await compare('class kinds', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, on: true, k: 'a'}, {id: 2, on: false, k: 'b'}] }"><ul><template data-sn-for="r in rows">
      <li class="row" data-sn-class="{on: r.on, ['k-' + r.k]: true, [r.k]: r.on}"><b data-sn-class="{off: !r.on}">b</b></li>
    </template></ul><button id="go" data-sn-on-click="rows.forEach((x) => { x.on = !x.on; x.k = x.k + 'x' })">go</button></div>`),
    first: (c) => expect(cls(c)).toEqual(['a k-a on row', 'k-b row']),
    steps: [
      { name: 'go', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => expect(cls(c)).toEqual(['k-ax row', 'bx k-bx on row']) },
      { name: 'go again', run: async (c) => { click(c.$('#go')); await c.flush(); } },
      { name: 'outside class added', run: async (c) => { c.$('li', 0).classList.add('ext'); click(c.$('#go')); await c.flush(); }, check: (c) => expect(c.$('li', 0).classList.contains('ext')).toBe(true) },
    ],
  });
});

test('data-sn-show and data-sn-style (one property, a group, a rejected value)', async () => {
  await compare('show style', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, on: true, w: 1, c: 'red'}, {id: 2, on: false, w: 2, c: 'blue'}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-show="r.on" data-sn-style="{width: r.w + 'px'}"><b data-sn-style="{color: r.c, '--w': r.w, marginLeft: r.w * 2 + 'px'}">b</b></li>
    </template></ul><button id="go" data-sn-on-click="rows.forEach((x) => { x.on = !x.on; x.w++ })">go</button><button id="bad" data-sn-on-click="rows[0].c = 'url(x)'">bad</button></div>`),
    first: (c) => { expect(c.$('li', 1).hidden).toBe(true); expect(c.$('li', 0).style.width).toBe('1px'); expect(c.$('b', 0).style.getPropertyValue('--w')).toBe('1'); },
    steps: [
      { name: 'go', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => { expect(c.$('li', 0).hidden).toBe(true); expect(c.$('li', 1).hidden).toBe(false); expect(c.$('b', 1).style.marginLeft).toBe('6px'); } },
      { name: 'rejected style value', run: async (c) => { click(c.$('#bad')); await c.flush(); }, check: (c) => expect(c.$('b', 0).style.color).not.toContain('url') },
    ],
  });
});

let ceN = 0;
test('data-sn-with on a custom element defined after the first render', async () => {
  let tag = '';
  await compare('custom element props', {
    // (a new element name for each build: a name is defined once per document)
    html: () => T(`<div data-sn-state="{ rows: [{id: 1, v: 'a'}, {id: 2, v: 'b'}] }"><ul><template data-sn-for="r in rows">
      <li><${(tag = `x-rowgen-prop${++ceN}`)} data-ce="" data-sn-with="{item: r.v, n: r.id}"></${tag}></li>
    </template></ul><button id="go" data-sn-on-click="rows[0].v = 'z'; rows.push({id: 3, v: 'c'})">go</button></div>`),
    normalize: (l) => l.replace(/x-rowgen-prop\d+/g, 'x-rowgen-prop'),
    props: [['[data-ce]', 'item'], ['[data-ce]', 'n'], ['[data-ce]', 'log']],
    first: (c) => expect((c.$('[data-ce]', 1) as any).item).toBe('b'),
    steps: [
      { name: 'define', run: () => { customElements.define(tag, class extends HTMLElement { log: unknown[] = []; #item: unknown; get item() { return this.#item; } set item(v) { this.#item = v; this.log.push(v); } }); } },
      { name: 'go', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => expect(c.$$('[data-ce]').map((e: any) => [e.item, e.log])).toEqual([['z', ['a', 'z']], ['b', ['b']], ['c', ['c']]]) },
    ],
  });
});

test('several bindings on one element, expressions that read $el', async () => {
  await compare('several and $el', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a', on: true}, {id: 2, t: 'b', on: false}] }"><ul><template data-sn-for="r in rows">
      <li data-k="K"><b data-sn-text="r.t + $el.localName" data-sn-class="{on: r.on}" data-sn-attr="{title: r.t, 'data-p': $el.parentNode.dataset.k + r.id}" data-sn-show="r.on || r.t == 'b!'"></b><i data-sn-text="$el.previousSibling.textContent + '|'"></i></li>
    </template></ul><button id="go" data-sn-on-click="rows.forEach((x) => { x.on = !x.on; x.t += '!' })">go</button></div>`),
    first: (c) => { expect(c.texts('b')).toEqual(['ab', 'bb']); expect(c.$('b', 1).getAttribute('data-p')).toBe('K2'); },
    steps: [{ name: 'go', run: async (c) => { click(c.$('#go')); await c.flush(); }, check: (c) => { expect(c.texts('b')).toEqual(['a!b', 'b!b']); expect(c.$('b', 0).className).toBe(''); } }],
  });
});

const many = (n: number) => {
  const fields = Array.from({ length: n }, (_, i) => `f${i}: ${i}`).join(', ');
  const spans = Array.from({ length: n }, (_, i) => `<span data-sn-text="r.f${i}"></span>`).join('');
  return T(`<div data-sn-state="{ rows: [{id: 1, ${fields}}, {id: 2, ${fields}}], k: 0 }"><ul><template data-sn-for="r in rows">
    <li>${spans}<button data-sn-on-click="r['f' + k] += 100; k = (k + 7) % ${n}">x</button></li>
  </template></ul><button id="all" data-sn-on-click="rows.forEach((x) => x.f${n - 1} = -1)">all</button></div>`);
};

for (const n of [31, 40]) {
  test(`a row with ${n} value bindings, each changed on its own`, async () => {
    const steps = Array.from({ length: n + 2 }, (_, i) => ({ name: `click ${i}`, run: async (c: any) => { click(c.$('li button', i % 2)); await c.flush(); } }));
    await compare(`${n} bindings`, {
      html: many(n),
      steps: [...steps, { name: 'all', run: async (c: any) => { click(c.$('#all')); await c.flush(); }, check: (c) => expect(c.$$('li').map((l) => l.querySelectorAll('span')[n - 1]!.textContent)).toEqual(['-1', '-1']) }],
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// list operations, keys, items

/** a button per operation: `ops` maps an id to its handler */
const buttons = (ops: Record<string, string>) => Object.entries(ops).map(([id, h]) => `<button id="${id}" data-sn-on-click="${h}">${id}</button>`).join('');
const press = (id: string) => ({ name: id, run: async (c: any) => { click(c.$('#' + id)); await c.flush(); } });

const OPS = {
  push: 'rows.push({id: n, t: \'n\' + n}); n++',
  unshift: 'rows.unshift({id: n, t: \'u\' + n}); n++',
  mid: 'rows.splice(1, 0, {id: n, t: \'m\' + n}); n++',
  rm1: 'rows.splice(1, 1)',
  swap: 'rows.splice(0, 1, rows.splice(rows.length - 1, 1, rows[0])[0])',
  rev: 'rows.reverse()',
  sort: 'rows.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0)',
  all: 'rows = [{id: 100, t: \'x\'}, {id: 101, t: \'y\'}, {id: 1, t: \'one\'}]',
  clear: 'rows = []',
  fill: 'rows = [{id: 1, t: \'a\'}, {id: 2, t: \'b\'}, {id: 3, t: \'c\'}]',
  same: 'rows[0] = {id: rows[0].id, t: \'same\'}',
  mut: 'rows[rows.length - 1].t += \'!\'',
};
const OPSTEPS = ['push', 'unshift', 'mid', 'rm1', 'swap', 'rev', 'sort', 'mut', 'same', 'all', 'clear', 'fill', 'swap', 'push', 'rev', 'rm1'].map(press);

for (const [label, key] of [
  ['key by field', ' data-sn-key="r.id"'],
  ['key by function', ' data-sn-key="keyOf(r)"'],
  ['no key (identity)', ''],
] as const) for (const narrow of [false, true]) {
  // (narrow: the index in a text binding instead of an attribute, the narrowest shape a generator takes)
  test(`list operations, ${label}${narrow ? ', text bindings only' : ''}: the index in bindings and handlers, rows moved`, async () => {
    await compare(`ops ${label}${narrow ? ' narrow' : ''}`, {
      html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}], n: 4 }"><ul><template data-sn-for="(r, i) in rows"${key}>
        <li ${narrow ? '' : `data-sn-attr="{'data-i': i}"`}><b data-sn-text="i + ':' + r.t"></b><button data-sn-on-click="rec('row', r.id, i, $el)">x</button>${narrow ? '<u data-sn-text="i"></u>' : ''}</li>
      </template></ul>${buttons(OPS)}</div>`),
      options: { helpers: { keyOf: (r: { id: number }) => 'k' + r.id } },
      first: (c) => expect(c.texts('li b')).toEqual(['0:a', '1:b', '2:c']),
      steps: [...OPSTEPS.flatMap((s) => [s, { name: s.name + ' then click last', run: (c: any) => { const bs = c.$$('li button'); if (bs.length) click(bs[bs.length - 1]); } }]),
        { name: 'end', run: () => {}, check: (c) => expect(c.$$('li').map((l) => (narrow ? l.querySelector('u')!.textContent : l.getAttribute('data-i')))).toEqual(c.$$('li').map((_, i) => String(i))) }],
    });
  });
}

test('items that are primitives, with duplicates (keyed by value and occurrence), and an explicit key with duplicates', async () => {
  await compare('primitives', {
    html: T(`<div data-sn-state="{ xs: ['a', 'b', 'a', 'c'], ys: [1, 1, 2] }"><ul><template data-sn-for="(x, i) in xs">
      <li><b data-sn-text="x + i"></b><button data-sn-on-click="rec('x', x, i, $el)">x</button></li>
    </template></ul><ol><template data-sn-for="y in ys" data-sn-key="y"><li data-sn-text="y" data-sn-on-click="rec('y', y, $el)"></li></template></ol>
    ${buttons({ dup: "xs.push('a'); ys.push(1)", rev: 'xs.reverse(); ys.reverse()', rma: "xs.splice(xs.indexOf('a'), 1); ys.splice(0, 1)", set: "xs[1] = 'a'; ys[0] = 5", sort: 'xs.sort(); ys.sort()' })}</div>`),
    first: (c) => expect(c.texts('ul b')).toEqual(['a0', 'b1', 'a2', 'c3']),
    steps: [press('dup'), { name: 'click 4', run: (c) => { click(c.$('ul button', 4)); click(c.$('ol li', 0)); } }, press('rev'), { name: 'click 0', run: (c) => { click(c.$('ul button', 0)); } },
      press('rma'), press('set'), press('sort'), { name: 'click all', run: (c) => { for (const b of c.$$('ul button')) click(b); for (const b of c.$$('ol li')) click(b); } }],
  });
});

test('a computed list (filter): rows render again when the list is evaluated again', async () => {
  await compare('computed list', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, n: 1}, {id: 2, n: 5}, {id: 3, n: 3}], lo: 2 }"><ul><template data-sn-for="r in rows.filter((x) => x.n > lo)">
      <li data-sn-on-click="rec('r', r.id, r.n, $el)"><b data-sn-text="r.id + ':' + r.n"></b></li>
    </template></ul>${buttons({ lo0: 'lo = 0', lo4: 'lo = 4', inc: 'rows.forEach((x) => x.n++)', add: 'rows.push({id: 9, n: 9})', one: 'rows[0].n += 10' })}</div>`),
    first: (c) => expect(c.texts('li b')).toEqual(['2:5', '3:3']),
    steps: [press('lo0'), { name: 'click first', run: async (c) => { click(c.$('li b', 0)); await c.flush(); } }, press('lo4'), press('inc'), press('add'), press('one'), { name: 'click all', run: async (c) => { for (const b of c.$$('li b')) click(b); await c.flush(); } },
      { name: 'end', run: () => {}, check: (c) => expect(c.texts('li b')).toEqual(['1:12', '2:6', '9:9']) }],
  });
});

test('a list inside a dialog that opens later', async () => {
  await compare('dialog list', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}] }"><dialog id="d"><ul><template data-sn-for="r in rows">
      <li data-sn-on-click="rec('d', r.id, $el)"><b data-sn-text="r.t"></b></li>
    </template></ul></dialog>${buttons({ chg: "rows[0].t = 'z'; rows.push({id: 3, t: 'c'})", more: "rows[1].t = 'y'" })}</div>`),
    steps: [press('chg'), // (jsdom has no showModal(): opened as anchors.test.ts does)
      { name: 'open', run: async (c) => { c.$('dialog').setAttribute('open', ''); c.$('dialog').dispatchEvent(new Event('toggle')); await c.flush(); } },
      { name: 'click row 3', run: (c) => { click(c.$('li b', 2)); } }, press('more'),
      { name: 'end', run: () => {}, check: (c) => expect(c.texts('li b')).toEqual(['z', 'y', 'c']) }],
  });
});

test('a list inside a component', async () => {
  const LIST = `<template data-sn-props="{ items: { id: number; t: string }[]; tag: string }"><ul data-sn-state="{ picked: 0 }"><template data-sn-for="it in items"><li data-sn-class="{on: it.id === picked}" data-sn-on-click="picked = it.id; rec('c', tag, it.id, $el)"><b data-sn-text="tag + it.t"></b></li></template></ul></template>`;
  await compare('component list', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}] }"><x-rows data-sn-with="{ items: rows, tag: '1' }"></x-rows><x-rows data-sn-with="{ items: rows.slice(1), tag: '2' }"></x-rows>${buttons({ add: "rows.push({id: 3, t: 'c'})", chg: "rows[1].t = 'q'" })}</div>`),
    options: { components: { 'x-rows': LIST } },
    steps: [{ name: 'click', run: async (c) => { click(c.$('li b', 1)); click(c.$('li b', 2)); await c.flush(); } }, press('add'), press('chg'),
      { name: 'end', run: () => {}, check: (c) => expect(c.texts('li b')).toEqual(['1a', '1q', '1c', '2q', '2c']) }],
  });
});

test('a list whose items come from a resource', async () => {
  await compare('resource list', {
    html: T(`<sn-resource name="items" src="/api/items" key="id"></sn-resource><div data-sn-state="{ sel: 0 }"><ul><template data-sn-for="it in items">
      <li data-sn-class="{sel: it.id === sel}"><a data-sn-text="it.name" data-sn-on-click="sel = it.id; rec('it', it.id, $el)"></a></li>
    </template></ul><button id="re" data-sn-on-click="items.refresh()">re</button></div>`),
    options: { requests: mockRequests({ 'GET /api/items': [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] }) },
    steps: [{ name: 'settle', run: async (c) => { await c.settle(); }, check: (c) => expect(c.texts('li a')).toEqual(['one', 'two']) },
      { name: 'select', run: async (c) => { click(c.$('li a', 1)); await c.flush(); } }, { name: 'refresh', run: async (c) => { click(c.$('#re')); await c.settle(); } },
      { name: 'select again', run: async (c) => { click(c.$('li a', 0)); await c.flush(); } }],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// foreign content (defect E1 of the spike: the wrapper taken for the row)

for (const ff of [undefined, false]) test(`rows inside <svg>: <circle> rows with attribute bindings and a click handler, <g> rows (first frame ${ff ?? 'default'})`, async () => {
  await compare(`svg rows ff=${ff}`, {
    options: { firstFrame: ff },
    html: T(`<div data-sn-state="{ ps: [{id: 1, x: 1}, {id: 2, x: 5}] }"><svg viewBox="0 0 10 10"><template data-sn-for="p in ps">
      <circle r="1" data-sn-attr="{cx: p.x, cy: p.id}" data-sn-class="{big: p.x > 3}" data-sn-on-click="rec('c', p.id, $el)"></circle>
    </template></svg><svg><template data-sn-for="p in ps"><g data-sn-on-click="rec('g', p.id, $el)"><text data-sn-text="p.x"></text></g></template></svg>${buttons({ mv: 'ps.forEach((p) => p.x++); ps.push({id: 3, x: 0})', rev: 'ps.reverse()' })}</div>`),
    first: (c) => { const cs = c.$$('circle'); expect(cs.map((e) => e.namespaceURI)).toEqual(['http://www.w3.org/2000/svg', 'http://www.w3.org/2000/svg']); expect(cs.map((e) => e.getAttribute('cx'))).toEqual(['1', '5']); },
    steps: [{ name: 'click circle 2', run: (c) => { click(c.$('circle', 1)); }, check: (c) => expect(c.calls).toEqual([['c', 2, 'div0/svg0/circle1']]) },
      { name: 'click text 1', run: (c) => { click(c.$('text', 0)); }, check: (c) => expect(c.calls).toEqual([['g', 1, 'div0/svg1/g0']]) },
      press('mv'), press('rev'), { name: 'click all', run: (c) => { for (const e of c.$$('circle')) click(e); for (const e of c.$$('text')) click(e); } },
      { name: 'end', run: () => {}, check: (c) => { expect(c.$$('circle').map((e) => e.getAttribute('cx'))).toEqual(['0', '6', '2']); expect(c.$$('circle').every((e) => e.namespaceURI === 'http://www.w3.org/2000/svg')).toBe(true); } }],
  });
});

test('rows inside <math>', async () => {
  await compare('math rows', {
    html: T(`<div data-sn-state="{ xs: [{id: 1, v: 'a'}, {id: 2, v: 'b'}] }"><math><mrow><template data-sn-for="x in xs">
      <mi data-sn-text="x.v" data-sn-on-click="rec('mi', x.id, $el)" data-sn-attr="{mathvariant: x.id == 1 ? 'bold' : null}"></mi>
    </template></mrow></math>${buttons({ add: "xs.push({id: 3, v: 'c'}); xs[0].v = 'z'" })}</div>`),
    steps: [{ name: 'click mi 2', run: (c) => { click(c.$('mi', 1)); } }, press('add'), { name: 'click mi 3', run: (c) => { click(c.$('mi', 2)); }, check: (c) => expect(c.calls).toEqual([['mi', 3, 'div0/math0/mrow0/mi2']]) }],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// focus

test('focus: the focused control of a row survives a re-render; a removed row\'s focus goes where the table path sends it', async () => {
  await compare('focus', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}] }"><ul id="list"><template data-sn-for="r in rows" data-sn-key="r.id">
      <li><input data-sn-attr="{value: r.t}"><button class="del" data-sn-on-click="rows.splice(rows.indexOf(r), 1)">x</button></li>
    </template></ul>${buttons({ upd: "rows.forEach((x) => x.t += '!')", rev: 'rows.reverse()', clr: 'rows = []' })}</div>`),
    steps: [
      { name: 'focus input 2, update', run: async (c) => { c.$('input', 1).focus(); click(c.$('#upd')); await c.flush(); c.$('input', 1).focus(); click(c.$('#upd')); await c.flush(); } },
      { name: 'reverse with focus', run: async (c) => { c.$('input', 1).focus(); c.$('input', 1).dispatchEvent(new Event('focus')); click(c.$('#rev')); await c.flush(); c.$('input', 1).focus(); } },
      { name: 'delete focused row 2', run: async (c) => { const b = c.$('.del', 1); b.focus(); click(b); await c.flush(); } },
      { name: 'delete last focused', run: async (c) => { const bs = c.$$('.del'); bs[bs.length - 1]!.focus(); click(bs[bs.length - 1]!); await c.flush(); } },
      { name: 'clear with focus', run: async (c) => { c.$('.del', 0).focus(); click(c.$('#clr')); await c.flush(); } },
    ],
  });
});

test('non-bubbling events in a row: focus and blur handlers', async () => {
  await compare('focus blur', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-on-focus="rec('li-focus', r.id)"><input data-sn-on-focus="rec('focus', r.id, $el)" data-sn-on-blur="rec('blur', r.id, $el)"><span data-sn-text="r.id"></span></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    steps: [{ name: 'focus 1', run: (c) => { c.$('input', 0).focus(); } }, { name: 'focus 2', run: (c) => { c.$('input', 1).focus(); } }, { name: 'blur', run: (c) => { c.$('input', 1).blur(); } },
      { name: 'synthetic focus event', run: (c) => { c.$('input', 0).dispatchEvent(new FocusEvent('focus')); } }],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// handlers: more shapes

test('an event whose target is deep in the row; a handler and an action on different elements and on the same one', async () => {
  await compare('action and handler', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-on-click="rec('li', r.id)"><p><em><b data-sn-text="'#' + r.id"></b></em></p>
        <button class="a" data-sn-post="/api/r/{r.id}" data-sn-then="rec('then', r.id)">a</button>
        <button class="both" data-sn-on-click="rec('both-on', r.id)" data-sn-post="/api/r/{r.id}" data-sn-then="rec('both-then', r.id)">b</button></li>
    </template></ul><button id="touch" data-sn-on-click="rows = rows.slice()">t</button></div>`),
    options: { requests: mockRequests({ 'POST /api/r/1': { ok: 1 }, 'POST /api/r/2': { ok: 2 } }) },
    steps: [
      { name: 'click deep text', run: (c) => { click(c.$('b', 1)); }, check: (c) => expect(c.calls).toEqual([['li', 2]]) },
      { name: 'text node target', run: (c) => { c.$('b', 0).firstChild!.dispatchEvent(new MouseEvent('click', { bubbles: true })); } },
      { name: 'action', run: async (c) => { click(c.$('button.a', 0)); await c.settle(); } },
      { name: 'action and handler', run: async (c) => { click(c.$('button.both', 1)); await c.settle(); } },
    ],
  });
});

test('handlers on rows of two lists that share one parent element', async () => {
  await compare('two lists one parent', {
    html: T(`<div data-sn-state="{ xs: [{id: 1}, {id: 2}], ys: [{id: 7}] }"><ul><template data-sn-for="x in xs">
      <li class="x" data-sn-on-click="rec('x', x.id, $el)" data-sn-text="'x' + x.id"></li>
    </template><li class="mid" data-sn-on-click="rec('mid')">m</li><template data-sn-for="y in ys">
      <li class="y" data-sn-on-click="rec('y', y.id, $el)" data-sn-text="'y' + y.id"></li>
    </template></ul>${buttons({ add: 'xs.push({id: 3}); ys.unshift({id: 8})', rev: 'xs.reverse(); ys.reverse()' })}</div>`),
    steps: [{ name: 'click all', run: (c) => { for (const e of c.$$('li')) click(e); } }, press('add'), { name: 'click all again', run: (c) => { for (const e of c.$$('li')) click(e); } }, press('rev'), { name: 'click all 3', run: (c) => { for (const e of c.$$('li')) click(e); } }],
  });
});

test('a list directly at the top of an if branch: rows added before and after it is shown', async () => {
  await compare('list in if branch', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}], shown: false }"><section><template data-sn-if="shown"><template data-sn-for="r in rows">
      <p data-sn-on-click="rec('p', r.id, $el)"><b data-sn-text="r.id"></b></p>
    </template></template></section>${buttons({ add: 'rows.push({id: rows.length + 1})', show: 'shown = !shown' })}</div>`),
    steps: [press('add'), press('show'), { name: 'click', run: (c) => { for (const e of c.$$('p b')) click(e); } }, press('add'), { name: 'click 2', run: (c) => { for (const e of c.$$('p b')) click(e); } },
      press('show'), press('add'), press('show'), { name: 'click 3', run: (c) => { for (const e of c.$$('p b')) click(e); }, check: (c) => expect(c.calls).toEqual([['p', 1, 'div0/section0/p0'], ['p', 2, 'div0/section0/p1'], ['p', 3, 'div0/section0/p2'], ['p', 4, 'div0/section0/p3']]) }],
  });
});

test('a row handler that removes its own row, clears the list, replaces it', async () => {
  await compare('self removal', {
    html: T(`<div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}, {id: 4}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-on-click="rec('li', r.id)"><button class="rm" data-sn-on-click="rows.splice(rows.indexOf(r), 1); rec('rm', r.id)">rm</button><button class="clr" data-sn-on-click="rows = []; rec('clr', r.id)">c</button><button class="rep" data-sn-on-click="rows = [{id: r.id * 10}]; rec('rep', r.id)">r</button><b data-sn-text="r.id"></b></li>
    </template></ul>${buttons({ fill: 'rows = [{id: 1}, {id: 2}]' })}</div>`),
    steps: [{ name: 'rm 2', run: async (c) => { click(c.$('.rm', 1)); await c.flush(); } }, { name: 'rep 3', run: async (c) => { click(c.$('.rep', 1)); await c.flush(); } },
      { name: 'click new', run: async (c) => { click(c.$('b', 0)); await c.flush(); } }, { name: 'clr', run: async (c) => { click(c.$('.clr', 0)); await c.flush(); } }, press('fill'),
      { name: 'rm both', run: async (c) => { click(c.$('.rm', 0)); click(c.$('.rm', 0)); await c.flush(); } }],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// the DOM changed from outside after render (what translation extensions do)

for (const [how, edit] of [
  ['replaced by another text node', (t: Text) => t.replaceWith(document.createTextNode('[tr] ' + t.data))],
  ['split in two', (t: Text) => { if (t.data.length > 1) t.splitText(1); }],
  ['wrapped in a <font> element', (t: Text) => { const f = document.createElement('font'); t.replaceWith(f); f.append(t); }],
] as const) {
  test(`a row's text nodes ${how}: handlers still answer, the next update does what the table path does`, async () => {
    await compare(`external text ${how}`, {
      html: T(`<div data-sn-state="{ rows: [{id: 1, t: 'ab'}, {id: 2, t: 'cd'}] }"><ul><template data-sn-for="r in rows">
        <li data-sn-on-click="rec('li', r.id, $el)">lbl <b data-sn-text="r.t"></b> mid <i data-sn-on-click="rec('i', r.id, $el)">ic</i><s data-sn-on-click="rec('s', r.id, $el)" data-sn-text="r.t + '!'"></s></li>
      </template></ul>${buttons({ upd: "rows.forEach((x) => x.t += 'x')", add: "rows.push({id: 3, t: 'ef'})", rev: 'rows.reverse()' })}</div>`),
      steps: [
        { name: 'edit text nodes', run: (c) => { const w = document.createTreeWalker(c.$('ul'), NodeFilter.SHOW_TEXT); const ts: Text[] = []; while (w.nextNode()) ts.push(w.currentNode as Text); for (const t of ts) edit(t); } },
        { name: 'click everything', run: (c) => { for (const e of [...c.$$('li i'), ...c.$$('li s'), ...c.$$('li b')]) click(e); } },
        press('upd'), press('add'), press('rev'),
        { name: 'click everything again', run: (c) => { for (const e of [...c.$$('li i'), ...c.$$('li s'), ...c.$$('li b')]) click(e); } },
      ],
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// swaps and destroy

const KEPT = (who: string, extra = '') => T(`<main><h1>${who}</h1></main><aside data-sn-permanent="k" data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}], who: '${who}' }"><ul><template data-sn-for="r in rows">
  <li data-sn-on-click="rec('li', who, r.id, $el)"><b data-sn-text="r.t"></b><button data-sn-on-click="r.t += who; rec('btn', who, r.id, $el)">x</button></li>
</template></ul><button id="add" data-sn-on-click="rows.push({id: rows.length + 1, t: who})">add</button>${extra}</aside>`);

test('a kept element\'s rows the next page adopts: handlers run once, with the new page\'s scope; and after going back', async () => {
  const clickAll = (name: string) => ({ name, run: async (c: Ctx) => { for (const e of c.$$('aside li b')) click(e); for (const e of c.$$('aside li button')) click(e); await c.flush(); } });
  let kept: HTMLElement[] = [];
  await compare('swap adopt', {
    html: KEPT('A'),
    env: { LEAN_KEEP: 'swap' },
    options: { firstFrame: false },
    steps: [
      clickAll('on A'),
      { name: 'swap to B', run: async (c) => { kept = c.$$('aside li'); await c.swap(KEPT('B')); }, check: (c) => { expect(c.texts('h1')).toEqual(['B']); expect(c.$$('aside li')).toEqual(kept); } },
      // (the new page's handlers run once each. The old page's run too, on the table path of the combined tree: FINDINGS.md
      // T1; left to the comparison, not checked here)
      { ...clickAll('on B'), check: (c) => expect(c.calls.filter((x) => x[1] === 'B').map((x) => x.slice(0, 3))).toEqual([['li', 'B', 1], ['li', 'B', 2], ['btn', 'B', 1], ['btn', 'B', 2]]) },
      { name: 'check B', run: () => {}, check: (c) => expect(c.texts('aside li b')).toEqual(['aB', 'bB']) },
      { name: 'add on B', run: async (c) => { click(c.$('#add')); await c.flush(); } },
      clickAll('on B after add'),
      { name: 'back to A', run: (c) => c.swap(KEPT('A')) },
      clickAll('on A again'),
    ],
  });
});

test('a destroyed page: no handler of its rows answers afterwards (unmount, as a swap ends a page); destroy() of the testing app', async () => {
  const clickAll = (c: Ctx) => { for (const e of c.$$('li b')) click(e); for (const e of c.$$('li button')) click(e); };
  await compare('destroy', {
    html: KEPT('A'),
    env: { LEAN_KEEP: 'swap' },
    options: { firstFrame: false },
    steps: [
      { name: 'click', run: (c) => { click(c.$('li b', 0)); }, check: (c) => expect(c.calls).toHaveLength(1) },
      // (the runtime's unmount, keeping the aside as a swap keeps a kept element: what it rendered stays)
      { name: 'unmount keeping the aside, click', run: (c) => { unmount([c.$('aside')]); clickAll(c); }, check: (c) => { expect(c.$$('li')).toHaveLength(2); expect(c.calls).toEqual([]); } },
    ],
  });
  // the testing app's destroy() leaves the document's listeners (the table path's rows still answer there): only compared
  await compare('destroy (testing app)', {
    html: KEPT('A'),
    options: { firstFrame: false },
    steps: [{ name: 'destroy, click', run: (c) => { c.app.destroy(); clickAll(c); } }],
  });
});

// ---------------------------------------------------------------------------------------------------------------
// a value binding that throws (dev: warning 6 with the kind, the element and the place; production: its console line)

test('a value binding whose expression throws for one row: the row, the other rows, the console', async () => {
  await compare('binding throws', {
    html: T(`<div data-sn-state="{ rows: [{id: 1, o: {x: 'a'}}, {id: 2, o: null}, {id: 3, o: {x: 'c'}}] }"><ul><template data-sn-for="r in rows">
      <li data-sn-on-click="rec('li', r.id)"><b data-sn-text="r.o.x"></b><i data-sn-class="{on: r.o.x == 'a'}">i</i><s data-sn-text="r.id"></s></li>
    </template></ul>${buttons({ fix: "rows[1].o = {x: 'b'}", brk: 'rows[0].o = null', add: 'rows.push({id: 4, o: null})' })}</div>`),
    steps: [{ name: 'click 2', run: (c) => { click(c.$('s', 1)); } }, press('fix'), press('brk'), press('add'), { name: 'click all', run: (c) => { for (const e of c.$$('s')) click(e); } },
      // (a dev build: every row renders, the throwing bindings warn. A production build of the combined tree renders no row
      // at all and says nothing: FINDINGS.md T2; left to the comparison there)
      { name: 'end', run: () => {}, check: (c) => { if (c.mode.dev) expect(c.texts('s')).toEqual(['1', '2', '3', '4']); } }],
  });
});
