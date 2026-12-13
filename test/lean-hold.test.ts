// The hold of early clicks as a script of its own (src/lean/hold.ts, a one-page build with `head: 'async'`): it holds
// what the runtime's own hold would (src/lean/share.ts `heldFor`, the rule rt.ts `early` and the first frame use),
// leaves an element the page's script has bound alone, and hands its list to whoever takes it.
import { expect, test } from 'vitest';
import { heldFor } from '../src/lean/share.js';

test('the hold script holds what `heldFor` names, not a bound element; at `load` it replays what nobody took', async () => {
  document.body.innerHTML = `
    <button id="b" data-sn-click><span id="bs">+</span></button>
    <div id="d" data-sn-click><a id="da" href="#x">link in a handler</a><input id="di"><label id="dl">l</label><i id="dt">text</i>
      <button id="dc" commandfor="x">command</button><button id="dp">plain button</button></div>
    <a id="a" href="#y" data-sn-click><b id="ab">handled link</b></a>
    <p id="p">nothing</p>
    <form id="f" data-sn-submit><input id="fi"><button id="fb" data-sn-click>go</button></form>
    <form id="g"><button id="gb">native</button></form>
    <div data-sn-submit><form id="h"></form></div>`;
  const want: Array<Element | null> = [], sn = ((globalThis as any)[Symbol.for('sinter')] ??= {});
  // (the window's capture comes before the document's, where the script listens)
  for (const t of ['click', 'submit']) window.addEventListener(t, (e) => want.push(heldFor(e, undefined)), true);
  // (what was not held: its default must not navigate or submit in the test's document)
  for (const t of ['click', 'submit']) document.addEventListener(t, (e) => e.preventDefault());
  await import('../src/lean/hold.js');
  const H = sn.held as unknown[][];
  expect(H).toEqual([]);
  const $ = (id: string) => document.getElementById(id)!;
  const fire = (id: string, type: string) => {
    const n = H.length, e = new Event(type, { bubbles: true, cancelable: true });
    $(id).dispatchEvent(e);
    const held = H.length > n ? (H[n]![0] as Element) : null;
    // (held: prevented, and its entry is the element, the type, the target and the event)
    if (held) { expect(e.defaultPrevented).toBe(true); expect(H[n]!.slice(1, 4)).toEqual([type, $(id), e]); }
    return held;
  };
  for (const id of ['b', 'bs', 'd', 'da', 'di', 'dl', 'dt', 'dc', 'dp', 'a', 'ab', 'p', 'fb', 'fi', 'gb']) expect([id, fire(id, 'click')]).toEqual([id, want.at(-1)]);
  for (const id of ['f', 'g', 'h']) expect([id, fire(id, 'submit')]).toEqual([id, want.at(-1)]);
  // (the rule itself, so the comparison above is not two wrong answers)
  // (by id: happy-dom hands out a form under more than one object)
  const id = (el: Element | null) => el && (el.id || 'parent of ' + el.firstElementChild!.id);
  expect(id(fire('bs', 'click'))).toBe('b');
  expect(fire('da', 'click')).toBe(null);
  expect(id(fire('dt', 'click'))).toBe('d');
  expect(id(fire('ab', 'click'))).toBe('a');
  expect(id(fire('f', 'submit'))).toBe('f');
  expect(fire('g', 'submit')).toBe(null);
  expect(id(fire('h', 'submit'))).toBe('parent of h');
  // an element the page's script has bound (`$h`, rt.ts `hand`): its own from then on
  ($('b') as any).$h = ['click', () => 1, undefined];
  expect(fire('bs', 'click')).toBe(null);
  expect(id(fire('dt', 'click'))).toBe('d');
  // at `load`, nobody having taken the list: what is held goes on as the browser would have done it, and it stops holding
  const seen: string[] = [];
  $('d').addEventListener('click', (e) => seen.push((e.target as Element).id));
  H.length = 0;
  fire('dt', 'click');
  expect(seen).toEqual([]);
  window.dispatchEvent(new Event('load'));
  expect(seen).toEqual(['dt']);
  expect(H).toEqual([]);
  expect(fire('dt', 'click')).toBe(null);
});
