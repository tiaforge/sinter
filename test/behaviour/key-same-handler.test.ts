// A click and key filters with the same statement (`data-sn-on-click`, `-keydown-enter`, `-keydown-space`): a minified
// build gives the three one function, and each binding keeps its own filter (weather's forecast items: Enter toggled
// twice, once per keydown binding, and so did nothing)
import { expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';

const page = `<div data-sn-state="{ open: false, n: 0 }">
  <p id="i" tabindex="0" data-sn-on-click="open = !open; n++" data-sn-on-keydown-enter="open = !open; n++" data-sn-on-keydown-space="open = !open; n++" data-sn-text="open + ' ' + n"></p>
</div>`;

test('Enter runs the statement once, another key not at all, a click once', async () => {
  for (const dev of [true, false]) {
    const { root, flush } = await render(page, { dev });
    const p = root.querySelector('#i') as HTMLElement;
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(p.textContent, `dev ${dev}`).toBe('true 1');
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();
    expect(p.textContent, `dev ${dev}`).toBe('true 1');
    p.click();
    await flush();
    expect(p.textContent, `dev ${dev}`).toBe('false 2');
  }
});
