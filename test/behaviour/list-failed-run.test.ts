// A list run that throws midway (the key reads a field of an item that has none) ends its effect with nothing inserted or
// removed, and the list's effect stays: a row's binding that throws does not (it fails alone, list-binding-throws.test.ts):
// the run goes on, its row is there. Either way the next run that ends must leave in the document
// exactly its own rows, each once, in the order of its items, and no row of an earlier run (rt.ts `list`: every
// decision of a run rests on the rows of the last run that ended and this run's rows, nothing a failed run wrote).
// Each case runs for each kind of key (a key expression of the item, one that reads the page's state too, a resource's
// key fields, none) and each kind of row (generated, and the table's: `SN_ROWGEN=0` while the page compiles), in a
// production build (`dev: false`).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mockRequests, render } from '../../src/testing/index.js';

const g = globalThis as any;
type Item = { id: string; t?: { v: string } } | null;
type Kind = 'key expression' | 'key with state' | 'key fields' | 'no key';
const KINDS: Kind[] = ['key expression', 'key with state', 'key fields', 'no key'];

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => { error = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => error.mockRestore());

// a row: its id, its text (`r.t.v`: throws for an item without `t`), a handler. `null` as an item: its key throws (a key
// expression, key fields), or its first binding (no key)
const ROW = `<li data-sn-on-click="hits += r.id"><i data-sn-text="r.id"></i><b data-sn-text="r.t.v"></b></li>`;

/**
 * the page for `kind`, its rows first `first`; `set(items)` runs the list on new items. An item is made once per id
 * (`it`), so that `no key` (the item is its key) keeps a row as the other kinds do; `X` is an item without `t`
 */
async function page(kind: Kind, gen: boolean, first: Item[]) {
  const was = process.env.SN_ROWGEN;
  process.env.SN_ROWGEN = gen ? 'all' : '0';
  let data: Item[] = first;
  try {
    const key = kind == 'key expression' ? ' data-sn-key="r.id"' : kind == 'key with state' ? ' data-sn-key="pre + r.id"' : '';
    const html = kind == 'key fields'
      ? `<sn-resource name="rows" src="/api/rows" key="id"></sn-resource>
         <div id="st" data-sn-state="{ hits: '' }"><ul><template data-sn-for="r in rows">${ROW}</template></ul><p data-sn-text="hits"></p></div>`
      : `<div id="st" data-sn-state="{ rows: [], hits: '', pre: 'k' }"><ul><template data-sn-for="r in rows"${key}>${ROW}</template></ul><p data-sn-text="hits"></p>
         <button data-sn-on-click="rows = rows.slice(); pre = pre">w</button></div>`;
    // (the button: the page writes its state, so the build keeps it live for the test's writes)
    const a = await render(html, { dev: false, requests: mockRequests({ 'GET /api/rows': () => data }) });
    expect(g.__snNo_rg ? 'table' : 'generated').toBe(gen ? 'generated' : 'table');
    const st = a.state(a.root.querySelector('#st')!);
    const set = async (items: Item[]) => {
      data = items;
      if (kind == 'key fields') { a.app.resource('rows').refresh(); await a.settle(); }
      else { st.update((s: any) => { s.rows = items; }); await a.flush(); }
    };
    // a kept row's item changes in place (a field of the same object); for a resource, a new object of the same key
    const edit = async (id: string, v: string) => {
      if (kind == 'key fields') await set(data.map((x) => (x?.id == id ? { id, t: { v } } : x)));
      else { st.update((s: any) => { s.rows.find((x: Item) => x?.id == id).t.v = v; }); await a.flush(); }
    };
    if (kind == 'key fields') await a.settle(); else await set(first);
    const lis = () => [...a.root.querySelectorAll('li')];
    return {
      set, edit,
      ids: () => lis().map((l) => l.querySelector('i')!.textContent),
      texts: () => lis().map((l) => l.textContent),
      hits: () => a.root.querySelector('p')!.textContent,
      click: async () => { for (const l of lis()) l.click(); await a.flush(); },
    };
  } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
}

const pool = new Map<string, Item>();
/** the item of `id`, the same object every time in one test; `X` has no `t` (its row's text binding throws) */
const it = (id: string): Item => { let x = pool.get(id); if (!x) pool.set(id, (x = id == 'X' ? { id } : { id, t: { v: id.toLowerCase() } })); return x; };
const items = (s: string): Item[] => [...s].map((c) => (c == '0' ? null : it(c)));
beforeEach(() => pool.clear());

/** after recovery: a kept row's text follows its item, every row's handler runs once */
async function alive(p: Awaited<ReturnType<typeof page>>, now: string) {
  const first = now[0]!;
  await p.edit(first, 'new');
  expect(p.ids()).toEqual([...now]);
  expect(p.texts()[0]).toBe(first + 'new');
  await p.click();
  expect(p.hits()).toBe(now);
}

for (const kind of KINDS) for (const gen of [true, false]) {
  const mode = `${kind}, ${gen ? 'generated' : 'table'}`;

  test(`R: a run that adds an item whose binding throws, then the good one: each row once [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABC'));
    expect(p.ids()).toEqual(['A', 'B', 'C']);
    await p.set(items('ABCX'));
    // (the binding fails alone: X's row is there)
    expect(p.ids()).toEqual(['A', 'B', 'C', 'X']);
    await p.set(items('ABCD'));
    expect(p.texts()).toEqual(['Aa', 'Bb', 'Cc', 'Dd']);
    await alive(p, 'ABCD');
  });

  test(`R: a failed run that reorders (C A, then a throw), then C A: in that order, B gone [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABC'));
    await p.set(items('CAX'));
    await p.set(items('CA'));
    expect(p.texts()).toEqual(['Cc', 'Aa']);
    await alive(p, 'CA');
  });

  test(`R: a failed run where the key throws (an item that is null; no key: no failed run, a row for it) [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABC'));
    await p.set(items('CA0B'));
    await p.set(items('BC'));
    expect(p.texts()).toEqual(['Bb', 'Cc']);
    await alive(p, 'BC');
  });

  test(`R: a run whose first item's binding throws: every row, then another run [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABC'));
    await p.set(items('XCA'));
    expect(p.ids()).toEqual(['X', 'C', 'A']);
    await p.set(items('CAB'));
    expect(p.texts()).toEqual(['Cc', 'Aa', 'Bb']);
    await alive(p, 'CAB');
  });

  test(`R: two failed runs in a row, then a good one [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABC'));
    await p.set(items('BX'));
    await p.set(items('CA0'));
    await p.set(items('AD'));
    expect(p.texts()).toEqual(['Aa', 'Dd']);
    await alive(p, 'AD');
  });

  test(`R: a first render with a binding that throws shows every row, the next run all its rows [${mode}]`, async () => {
    const p = await page(kind, gen, items('ABX'));
    expect(p.ids()).toEqual(['A', 'B', 'X']);
    await p.set(items('BA'));
    expect(p.texts()).toEqual(['Bb', 'Aa']);
    await alive(p, 'BA');
  });
}
