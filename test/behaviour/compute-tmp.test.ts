import { expect, test } from 'vitest';
import { render, firstPaint } from '../../src/testing/index.js';

const parse = (s: string) => ({ words: String(s).split(' ').filter(Boolean) });
const lazyMod = () => {
  let open!: () => void; const gate = new Promise<void>((ok) => { open = ok; });
  const calls: string[] = [];
  return { calls, open, helpers: { crunch: { members: ['parse'], load: async () => { await gate; return { parse: (s: string) => { calls.push(s); return parse(s); } }; } } } };
};
const page = `<!doctype html><html><head><script type="application/json" data-sn-resource="post">{"body":"a b c"}</script></head><body><sn-resource name="post" src="/api/post"></sn-resource>
<main data-sn-let="{ doc: crunch.parse(post.body) }"><p data-sn-text="doc ? doc.words.length : 'later'"></p></main></body></html>`;

test('hit', async () => {
  const m = lazyMod();
  const r = await render(page, { lazyHelpers: m.helpers, compute: { helpers: ['crunch.parse'], run: { 'crunch.parse': parse } }, dev: false });
  console.log(document.head.innerHTML);
  expect(r.root.querySelector('p')!.textContent).toBe('3');
  expect(m.calls).toEqual([]);
});
test('early', async () => {
  const m = lazyMod();
  const fp = await firstPaint(page, { lazyHelpers: m.helpers, compute: { helpers: ['crunch.parse'], run: { 'crunch.parse': parse } } });
  console.log(fp.root.innerHTML);
});
