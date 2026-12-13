// render()'s first-frame mode (`firstFrame`, SINTER_FF; src/testing/lean.ts): where a `head: 'async'` build gives the
// page a first frame (src/lean/ff.ts), it is generated and run before the page mounts, and the body it drew must be the
// page's first render on all it drew (src/lean/ff-check.ts), else render() rejects.
import { expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';

const LIST = `<main data-sn-state="{ n: 2, items: [{ id: 1, t: 'Zeta' }, { id: 2, t: 'Äpple' }, { id: 3, t: 'Alpha' }] }">
  <p id="n" data-sn-text="'n ' + n"></p><ul><template data-sn-for="it in items"><li data-sn-text="it.t"></li></template></ul>
  <button id="inc" data-sn-on-click="n++">+</button></main>`;

test('a page with a first frame: drawn, the same as the first render, then the page works as before', async () => {
  const { root, flush } = await render(LIST, { firstFrame: true });
  expect([...root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Zeta', 'Äpple', 'Alpha']);
  root.querySelector<HTMLButtonElement>('#inc')!.click();
  await flush();
  expect(root.querySelector('#n')!.textContent).toBe('n 3');
});

test('what the first frame draws differently from the first render rejects, naming the difference', async () => {
  // (a helper that answers differently each time it is called: the first frame's call and the page's differ)
  let k = 0;
  const tick = () => ++k;
  await expect(render(`<main data-sn-state="{ n: 0 }"><ul><template data-sn-if="n == 0"><li data-sn-text="tick()"></li></template></ul><button data-sn-on-click="n++">+</button></main>`, { firstFrame: true, dev: false, helpers: { tick } }))
    .rejects.toThrow(/the first frame differs from the page's first render[\s\S]*<li>1<\/li>[\s\S]*<li>2<\/li>/);
  // off: nothing is compared
  k = 0;
  await render(`<main data-sn-state="{ n: 0 }"><ul><template data-sn-if="n == 0"><li data-sn-text="tick()"></li></template></ul><button data-sn-on-click="n++">+</button></main>`, { firstFrame: false, dev: false, helpers: { tick } });
  expect(k).toBe(1);
});
