import { beforeEach, expect, test, vi } from 'vitest';
import { createResource } from '../src/runtime/store.js';
import { reset } from './core-flags.js';

// the store on its own, not a page's: every part of the core on (test/core-flags.ts)
beforeEach(() => reset(true));

test('writes made while a load is in flight survive its older response', () => {
  const r = createResource<{ id: number; t: string }>('c', { key: ['id'], order: null });
  r.replace([{ id: 1, t: 'old' }]);
  const mark = r.startLoad();          // GET sent
  r.upsert({ id: 2, t: 'new' });      // POST answered, `then` upserts
  r.merge('1', { t: 'edited' });      // a server event patches
  r.replace([{ id: 1, t: 'old' }]);    // the GET answers with data from before both writes
  r.endLoad(mark, true);
  expect(r.all().map((x) => `${x.id}:${x.t}`)).toEqual(['1:edited', '2:new']);
});

test('writes before a load started are not replayed', () => {
  const r = createResource<{ id: number }>('c', { key: ['id'], order: null });
  r.upsert({ id: 1 });
  const mark = r.startLoad();
  r.replace([{ id: 2 }]);             // the server no longer has item 1
  r.endLoad(mark, true);
  expect(r.all().map((x) => x.id)).toEqual([2]);
});

test('a failed or aborted load replays nothing', () => {
  const r = createResource<{ id: number }>('c', { key: ['id'], order: null });
  const mark = r.startLoad();
  r.upsert({ id: 1 });
  r.remove('1');
  r.endLoad(mark, false);
  expect(r.all()).toEqual([]);
});

test('meta.total is current without reading the items, and a total alone marks only meta', () => {
  const r = createResource<{ id: number }>('c', { key: ['id'], order: null });
  const marks: string[] = [];
  r.onDirty = (what) => marks.push(what);
  r.replace([{ id: 1 }]);
  r.setTotal(5);
  expect(r.meta.total).toBe(5);
  expect(marks).toEqual(['data', 'meta']);
  marks.length = 0;
  r.setTotal(5);
  expect(marks).toEqual([]);
  // an optimistic removal counts against the total at once
  r.addLayer([{ op: 'remove', key: '1' }]);
  expect(r.meta.total).toBe(4);
});

test('a removal the server writes lowers the total, as a committed optimistic one does', () => {
  const r = createResource<{ id: number }>('c', { key: ['id'], order: null });
  r.replace([{ id: 1 }, { id: 2 }, { id: 3 }]);
  r.setTotal(3);
  r.remove('9');                      // not in the list: the total stays
  expect(r.meta.total).toBe(3);
  r.remove('2');                      // a server event
  expect(r.meta.total).toBe(2);
  const id = r.addLayer([{ op: 'remove', key: '1' }]);
  expect(r.meta.total).toBe(1);
  r.commitLayer(id);                  // counted once
  expect(r.meta.total).toBe(1);
  const again = r.addLayer([{ op: 'remove', key: '3' }]);
  r.remove('3');                      // the server's event before the request answers: counted once
  r.commitLayer(again);
  expect(r.meta.total).toBe(0);
});

test('a sorted list changed in place matches a full sort, ties in arrival order', () => {
  const r = createResource<{ id: number; n: string }>('c', { key: ['id'], order: 'n' });
  r.replace([{ id: 1, n: 'b' }, { id: 2, n: 'a' }, { id: 3, n: 'b' }]);
  expect(r.all().map((x) => x.id)).toEqual([2, 1, 3]);
  r.merge('3', { n: 'a' });          // ties with 2, which arrived first
  r.upsert({ id: 4, n: 'a' });       // a new key ties last
  r.merge('2', { n: 'a' });          // an updated key keeps its arrival place among ties
  expect(r.all().map((x) => x.id)).toEqual([2, 3, 4, 1]);
  r.remove('3');
  r.upsert({ id: 3, n: 'a' });       // removed and added again: arrives anew
  expect(r.all().map((x) => x.id)).toEqual([2, 4, 3, 1]);
});

test('a page that shows only the total updates when it loads', async () => {
  const { render, mockRequests } = await import('../src/testing/index.js');
  const requests = mockRequests({ 'GET /api/rows': { rows: [{ id: 1 }], total: 42 } });
  const { root, settle } = await render(`<sn-resource name="rows" src="/api/rows" select="rows" total="total" key="id"></sn-resource>
    <p data-sn-text="$meta.rows.total"></p>`, { requests });
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('42');
});

test('a locale change re-sorts strings, and later writes patch the new order', () => {
  let locale = 'en';
  const r = createResource<{ id: number; n: string }>('c', { key: ['id'], order: 'n', locale: () => locale });
  r.replace([{ id: 1, n: 'z' }, { id: 2, n: 'ä' }, { id: 3, n: 'a' }]);
  expect(r.all().map((x) => x.id)).toEqual([3, 2, 1]);
  locale = 'sv';
  expect(r.all().map((x) => x.id)).toEqual([3, 1, 2]);
  r.upsert({ id: 4, n: 'b' });
  expect(r.all().map((x) => x.id)).toEqual([3, 4, 1, 2]);
});

test('timestamps sort by their characters, as a collator would, and none is made for them; other strings use one', () => {
  const made = vi.spyOn(Intl, 'Collator');
  try {
    const at = ['2024-01-04T02:22:22.390Z', '2023-12-31T23:59:59.999Z', '2024-01-04T02:22:22.389Z', '2024-10-04T02:22:22.390Z', '2024-01-04T02:22:22.390Z'];
    const list = (l: string[], locale: string) => {
      const r = createResource<{ id: number; t: string }>('c', { key: ['id'], order: '-t', locale: () => locale });
      r.replace(l.map((t, id) => ({ id, t })));
      return r.all().map((x) => x.t);
    };
    expect(list(at, 'en-x-one')).toEqual([at[3], at[0], at[4], at[2], at[1]]);
    expect(made).not.toHaveBeenCalled();
    // not all of one form (a fraction of another length, an offset): the collator, as before
    const mixed = ['2024-01-04T02:22:22.5Z', '2024-01-04T02:22:22.123Z', '2024-01-04T02:22:22+02:00'];
    expect(list(mixed, 'en-x-two')).toEqual([...mixed].sort(new Intl.Collator('en', { numeric: true }).compare).reverse());
    expect(list(['a2', 'a10', 'B1'], 'en-x-two')).toEqual(['B1', 'a10', 'a2']);
    expect(made).toHaveBeenCalled();
  } finally { made.mockRestore(); }
});
