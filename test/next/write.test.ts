// Task 1.11 on the next back end: optimistic layers (res-optimistic.ts), write-through (res-write.ts), persisted state
// (persist.ts) and the store's writes (items.ts), through render() (`backend: 'next'`) and on the modules themselves.
// Prototype pollution: every merge and write path drops `__proto__`, `constructor` and `prototype` (DECISIONS, after
// task 1.5: loaded rows keep such own keys, so the write paths guard), and nothing reaches Object.prototype.
import { afterEach, describe, expect, test } from 'vitest';
import { memoryStorage, mockRequests, render } from '../../src/testing/index.js';
import type { NextApp } from '../../src/testing/next.js';
import { clean, put, run, type Op } from '../../src/next/rt/items.js';
import type { Res } from '../../src/next/rt/res.js';
import { writesHook } from '../../src/next/build/plugin.js';

const next = { backend: 'next' } as const;
const app = (r: { app: unknown }) => r.app as unknown as NextApp;
const polluted = () => ({} as Record<string, unknown>).polluted ?? ({} as Record<string, unknown>).x;
const BAD = '{"__proto__": {"polluted": true}, "constructor": {"prototype": {"x": 1}}, "prototype": 3';

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).polluted;
  delete (Object.prototype as Record<string, unknown>).x;
});

/** A keyed resource as items.ts reads one (no page). */
const keyed = (data: any[], o: Partial<Res['o']> = {}): Res => {
  const r = { name: 'm', data, meta: { loading: false, error: null, total: data.length }, o: { k: ['id'], t: 'total', ...o } } as unknown as Res;
  r.set = (d, t) => { r.data = d; r.meta.total = t; };
  return r;
};

describe('items.ts: every write is an op', () => {
  test('upsert, merge, remove: copy-on-write, `order` kept, the total follows a removal', () => {
    const r = keyed([{ id: 1, n: 3 }, { id: 2, n: 5 }], { o: 'n' }), before = r.data;
    put([r, '1', (y) => ({ ...y, n: 9 })]);
    expect(r.data).toEqual([{ id: 2, n: 5 }, { id: 1, n: 9 }]);
    expect(before).toEqual([{ id: 1, n: 3 }, { id: 2, n: 5 }]);
    expect(r.data[0]).toBe(before[1]);
    put([r, '3', () => ({ id: 3, n: 1 }), 1]);
    expect(r.data.map((x: any) => x.id)).toEqual([3, 2, 1]);
    put([r, '2', () => null]);
    expect([r.data.map((x: any) => x.id), r.meta.total]).toEqual([[3, 1], 1]);
    // an item that is not there: nothing, unless added
    const d = r.data;
    put([r, '7', () => null]);
    expect(r.data).toBe(d);
  });

  test('run() of a single resource: replaced, merged, removed to its empty value', () => {
    const r = keyed([], { k: undefined, ls: 1 } as never);
    const op = (f: Op[2], a?: 1): Op => [r, null, f, a];
    expect(run(null, null, op(() => 'x'))).toEqual([null, null]);
    expect(run(null, null, op(() => ({ a: 1 }), 1))).toEqual([{ a: 1 }, null]);
    expect(run({ a: 1 }, 4, op(() => null))).toEqual([[], 3]);
  });

  test('clean() drops the forbidden own keys, keeps the rest; a non-object as it is', () => {
    const o = clean(JSON.parse(`${BAD}, "a": 1}`));
    expect(Object.keys(o)).toEqual(['a']);
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
    expect(clean([1])).toEqual([1]);
    expect(clean(null)).toBe(null);
  });
});

describe('prototype pollution on the write paths', () => {
  test('handler store functions and an optimistic merge: the forbidden fields are dropped, nothing is polluted', async () => {
    const requests = mockRequests({ 'GET /api/x': [{ id: 1, n: 'a' }], 'PATCH /api/x/1': {} });
    const r = await render(`
      <sn-resource name="x" src="/api/x" key="id"></sn-resource>
      <template data-sn-for="i in x"><div><p data-sn-text="i.n"></p>
        <button id="m" data-sn-on-click="merge(i, JSON.parse($el.dataset.v))" data-v='${BAD}, "n": "m"}'>m</button>
        <button id="u" data-sn-on-click="upsert(x, JSON.parse($el.dataset.v))" data-v='${BAD}, "id": 2}'>u</button>
        <button id="o" data-sn-patch="/api/x/{i.id}" data-sn-optimistic="merge(i, JSON.parse($el.dataset.v))" data-v='${BAD}, "n": "o"}'>o</button>
      </div></template>`, { ...next, requests });
    await r.settle();
    for (const id of ['m', 'u', 'o']) { r.root.querySelector<HTMLElement>(`#${id}`)!.click(); await r.settle(); }
    expect(polluted()).toBeUndefined();
    const items = app(r).resource('x').all() as any[];
    expect(items.map((x) => Object.keys(x))).toEqual([['id', 'n'], ['id']]);
    expect(items.map((x) => Object.getPrototypeOf(x))).toEqual([Object.prototype, Object.prototype]);
    expect(r.root.querySelector('p')!.textContent).toBe('o');
  });

  test('write-through: a response, a body and a created item with the forbidden keys patch and insert without them', async () => {
    const spec = {
      openapi: '3.0.3',
      paths: {
        '/api/a': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/A' } } } } } } },
          post: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } } } } } } } },
        '/api/a/{id}': { put: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { n: { type: 'string' } } } } } }, responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } } } } } } } },
      },
      components: { schemas: { A: { type: 'object', properties: { id: { type: 'integer' }, n: { type: 'string' } } } } },
    };
    const requests = mockRequests({
      'GET /api/a': [{ id: 1, n: 'a' }],
      'PUT /api/a/1': () => JSON.parse(`{"a": ${BAD}, "id": 1, "n": "put"}}`),
      'POST /api/a': () => JSON.parse(`{"a": ${BAD}, "id": 2, "n": "new"}}`),
    });
    const r = await render(`
      <sn-resource name="a" src="/api/a" key="id"></sn-resource>
      <ul><template data-sn-for="x in a"><li><i data-sn-text="x.n"></i><button data-sn-put="/api/a/{x.id}" data-sn-body="JSON.parse($el.dataset.v)" data-v='${BAD}, "n": "body"}'>s</button></li></template></ul>
      <button id="add" data-sn-post="/api/a" data-sn-body="{ n: 'new' }">add</button>`, { ...next, requests, openapi: spec });
    await r.settle();
    r.root.querySelector<HTMLElement>('li button')!.click();
    await r.settle();
    r.root.querySelector<HTMLElement>('#add')!.click();
    await r.settle();
    expect(polluted()).toBeUndefined();
    expect([...r.root.querySelectorAll('li i')].map((i) => i.textContent)).toEqual(['put', 'new']);
    const items = app(r).resource('a').all() as any[];
    expect(items.map((x) => Object.keys(x))).toEqual([['id', 'n'], ['id', 'n']]);
  });

  test('persisted state: stored fields named __proto__, constructor or prototype are not read; nothing is polluted', async () => {
    const storage = memoryStorage();
    storage.setItem('sn:s', `${BAD}, "n": 7, "other": 1}`);
    const r = await render(`<div data-sn-state="{ n: 0 }" data-sn-persist="s"><p data-sn-text="n"></p></div>`, { ...next, storage });
    expect(r.root.querySelector('p')!.textContent).toBe('7');
    // only the fields the init made
    expect(Object.keys(app(r).scope(r.root.querySelector('p')!)![1])).toEqual(['n']);
    expect(polluted()).toBeUndefined();
  });
});

describe('optimistic layers (res-optimistic.ts)', () => {
  /** an action function the test settles by hand */
  const controlled = () => {
    const calls: Array<{ ok(): void; fail(): void }> = [];
    return { calls, fn: () => new Promise((ok, no) => calls.push({ ok: () => ok(null), fail: () => no(new Error('no')) })) };
  };
  const page = async (attrs = '') => {
    const c = controlled(), requests = mockRequests({ 'GET /api/m': { m: [{ id: 1 }, { id: 2 }], total: 9 } });
    const r = await render(`
      <sn-resource name="m" src="/api/m" key="id" total="total" select="m"></sn-resource>
      <template data-sn-for="x in m"><div><span data-sn-text="x.id + (x.f ? '!' : '')"></span>
        <button class="on" data-sn-call="f(x.id)" data-sn-optimistic="merge(x, { f: true })" data-sn-catch="0" ${attrs}>on</button>
        <button class="off" data-sn-call="f(x.id)" data-sn-optimistic="merge(x, { f: false })" data-sn-catch="0">off</button>
        <button class="del" data-sn-call="f(x.id)" data-sn-optimistic="remove(x)" data-sn-catch="0">del</button>
      </div></template><p data-sn-text="$meta.m.total"></p>`,
    { ...next, requests, actions: { f: c.fn } });
    await r.settle();
    const text = () => [...r.root.querySelectorAll('span')].map((s) => s.textContent).join(' ') + ' / ' + r.root.querySelector('p')!.textContent;
    const click = async (cls: string, i = 0) => { r.root.querySelectorAll<HTMLElement>(`.${cls}`)[i]!.click(); await r.flush(); };
    const end = async (i: number, ok = true) => { ok ? c.calls[i]!.ok() : c.calls[i]!.fail(); await r.settle().catch(() => {}); };
    return { r, c, requests, text, click, end, res: () => app(r).resource('m') };
  };

  test('shown at once; a success commits into the base, a failure rolls back; a removal counts in the total', async () => {
    const p = await page();
    await p.click('on');
    expect([p.text(), p.res().waiting()]).toEqual(['1! 2 / 9', 1]);
    await p.end(0);
    expect([p.text(), p.res().waiting(), p.res().base().items]).toEqual(['1! 2 / 9', 0, [{ id: 1, f: true }, { id: 2 }]]);
    await p.click('del', 1);
    expect(p.text()).toBe('1! / 8');
    await p.end(1, false);
    expect(p.text()).toBe('1! 2 / 9');
  });

  test('a newer change that succeeds first waits for the older one; the older failing leaves the newer', async () => {
    const p = await page();
    await p.click('on');
    await p.click('off');
    expect([p.text(), p.res().waiting()]).toEqual(['1 2 / 9', 2]);
    await p.end(1);
    expect([p.text(), p.res().waiting(), p.res().base().items[0]]).toEqual(['1 2 / 9', 1, { id: 1 }]);
    await p.end(0, false);
    expect([p.text(), p.res().base().items[0]]).toEqual(['1 2 / 9', { id: 1, f: false }]);
  });

  test('a load meanwhile is the new base, the layer shown over it; `latest` rolls back the waiting change it replaces', async () => {
    const p = await page('data-sn-concurrency="latest"');
    await p.click('on');
    const done = p.res().refresh();
    await p.requests.deliver();
    await done;
    await p.r.flush();
    expect(p.text()).toBe('1! 2 / 9');
    await p.click('on');
    await p.click('on');
    // (the first runs; the second waited and was replaced: its layer is gone)
    expect(p.res().waiting()).toBe(2);
    await p.end(0);
    await p.end(1);
    expect([p.text(), p.res().waiting(), p.c.calls.length]).toEqual(['1! 2 / 9', 0, 2]);
  });
});

describe('persisted state and models (persist.ts)', () => {
  test('a state object and a model are read at mount (the first pass: before the first paint), stored after a change, not at mount', async () => {
    const storage = memoryStorage();
    const page = `<div data-sn-state="{ theme: 'light', n: 1 }" data-sn-persist="prefs"><p data-sn-text="theme + n"></p>
      <button data-sn-on-click="theme = 'dark'">d</button></div>
      <div data-sn-state="{ q: '' }"><i data-sn-text="q"></i><input data-sn-model="q" data-sn-persist="q"></div>`;
    const a = await render(page, { ...next, storage, wire: 'late' });
    expect([a.root.querySelector('p')!.textContent, storage.getItem('sn:prefs'), storage.getItem('sn:q')]).toEqual(['light1', null, null]);
    await a.flush();
    a.root.querySelector('button')!.click();
    const input = a.root.querySelector('input')!;
    input.value = 'hi';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await a.flush();
    expect([storage.getItem('sn:prefs'), storage.getItem('sn:q')]).toEqual(['{"theme":"dark","n":1}', '"hi"']);
    a.app.destroy();
    // the paint pass (no wire pass yet): the stored values are already there, the text before the input too
    const b = await render(page, { ...next, storage, wire: 'late' });
    expect([b.root.querySelector('p')!.textContent, b.root.querySelector('i')!.textContent, b.root.querySelector('input')!.value]).toEqual(['dark1', 'hi', 'hi']);
  });
});

describe('the build imports api-writes.ts with app code that writes (plugin.ts `writesHook`)', () => {
  test('an app module that imports @tiaforge-ui/sinter and calls a write, request() or optimistic(); nothing else', () => {
    const w = writesHook(`import { instance } from '@tiaforge-ui/sinter';\ninstance(document).resource('a').merge('1', {});\n`, '/app/src/islands.js');
    expect(w).toBe(`import "@tiaforge-ui/sinter/next/api-writes";\nimport { instance } from '@tiaforge-ui/sinter';\ninstance(document).resource('a').merge('1', {});\n`);
    expect(writesHook(`import { instance } from "@tiaforge-ui/sinter";\nconst app = instance(document);\napp.optimistic(() => {}, f);`, '/app/x.ts')).toMatch(/^import "@tiaforge-ui\/sinter\/next\/api-writes";/);
    // reads only (RealWorld's islands), another module, a dependency: unchanged
    expect(writesHook(`import { instance } from '@tiaforge-ui/sinter';\ninstance(document).resource('user').value();`, '/app/src/islands.js')).toBeNull();
    expect(writesHook(`el.remove();`, '/app/src/a.js')).toBeNull();
    expect(writesHook(`import { x } from '@tiaforge-ui/sinter';\nx.merge(1);`, '/app/node_modules/p/i.js')).toBeNull();
    expect(writesHook(`import '@tiaforge-ui/sinter';\na.merge(1);`, '/app/style.css')).toBeNull();
  });

  test('…and api-on.ts with app code that listens to server events (`.on(`: Caley\'s email-notifier.ts)', () => {
    expect(writesHook(`import { instance } from '@tiaforge-ui/sinter';\nthis.off = instance(document).on('email_new', f);`, '/app/src/n.ts'))
      .toBe(`import "@tiaforge-ui/sinter/next/api-on";\nimport { heard as sn$heard } from "@tiaforge-ui/sinter/next/sync-open";\nsn$heard(["email_new"]);\nimport { instance } from '@tiaforge-ui/sinter';\nthis.off = instance(document).on('email_new', f);`);
    expect(writesHook(`import { instance } from '@tiaforge-ui/sinter';\nconst a = instance(document);\na.on('x', f); a.request('/x');`, '/app/x.ts'))
      .toMatch(/^import "@tiaforge-ui\/sinter\/next\/api-writes";\nimport "@tiaforge-ui\/sinter\/next\/api-on";\n/);
    // the names written as string literals, once each (a stream opened early keeps their events: sync-open.ts `heard`);
    // a name computed is not among them (dev warning 40 when it is listened to)
    expect(writesHook(`import { instance } from '@tiaforge-ui/sinter';\nconst p = instance(document);\np.on("a", f); p.on( 'b' , g); p.on('a', h); p.on(name, k); p.on('c' + x, k);`, '/app/x.ts'))
      .toContain(`sn$heard(["a","b"]);`);
    expect(writesHook(`import { instance } from '@tiaforge-ui/sinter';\ninstance(document).on(name, k);`, '/app/x.ts')).not.toContain('sn$heard');
  });
});
