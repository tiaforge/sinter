// Runtime paths a page leaves out by a fact the build reads (src/lean/generate.ts, the `on` table; FLAG_NAMES): each
// flag is off (`globalThis.__snNo_<flag>` unset: the path kept) on a page that needs its path, and on (left out) on one
// that does not; with it on, the page behaves as with it off.
import { expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';
import { itemKey } from '../../src/lean/generate.js';

const g = globalThis as any;
let app: Awaited<ReturnType<typeof render>> | null = null;
// (a built page: no dev module, which keeps paths of its own; no first frame, whose pages keep the early hold whole)
const flagsOf = async (html: string, o: Parameters<typeof render>[1] = {}) => { app = await render(html, { dev: false, firstFrame: false, ...o }); return (f: string) => !!g['__snNo_' + f]; };

// ---- `eclick`: the early hold of clicks (rt.ts `early`, hold.ts), only where the markup has a click handler

test('eclick: kept with a click handler in the markup', async () => {
  const no = await flagsOf(`<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button><form data-sn-on-submit="$event.preventDefault()"></form></div>`);
  expect([no('early'), no('eclick')]).toEqual([false, false]);
});

test('eclick: left out with a submit handler in the markup and a click handler in a row only', async () => {
  const no = await flagsOf(`<div data-sn-state="{ n: 0, rows: [1] }"><form data-sn-on-submit="$event.preventDefault(); n++; rows = [1, 2]"></form>
    <template data-sn-for="r in rows"><button data-sn-on-click="n++">+</button></template></div>`);
  expect([no('early'), no('eclick')]).toEqual([false, true]);
});

// ---- `clear`: a list's rows all removed at once (`replaceChildren`) where the list may be all its parent holds; the
// same result as one by one, which a page whose every list has a node before it keeps alone

const lists = (before: string) => `<div data-sn-state="{ rows: [1, 2, 3] }">
  <button id="none" data-sn-on-click="rows = []">none</button><button id="back" data-sn-on-click="rows = [1, 2]">back</button>
  <div id="box">${before}<template data-sn-for="r in rows"><button class="r" data-sn-text="'r' + r"></button></template></div></div>`;
for (const [name, before, clear] of [
  ['the list alone in its parent: kept', '', true],
  ['an element before it: left out', '<b>head</b>', false],
  ['text before it: left out', 'head', false],
  ['white space only before it: kept (the page\'s markup may lose it)', '\n   ', true],
] as const) {
  test(`clear, a list at a root: ${name}; the focus in a removed row goes to the parent`, async () => {
    const no = await flagsOf(lists(before));
    expect(no('clear')).toBe(!clear);
    const { root, flush } = app!;
    const box = root.querySelector('#box') as HTMLElement;
    const rows = () => [...box.querySelectorAll('.r')].map((e) => e.textContent);
    expect(rows()).toEqual(['r1', 'r2', 'r3']);
    (box.querySelectorAll('.r')[1] as HTMLElement).focus();
    (root.querySelector('#none') as HTMLElement).click();
    await flush();
    expect(rows()).toEqual([]);
    expect(document.activeElement).toBe(box);
    expect(box.tabIndex).toBe(-1);
    (root.querySelector('#back') as HTMLElement).click();
    await flush();
    expect(rows()).toEqual(['r1', 'r2']);
    expect(box.textContent!.replace(/\s+/g, '')).toBe((before.trim() ? before.replace(/<\/?b>/g, '') : '') + 'r1r2');
  });
}

test('clear, a list in a row: kept where it is first in its parent, left out where a node comes before it', async () => {
  const row = (before: string) => `<div data-sn-state="{ g: [{ id: 1, xs: [1, 2] }] }"><button id="none" data-sn-on-click="g = [{ id: 1, xs: [] }]">none</button><template data-sn-for="o in g" data-sn-key="o.id"><ul>${before}<template data-sn-for="x in o.xs"><li data-sn-text="x"></li></template></ul></template></div>`;
  let no = await flagsOf(row(''));
  expect(no('clear')).toBe(false);
  no = await flagsOf(row('<li>h</li>'));
  expect(no('clear')).toBe(true);
  const { root, flush } = app!;
  expect(root.querySelectorAll('li').length).toBe(3);
  (root.querySelector('#none') as HTMLElement).click();
  await flush();
  expect([...root.querySelectorAll('li')].map((e) => e.textContent)).toEqual(['h']);
});

// ---- `kit`: a key that reads only the item, called with the item (generate.ts `itemKey`); one that reads more is
// called with a row scope (`kfn`)

test('itemKey: the item alone, else null', () => {
  expect(itemKey('($) => $.d.date', 'd')).toBe('($) => $.date');
  expect(itemKey('($) => ($.d.id + "-" + $.d.v)', 'd')).toBe('($) => ($.id + "-" + $.v)');
  expect(itemKey('($) => $.d.id + $.i', 'd')).toBe(null);
  expect(itemKey('($) => $.d.id + $.$s0.x', 'd')).toBe(null);
  expect(itemKey('($) => $[\'d\'].id', 'd')).toBe(null);
  expect(itemKey('($) => f($)', 'd')).toBe(null);
  expect(itemKey('($) => $.d.xs.map(($) => $.d)', 'd')).toBe(null);
  expect(itemKey('($) => $?.d.id', 'd')).toBe(null);
});

const keyed = (key: string) => `<div data-sn-state="{ xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }, { id: 3, t: 'c' }], k: 'x' }">
  <button id="rev" data-sn-on-click="xs = [...xs].reverse()">rev</button><button id="dup" data-sn-on-click="xs = [xs[0], xs[0], xs[1]]">dup</button>
  <ul><template data-sn-for="(x, i) in xs" data-sn-key="${key}"><li data-sn-text="x.t + i"></li></template></ul></div>`;
for (const [key, kit, moves] of [['x.id', true, true], ['x.id + k', false, true], ['x.id + \'-\' + i', false, false]] as const) {
  test(`kit, the key ${key}: ${kit ? 'the item\'s' : 'a row scope\'s'}; rows kept by key as they move, a key twice`, async () => {
    const no = await flagsOf(keyed(key));
    expect([no('kit'), no('kfn')]).toEqual([!kit, kit]);
    const { root, flush } = app!;
    const lis = () => [...root.querySelectorAll('li')];
    const [a, , c] = lis();
    expect(lis().map((e) => e.textContent)).toEqual(['a0', 'b1', 'c2']);
    (root.querySelector('#rev') as HTMLElement).click();
    await flush();
    expect(lis().map((e) => e.textContent)).toEqual(['c0', 'b1', 'a2']);
    // (by the item's key the rows move; a key with the index makes new ones)
    expect([lis()[0] === c, lis()[2] === a]).toEqual([moves, moves]);
    (root.querySelector('#dup') as HTMLElement).click();
    await flush();
    expect(lis().map((e) => e.textContent)).toEqual(['c0', 'c1', 'b2']);
  });
}

// keys in forms itemKey may read wrong: rows kept by key as they move, as before (an item named `$x` or `$` is a build
// error, as before)
const keyedAs = (key: string, items = `[{ id: 1, t: 'a', 'x y': 1 }, { id: 2, t: 'b', 'x y': 2 }, { id: 3, t: 'c', 'x y': 3 }]`, item = 'x') => `<div data-sn-state="{ xs: ${items}, k: 'id' }">
  <button id="rev" data-sn-on-click="xs = [...xs].reverse()">rev</button>
  <ul><template data-sn-for="${item} in xs" data-sn-key="${key}"><li data-sn-text="JSON.stringify(${item})"></li></template></ul></div>`;
for (const [key, items, item] of [
  ['x.id', undefined, 'x'],
  ['x?.id', undefined, 'x'],
  ['`${x.id}-x`', undefined, 'x'],
  ["x['x y']", undefined, 'x'],
  ["'x.id' + x.id", undefined, 'x'],
  ['x', '[1, 2, 3]', 'x'],
  ['x', "['a', 'b', 'c']", 'x'],
  ['(({ id }) => id)(x)', undefined, 'x'],
  ['x.id', undefined, '$x'],
  ['d.id', undefined, 'd'],
  ['$.id', undefined, '$'],
  ['x[k]', undefined, 'x'],
] as [string, string | undefined, string][]) {
  test(`kit: the key ${key} (item ${item}${items ? ', items ' + items : ''}) keeps rows as they move`, async () => {
    let err: unknown = null;
    try { await flagsOf(keyedAs(key, items, item)); } catch (e) { err = e; }
    if (err) { expect(String(err)).toMatch(/SN\d+/); return; }
    const { root, flush } = app!;
    const lis = () => [...root.querySelectorAll('li')];
    const before = lis();
    expect(before.length).toBe(3);
    (root.querySelector('#rev') as HTMLElement).click();
    await flush();
    expect(lis().map((e) => e.textContent)).toEqual(before.map((e) => e.textContent).reverse());
    expect(lis()[0]).toBe(before[2]);
  });
}
