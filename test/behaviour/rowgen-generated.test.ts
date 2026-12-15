// Generated rows (src/lean/generate.ts `genRow`, rt.ts `list`): a simple template of one element gets code of its own
// for its rows (its bound nodes on the row's record, one update function, its handlers once per template), and dispatch
// runs a row's handlers as if each of its elements had them in its `$h`. Each test here runs twice, rows generated and
// rows the table's (`SN_ROWGEN=0`), with the same expectations: the generated path must behave as the table path does.
// Each also checks which one it ran (the page's `rg` flag: some template of it generated).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from '../../src/testing/index.js';

type App = Awaited<ReturnType<typeof render>>;
const g = globalThis as any;

/**
 * `go` on `html` rendered with rows generated and with the table's; `gen: false`: a shape the generator leaves to the
 * table (both runs are the table's then)
 */
function both(name: string, html: string, go: (a: App, mode: 'generated' | 'table') => Promise<void>, o: { gen?: boolean; dev?: boolean } = {}) {
  for (const mode of ['generated', 'table'] as const) test(`${name} [${mode}]`, async () => {
    const was = process.env.SN_ROWGEN;
    process.env.SN_ROWGEN = mode == 'table' ? '0' : 'all';
    try {
      const a = await render(html, o.dev === false ? { dev: false } : {});
      expect(g.__snNo_rg ? 'table' : 'generated').toBe(mode == 'generated' && o.gen !== false ? 'generated' : 'table');
      await go(a, mode);
    } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
  });
}

let warn: ReturnType<typeof vi.spyOn>, error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { warn.mockRestore(); error.mockRestore(); });
const said = (spy: typeof warn, part: string) => spy.mock.calls.filter((c: unknown[]) => String(c[0]).includes(part)).map((c: unknown[]) => String(c[0]).replace(/ threw: .*/s, ''));

const texts = (root: HTMLElement, sel = 'li') => [...root.querySelectorAll(sel)].map((e) => e.textContent!.replace(/\s+/g, ' ').trim());
const fire = (el: Element, e: Event) => { el.dispatchEvent(e); };
const key = (el: Element, k: string, type = 'keydown') => fire(el, new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));

// ---- what is generated, what stays the table's

both('text, a named class, several values on one node, `$el`, handlers: generated', `
  <div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}], sel: 0 }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-class="{on: r.id === sel, odd: r.id % 2}" data-sn-on-click="sel = r.id"><b data-sn-text="r.t + $el.localName"></b> <i data-sn-text="r.id"></i></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
  </div>`, async ({ root, flush }, mode) => {
  const li = () => [...root.querySelectorAll('li')].map((e) => e.className + '|' + e.textContent);
  expect(li()).toEqual(['odd|ab 1', '|bb 2']);
  (root.querySelectorAll('li i')[1] as HTMLElement).click();
  await flush();
  expect(li()).toEqual(['odd|ab 1', 'on|bb 2']);
  // nothing on the row's elements: no `$h` (the template's handlers)
  expect([...root.querySelectorAll('li, li *')].filter((e) => (e as any).$h).length).toBe(mode == 'generated' ? 0 : 2);
});

both('an action in a row: the table\'s', `
  <div data-sn-state="{ rows: [1] }">
    <ul><template data-sn-for="r in rows"><li><button data-sn-post="/api/x">go</button></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
  </div>`, async ({ root }) => { expect(texts(root)).toEqual(['go']); }, { gen: false });

both('rows of several nodes, a text run, a text after an element: the table\'s', `
  <div data-sn-state="{ rows: [{a: 1, b: 2}] }">
    <dl><template data-sn-for="r in rows"><dt data-sn-text="r.a"></dt><dd data-sn-text="r.b"></dd></template></dl>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
  </div>`, async ({ root }) => { expect(texts(root, 'dl')).toEqual(['12']); }, { gen: false });

both('rows inside <svg> (foreign content): the table\'s, and right', `
  <div data-sn-state="{ pts: [{x: 1}, {x: 2}], n: 0 }">
    <svg><template data-sn-for="p in pts"><circle data-sn-attr="{cx: p.x}" data-sn-on-click="n += p.x"></circle></template></svg>
    <p data-sn-text="n"></p>
    <button id="w" data-sn-on-click="pts = pts.slice()">w</button>
  </div>`, async ({ root, flush }) => {
  const cs = [...root.querySelectorAll('circle')];
  expect(cs.map((c) => c.getAttribute('cx'))).toEqual(['1', '2']);
  expect(cs.every((c) => c.parentNode === root.querySelector('svg'))).toBe(true);
  cs[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('2');
}, { gen: false });

both('a list at the top of a branch, its rows with handlers: generated (a row\'s element has its record, wherever it is)', `
  <div data-sn-state="{ show: true, rows: [1, 2], n: 0 }">
    <ul><template data-sn-if="show"><template data-sn-for="r in rows"><li data-sn-on-click="n += r" data-sn-text="r"></li></template></template></ul>
    <p data-sn-text="n"></p>
    <button id="w" data-sn-on-click="rows = rows.slice(); show = !!show">w</button>
  </div>`, async ({ root, flush }) => {
  (root.querySelectorAll('li')[1] as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('2');
  (root.querySelector('#w') as HTMLElement).click();
  await flush();
  for (const li of root.querySelectorAll('li')) (li as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('5');
});

both('a list at the top of a branch, its rows without handlers: generated', `
  <div data-sn-state="{ show: true, rows: [1, 2] }">
    <ul><template data-sn-if="show"><template data-sn-for="r in rows"><li data-sn-text="r * 10"></li></template></template></ul>
    <button data-sn-on-click="rows = [...rows, 3]; show = !show">x</button>
  </div>`, async ({ root, flush }) => {
  expect(texts(root)).toEqual(['10', '20']);
  (root.querySelector('button') as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual([]);
  (root.querySelector('button') as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual(['10', '20', '30', '30']);
});

both('a row template written with white space around its element: generated, the white space kept between rows', `
  <div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}], log: [] }">
    <p>
      <template data-sn-for="r in rows" data-sn-key="r.id">
        <a data-sn-href="/x/{r.id}" data-sn-class="{ on: r.id == 2 }" data-sn-on-click="$event.preventDefault(); log.push('a' + r.id)"><b data-sn-text="r.t" data-sn-on-click="log.push('b' + r.id)"></b></a>
      </template>
    </p>
    <button id="w" data-sn-on-click="rows = [rows[2], rows[0], { id: 4, t: 'd' }]">w</button>
    <i data-sn-text="log.join(',')"></i>
  </div>`, async ({ root, flush }) => {
  const p = root.querySelector('p')!;
  const see = () => p.innerHTML.replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ').trim();
  expect(see()).toBe('<a href="/x/1"><b>a</b></a> <a href="/x/2" class="on"><b>b</b></a> <a href="/x/3"><b>c</b></a>');
  (p.querySelectorAll('b')[1] as HTMLElement).click();
  await flush();
  (root.querySelector('#w') as HTMLElement).click();
  await flush();
  expect(see()).toBe('<a href="/x/3"><b>c</b></a> <a href="/x/1"><b>a</b></a> <a href="/x/4"><b>d</b></a>');
  (p.querySelectorAll('a')[2] as HTMLElement).click();
  await flush();
  // (a click ends at the nearest element with a handler for it)
  expect(root.querySelector('i')!.textContent).toBe('b2,a4');
  // (the text nodes between rows: each row's own, which go and move with it)
  expect([...p.childNodes].filter((n) => n.nodeType == 3 && !n.textContent!.trim()).length).toBeGreaterThanOrEqual(6);
});

both('white space around the row element, a production build', `
  <div data-sn-state="{ rows: [1, 2] }">
    <ul>
      <template data-sn-for="r in rows">
        <li data-sn-text="r" data-sn-on-click="rows = rows.concat(r * 10)"></li>
      </template>
    </ul>
  </div>`, async ({ root, flush }) => {
  (root.querySelectorAll('li')[1] as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual(['1', '2', '20']);
}, { dev: false });

both('an `$el` value written again at each update (a new scope with `$el` per update on the generated path)', `
  <div data-sn-state="{ rows: [{id: 1, t: 'a'}, {id: 2, t: 'b'}] }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-k="x"><b data-k="y" data-sn-text="r.t + $el.dataset.k + $el.parentNode.dataset.k"></b></li></template></ul>
    <button id="w" data-sn-on-click="rows.forEach((r) => r.t += r.t)">w</button>
  </div>`, async ({ root, flush }) => {
  expect(texts(root)).toEqual(['ayx', 'byx']);
  for (const want of [['aayx', 'bbyx'], ['aaaayx', 'bbbbyx'], ['aaaaaaaayx', 'bbbbbbbbyx']]) {
    (root.querySelector('#w') as HTMLElement).click();
    await flush();
    expect(texts(root)).toEqual(want);
  }
});

// ---- dispatch: as if each element of the row had its handlers

both('nested handlers in a row: the nearest handles a click, its row element does not', `
  <div data-sn-state="{ rows: [1, 2], log: [] }" data-sn-on-click="log.push('outer')">
    <ul><template data-sn-for="r in rows"><li data-sn-on-click="log.push('row ' + r)"><b><i data-sn-on-click="log.push('i ' + r)">x</i></b><s>y</s></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  (root.querySelectorAll('li i')[1] as HTMLElement).click();
  await flush();
  (root.querySelectorAll('li s')[0] as HTMLElement).click();
  await flush();
  (root.querySelector('p') as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('i 2,row 1,outer');
});

both('a key event goes on up: inner filter, row element, an outer element; one that prevents it stops it', `
  <div data-sn-state="{ rows: [1, 2], log: [] }" data-sn-on-keydown="log.push('outer ' + $event.key)">
    <ul><template data-sn-for="r in rows"><li data-sn-on-keydown="log.push('row ' + r)"><input data-sn-on-keydown-enter="log.push('enter ' + r)"><input class="p" data-sn-on-keydown="$event.preventDefault(); log.push('stop ' + r)"></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  const ins = root.querySelectorAll('li input');
  key(ins[0]!, 'Enter');
  await flush();
  key(ins[2]!, 'a');
  await flush();
  key(ins[3]!, 'b');
  await flush();
  // (a matched key filter ends a key event there; an element's plain handler lets it go on up)
  expect(root.querySelector('p')!.textContent).toBe('enter 1,row 2,outer a,stop 2');
});

both('a bubbling custom event goes on up until a handler prevents it; one that does not bubble stops at the first', `
  <div data-sn-state="{ rows: [1], log: [] }" data-sn-on-ping="log.push('outer')">
    <ul><template data-sn-for="r in rows"><li data-sn-on-ping="log.push('row'); $event.detail && $event.preventDefault()"><b data-sn-on-ping="log.push('b')"><i>x</i></b></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  const i = root.querySelector('li i')!;
  fire(i, new CustomEvent('ping', { bubbles: true, cancelable: true, detail: 0 }));
  await flush();
  fire(i, new CustomEvent('ping', { bubbles: true, cancelable: true, detail: 1 }));
  await flush();
  fire(root.querySelector('li b')!, new CustomEvent('ping', { bubbles: false, cancelable: true }));
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('b,row,outer,b,row,b');
});

both('handlers get their element (`$el`), the event and the row; a debounced one keeps its timers on its element', `
  <div data-sn-state="{ rows: [{id: 1}, {id: 2}], log: [] }">
    <ul><template data-sn-for="r in rows"><li><button data-sn-on-click="log.push($el.localName + r.id + $event.type)">b</button><input data-sn-on-input="log.push('typed ' + r.id)" data-sn-debounce-input="100"></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush, advance }) => {
  (root.querySelectorAll('li button')[1] as HTMLElement).click();
  await flush();
  const [a, b] = [...root.querySelectorAll('li input')];
  a!.dispatchEvent(new Event('input', { bubbles: true }));
  await advance(50);
  a!.dispatchEvent(new Event('input', { bubbles: true }));
  b!.dispatchEvent(new Event('input', { bubbles: true }));
  await advance(150);
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('button2click,typed 1,typed 2');
  expect((a as any).$t).toBeInstanceOf(Map);
});

both('a click after the row\'s text nodes were replaced, split and wrapped (a translation extension)', `
  <div data-sn-state="{ rows: [{id: 1, t: 'one'}, {id: 2, t: 'two'}], log: [] }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li>Item <b data-sn-text="r.t"></b> and <button data-sn-on-click="log.push(r.id)">x</button> end</li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  for (const li of root.querySelectorAll('li')) {
    // every text node of the row wrapped in a <font>, as Google Translate does
    const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT), ts: Text[] = [];
    for (let n; (n = w.nextNode());) ts.push(n as Text);
    for (const t of ts) { const f = document.createElement('font'); t.replaceWith(f); f.append(t); t.splitText(1); }
  }
  (root.querySelectorAll('li button')[1] as HTMLElement).click();
  await flush();
  (root.querySelectorAll('li button font')[0] as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('2,1');
});

both('a row\'s handler in a row the list re-rendered, moved and kept; rows added later', `
  <div data-sn-state="{ rows: [{id: 1}, {id: 2}, {id: 3}], log: [] }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-on-click="log.push(r.id)" data-sn-text="r.id"></li></template></ul>
    <button id="rev" data-sn-on-click="rows = [...rows].reverse().concat([{id: rows.length + 1}])">rev</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  (root.querySelector('#rev') as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual(['3', '2', '1', '4']);
  for (const li of root.querySelectorAll('li')) (li as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('3,2,1,4');
});

both('two lists and a static row in one parent: each row answers with its own list\'s handler, its parent holds nothing', `
  <div data-sn-state="{ on: true, a: [1, 2], b: [7], log: [] }">
    <ul><li class="x" data-sn-on-click="log.push('x')">x</li><template data-sn-for="r in a"><li data-sn-on-click="log.push('a' + r)" data-sn-text="r"></li></template><template data-sn-for="r in b"><li data-sn-on-click="log.push('b' + r)" data-sn-text="r"></li></template></ul>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }, mode) => {
  const ul = root.querySelector('ul') as any;
  expect(Object.keys(ul).filter((k) => k[0] == '$')).toEqual([]);
  expect((root.querySelectorAll('li')[1] as any).$r ? 'generated' : 'table').toBe(mode);
  for (const li of root.querySelectorAll('li')) (li as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('x,a1,a2,b7');
});

// ---- each kind of value binding a generated row writes (through the writer the table's binder calls)

both('attributes: plain, a URL the build cannot judge, a relative URL, a form control\'s state', `
  <div data-sn-state="{ rows: [{id: 1, u: 'https://a.example/x', on: true, v: 'p'}, {id: 2, u: 'javascript:alert(1)', on: false, v: null}] }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-attr="{ title: r.id > 1 ? 'two' : null, 'aria-busy': r.on }"><a data-sn-attr="{ href: r.u }"></a><a class="rel" data-sn-href="/p/{r.id}"></a><input type="checkbox" data-sn-attr="{ checked: r.on }"><input class="t" data-sn-attr="{ value: r.v }"></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.map((r) => ({ ...r, on: !r.on, u: r.id == 2 ? 'https://b.example/' : r.u, v: r.v ? null : 'q' }))">w</button>
  </div>`, async ({ root, flush }) => {
  const see = () => [...root.querySelectorAll('li')].map((li) => [li.getAttribute('title'), li.getAttribute('aria-busy'), li.querySelector('a')!.getAttribute('href'),
    li.querySelector('a.rel')!.getAttribute('href'), (li.querySelector('input') as HTMLInputElement).checked, (li.querySelector('input.t') as HTMLInputElement).value].join('|'));
  expect(see()).toEqual(['||https://a.example/x|/p/1|true|p', 'two|||/p/2|false|']);
  (root.querySelector('#w') as HTMLElement).click();
  await flush();
  expect(see()).toEqual(['||https://a.example/x|/p/1|false|', 'two||https://b.example/|/p/2|true|q']);
});

both('show, one style property, a group of style properties', `
  <div data-sn-state="{ rows: [{id: 1, s: true, c: 'red', w: 3}, {id: 2, s: false, c: null, w: 0}] }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-show="r.s" data-sn-style="{ color: r.c }"><b data-sn-style="{ width: r.w + 'px', height: r.w ? r.w + 'em' : null }">x</b></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.map((r) => ({ ...r, s: !r.s, c: r.c ? null : 'blue', w: r.w + 1 }))">w</button>
  </div>`, async ({ root, flush }) => {
  const see = () => [...root.querySelectorAll('li')].map((li) => [li.hidden, li.style.color, (li.firstChild as HTMLElement).style.width, (li.firstChild as HTMLElement).style.height].join('|'));
  expect(see()).toEqual(['false|red|3px|3em', 'true||0px|']);
  (root.querySelector('#w') as HTMLElement).click();
  await flush();
  expect(see()).toEqual(['true||4px|4em', 'false|blue|1px|1em']);
});

both('a property (`data-sn-with`), written when its value changes', `
  <div data-sn-state="{ rows: [{id: 1, p: 'a'}, {id: 2, p: undefined}], n: 0 }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li><x-p data-sn-with="{ item: r.p, value: r.p }"></x-p></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.map((r) => ({ ...r, p: r.id == 1 ? 'b' : r.p }))">w</button>
  </div>`, async ({ root, flush }) => {
  const see = () => [...root.querySelectorAll('x-p')].map((e: any) => String(e.item) + '|' + String(e.value) + '|' + ('item' in e));
  // (undefined where the element has no such property: nothing written, as the table's binder)
  expect(see()).toEqual(['a|a|true', 'undefined|undefined|false']);
  (root.querySelector('#w') as HTMLElement).click();
  await flush();
  expect(see()).toEqual(['b|b|true', 'undefined|undefined|false']);
});

// ---- the row itself

both('updates: one row\'s value, the index moving, a computed list, an item changed in place', `
  <div data-sn-state="{ rows: [{id: 1, n: 0}, {id: 2, n: 0}, {id: 3, n: 0}] }">
    <ul><template data-sn-for="(r, i) in rows" data-sn-key="r.id"><li data-sn-class="{first: i === 0}" data-sn-text="i + ':' + r.id + ':' + r.n"></li></template></ul>
    <ol><template data-sn-for="r in rows.filter((x) => x.n % 2 == 0)"><li data-sn-text="r.id + '/' + r.n"></li></template></ol>
    <button id="one" data-sn-on-click="rows[1].n++">one</button>
    <button id="mv" data-sn-on-click="rows = [rows[2], rows[0], rows[1]]">mv</button>
    <button id="all" data-sn-on-click="rows.forEach((r) => r.n += 2)">all</button>
  </div>`, async ({ root, flush }) => {
  const ul = () => [...root.querySelectorAll('ul li')].map((e) => e.className + e.textContent);
  const ol = () => texts(root, 'ol li');
  expect(ul()).toEqual(['first0:1:0', '1:2:0', '2:3:0']);
  (root.querySelector('#one') as HTMLElement).click();
  await flush();
  expect(ul()).toEqual(['first0:1:0', '1:2:1', '2:3:0']);
  expect(ol()).toEqual(['1/0', '3/0']);
  (root.querySelector('#mv') as HTMLElement).click();
  await flush();
  expect(ul()).toEqual(['first0:3:0', '1:1:0', '2:2:1']);
  (root.querySelector('#all') as HTMLElement).click();
  await flush();
  expect(ul()).toEqual(['first0:3:2', '1:1:2', '2:2:3']);
  expect(ol()).toEqual(['3/2', '1/2']);
});

both('keys: a key function, key fields, none, the same key twice, plain values', `
  <div data-sn-state="{ a: [{id: 1, t: 'x'}, {id: 1, t: 'y'}], v: ['p', 'p', 'q'] }">
    <ul class="a"><template data-sn-for="r in a" data-sn-key="r.id"><li data-sn-text="r.t"></li></template></ul>
    <ul class="v"><template data-sn-for="s in v"><li data-sn-text="s"></li></template></ul>
    <button data-sn-on-click="a = [a[1], a[0], {id: 2, t: 'z'}]; v = ['q', 'p']">go</button>
  </div>`, async ({ root, flush }) => {
  expect(texts(root, '.a li')).toEqual(['x', 'y']);
  expect(texts(root, '.v li')).toEqual(['p', 'p', 'q']);
  (root.querySelector('button') as HTMLElement).click();
  await flush();
  expect(texts(root, '.a li')).toEqual(['y', 'x', 'z']);
  expect(texts(root, '.v li')).toEqual(['q', 'p']);
});

// (`$el` in a `data-sn-for` itself is an error, SN213: the list's `E` form, generate.ts, has no markup that reaches it)

both('rows in a closed dialog render when it opens', `
  <div data-sn-state="{ rows: [1, 2], n: 0 }">
    <button id="o" data-sn-on-click="openDialog('d')">o</button>
    <dialog id="d"><ul><template data-sn-for="r in rows"><li data-sn-text="r + n" data-sn-on-click="n++"></li></template></ul></dialog>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
  </div>`, async ({ root, flush }) => {
  (root.querySelector('#o') as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual(['1', '2']);
  (root.querySelectorAll('li')[0] as HTMLElement).click();
  await flush();
  expect(texts(root)).toEqual(['2', '3']);
});

both('a binding that throws in a dev build: warning 6 names it, the rest of the row and the other rows render', `
  <div data-sn-state="{ rows: [{id: 1, o: {t: 'a'}}, {id: 2, o: null}] }">
    <ul><template data-sn-for="r in rows"><li data-sn-class="{bad: !r.o}"><b data-sn-text="r.o.t"></b><i data-sn-text="r.id"></i></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
  </div>`, async ({ root }) => {
  expect([...root.querySelectorAll('li')].map((e) => e.className + '|' + e.textContent)).toEqual(['|a1', 'bad|2']);
  expect(said(warn, 'threw')).toEqual([expect.stringMatching(/^sinter: binding `text` on <b> at \/test\/page\.html:3:\d+$/)]);
});

both('a binding that throws in a production build: it fails alone, the rest of the row and the other rows render', `
  <div data-sn-state="{ rows: [{id: 1, o: {t: 'a'}}, {id: 2, o: null}], more: [] }">
    <ul><template data-sn-for="r in rows"><li><b data-sn-text="r.o.t"></b><i data-sn-text="r.id"></i></li></template></ul>
    <button data-sn-on-click="rows = [{id: 3, o: {t: 'c'}}]">fix</button>
  </div>`, async ({ root, flush }) => {
  const before = texts(root);
  (root.querySelector('button') as HTMLElement).click();
  await flush();
  // (as a dev build's rows, without the warning: every row, the failing binding's element without its value)
  expect([before, texts(root)]).toEqual([['a1', '2'], ['c3']]);
}, { dev: false });

both('a handler that throws: reported, the event handled (it stops there)', `
  <div data-sn-state="{ rows: [1], log: [] }" data-sn-on-click="log.push('outer')">
    <ul><template data-sn-for="r in rows"><li data-sn-on-click="log.push('row')"><b data-sn-on-click="null.x">x</b></li></template></ul>
    <button id="w" data-sn-on-click="rows = rows.slice()">w</button>
    <p data-sn-text="log.join(',')"></p>
  </div>`, async ({ root, flush }) => {
  (root.querySelector('li b') as HTMLElement).click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('');
  expect(said(error, 'threw')).toEqual([expect.stringMatching(/^sinter: handler at \/test\/page\.html:3:\d+$/)]);
});

// (one bit of a 32-bit mask per value: 32 values generated, the 32nd on the sign bit; 33 left to the table)
const many = (n: number) => `
  <div data-sn-state="{ rows: [{${Array.from({ length: n }, (_, i) => `v${i}: ${i}`).join(', ')}}] }">
    <ul><template data-sn-for="r in rows"><li>${Array.from({ length: n }, (_, i) => `<i data-sn-text="r.v${i}"></i>`).join('')}</li></template></ul>
    <button data-sn-on-click="rows[0].v${n - 1} = 'x'">go</button>
    <button data-sn-on-click="rows[0].v${n - 1} = 'z'; rows[0].v2 = 'y'">two</button>
  </div>`;
for (const n of [32, 33]) both(`${n} value bindings in a row: the last on its own bit, each still right`, many(n), async ({ root, flush }) => {
  const is = () => [...root.querySelectorAll('li i')].map((e) => e.textContent).join(',');
  expect(is()).toBe(Array.from({ length: n }, (_, i) => i).join(','));
  (root.querySelectorAll('button')[0] as HTMLElement).click();
  await flush();
  expect(is()).toBe(Array.from({ length: n }, (_, i) => (i == n - 1 ? 'x' : i)).join(','));
  (root.querySelectorAll('button')[1] as HTMLElement).click();
  await flush();
  expect(is()).toBe(Array.from({ length: n }, (_, i) => (i == n - 1 ? 'z' : i == 2 ? 'y' : i)).join(','));
}, { gen: n <= 32 });
