// `firstPaint(html, { url })`: the first frame drawn as at that URL (the draw reads `location`): `$url`, the query and
// the route's parameters (`data-sn-path`); without it, `http://localhost/`.
import { expect, test } from 'vitest';
import { firstPaint } from '@tiaforge-ui/sinter/testing';

const page = `<!doctype html><html data-sn-path="/blog/:slug"><head></head><body>
  <p id="slug" data-sn-text="$url.slug ?? '-'"></p>
  <p id="tab" data-sn-text="$url.tab ?? '-'"></p>
  <template data-sn-if="$url.tab == '2'"><p id="second">second</p></template>
</body></html>`;

test('the first frame at the given URL: its route parameter, its query', async () => {
  const { root } = await firstPaint(page, { url: '/blog/hello?tab=2' });
  expect(root.querySelector('#slug')!.textContent).toBe('hello');
  expect(root.querySelector('#tab')!.textContent).toBe('2');
  expect(root.querySelector('#second')).not.toBeNull();
});

test('an absolute URL; without one, http://localhost/', async () => {
  const at = await firstPaint(page, { url: 'https://example.com/blog/other?tab=1' });
  expect([at.root.querySelector('#slug')!.textContent, at.root.querySelector('#tab')!.textContent]).toEqual(['other', '1']);
  expect(at.root.querySelector('#second')).toBeNull();
  const none = await firstPaint(page);
  expect([none.root.querySelector('#slug')!.textContent, none.root.querySelector('#tab')!.textContent]).toEqual(['-', '-']);
});
