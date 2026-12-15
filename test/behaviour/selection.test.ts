import { expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { mockRequests, render } from '../../src/testing/index.js';

const compile = (body: string) => compileParts(`<!DOCTYPE html><html><head></head><body>${body}</body></html>`, {
  file: '/app/index.html', root: '/app', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
});

test('compiler: a row value `row side === outer side` is a selection binding; other shapes are not', () => {
  const { ir, fns } = compile(`
    <div data-sn-state="{ sel: 1, other: 2, rows: [{id: 1, g: 'a'}, {id: 2, g: 'b'}] }">
      <template data-sn-for="(r, i) in rows">
        <li data-sn-class="{active: r.id === sel, odd: i % 2 === 1, same: r.id === r.g, flag: sel !== r.g, loose: r.id == sel}"
            data-sn-attr="{'aria-selected': sel === r.id ? 'true' : 'false'}" data-sn-show="r.id !== other"></li>
      </template>
      <p data-sn-class="{on: sel === 1}"></p>
    </div>`);
  const li = ir.templates[0]!.nodes[0]!;
  const by = (n: string) => li.b.find((b) => b.n === n)!;
  expect(by('active').s).toEqual({ r: expect.any(Number), o: expect.any(Number), d: ['$s0.sel'] });
  expect(fns[by('active').s!.r]).toBe('($) => ($.r.id)');
  expect(fns[by('active').s!.o]).toBe('($) => ($.$s0.sel)');
  expect(by('odd').s).toBeUndefined(); // `i % 2` against a literal: the outer side depends on nothing
  expect(by('same').s).toBeUndefined(); // both sides read the row
  expect(by('flag').s).toEqual({ r: expect.any(Number), o: expect.any(Number), d: ['$s0.sel'], x: 1 });
  expect(by('loose').s).toBeUndefined(); // `==` is not an index lookup
  expect(by('aria-selected').s).toBeUndefined(); // a ternary around the comparison
  expect(li.b.find((b) => b.k === 'show')!.s).toEqual({ r: expect.any(Number), o: expect.any(Number), d: ['$s0.other'], x: 1 });
  // outside a row there is no selection
  expect(ir.roots.find((n) => n.tag === 'p')!.b[0]!.s).toBeUndefined();
});


test('selection over a resource, an outer loop variable as the outer side, and both sides changing in one flush', async () => {
  const { root, flush, settle } = await render(`
    <sn-resource name="items" src="/api/items" key="id"></sn-resource>
    <div data-sn-state="{ sel: 'b', groups: [{pick: 1}, {pick: 2}] }">
      <template data-sn-for="it in items"><b data-sn-class="{on: it.code === sel}" data-sn-text="it.code"></b></template>
      <template data-sn-for="g in groups"><section><template data-sn-for="n in [1, 2, 3]" data-sn-key="n"><i data-sn-class="{on: n === g.pick}" data-sn-text="n"></i></template></section></template>
      <button id="c" data-sn-on-click="sel = 'c'">c</button>
      <button id="g" data-sn-on-click="groups[1].pick = 3">g</button>
      <button id="both" data-sn-on-click="sel = 'a'; merge(items[0], {code: 'z'})">both</button>
    </div>`, { requests: mockRequests({ 'GET /api/items': [{ id: 1, code: 'a' }, { id: 2, code: 'b' }, { id: 3, code: 'c' }] }) });
  const click = (id: string) => (root.querySelector('#' + id) as HTMLElement).click();
  const on = (s: string) => [...root.querySelectorAll(s)].filter((e) => e.classList.contains('on')).map((e) => e.textContent);
  await settle();
  expect(on('b')).toEqual(['b']);
  expect(on('section:nth-of-type(1) i')).toEqual(['1']);
  expect(on('section:nth-of-type(2) i')).toEqual(['2']);
  click('c');
  await flush();
  expect(on('b')).toEqual(['c']);
  // the same value again: nothing changes
  click('c');
  await flush();
  expect(on('b')).toEqual(['c']);
  click('g');
  await flush();
  expect(on('section:nth-of-type(1) i')).toEqual(['1']);
  expect(on('section:nth-of-type(2) i')).toEqual(['3']);
  // the selection moves to the row whose row side changes in the same flush: the rows render in full
  click('both');
  await settle();
  expect([...root.querySelectorAll('b')].map((e) => e.textContent)).toEqual(['z', 'b', 'c']);
  expect(on('b')).toEqual([]);
});

test('a selection follows its outer side while something waits in a closed dialog (the index is not used then: every row renders)', async () => {
  // Caley's month picker: `selected: pg.month_number === i + 1` on the options kept November after the month changed,
  // on a page whose closed dialogs have bindings. The rows were then reached only through `rowsOf()`, which lists
  // the rows that changes written through a row index name: none here, so no row was rendered
  const { root, flush } = await render(`
    <div data-sn-state="{ sel: 1, n: 0, xs: [1, 2, 3] }">
      <ul><template data-sn-for="x in xs" data-sn-key="x"><li data-sn-class="{ on: x === sel }" data-sn-text="x"></li></template></ul>
      <select><template data-sn-for="(x, i) in xs" data-sn-key="i"><option data-sn-attr="{ value: String(x), selected: sel === i + 1 }" data-sn-text="x"></option></template></select>
      <dialog><b data-sn-text="n"></b></dialog>
      <button id="a" data-sn-on-click="sel = 2">2</button><button id="b" data-sn-on-click="sel = 3">3</button>
    </div>`);
  const on = () => [...root.querySelectorAll('li.on')].map((x) => x.textContent);
  expect([on(), root.querySelector('select')!.value]).toEqual([['1'], '1']);
  root.querySelector<HTMLElement>('#a')!.click();
  await flush();
  expect([on(), root.querySelector('select')!.value]).toEqual([['2'], '2']);
  root.querySelector<HTMLElement>('#b')!.click();
  await flush();
  expect([on(), root.querySelector('select')!.value]).toEqual([['3'], '3']);
});
