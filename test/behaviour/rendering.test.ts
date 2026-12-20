import { afterEach, expect, test, vi } from 'vitest';
import { configure } from '../../src/index.js';
import { render, mockRequests } from '../../src/testing/index.js';

afterEach(() => configure({ request: [], onError: null, sessionProbe: null, locale: null }));

const input = (el: HTMLInputElement, value: string, type = 'input') => {
  el.value = value;
  el.dispatchEvent(new Event(type, { bubbles: true }));
};

test('text, show, attr, class and style bindings follow state', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ name: 'Ada', on: false, w: 10 }">
      <p data-sn-text="name" data-sn-class="{active: on}" data-sn-style="{width: w + 'px', '--c': on ? 'red' : null}"></p>
      <a data-sn-attr="{href: '/u/' + name, title: on && 'yes'}" data-sn-show="on">x</a>
      <button data-sn-on-click="on = !on; name = name + '!'; w++">toggle</button>
    </div>`);
  const p = root.querySelector('p')!;
  const a = root.querySelector('a')!;
  expect(p.textContent).toBe('Ada');
  expect(p.classList.contains('active')).toBe(false);
  expect(p.style.getPropertyValue('width')).toBe('10px');
  expect(a.hidden).toBe(true);
  expect(a.getAttribute('href')).toBe('/u/Ada');
  expect(a.hasAttribute('title')).toBe(false);

  root.querySelector('button')!.click();
  await flush();
  expect(p.textContent).toBe('Ada!');
  expect(p.classList.contains('active')).toBe(true);
  expect(p.style.getPropertyValue('width')).toBe('11px');
  expect(p.style.getPropertyValue('--c')).toBe('red');
  expect(a.hidden).toBe(false);
  expect(a.getAttribute('title')).toBe('yes');
});

test('text-like models update on input, others on change', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ q: 'a', n: 1, ok: true, tags: ['x'], pick: 'b', many: ['1'] }">
      <input id="q" data-sn-model="q">
      <input id="n" type="number" data-sn-model="n">
      <input id="ok" type="checkbox" data-sn-model="ok">
      <input id="tx" type="checkbox" value="x" data-sn-model="tags">
      <input id="ty" type="checkbox" value="y" data-sn-model="tags">
      <input id="ra" type="radio" name="r" value="a" data-sn-model="pick">
      <input id="rb" type="radio" name="r" value="b" data-sn-model="pick">
      <select id="m" multiple data-sn-model="many"><option>1</option><option>2</option></select>
      <output data-sn-text="JSON.stringify({q, n, ok, tags, pick, many})"></output>
    </div>`);
  const $ = <T extends Element>(s: string) => root.querySelector(s) as unknown as T;
  const out = () => JSON.parse($<HTMLElement>('output').textContent!);
  expect($<HTMLInputElement>('#q').value).toBe('a');
  expect($<HTMLInputElement>('#ok').checked).toBe(true);
  expect($<HTMLInputElement>('#tx').checked).toBe(true);
  expect($<HTMLInputElement>('#ty').checked).toBe(false);
  expect($<HTMLInputElement>('#rb').checked).toBe(true);

  input($('#q'), 'abc');
  input($('#n'), '', 'change');
  const ok = $<HTMLInputElement>('#ok'); ok.checked = false; ok.dispatchEvent(new Event('change', { bubbles: true }));
  const ty = $<HTMLInputElement>('#ty'); ty.checked = true; ty.dispatchEvent(new Event('change', { bubbles: true }));
  const ra = $<HTMLInputElement>('#ra'); ra.checked = true; ra.dispatchEvent(new Event('change', { bubbles: true }));
  const m = $<HTMLSelectElement>('#m'); m.options[0]!.selected = false; m.options[1]!.selected = true; m.dispatchEvent(new Event('change', { bubbles: true }));
  await flush();
  expect(out()).toEqual({ q: 'abc', n: null, ok: false, tags: ['x', 'y'], pick: 'a', many: ['2'] });
});

test('keyed lists keep nodes, reorder and remove rows', async () => {
  const { root, flush, app } = await render(`
    <ul data-sn-state="{ items: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}] }">
      <template data-sn-for="(it, i) in items"><li data-sn-text="i + ':' + it.t"></li></template>
      <button data-sn-on-click="items.reverse()">rev</button>
      <button id="del" data-sn-on-click="items.splice(0, 1)">del</button>
      <button id="edit" data-sn-on-click="items.forEach(x => x.t = x.t.toUpperCase())">up</button>
    </ul>`);
  const lis = () => [...root.querySelectorAll('li')];
  const before = lis();
  expect(before.map((l) => l.textContent)).toEqual(['0:a', '1:b', '2:c']);
  root.querySelector('button')!.click();
  await flush();
  expect(lis().map((l) => l.textContent)).toEqual(['0:c', '1:b', '2:a']);
  expect(lis()[0]).toBe(before[2]);
  root.querySelector<HTMLElement>('#del')!.click();
  await flush();
  expect(lis().map((l) => l.textContent)).toEqual(['0:b', '1:a']);
  root.querySelector<HTMLElement>('#edit')!.click();
  await flush();
  expect(lis().map((l) => l.textContent)).toEqual(['0:B', '1:A']);
  // the list stays in place before the buttons
  expect(root.querySelector('ul')!.lastElementChild!.id).toBe('edit');
  expect(app).toBeDefined();
});

test('swapping two rows moves only them: adjacent or apart, rows of several nodes, rows after them', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ items: [1, 2, 3, 4, 5].map((id) => ({ id })) }">
      <section><template data-sn-for="(it, i) in items" data-sn-key="it.id"><h3 data-sn-text="it.id"></h3><p data-sn-text="i"></p></template></section>
      <button id="far" data-sn-on-click="items.splice(1, 1, items.splice(3, 1, items[1])[0])">far</button>
      <button id="near" data-sn-on-click="items.splice(0, 1, items.splice(1, 1, items[0])[0])">near</button>
    </div>`);
  const text = () => [...root.querySelectorAll('section > :not(template)')].map((e) => e.textContent).join(' ');
  const h3 = () => [...root.querySelectorAll('h3')];
  const before = h3();
  root.querySelector<HTMLElement>('#far')!.click();
  await flush();
  // ids 2 and 4 traded places; each row's index follows; the nodes are the same
  expect(text()).toBe('1 0 4 1 3 2 2 3 5 4');
  expect(h3()).toEqual([before[0], before[3], before[2], before[1], before[4]]);
  root.querySelector<HTMLElement>('#near')!.click();
  await flush();
  expect(text()).toBe('4 0 1 1 3 2 2 3 5 4');
  expect(h3()).toEqual([before[3], before[0], before[2], before[1], before[4]]);
  // the list stays in place before what follows it
  expect(root.querySelector('section')!.lastElementChild!.tagName).toBe('P');
});

test('a list of strings or numbers keys by value and occurrence: duplicates reorder, insert and remove with no key and no warning', async () => {
  const { root, flush, warnings } = await render(`
    <div data-sn-state="{ xs: ['a', 'a', 'b'] }">
      <ul><template data-sn-for="(x, i) in xs"><li data-sn-state="{ n: 0 }"><b data-sn-text="'' + i + x + n"></b><button data-sn-on-click="n++">+</button></li></template></ul>
      <button id="rev" data-sn-on-click="xs.reverse()">rev</button>
      <button id="ins" data-sn-on-click="xs.splice(1, 0, 'a', 'c')">ins</button>
      <button id="del" data-sn-on-click="xs.splice(xs.indexOf('a'), 1)">del</button>
      <button id="mix" data-sn-on-click="xs = [1, '1', 1, 'b']">mix</button>
    </div>`, { strict: true });
  const lis = () => [...root.querySelectorAll('li')];
  const text = () => lis().map((l) => l.querySelector('b')!.textContent).join(' ');
  const [a0, a1, b] = lis();
  expect(text()).toBe('0a0 1a0 2b0');
  // a row's own state counts the first `a`'s clicks
  a0!.querySelector('button')!.click();
  await flush();
  expect(text()).toBe('0a1 1a0 2b0');
  // reversed: `b`, then the `a`s, the first `a` (its state with it) still the first one
  root.querySelector<HTMLElement>('#rev')!.click();
  await flush();
  expect(text()).toBe('0b0 1a1 2a0');
  expect(lis()).toEqual([b, a0, a1]);
  // `b a a` → `b a c a a`: one new `a` (the last occurrence) and a `c`; the rows there keep their nodes
  root.querySelector<HTMLElement>('#ins')!.click();
  await flush();
  expect(text()).toBe('0b0 1a1 2c0 3a0 4a0');
  expect(lis()[0]).toBe(b);
  expect(lis()[1]).toBe(a0);
  expect(lis()[3]).toBe(a1);
  // removing the first `a`: the last occurrence's row goes, the first keeps its state
  root.querySelector<HTMLElement>('#del')!.click();
  await flush();
  expect(text()).toBe('0b0 1c0 2a1 3a0');
  expect(lis()[2]).toBe(a0);
  expect(lis()[3]).toBe(a1);
  // a number and the same digits as a string are different rows; equal numbers twice are two rows
  root.querySelector<HTMLElement>('#mix')!.click();
  await flush();
  expect(text()).toBe('010 110 210 3b0');
  expect(lis()[3]).toBe(b);
  expect(warnings()).toEqual([]);
});

test('a resource\'s list of strings with duplicates needs no key', async () => {
  const requests = mockRequests({ 'GET /api/post': { tags: ['x', 'y', 'x'] } });
  const { root, settle, warnings } = await render(`
    <sn-resource name="post" src="/api/post"></sn-resource>
    <ul><template data-sn-for="t in post?.tags ?? []"><li data-sn-text="t"></li></template></ul>`, { requests, strict: true });
  await settle();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['x', 'y', 'x']);
  expect(warnings()).toEqual([]);
});

test('a list chosen between resources with the same key keys by it: a row in both stays when the choice changes', async () => {
  const requests = mockRequests({
    'GET /api/articles': { articles: [{ slug: 'a', t: 'A' }, { slug: 'b', t: 'B' }] },
    'GET /api/feed': { articles: [{ slug: 'b', t: 'B2' }, { slug: 'c', t: 'C' }] },
  });
  const { root, flush, settle, warnings } = await render(`
    <sn-resource name="articles" src="/api/articles" select="articles" key="slug"></sn-resource>
    <sn-resource name="feed" src="/api/feed" select="articles" key="slug"></sn-resource>
    <div data-sn-state="{ mine: false }" data-sn-let="{ list: mine ? feed : articles }">
      <ul><template data-sn-for="a in list"><li data-sn-text="a.t"></li></template></ul>
      <ol><template data-sn-for="a in (mine ? feed : articles).toSorted((x, y) => y.slug.localeCompare(x.slug))"><li data-sn-text="a.t"></li></template></ol>
      <button data-sn-on-click="mine = !mine">switch</button>
    </div>`, { requests, strict: true });
  await settle();
  const lis = (s: string) => [...root.querySelectorAll(`${s} li`)];
  const b = lis('ul')[1]!, sorted = lis('ol')[0]!;
  expect(lis('ul').map((l) => l.textContent)).toEqual(['A', 'B']);
  expect(lis('ol').map((l) => l.textContent)).toEqual(['B', 'A']);
  root.querySelector('button')!.click();
  await flush();
  expect(lis('ul').map((l) => l.textContent)).toEqual(['B2', 'C']);
  expect(lis('ul')[0]).toBe(b);
  expect(lis('ol').map((l) => l.textContent)).toEqual(['C', 'B2']);
  expect(lis('ol')[1]).toBe(sorted);
  expect(warnings()).toEqual([]);
});

test('if/else switch branches and nested lists render inside them', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ show: false, xs: ['a', 'b'] }">
      <template data-sn-if="show"><ol><template data-sn-for="x in xs" data-sn-key="x"><li data-sn-text="x"></li></template></ol></template>
      <template data-sn-else><p>hidden</p></template>
      <button data-sn-on-click="show = !show">t</button>
      <button id="add" data-sn-on-click="xs.push('c')">add</button>
    </div>`);
  expect(root.querySelector('p')?.textContent).toBe('hidden');
  expect(root.querySelector('ol')).toBeNull();
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('p')).toBeNull();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['a', 'b']);
  root.querySelector<HTMLElement>('#add')!.click();
  await flush();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['a', 'b', 'c']);
});

test('resources load, order, filter and expose $meta', async () => {
  const requests = mockRequests({
    'GET /api/people': { people: [{ id: 2, name: 'Bob' }, { id: 1, name: 'ada' }], total: 2 },
  });
  const { root, flush, settle } = await render(`
    <sn-resource name="people" src="/api/people" select="people" total="total" key="id" order="name"></sn-resource>
    <div data-sn-state="{ q: '' }">
      <input data-sn-model="q">
      <p data-sn-show="$meta.people.loading">loading</p>
      <span data-sn-text="$meta.people.total"></span>
      <ul><template data-sn-for="p in people.filter(p => p.name.toLowerCase().includes(q))"><li data-sn-text="p.name"></li></template></ul>
    </div>`, { requests });
  expect(root.querySelector('p')!.hidden).toBe(false);
  await settle();
  expect(root.querySelector('p')!.hidden).toBe(true);
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['ada', 'Bob']);
  expect(root.querySelector('span')!.textContent).toBe('2');
  input(root.querySelector('input')!, 'b');
  await flush();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Bob']);
});

test('state-dependent src refetches, latest wins, when gates loading', async () => {
  const requests = mockRequests({
    'GET /api/items': (call) => ({ items: [{ id: new URL(call.url, 'http://x').searchParams.get('q') }] }),
  });
  const { root, flush, settle } = await render(`
    <div data-sn-state="{ q: 'a', on: true }">
      <sn-resource name="items" src="/api/items?q={q}" select="items" key="id" when="on"></sn-resource>
      <input data-sn-model="q">
      <button data-sn-on-click="on = !on">t</button>
      <ul><template data-sn-for="it in items"><li data-sn-text="it.id"></li></template></ul>
    </div>`, { requests });
  await settle();
  expect(root.querySelector('li')!.textContent).toBe('a');
  input(root.querySelector('input')!, 'b');
  await flush();
  input(root.querySelector('input')!, 'c');
  await settle();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['c']);
  // two keystrokes in one pause: one request (see typing.test.ts)
  expect(requests.calls.map((c) => c.url)).toEqual(['/api/items?q=a', '/api/items?q=c']);
  root.querySelector('button')!.click();
  await settle();
  expect(root.querySelectorAll('li')).toHaveLength(0);
});

test('resources with the same src share one request', async () => {
  const requests = mockRequests({ 'GET /api/contacts': { a: [{ id: 1 }], b: [{ id: 2 }] } });
  const { root, settle } = await render(`
    <sn-resource name="a" src="/api/contacts" select="a" key="id"></sn-resource>
    <sn-resource name="b" src="/api/contacts" select="b" key="id"></sn-resource>
    <p data-sn-text="a.length + b.length"></p>`, { requests });
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('2');
  expect(requests.calls).toHaveLength(1);
});

test('embedded data replaces the first request', async () => {
  const requests = mockRequests({});
  const { root, settle } = await render(`<html><head>
    <script type="application/json" data-sn-resource="people">[{"id":1,"name":"Ada"}]</script></head><body>
    <sn-resource name="people" src="/api/people" key="id"></sn-resource>
    <ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul></body></html>`, { requests });
  await settle();
  expect(root.querySelector('li')!.textContent).toBe('Ada');
  expect(requests.calls).toHaveLength(0);
});

test('an empty placeholder (the server that fills it did not) is no data: the page requests it, with no warning; invalid JSON still warns', async () => {
  const requests = mockRequests({ 'GET /api/people': [{ id: 2, name: 'Grace' }], 'GET /api/tags': ['x'], 'GET /api/bad': ['y'] });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { root, settle } = await render(`<html><head>
      <script type="application/json" data-sn-resource="people"></script>
      <script type="application/json" data-sn-resource="tags">  </script>
      <script type="application/json" data-sn-resource="bad">{</script></head><body>
      <sn-resource name="people" src="/api/people" key="id"></sn-resource>
      <sn-resource name="tags" src="/api/tags"></sn-resource>
      <sn-resource name="bad" src="/api/bad"></sn-resource>
      <ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul><p data-sn-text="tags.length + bad.length"></p></body></html>`, { requests });
    await settle();
    expect(root.querySelector('li')!.textContent).toBe('Grace');
    expect(root.querySelector('p')!.textContent).toBe('2');
    expect(requests.calls.map((c) => c.url).sort()).toEqual(['/api/bad', '/api/people', '/api/tags']);
    const said = warn.mock.calls.map((c) => c.join(' '));
    expect(said.filter((m) => m.includes('not valid JSON'))).toHaveLength(1);
    expect(said.some((m) => m.includes('`people`') || m.includes('`tags`'))).toBe(false);
  } finally {
    warn.mockRestore();
  }
});

test('forms serialize to nested JSON; then writes the base and closes the dialog', async () => {
  const requests = mockRequests({
    'GET /api/people': [],
    'POST /api/people': (c) => ({ id: 7, ...(c.body as object) }),
  });
  const { root, settle } = await render(`
    <sn-resource name="people" src="/api/people" key="id"></sn-resource>
    <dialog open>
      <form data-sn-post="/api/people" data-sn-then="upsert(people, $result); closeDialog()">
        <input name="name" value="Ada">
        <input name="age" type="number" value="36">
        <input name="emails[0].value" value="a@x">
        <input name="vip" type="checkbox" checked>
        <input name="tags" type="checkbox" value="x" checked><input name="tags" type="checkbox" value="y">
        <input name="skip" disabled value="no">
        <button>Save</button>
      </form>
    </dialog>
    <ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul>`, { requests });
  await settle();
  root.querySelector('form')!.requestSubmit();
  await settle();
  expect(requests.calls.at(-1)!.body).toEqual({ name: 'Ada', age: 36, emails: [{ value: 'a@x' }], vip: true, tags: ['x'] });
  expect(root.querySelector('li')!.textContent).toBe('Ada');
  expect(root.querySelector('dialog')!.open).toBe(false);
});

test('block mode ignores re-triggers; aria-busy while pending', async () => {
  const requests = mockRequests({ 'POST /api/x': { ok: true } });
  const { root, flush, settle } = await render(`
    <form data-sn-post="/api/x" data-sn-body="{a: 1}"><button>go</button></form>`, { requests });
  const form = root.querySelector('form')!;
  form.requestSubmit();
  await flush();
  expect(form.getAttribute('aria-busy')).toBe('true');
  expect(root.querySelector('button')!.disabled).toBe(true);
  form.requestSubmit();
  await settle();
  expect(requests.calls).toHaveLength(1);
  expect(form.hasAttribute('aria-busy')).toBe(false);
  expect(root.querySelector('button')!.disabled).toBe(false);
});

test('queue sends every trigger in order; latest drops older waiting triggers', async () => {
  const requests = mockRequests({ 'PUT /api/q': null, 'PUT /api/l': null });
  const { root, flush, settle } = await render(`
    <div data-sn-state="{ n: 0 }">
      <button id="q" data-sn-put="/api/q" data-sn-body="{n: n}" data-sn-on-click="n++">q</button>
      <button id="l" data-sn-put="/api/l" data-sn-concurrency="latest" data-sn-body="{n: n}" data-sn-on-click="n++">l</button>
    </div>`, { requests });
  const q = root.querySelector<HTMLElement>('#q')!;
  for (let i = 0; i < 3; i++) { q.click(); await flush(); }
  await settle();
  // the plain handler on the same element runs before the action, so the body sees n already incremented
  expect(requests.calls.map((c) => c.body)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  const l = root.querySelector<HTMLElement>('#l')!;
  for (let i = 0; i < 3; i++) { l.click(); await flush(); }
  await settle();
  expect(requests.calls.slice(3).map((c) => c.body)).toEqual([{ n: 4 }, { n: 6 }]);
});

test('debounce delays the trigger', async () => {
  const requests = mockRequests({ 'PUT /api/s': {} });
  const { root, flush, advance } = await render(`
    <div data-sn-state="{ q: '' }">
      <input data-sn-model="q" data-sn-put="/api/s?q={q}" data-sn-trigger="input" data-sn-debounce="300">
    </div>`, { requests });
  const el = root.querySelector('input')!;
  input(el, 'a'); await flush();
  await advance(200);
  input(el, 'ab'); await flush();
  await advance(200);
  expect(requests.calls).toHaveLength(0);
  await advance(100);
  expect(requests.calls.map((c) => c.url)).toEqual(['/api/s?q=ab']);
});

test('debounce on a handler: the model updates at once, the handler once input pauses', async () => {
  // Caley's mail search: type into `q`, search with `query` 250 ms after the last keystroke
  const requests = mockRequests({ 'GET /api/search': [] });
  const { root, flush, advance, settle } = await render(`
    <div data-sn-state="{ q: '', query: '' }">
      <sn-resource name="results" src="/api/search?q={query}" when="query" key="id"></sn-resource>
      <input data-sn-model="q" data-sn-on-input="query = q.trim()" data-sn-debounce-input="250">
      <p data-sn-text="q + '|' + query + '|' + results.length"></p>
    </div>`, { requests });
  const el = root.querySelector('input')!;
  const p = () => root.querySelector('p')!.textContent;
  input(el, 'in'); await flush();
  expect(p()).toBe('in||0');
  await advance(200);
  input(el, 'inv '); await flush();
  await advance(200);
  expect(p()).toBe('inv ||0');
  expect(requests.calls).toHaveLength(0);
  await advance(50);
  await settle();
  expect(p()).toBe('inv |inv|0');
  expect(requests.calls.map((c) => c.url)).toEqual(['/api/search?q=inv']);
});

test('data-sn-debounce without a method is misplaced, and names the attribute a handler takes', async () => {
  const { compile } = await import('../../src/compiler/index.js');
  const d = compile('<div data-sn-state="{ q: 1 }"><p data-sn-text="q" data-sn-debounce="250"></p></div>', {
    file: '/p/x.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
  }).diagnostics.map((x) => `${x.code} ${x.message}`);
  expect(d).toEqual(['SN102 `data-sn-debounce` needs an action on the same element: a method attribute (`data-sn-post`, `-put`, …) or `data-sn-call`; a model waits with `data-sn-model-debounce`, a handler with `data-sn-debounce-<event>`']);
  const h = compile('<div data-sn-state="{ q: 1 }"><input data-sn-on-input="q = 2" data-sn-on-blur="q = 3" data-sn-debounce="250"></div>', {
    file: '/p/x.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
  }).diagnostics.map((x) => `${x.code} ${x.message}`);
  expect(h).toEqual(['SN102 `data-sn-debounce` delays an action\'s trigger, and this element has none; delay the handlers with `data-sn-debounce-input="250"`, `data-sn-debounce-blur="250"`']);
});

test('unhandled errors bubble as sn-error, then reach onError', async () => {
  const seen: string[] = [];
  configure({ onError: (e) => seen.push(`onError:${e.message}`) });
  const requests = mockRequests({ 'POST /api/a': { status: 422, body: { message: 'bad' } }, 'POST /api/b': { status: 500 } });
  const { root, settle } = await render(`
    <div data-sn-state="{ msg: '' }">
      <section data-sn-on-sn-error="msg = $event.detail.error.message; $event.preventDefault()">
        <button id="a" data-sn-post="/api/a">a</button>
      </section>
      <button id="b" data-sn-post="/api/b">b</button>
      <p data-sn-text="msg"></p>
    </div>`, { requests });
  root.querySelector<HTMLElement>('#a')!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('bad');
  root.querySelector<HTMLElement>('#b')!.click();
  await settle();
  expect(seen).toEqual(['onError:500']);
});

test('catch gets $error with status and body', async () => {
  const requests = mockRequests({ 'DELETE /api/x': { status: 409, body: { message: 'conflict' } } });
  const { root, settle } = await render(`
    <div data-sn-state="{ err: null }">
      <button data-sn-delete="/api/x" data-sn-catch="err = $error.status + ' ' + $error.message">x</button>
      <p data-sn-text="err"></p>
    </div>`, { requests });
  root.querySelector('button')!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('409 conflict');
});

test('401 goes to login through loginRedirect and never runs then/catch', async () => {
  const { loginRedirect, onUnauthorized } = await import('../../src/index.js');
  configure({ request: [onUnauthorized(loginRedirect({ to: '/login', returnUrl: { allow: ['/app/'] } }))] });
  const requests = mockRequests({ 'POST /api/x': { status: 401 } });
  const { root, settle, navigations } = await render(`
    <div data-sn-state="{ r: 'none' }">
      <button data-sn-post="/api/x" data-sn-then="r = 'then'" data-sn-catch="r = 'catch'">x</button>
      <p data-sn-text="r"></p>
    </div>`, { requests, url: 'http://localhost/app/inbox?x=1' });
  root.querySelector('button')!.click();
  await settle().catch(() => {});
  expect(navigations).toEqual(['/login']);
  expect(root.querySelector('p')!.textContent).toBe('none');
});

test('$url reads and writes query parameters', async () => {
  const { root, flush, url } = await render(`
    <p data-sn-text="$url.tab"></p>
    <button data-sn-on-click="$url.tab = 'b'">b</button>`, { url: 'http://localhost/page?tab=a' });
  expect(root.querySelector('p')!.textContent).toBe('a');
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('b');
  expect(url()).toBe('http://localhost/page?tab=b');
});

test('$now refreshes every minute; helpers format with the locale', async () => {
  const { root, advance } = await render(`
    <p data-sn-text="$now.toISOString()"></p>
    <span data-sn-text="number(1234.5)"></span>`, { now: Date.parse('2026-01-01T00:00:00Z'), locale: 'de-DE' });
  expect(root.querySelector('p')!.textContent).toBe('2026-01-01T00:00:00.000Z');
  expect(root.querySelector('span')!.textContent).toBe('1.234,5');
  await advance(60_000);
  expect(root.querySelector('p')!.textContent).toBe('2026-01-01T00:01:00.000Z');
});

test('relative() follows $now: "2 minutes ago" moves on without $now in the binding', async () => {
  const at = Date.parse('2026-01-01T00:00:00Z');
  const { root, advance } = await render(`<p data-sn-state="{ at: ${at - 120_000} }" data-sn-text="relative(at)"></p>`, { now: at, locale: 'en-US' });
  expect(root.querySelector('p')!.textContent).toBe('2 minutes ago');
  await advance(60_000);
  expect(root.querySelector('p')!.textContent).toBe('3 minutes ago');
});

test('date() formats a date, a date with its time, or the time alone; time() and datetime() say so', async () => {
  const { root } = await render(`<p data-sn-state="{ at: '2026-03-04T09:30:00Z' }">
    <i data-sn-text="date(at)"></i><i data-sn-text="date(at, 'medium', 'short')"></i><i data-sn-text="date(at, null, 'short')"></i></p>`, { locale: 'en-US' });
  const [d, dt, t] = [...root.querySelectorAll('i')].map((i) => i.textContent);
  expect(d).toMatch(/^Mar [34], 2026$/);
  expect(dt).toMatch(/^Mar [34], 2026, \d{1,2}:30\s?[AP]M$/);
  expect(t).toMatch(/^\d{1,2}:30\s?[AP]M$/);
  await expect(render('<p data-sn-text="time(1)"></p>')).rejects.toThrow("`time(v)` is `date(v, null, 'short')`");
});

test('$locale assignment re-runs locale-dependent bindings', async () => {
  const { root, flush } = await render(`
    <span data-sn-text="number(1234.5)"></span>
    <button data-sn-on-click="$locale = 'en-US'">en</button>`, { locale: 'de-DE' });
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('span')!.textContent).toBe('1,234.5');
});

test('helper namespaces are called by member', async () => {
  const m = { hello: ({ name }: { name: string }) => `Hello ${name}` };
  const { root } = await render(`<p data-sn-text="m.hello({name: 'Ada'})"></p>`, { helpers: { m } });
  expect(root.querySelector('p')!.textContent).toBe('Hello Ada');
});

test('persisted models restore from storage', async () => {
  const first = await render(`<div data-sn-state="{ q: '' }"><input data-sn-model="q" data-sn-persist="q"></div>`);
  input(first.root.querySelector('input')!, 'hello');
  await first.flush();
  const stored = first.app.env.storage!()!.getItem('sn:q');
  expect(stored).toBe('"hello"');
});

test('render() keeps <html> attributes: persisted state on <html> is read from <body>', async () => {
  const page = `<html lang="de" data-sn-state="{ theme: 'light' }" data-sn-persist="prefs" data-sn-attr="{'data-theme': theme}"><body>
    <p data-sn-text="theme"></p><button data-sn-on-click="theme = 'dark'">dark</button></body></html>`;
  const first = await render(page);
  expect(document.documentElement.getAttribute('lang')).toBe('de');
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  first.root.querySelector('button')!.click();
  await first.flush();
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  const next = await render(page, { storage: first.app.env.storage!()! });
  expect(next.root.querySelector('p')!.textContent).toBe('dark');
  // a page without them leaves none behind
  await render('<p></p>');
  expect([...document.documentElement.attributes].map((a) => a.name)).toEqual([]);
});

test('<sn-include> is an unknown element', async () => {
  await expect(render('<div><sn-include src="./card.html"></sn-include></div>', { files: { 'card.html': '<b></b>' } }))
    .rejects.toThrow(/SN101 unknown-attribute: `<sn-include>` is not a sinter element/);
});

test('custom elements: props in, events out, a prop follows its state', async () => {
  class XCard extends HTMLElement { data: unknown; }
  if (!customElements.get('x-card')) customElements.define('x-card', XCard);
  const { root, flush } = await render(`
    <div data-sn-state="{ item: {n: 1}, got: null }">
      <x-card data-sn-with="{data: item}" data-sn-on-picked="got = $event.detail"></x-card>
      <p data-sn-text="got"></p><i data-sn-text="item.n"></i>
      <button data-sn-on-click="item.n = 2">next</button>
    </div>`);
  const card = root.querySelector('x-card') as XCard;
  expect(card.data).toEqual({ n: 1 });
  card.dispatchEvent(new CustomEvent('picked', { detail: 'yes', bubbles: true }));
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('yes');
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('i')!.textContent).toBe('2');
  expect(card.data).toEqual({ n: 2 });
});

test('custom elements defined after mount: props reach the class\'s setters, with the latest values', async () => {
  // Caley: an island's module loads after sinter has mounted and assigned its props
  const seen: unknown[] = [];
  const { root, flush } = await render(`
    <div data-sn-state="{ msg: {id: 1}, n: 0 }">
      <late-reader data-sn-with="{message: msg, count: n}"></late-reader>
      <template data-sn-for="i in [1, 2]" data-sn-key="i"><late-reader data-sn-with="{message: {id: i}}"></late-reader></template>
      <button id="count" data-sn-on-click="n = 2">count</button><button id="next" data-sn-on-click="msg = { id: 3 }">next</button>
    </div>`);
  const [el, row] = [...root.querySelectorAll('late-reader')] as any[];
  expect(el.message).toEqual({ id: 1 });   // a plain property until the class exists
  // a value that changes before the class is defined: the latest one is what the setter gets
  root.querySelector<HTMLElement>('#count')!.click();
  await flush();
  class LateReader extends HTMLElement {
    #m: unknown = null;
    count = -1;   // a class field is (re)defined on upgrade
    get message() { return this.#m; }
    set message(v) { this.#m = v; seen.push(['message', v]); }
  }
  customElements.define('late-reader', LateReader);
  await flush();
  expect(Object.hasOwn(el, 'message')).toBe(false);
  expect(el.message).toEqual({ id: 1 });
  expect(el.count).toBe(2);
  expect(row.message).toEqual({ id: 1 });
  expect(seen).toEqual([['message', { id: 1 }], ['message', { id: 1 }], ['message', { id: 2 }]]);
  // later writes go through the setter
  root.querySelector<HTMLElement>('#next')!.click();
  await flush();
  expect(seen.at(-1)).toEqual(['message', { id: 3 }]);
});

test('data-sn-let names a derived value for bindings and handlers in the subtree', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ q: 'a', picked: '' }" data-sn-let="{ hits: ['ab', 'ac', 'b'].filter(w => w.startsWith(q)), n: hits.length }">
      <p data-sn-text="n + ' of 3'"></p>
      <ul><template data-sn-for="(w, i) in hits" data-sn-key="w">
        <li data-sn-let="{ label: i + 1 + '. ' + w }" data-sn-text="label"></li>
      </template></ul>
      <input data-sn-model="q">
      <button data-sn-on-click="picked = hits[0] ?? ''">pick</button>
      <b data-sn-text="picked"></b>
    </div>`);
  const p = root.querySelector('p')!;
  expect(p.textContent).toBe('2 of 3');
  expect([...root.querySelectorAll('li')].map(li => li.textContent)).toEqual(['1. ab', '2. ac']);
  input(root.querySelector('input')!, 'b');
  await flush();
  expect(p.textContent).toBe('1 of 3');
  expect([...root.querySelectorAll('li')].map(li => li.textContent)).toEqual(['1. b']);
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('b')!.textContent).toBe('b');
});

test('closed dialogs are evaluated when they open', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ draft: null }">
      <button data-sn-on-click="draft = {name: 'Ada'}; $el.nextElementSibling.showModal()">edit</button>
      <dialog><input data-sn-model="draft.name"></dialog>
    </div>`);
  root.querySelector('button')!.click();
  await flush();
  const dialog = root.querySelector('dialog')!;
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('input')!.value).toBe('Ada');
});

test('openDialog(id) opens a dialog anywhere on the page; close(id) closes it from outside', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ draft: null }">
      <section><button class="open" data-sn-on-click="draft = {name: 'Ada'}; openDialog('edit')">edit</button></section>
      <button class="shut" data-sn-on-click="closeDialog('edit')">close</button>
      <dialog id="edit"><input data-sn-model="draft.name"><button class="inner" data-sn-on-click="closeDialog()">x</button></dialog>
    </div>`);
  const dialog = root.querySelector('dialog')!;
  root.querySelector<HTMLButtonElement>('.open')!.click();
  await flush();
  expect(dialog.open).toBe(true);
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('input')!.value).toBe('Ada');
  // opening an open dialog again is a no-op, not an InvalidStateError
  root.querySelector<HTMLButtonElement>('.open')!.click();
  await flush();
  expect(dialog.open).toBe(true);
  root.querySelector<HTMLButtonElement>('.shut')!.click();
  await flush();
  expect(dialog.open).toBe(false);
  root.querySelector<HTMLButtonElement>('.open')!.click();
  root.querySelector<HTMLButtonElement>('.inner')!.click();
  await flush();
  expect(dialog.open).toBe(false);
});

test('closePopover() hides the popover around the element, closePopover(id) that one', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ n: 0 }">
      <nav id="menu" popover><a class="link" href="#services" data-sn-on-click="n++; closePopover()">Services</a></nav>
      <aside id="help" popover></aside>
      <button class="shut" data-sn-on-click="closePopover('help')">close</button>
    </div>`);
  // happy-dom has no popover API; hiding a hidden popover does nothing in browsers, so the runtime just calls it
  const menu = vi.fn(), help = vi.fn();
  Object.assign(root.querySelector('#menu')!, { hidePopover: menu });
  Object.assign(root.querySelector('#help')!, { hidePopover: help });
  root.querySelector<HTMLAnchorElement>('.link')!.click();
  await flush();
  expect([menu.mock.calls.length, help.mock.calls.length]).toEqual([1, 0]);
  root.querySelector<HTMLButtonElement>('.shut')!.click();
  await flush();
  expect([menu.mock.calls.length, help.mock.calls.length]).toEqual([1, 1]);
});

test('a dialog an event is closing keeps its content while it closes; it renders if the close was prevented', async () => {
  const { root, flush, advance } = await render(`
    <div data-sn-state="{ draft: {name: 'Ada'} }">
      <dialog id="edit" open>
        <h2 data-sn-text="draft?.name"></h2>
        <button class="cancel" data-sn-on-click="draft = null" commandfor="edit" command="close">Cancel</button>
        <button class="keep" data-sn-on-click="draft = {name: 'Bo'}; $event.preventDefault()" commandfor="edit" command="close">Keep</button>
        <form method="dialog"><button class="done" data-sn-on-click="draft = null">Done</button></form>
      </dialog>
    </div>`);
  const dialog = root.querySelector('dialog')!, h2 = root.querySelector('h2')!;
  expect(h2.textContent).toBe('Ada');
  // the handler's flush runs before the browser's close command: the heading stays as it was
  root.querySelector<HTMLButtonElement>('.cancel')!.click();
  await flush();
  expect(h2.textContent).toBe('Ada');
  dialog.close();
  await advance(0);
  expect(h2.textContent).toBe('Ada');
  // opened again: the bindings that waited render
  dialog.show();
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(h2.textContent).toBe('');
  // a handler prevented the close: the dialog stayed open and renders a task later
  root.querySelector<HTMLButtonElement>('.keep')!.click();
  await flush();
  await advance(0);
  expect(dialog.open).toBe(true);
  expect(h2.textContent).toBe('Bo');
  // a submit button of a method="dialog" form
  root.querySelector<HTMLButtonElement>('.done')!.click();
  await flush();
  expect(h2.textContent).toBe('Bo');
});

test('settle() runs the task that releases a dialog a close button closed: reopened, it renders', async () => {
  // Caley's import dialog: Cancel closes it, a new draft opens it again
  const { root, settle } = await render(`
    <div data-sn-state="{ imp: null }">
      <button class="open" data-sn-on-click="imp = {name: 'b'}; openDialog('imp')">open</button>
      <dialog id="imp">
        <h2 data-sn-text="imp?.name"></h2>
        <button class="cancel" data-sn-on-click="imp = null" commandfor="imp" command="close">Cancel</button>
      </dialog>
    </div>`);
  const dialog = root.querySelector('dialog')!, h2 = root.querySelector('h2')!;
  dialog.showModal();
  dialog.dispatchEvent(new Event('toggle'));
  await settle();
  root.querySelector<HTMLButtonElement>('.cancel')!.click();
  dialog.close();
  await settle();
  root.querySelector<HTMLButtonElement>('.open')!.click();
  dialog.dispatchEvent(new Event('toggle'));
  await settle();
  expect(dialog.open).toBe(true);
  expect(h2.textContent).toBe('b');
});

test('openDialog() and close() check the dialog id at build time', async () => {
  await expect(render(`<dialog id="a"></dialog><button data-sn-on-click="openDialog('b')"></button>`)).rejects.toThrow(/SN309/);
  await expect(render(`<div data-sn-state="{ id: 'a' }"><dialog id="a"></dialog><button data-sn-on-click="closeDialog(id)"></button></div>`)).rejects.toThrow(/SN309/);
});

test('bindings in a closed dialog wait for it to open; bindings outside it do not', async () => {
  // (the build writes the first value into the HTML, inside the dialog too: what waits is a change)
  const { root, flush } = await render(`
    <div data-sn-state="{ n: 1 }">
      <p data-sn-text="n"></p>
      <dialog><b data-sn-text="n"></b></dialog>
      <button data-sn-on-click="n++">+</button>
    </div>`);
  const dialog = root.querySelector('dialog')!;
  expect(root.querySelector('b')!.textContent).toBe('1');
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('2');
  expect(root.querySelector('b')!.textContent).toBe('1');
  dialog.setAttribute('open', '');
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('b')!.textContent).toBe('2');
});

test('a select in a closed dialog waits for it to open, then picks its value from options rendered there', async () => {
  // Caley's import dialog: data-sn-model="imp.target" while imp is null and the dialog closed
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { root, flush } = await render(`
    <div data-sn-state="{ imp: null, cals: ['a', 'b'] }">
      <button data-sn-on-click="imp = { target: 'b' }; openDialog('imp')">import</button>
      <button class="other" data-sn-on-click="cals = ['a', 'b', 'c']; imp = { target: 'c' }">other</button>
      <dialog id="imp"><select data-sn-model="imp.target"><template data-sn-for="c in cals" data-sn-key="c"><option data-sn-attr="{value: c}" data-sn-text="c"></option></template></select></dialog>
      <p data-sn-text="cals.length"></p><i data-sn-on-click="cals = [...cals]">x</i>
    </div>`);
  // later flushes do not evaluate it either
  root.querySelector('i')!.click();
  await flush();
  expect(warn).not.toHaveBeenCalled();
  root.querySelector('button')!.click();
  await flush();
  const dialog = root.querySelector('dialog')!;
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('select')!.value).toBe('b');
  // opened with nothing else to render: the toggle renders the options after the model
  dialog.close();
  root.querySelector<HTMLButtonElement>('.other')!.click();
  await flush();
  dialog.setAttribute('open', '');
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('select')!.value).toBe('c');
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

test('a render between a pick and its input event keeps the pick (browsers fire it a task later)', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ s: 'a', m: ['1'], n: 0 }">
      <select id="s" data-sn-model="s"><option>a</option><option>b</option></select>
      <select id="m" multiple data-sn-model="m"><option>1</option><option>2</option></select>
      <p data-sn-text="n"></p><button data-sn-on-click="n++">+</button>
    </div>`);
  const s = root.querySelector<HTMLSelectElement>('#s')!, m = root.querySelector<HTMLSelectElement>('#m')!;
  s.value = 'b'; m.options[1]!.selected = true;
  root.querySelector('button')!.click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('1');
  expect(s.value).toBe('b');
  expect(m.options[1]!.selected).toBe(true);
  s.dispatchEvent(new Event('input', { bubbles: true }));
  m.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
  // the models took the picks, and a later render keeps them
  root.querySelector('button')!.click();
  await flush();
  expect(s.value).toBe('b');
  expect([...m.selectedOptions].map((o) => o.value)).toEqual(['1', '2']);
});

test('options rendered again with the model unchanged still take its value', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ s: 'c', os: ['a', 'b'] }">
      <select data-sn-model="s"><template data-sn-for="o in os" data-sn-key="o"><option data-sn-attr="{ value: o }" data-sn-text="o"></option></template></select>
      <button class="add" data-sn-on-click="os = ['a', 'b', 'c']">add</button>
      <button class="swap" data-sn-on-click="os = ['x', 'c']">swap</button>
    </div>`);
  const select = root.querySelector('select')!;
  root.querySelector<HTMLButtonElement>('.add')!.click();
  await flush();
  expect(select.value).toBe('c');
  root.querySelector<HTMLButtonElement>('.swap')!.click();
  await flush();
  expect(select.value).toBe('c');
});

test('a dialog inside a row template defers the bindings inside it', async () => {
  const { root, flush } = await render(`
    <ul data-sn-state="{ xs: [{ t: 'a' }] }"><template data-sn-for="x in xs">
      <li><i data-sn-text="x.t"></i><dialog><b data-sn-text="x.t"></b></dialog></li>
    </template><button data-sn-on-click="xs = []">clear</button></ul>`);
  expect(root.querySelector('i')!.textContent).toBe('a');
  expect(root.querySelector('b')!.textContent).toBe('');
  const dialog = root.querySelector('dialog')!;
  dialog.setAttribute('open', '');
  dialog.dispatchEvent(new Event('toggle'));
  await flush();
  expect(root.querySelector('b')!.textContent).toBe('a');
});

test('list structure changes still update index reads, length and shifted rows', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ xs: [{t: 'a'}, {t: 'b'}, {t: 'c'}] }">
      <p data-sn-text="xs[0].t + xs.length"></p>
      <ul><template data-sn-for="(x, i) in xs"><li data-sn-text="i + xs[i].t"></li></template></ul>
      <button id="rm" data-sn-on-click="xs.splice(0, 1)"></button>
      <button id="push" data-sn-on-click="xs.push({t: 'd'})"></button>
    </div>`);
  const lis = () => [...root.querySelectorAll('li')].map((l) => l.textContent);
  root.querySelector<HTMLElement>('#rm')!.click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('b2');
  expect(lis()).toEqual(['0b', '1c']);
  root.querySelector<HTMLElement>('#push')!.click();
  await flush();
  expect(root.querySelector('p')!.textContent).toBe('b3');
  expect(lis()).toEqual(['0b', '1c', '2d']);
});

test('rows reading another list by index see that list change', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ xs: ['a', 'b'], names: ['A', 'B'] }">
      <template data-sn-for="(x, i) in xs" data-sn-key="x"><i data-sn-text="names[i]"></i></template>
      <button id="sp" data-sn-on-click="names.splice(0, 1, 'Z')"></button>
      <button id="re" data-sn-on-click="names = ['P', 'Q']"></button>
    </div>`);
  const text = () => [...root.querySelectorAll('i')].map((e) => e.textContent).join();
  root.querySelector<HTMLElement>('#sp')!.click();
  await flush();
  expect(text()).toBe('Z,B');
  root.querySelector<HTMLElement>('#re')!.click();
  await flush();
  expect(text()).toBe('P,Q');
});

test('writes through forEach callbacks update exactly the marked rows and index reads', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ xs: [{t: 'a'}, {t: 'b'}, {t: 'c'}] }">
      <p data-sn-text="xs[2].t"></p>
      <template data-sn-for="x in xs"><i data-sn-text="x.t"></i></template>
      <button data-sn-on-click="xs.forEach((x, i) => i != 1 && (x.t = x.t.toUpperCase()))"></button>
    </div>`);
  root.querySelector('button')!.click();
  await flush();
  expect([...root.querySelectorAll('i')].map((e) => e.textContent)).toEqual(['A', 'b', 'C']);
  expect(root.querySelector('p')!.textContent).toBe('C');
});

test('marked rows: a scan the first time after a render, the rows by key after that; explicit keys scan', async () => {
  for (const key of ['', ' data-sn-key="x.id"']) {
    const { root, flush } = await render(`
      <div data-sn-state="{ xs: [{id: 1, t: 'a'}, {id: 2, t: 'b'}, {id: 3, t: 'c'}] }">
        <template data-sn-for="x in xs"${key}><i data-sn-text="x.t"></i></template>
        <button id="up" data-sn-on-click="xs.forEach((x, i) => i != 1 && (x.t = x.t + '!'))"></button>
        <button id="mv" data-sn-on-click="xs = [xs[2], xs[0], xs[1]]"></button>
      </div>`);
    const texts = () => [...root.querySelectorAll('i')].map((e) => e.textContent);
    const up = async () => { (root.querySelector('#up') as HTMLElement).click(); await flush(); };
    // first change (a scan), second (the map is built), third (the map)
    await up();
    expect(texts()).toEqual(['a!', 'b', 'c!']);
    await up();
    await up();
    expect(texts()).toEqual(['a!!!', 'b', 'c!!!']);
    // the rows render again (moved): a scan again, then the map, over the new order
    (root.querySelector('#mv') as HTMLElement).click();
    await flush();
    await up();
    await up();
    // (after the move `i != 1` is the old first item, now second: c and b change)
    expect(texts()).toEqual(['c!!!!!', 'a!!!', 'b!!']);
  }
});

test('a computed list renders a change to its items in place: forEach, an index, a helper over the list', async () => {
  for (const list of ['xs.slice()', 'xs.filter((y) => y.t)', 'xs.concat([])', 'visible(xs)', 'xs.length ? xs : []']) {
    for (const w of ["xs.forEach((x) => x.t = x.t + '!')", "xs[0].t = xs[0].t + '!'; xs[1].t = xs[1].t + '!'"]) {
      const { root, flush } = await render(`<div data-sn-state="{ xs: [{t: 'a'}, {t: 'b'}] }"><template data-sn-for="x in ${list}"><i data-sn-text="x.t"></i></template><button data-sn-on-click="${w}"></button></div>`,
        { helpers: { visible: (xs: Array<{ t: string }>) => xs.filter((x) => x.t) } });
      root.querySelector('button')!.click();
      await flush();
      expect([...root.querySelectorAll('i')].map((e) => e.textContent), `${list} | ${w}`).toEqual(['a!', 'b!']);
    }
  }
});

// The rows of a computed list read their item without a dependency, so the list's evaluation is what renders them
// again: every row it keeps, also one whose item is the object it was. Two pages on which "the same item object at
// the same place, so the row is as it was" is wrong: a rule that skips such rows (an open item of
// docs/proposals/redesign-notes/runtime-size-speed.md, section 4, item 2) has to pass these.

test('a computed list renders what its helper returns now, also when the helper hands back the objects it returned before', async () => {
  // such a helper breaks the rule (a helper is pure: nothing changed elsewhere, no state kept between calls,
  // docs/expressions.md), and no build or dev check sees it: the page must not be where it shows, as a row that
  // keeps its old text with no warning
  const pool = [{ t: '' }, { t: '' }];
  const { root, flush } = await render(`<div data-sn-state="{ q: 'a' }">
    <template data-sn-for="x in rowsFor(q)"><i data-sn-text="x.t"></i></template>
    <button data-sn-on-click="q = 'z'"></button></div>`,
    { helpers: { rowsFor: (q: string) => { pool[0]!.t = q + '1'; pool[1]!.t = q + '2'; return pool; } } });
  const texts = () => [...root.querySelectorAll('i')].map((e) => e.textContent);
  expect(texts()).toEqual(['a1', 'a2']);
  root.querySelector('button')!.click();
  await flush();
  expect(texts()).toEqual(['z1', 'z2']);
});

test('an inner row with the same item renders what it reads of its outer item, a new group object of a helper', async () => {
  // the groups are new objects at each evaluation and hold the same items: the outer row renders for its new item,
  // and the rows of the list below it with it (the force from above), though their own items did not change
  const { root, flush } = await render(`<div data-sn-state="{ xs: [{t: 'a'}, {t: 'b'}], q: 'p' }">
    <template data-sn-for="g in groups(xs, q)" data-sn-key="g.k"><template data-sn-for="x in g.items"><i data-sn-text="g.label + x.t"></i></template></template>
    <button data-sn-on-click="q = 'z'"></button></div>`,
    { helpers: { groups: (xs: unknown[], q: string) => [{ k: 1, label: q, items: xs }] } });
  const texts = () => [...root.querySelectorAll('i')].map((e) => e.textContent);
  expect(texts()).toEqual(['pa', 'pb']);
  root.querySelector('button')!.click();
  await flush();
  expect(texts()).toEqual(['za', 'zb']);
});

test('a computed list of state fields shows the array a checkbox group gives its field, and the other row as it was', async () => {
  // a tick assigns the field a new array (models.ts): the list's row for it is another item, the row of the field
  // nothing wrote keeps its item. (While the group changed its array in place, until 2026-11-28, this page was right
  // only because a computed list renders the rows it keeps: the mark was the field's, the row's item the same array.)
  const { root, flush } = await render(`<div data-sn-state="{ picked: ['a'], other: ['x'] }">
    <template data-sn-for="col in [picked, other]"><i data-sn-text="col.join(',')"></i></template>
    <input type="checkbox" value="b" data-sn-model="picked"></div>`);
  const box = root.querySelector('input') as HTMLInputElement, rows = () => [...root.querySelectorAll('i')];
  const kept = rows()[1];
  box.click();
  await flush();
  expect(rows().map((e) => e.textContent)).toEqual(['a,b', 'x']);
  box.click();
  await flush();
  expect(rows().map((e) => e.textContent)).toEqual(['a', 'x']);
  expect(rows()[1]).toBe(kept);
});

test('marked outer elements update inner rows that read them', async () => {
  const { root, flush } = await render(`
    <div data-sn-state="{ xs: [{t: 'a', ys: [{v: 1}, {v: 2}]}, {t: 'b', ys: [{v: 3}]}] }">
      <template data-sn-for="x in xs"><template data-sn-for="y in x.ys"><i data-sn-text="x.t + y.v"></i></template></template>
      <button data-sn-on-click="xs.forEach((x) => x.t = x.t.toUpperCase())"></button>
    </div>`);
  root.querySelector('button')!.click();
  await flush();
  expect([...root.querySelectorAll('i')].map((e) => e.textContent)).toEqual(['A1', 'A2', 'B3']);
});

test('data-sn-path exposes path parameters in $url; query writes keep the path', async () => {
  const page = `<html data-sn-path="/editor /editor/:slug /profile/:username/favorites"><body>
    <p data-sn-text="[$url.slug, $url.username, $url.tab].join('|')"></p>
    <button data-sn-on-click="$url.tab = 'x'">tab</button></body></html>`;
  const a = await render(page, { url: 'http://localhost/editor/hello%20world?tab=a' });
  expect(a.root.querySelector('p')!.textContent).toBe('hello world||a');
  a.root.querySelector('button')!.click();
  await a.flush();
  expect(a.url()).toBe('http://localhost/editor/hello%20world?tab=x');
  const b = await render(page, { url: 'http://localhost/editor' });
  expect(b.root.querySelector('p')!.textContent).toBe('||');
  const c = await render(page, { url: 'http://localhost/profile/ada/favorites' });
  expect(c.root.querySelector('p')!.textContent).toBe('|ada|');
});

test('query parameters whose value is null or undefined are left out', async () => {
  const requests = mockRequests({ 'GET /api/a': [] });
  const { settle } = await render(`
    <div data-sn-state="{ t: null, u: undefined, e: '', n: 2 }">
      <sn-resource name="x" src="/api/a?tag={t}&author={u}&e={e}&limit={n}" key="id"></sn-resource>
      <sn-resource name="y" src="/api/a?tag={t}" key="id"></sn-resource>
      <sn-resource name="z" src="/api/a?limit={n}&tag={t}#h" key="id"></sn-resource>
      <p data-sn-text="x.length + y.length + z.length"></p>
    </div>`, { requests });
  await settle();
  expect(requests.calls.map((c) => c.url).sort()).toEqual(['/api/a', '/api/a?e=&limit=2', '/api/a?limit=2']);
});

test('an array as a whole query value is a repeated key; empty, it leaves the key out', async () => {
  const requests = mockRequests({ 'GET /api/s': [] });
  const { root, settle } = await render(`
    <div data-sn-state="{ q: 'x y', cals: ['a', 'b&c', null], none: [], one: [1] }">
      <sn-resource name="a" src="/api/s?q={q}&cal={cals}&n={one}#top" key="id"></sn-resource>
      <sn-resource name="b" src="/api/s?cal={none}&q={q}" key="id"></sn-resource>
      <sn-resource name="c" src="/api/s?q={q}&cal={none}" key="id"></sn-resource>
      <sn-resource name="d" src="/api/s?tags=t:{cals}" key="id"></sn-resource>
      <p data-sn-text="a.length + b.length + c.length + d.length"></p>
      <button data-sn-on-click="cals = ['z']">z</button>
    </div>`, { requests });
  await settle();
  expect(requests.calls.map((c) => c.url).sort()).toEqual([
    '/api/s?q=x%20y', '/api/s?q=x%20y&cal=a&cal=b%26c&n=1', '/api/s?tags=t:a%2Cb%26c%2C',
  ]);
  // a change of the array refetches with the new values
  root.querySelector('button')!.click();
  await settle();
  expect(requests.calls.at(-2)!.url).toBe('/api/s?q=x%20y&cal=z&n=1');
});

test('an array as a URL path value is refused', async () => {
  const requests = mockRequests({ 'GET /api/s/a': [] });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { settle } = await render(`
    <div data-sn-state="{ ids: ['a', 'b'] }">
      <sn-resource name="a" src="/api/s/{ids}" key="id"></sn-resource><p data-sn-text="a.length"></p>
    </div>`, { requests });
  await settle();
  expect(requests.calls).toEqual([]);
  expect(warn.mock.calls.flat().join(' ')).toMatch(/refused an array as a URL path value/);
  warn.mockRestore();
});

test('bindings after a component inside a template keep their node paths', async () => {
  const { root } = await render(`
    <div data-sn-state="{ show: true, n: 'after' }">
      <template data-sn-if="show">
        <p>before</p>
        <x-part data-sn-with="{ n }"></x-part>
        <b data-sn-text="n"></b>
      </template>
    </div>`, { components: { 'x-part': '<!-- a component -->\n<template data-sn-props="{ n: string }">\n  <!-- its root -->\n  <i data-sn-text="n + \'!\'"></i>\n</template>\n' } });
  expect(root.querySelector('i')!.textContent).toBe('after!');
  expect(root.querySelector('b')!.textContent).toBe('after');
});

test('testing\'s state(el).update() reaches row bindings and nested lists', async () => {
  const { root, flush, state } = await render(`
    <div data-sn-state="{ items: [{id: 1, t: 'a'}], rows: [{cols: ['x']}], n: 0 }">
      <template data-sn-for="it in items" data-sn-key="it.id"><li data-sn-text="it.t"></li></template>
      <template data-sn-for="r in rows"><p><template data-sn-for="c in r.cols" data-sn-key="c"><span data-sn-text="c"></span></template></p></template>
      <output data-sn-text="n"></output>
      <button data-sn-on-click="items = []; rows = []; n = 0">clear</button>
    </div>`);
  state(root.querySelector('div')!).update((s) => { s.items[0].t = 'b'; s.rows[0].cols.push('y'); s.n = 1; });
  await flush();
  expect(root.querySelector('li')!.textContent).toBe('b');
  expect([...root.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['x', 'y']);
  expect(root.querySelector('output')!.textContent).toBe('1');
});

test('a locale change re-sorts an ordered resource', async () => {
  const requests = mockRequests({ 'GET /api/c': [{ id: 1, n: 'z' }, { id: 2, n: 'ä' }, { id: 3, n: 'a' }] });
  const { root, settle, flush } = await render(`
    <sn-resource name="cs" src="/api/c" key="id" order="n"></sn-resource>
    <ul><template data-sn-for="c in cs"><li data-sn-text="c.n"></li></template></ul>
    <button data-sn-on-click="$locale = 'sv'">sv</button>`, { requests, locale: 'en' });
  await settle();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['a', 'ä', 'z']);
  root.querySelector('button')!.click();
  await flush();
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['a', 'z', 'ä']);
});

test('a locale change re-sorts an ordered resource under a waiting optimistic change, which stays a change: its failure rolls it back', async () => {
  const requests = mockRequests({ 'GET /api/c': [{ id: 1, n: 'z' }, { id: 2, n: 'ä' }, { id: 3, n: 'a' }] });
  const { root, settle, flush, app } = await render(`
    <sn-resource name="cs" src="/api/c" key="id" order="n"></sn-resource>
    <ul><template data-sn-for="c in cs"><li data-sn-text="c.n"></li></template></ul>
    <button data-sn-on-click="$locale = 'sv'">sv</button>`, { requests, locale: 'en' });
  await settle();
  const names = () => [...root.querySelectorAll('li')].map((l) => l.textContent);
  let fail!: () => void;
  const done = app.optimistic(() => app.resource('cs').merge({ id: 1 }, { n: 'b' }), () => new Promise((_, no) => { fail = () => no(new Error('refused')); }));
  await flush();
  expect(names()).toEqual(['a', 'ä', 'b']);
  root.querySelector('button')!.click();
  await flush();
  expect(names()).toEqual(['a', 'b', 'ä']);
  fail();
  await done.catch(() => {});
  await flush();
  expect(names()).toEqual(['a', 'z', 'ä']);
});

test('the nearest element that handles a click wins: a row\'s handler does not run for its button or action; an emitted event goes on up', async () => {
  const requests = mockRequests({ 'POST /api/archive': {} });
  const { root, settle } = await render(`
    <main data-sn-state="{ log: [] }" data-sn-on-note="log.push('page note')"><p data-sn-text="log.join(' ')"></p>
      <ul><li data-sn-on-click="log.push('row')" data-sn-on-note="log.push('row note')">
        <button id="b" data-sn-on-click="log.push('button')"></button>
        <button id="a" data-sn-post="/api/archive" data-sn-then="log.push('archived')"></button>
        <button id="e" data-sn-on-click="emit('note')"></button>
        <span id="s">text</span>
      </li></ul>
    </main>`, { requests });
  for (const id of ['b', 'a', 'e', 's']) { root.querySelector<HTMLElement>('#' + id)!.click(); await settle(); }
  expect(root.querySelector('p')!.textContent).toBe('button archived row note page note row');
});

test('custom events are notifications: inner to outer until a handler prevents them', async () => {
  const { root, flush } = await render(`
    <main data-sn-state="{ log: [], toast: '' }" data-sn-on-saved="log.push('page ' + $event.detail); toast = 'saved'">
      <p data-sn-text="log.join(', ') + ' / ' + toast"></p>
      <section data-sn-state="{ saving: true }" data-sn-on-saved="saving = false; log.push('row ' + saving)">
        <button id="emit" data-sn-on-click="emit('saved', 7); log.push('after emit')"></button>
        <div data-sn-on-saved="log.push('final'); $event.preventDefault()">
          <button id="final" data-sn-on-click="emit('saved', 8)"></button>
        </div>
      </section>
    </main>`);
  const p = root.querySelector('p')!;
  // every level runs, inner first, each in its own scope; statements after emit() run after all of them
  root.querySelector<HTMLElement>('#emit')!.click();
  await flush();
  expect(p.textContent).toBe('row false, page 7, after emit / saved');
  // the inner handler prevented it: the row and the page do not run
  root.querySelector<HTMLElement>('#final')!.click();
  await flush();
  expect(p.textContent).toBe('row false, page 7, after emit, final / saved');
});

test('notifications: the other handlers on the preventing element still run; emit() is cancelable and listeners outside sinter see it', async () => {
  const outside: Array<[string, boolean]> = [];
  const requests = mockRequests({ 'POST /api/n': {} });
  const { root, settle } = await render(`
    <main data-sn-state="{ log: [] }" data-sn-on-note="log.push('page')"><p data-sn-text="log.join(' ')"></p>
      <div data-sn-on-note="$event.preventDefault(); log.push('final')" data-sn-post="/api/n" data-sn-trigger="note" data-sn-then="log.push('sent')">
        <button id="x" data-sn-on-note="log.push('inner')" data-sn-on-click="emit('note')"></button>
      </div>
    </main>`, { requests });
  root.ownerDocument.addEventListener('note', (e) => outside.push([e.type, e.defaultPrevented]));
  root.querySelector<HTMLElement>('#x')!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('inner final sent');
  expect(outside).toEqual([['note', true]]);
});

test('notifications: island events, non-cancelable and non-bubbling custom events, plain Events', async () => {
  const { root, flush } = await render(`
    <main data-sn-state="{ log: [] }" data-sn-on-pick="log.push('page')" data-sn-on-ping="log.push('page ping')">
      <p data-sn-text="log.join(', ')"></p>
      <div data-sn-on-pick="log.push('row'); $event.preventDefault()" data-sn-on-ping="log.push('row ping')"><i id="island"></i></div>
    </main>`);
  const island = root.querySelector('#island')!;
  const p = root.querySelector('p')!;
  const fire = async (e: Event) => { island.dispatchEvent(e); await flush(); return p.textContent; };
  // an island's cancelable CustomEvent: the row ends it
  expect(await fire(new CustomEvent('pick', { bubbles: true, cancelable: true }))).toBe('row');
  // not cancelable: preventDefault() cannot stop it, every level runs
  expect(await fire(new CustomEvent('pick', { bubbles: true }))).toBe('row, row, page');
  // a CustomEvent that does not bubble, and a plain Event: the nearest element with a handler wins
  expect(await fire(new CustomEvent('ping'))).toBe('row, row, page, row ping');
  expect(await fire(new Event('ping', { bubbles: true, cancelable: true }))).toBe('row, row, page, row ping, row ping');
});

test('notifications: debounced handlers and actions pass a custom event on', async () => {
  const requests = mockRequests({ 'POST /api/n': {} });
  const { root, settle, advance } = await render(`
    <main data-sn-state="{ log: [] }" data-sn-on-note="log.push('page')"><p data-sn-text="log.join(' ')"></p>
      <section data-sn-on-note="log.push('debounced')" data-sn-debounce-note="100">
        <a id="a" data-sn-post="/api/n" data-sn-trigger="note" data-sn-then="log.push('sent')"><button id="e" data-sn-on-click="emit('note')"></button></a>
      </section>
    </main>`, { requests });
  root.querySelector<HTMLElement>('#e')!.click();
  await advance(150);
  await settle();
  expect(root.querySelector('p')!.textContent!.split(' ').sort()).toEqual(['debounced', 'page', 'sent']);
  expect(requests.calls).toHaveLength(1);
});

test('notifications: sn-error goes on past a handler that does not prevent it, to the page and then onError', async () => {
  const seen: string[] = [];
  configure({ onError: (e) => seen.push(`onError:${e.message}`) });
  const requests = mockRequests({ 'POST /api/a': { status: 500 } });
  const { root, settle } = await render(`
    <main data-sn-state="{ log: [], final: false }" data-sn-on-sn-error="log.push('page'); final && $event.preventDefault()">
      <section data-sn-on-sn-error="log.push('logged')"><button id="a" data-sn-post="/api/a">a</button></section>
      <button id="f" data-sn-on-click="final = true"></button>
      <p data-sn-text="log.join(' ')"></p>
    </main>`, { requests });
  root.querySelector<HTMLElement>('#a')!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('logged page');
  expect(seen).toEqual(['onError:500']);
  root.querySelector<HTMLElement>('#f')!.click();
  root.querySelector<HTMLElement>('#a')!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('logged page logged page');
  expect(seen).toEqual(['onError:500']);
});
