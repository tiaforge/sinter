// @vitest-environment jsdom
// Custom elements in a real-browser-like DOM: jsdom, unlike happy-dom, does not upgrade elements
// cloned from a <template>'s content until they are connected.
import { expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';

test('islands defined before mount: props in a row template reach the setters of the not-yet-upgraded clone', async () => {
  // Caley: <mail-frame> in a for-row got its props while the clone was not upgraded yet (not connected)
  const seen: unknown[] = [];
  class RowFrame extends HTMLElement {
    #m: unknown = null;
    get message() { return this.#m; }
    set message(v) { this.#m = v; seen.push(v); }
  }
  if (!customElements.get('row-frame')) customElements.define('row-frame', RowFrame);
  const { root, flush, state } = await render(`
    <div data-sn-state="{ ids: [1, 2], on: true }">
      <template data-sn-for="i in ids" data-sn-key="i"><row-frame data-sn-with="{message: {id: i}}"></row-frame></template>
      <template data-sn-if="on"><row-frame data-sn-with="{message: {id: 9}}"></row-frame></template>
      <button data-sn-on-click="ids = []">clear</button>
    </div>`);
  await flush();
  const els = [...root.querySelectorAll('row-frame')] as any[];
  expect(els.map((el) => el instanceof RowFrame)).toEqual([true, true, true]);
  expect(els.map((el) => Object.hasOwn(el, 'message'))).toEqual([false, false, false]);
  expect(els.map((el) => el.message)).toEqual([{ id: 1 }, { id: 2 }, { id: 9 }]);
  expect(seen).toEqual(expect.arrayContaining([{ id: 1 }, { id: 2 }, { id: 9 }]));
  // a new row later (the page writes the list: the test's write stands for the page's), and an upgraded element written again: straight through the setter
  state(els[0]).update((s) => { s.ids = [1, 2, 3]; });
  await flush();
  const added = root.querySelectorAll('row-frame')[2] as any;
  expect(Object.hasOwn(added, 'message')).toBe(false);
  expect(added.message).toEqual({ id: 3 });
  expect(seen).toContainEqual({ id: 3 });
});

test('a prop is set again only when its value changed: an island\'s setter-only prop, whose setter fires an event a listener writes on, runs once per new value', async () => {
  let sets = 0;
  if (!customElements.get('x-pinger1')) customElements.define('x-pinger1', class extends HTMLElement {
    set n(v: number) { sets++; if (v > 0) this.dispatchEvent(new CustomEvent('ping', { bubbles: true })); }
  });
  const { root, settle, state } = await render(`<main data-sn-state="{ go: 0, xs: [1, 2] }" data-sn-on-ping="xs[0] = xs[0] + 5">
    <x-pinger1 data-sn-with="{ n: go }"></x-pinger1><p data-sn-text="xs[0]"></p><button data-sn-on-click="go = go + 1"></button></main>`);
  await settle();
  expect(sets).toBe(1);
  root.querySelector('button')!.click();
  await settle();
  expect([sets, root.querySelector('p')!.textContent]).toEqual([2, '6']);
  // the scope marked whole: every binding runs again, with the same value
  const main = root.querySelector('main')!;
  state(main).update(() => {});
  await settle();
  expect([sets, root.querySelector('p')!.textContent, state(main).get().xs]).toEqual([2, '6', [6, 2]]);
});
