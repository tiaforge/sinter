// A swap (src/lean/swap-run.ts) keeps the elements both pages mark `data-sn-permanent`, and the next page's code takes
// over what the old one rendered in them. The old page's handlers on those elements go with it (`leave`): a click runs
// the next page's handler once, not the old page's too (once more after each swap), an action sends one request, and
// a debounced click still waiting when the page went does not run after it. What the next page adopts stays (the rows).
// The steps are swap-run.ts's (as test/behaviour/rowgen-harness.ts of the row tests does them), with its own `leave`.
// Seen first in Chromium on a built two-page app (A -> B -> A -> B by links): each click ran every page's handler.
// (The two pages here differ in the kept element's state, `who`, which a build refuses (SN346: one place for it); it
// only tells whose handler ran. A text of `who` would show 'A' still: the build writes a constant's text into the HTML.)
import { expect, test } from 'vitest';
import { mockRequests, render, type Rendered } from '../../src/testing/index.js';
import { leave } from '../../src/lean/swap-run.js';

const page = (who: string) => `
  <aside data-sn-permanent="k" data-sn-state="{ rows: [{ id: 1 }, { id: 2 }], who: '${who}', q: '' }">
    <button id="btn" data-sn-on-click="rec(who + ':btn')">b</button>
    <ul><template data-sn-for="r in rows"><li data-sn-on-click="rec(who + ':row' + r.id)" data-sn-text="r.id"></li></template></ul>
    <button id="deb" data-sn-on-click="rec(who + ':deb')" data-sn-debounce-click="50ms">d</button>
    <input id="field" data-sn-model="q" data-sn-on-input="rec(who + ':input')">
    <button id="act" data-sn-post="/api/hit" data-sn-then="rec(who + ':act')">a</button>
  </aside>`;

test('after each swap a kept element runs only the shown page\'s handlers, once; its rows are adopted', async () => {
  const calls: string[] = [];
  const rec = (x: string) => { calls.push(x); return true; };
  const requests = mockRequests({ 'POST /api/hit': { ok: 1 } });
  const build = async (html: string) => {
    const was = process.env.LEAN_KEEP;
    process.env.LEAN_KEEP = 'swap';
    try { return await render(html, { strict: false, dev: false, requests, helpers: { rec }, firstFrame: false }); } finally {
      if (was === undefined) delete process.env.LEAN_KEEP; else process.env.LEAN_KEEP = was;
    }
  };
  let r: Rendered = await build(page('A'));
  await r.settle();
  const swap = async (who: string) => {
    const old = [...r.root.querySelectorAll('[data-sn-permanent]')];
    // the old page goes (swap-run.ts: before the next one mounts)
    leave(old);
    const g = globalThis as any, SW = Symbol.for('sinter.swapping'), PG = Symbol.for('sinter.pages');
    g[PG] = {};
    g[SW] = 1;
    // (a page registers under its script's URL, which a built page's script has: the harness's has none, so one is lent)
    const cs = Object.getOwnPropertyDescriptor(document, 'currentScript');
    Object.defineProperty(document, 'currentScript', { configurable: true, get: () => ({ src: 'http://x/page-' + who + '.js' }) });
    let next: Rendered;
    try { next = await build(page(who)); } finally { delete g[SW]; if (cs) Object.defineProperty(document, 'currentScript', cs); else delete (document as any).currentScript; }
    const p = Object.values(g[PG])[0] as { boot: (keep: Element[]) => unknown };
    delete g[PG];
    [...next.root.querySelectorAll('[data-sn-permanent]')].forEach((n, i) => n.replaceWith(old[i]));
    expect(p.boot(old)).toBe(1);
    r = next;
    await r.settle();
  };
  const $ = (sel: string) => r.root.querySelector(sel) as HTMLElement;
  const exercise = async (who: string) => {
    calls.length = 0;
    const posts = requests.calls.length;
    $('#btn').click();
    $('li').click();
    $('#deb').click();
    await r.advance(60);
    const f = $('#field') as HTMLInputElement;
    f.value = 'x';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    $('#act').click();
    await r.settle();
    expect(calls).toEqual([`${who}:btn`, `${who}:row1`, `${who}:deb`, `${who}:input`, `${who}:act`]);
    expect(requests.calls.length - posts).toBe(1);
    // one handler per type on each (the model's input and change, and the page's input on the field)
    expect(($('#btn') as any).$h).toHaveLength(3);
    expect(($('li') as any).$h).toHaveLength(3);
    expect(($('#field') as any).$h).toHaveLength(9);
  };
  await exercise('A');
  const li = $('li');
  for (const who of ['B', 'A', 'B']) {
    await swap(who);
    // the rows the first page rendered: adopted, not rendered again
    expect($('li')).toBe(li);
    expect([...r.root.querySelectorAll('li')].map((x) => x.textContent)).toEqual(['1', '2']);
    await exercise(who);
  }
  // a debounced click still waiting when the page goes: it does not run after the swap
  // (its timer is on the clock of the render it was set in: moved on after the swap)
  calls.length = 0;
  $('#deb').click();
  const was = r;
  await swap('A');
  await was.advance(100);
  await r.settle();
  expect(calls).toEqual([]);
});
