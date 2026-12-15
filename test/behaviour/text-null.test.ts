// @vitest-environment jsdom
// `data-sn-text` over null or undefined renders empty text, so a binding needs no `?? ''` or `x ? x.y : ''`;
// `sinter check` takes a nullable field as it is.
import { expect, test } from 'vitest';
import { checkPage } from '../../src/check/index.js';



test('sinter check: a nullable field and an optional chain in data-sn-text need no fallback', () => {
  const html = `<html><body><sn-resource name="p" src="/api/p" type="{ bio: string | null }"></sn-resource>
    <sn-resource name="t" src="/api/t" type="{ title: string }"></sn-resource>
    <p data-sn-text="p.bio"></p><h1 data-sn-text="t?.title"></h1></body></html>`;
  expect(checkPage(html)).toEqual([]);
});
