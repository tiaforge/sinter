// The lean back end loads what decides on navigations (swaps, `sn-navigate` guards: src/lean/rt-navs.ts, the
// navigation script) after the first render. A link clicked before then waits for it and is clicked again once it has
// run, so its navigation is decided as any later one (here the guards; the test environment has no Navigation API, so
// links go by their click); a `navigate()` call waits too. (The behaviour tests have the module at once; LEAN_LATE=1
// loads it a task later, as here.)
import { afterEach, beforeEach, expect, test } from 'vitest';
import { render } from '../src/testing/index.js';

let was: string | undefined;
beforeEach(() => { was = process.env.LEAN_LATE; process.env.LEAN_LATE = '1'; });
afterEach(() => { if (was === undefined) delete process.env.LEAN_LATE; else process.env.LEAN_LATE = was; });

const PAGE = `
  <form data-sn-state="{ dirty: false, seen: '', n: 0 }" data-sn-on-input="dirty = true"
        data-sn-on-sn-navigate="seen = $event.kind + ' ' + $event.to; dirty && $event.preventDefault()">
    <input id="field"><b id="seen" data-sn-text="seen"></b><i id="n" data-sn-text="n"></i>
    <a id="counted" href="/counted" data-sn-on-click="n = n + 1">counted</a>
  </form>
  <button id="go" data-sn-on-click="navigate('/next')"></button>
  <a id="away" href="/elsewhere">away</a>
  <a id="frag" href="#part">part</a>`;

async function setup() {
  const r = await render(PAGE, { url: 'http://localhost/' });
  // (each click's default, once everything on the way has seen it)
  const seenAtWindow: Array<[string, boolean]> = [];
  const rec = (e: Event) => seenAtWindow.push([(e.target as Element).id, e.defaultPrevented]);
  window.addEventListener('click', rec);
  const click = (id: string) => {
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    r.root.querySelector(`#${id}`)!.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const text = (id: string) => r.root.querySelector(`#${id}`)!.textContent;
  return { ...r, click, text, seenAtWindow, done: () => window.removeEventListener('click', rec) };
}

test('a link clicked before the navigation script has run waits for it, then asks the guards (refused: stays)', async () => {
  const p = await setup();
  p.root.querySelector('#field')!.dispatchEvent(new Event('input', { bubbles: true }));
  // held: the browser does not follow it yet, and no guard was asked
  expect(p.click('away')).toBe(true);
  expect(p.text('seen')).toBe('');
  await p.settle();
  // clicked again once the script has run: the guard saw it and refused it (the page has unsaved changes)
  expect(p.text('seen')).toBe('push http://localhost/elsewhere');
  expect(p.seenAtWindow).toEqual([['away', true], ['away', true]]);
  expect(p.navigations).toEqual([]);
  p.done();
});

test('a held link the guards allow is followed; its own handler ran once; a fragment link is the browser\'s at once', async () => {
  const p = await setup();
  expect(p.click('frag')).toBe(false);
  expect(p.click('counted')).toBe(true);
  await p.flush();
  expect(p.text('n')).toBe('1');
  expect(p.text('seen')).toBe('');
  await p.settle();
  expect(p.text('seen')).toBe('push http://localhost/counted');
  // (the second click is not prevented: the browser follows the link)
  expect(p.seenAtWindow).toEqual([['frag', false], ['counted', true], ['counted', false]]);
  expect(p.text('n')).toBe('1');
  p.done();
});

test('a navigate() call before the navigation script has run goes once it has, through the guards', async () => {
  const p = await setup();
  p.click('go');
  expect(p.navigations).toEqual([]);
  await p.settle();
  expect(p.text('seen')).toBe('push http://localhost/next');
  expect(p.navigations).toEqual(['http://localhost/next']);
  p.done();
});
