// A page a server ended with its error text (sinter-axum: the data could not be fetched) has `<body data-sn-failed>`:
// the page's script binds nothing in it
import { expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';

const page = `<!doctype html><html><head></head><body><p data-sn-state="{ n: 1 }" data-sn-text="'n ' + n" data-sn-on-click="n++">Error, please retry later.</p></body></html>`;

test('a page whose body is marked failed is not bound', async () => {
  const ok = await render(page);
  ok.root.querySelector('p')!.click();
  await ok.flush();
  expect(ok.root.querySelector('p')!.textContent).toBe('n 2');
  // (as a server writes it: the source may not)
  const failed = await render(page, { firstPaint: { afterEarly: () => document.body.setAttribute('data-sn-failed', '') } });
  const before = failed.root.querySelector('p')!.textContent;
  failed.root.querySelector('p')!.click();
  await failed.flush();
  expect(failed.root.querySelector('p')!.textContent).toBe(before);
});
