// `order` on <sn-resource>: numbers sort without an Intl.Collator (a document's first Intl object loads its locale
// data, ~20 ms on a phone, before the page's other requests leave); strings sort by the locale's collation.
import { afterEach, expect, test, vi } from 'vitest';
import { mockRequests, render } from '../../src/testing/index.js';

afterEach(() => vi.restoreAllMocks());

const page = (order: string) => `
  <main>
    <sn-resource name="rows" src="/api/rows" select="rows" key="name" order="${order}"></sn-resource>
    <p data-sn-text="rows.map((r) => r.name).join()"></p>
  </main>`;
const rows = { rows: [{ name: 'b', rank: 3 }, { name: 'B', rank: 1 }, { name: 'a', rank: 2 }] };

test('a number order makes no collator', async () => {
  const made = vi.spyOn(Intl, 'Collator');
  const r = await render(page('rank'), { requests: mockRequests({ 'GET /api/rows': rows }) });
  await r.settle();
  expect(r.root.querySelector('p')!.textContent).toBe('B,a,b');
  expect(made).not.toHaveBeenCalled();
});

test('a string order sorts by the locale\'s collation, descending with `-`', async () => {
  const r = await render(page('name'), { requests: mockRequests({ 'GET /api/rows': rows }) });
  await r.settle();
  expect(r.root.querySelector('p')!.textContent).toBe('a,b,B');
  const d = await render(page('-name'), { requests: mockRequests({ 'GET /api/rows': rows }) });
  await d.settle();
  expect(d.root.querySelector('p')!.textContent).toBe('B,b,a');
});
