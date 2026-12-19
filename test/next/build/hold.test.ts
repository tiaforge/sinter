// A page load's morph hold (src/next/build/hold.ts) on a page that uses `data-sn-transition`: with a name pending, the
// head file's trigger holds the first paint until the draw script has run (deferred, render-blocking), and the draw
// script's end names the element of that name on `pagereveal`, as rt/transition.ts `arrive` would; otherwise nothing.
// (In Chromium: e2e/navigation's morph steps under `SINTER_BACKEND=next`.)
import { afterEach, beforeEach, expect, test } from 'vitest';
import { HOLD, NAME, withHold } from '../../../src/next/build/hold.js';
import { ATTR, KEY, PENDING_MAX, ident } from '../../../src/next/rt/transition.js';

/** the head file's trigger, then (the draw script's end, held when a name is pending) the naming */
const run = () => (new Function(`return ${HOLD}`)() as () => void)();
const draws = () => new Function(NAME)();
const settle = () => new Promise<void>((r) => setTimeout(r));
/** the parser's tags as it inserts them, into <head> (before the body exists) */
const tag = (src: string) => {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.append(s);
  return s;
};
function transition() {
  let done!: () => void;
  const finished = new Promise<void>((r) => { done = r; });
  return { vt: { finished, ready: Promise.resolve(), updateCallbackDone: Promise.resolve() }, done: async () => { done(); await settle(); } };
}
const reveal = (vt: object | null) => { const e = new Event('pagereveal'); Object.assign(e, { viewTransition: vt }); dispatchEvent(e); };

let body: HTMLElement;
beforeEach(() => {
  // (the head file runs before the parser has made the body)
  body = document.body;
  body.remove();
  document.head.replaceChildren();
  sessionStorage.clear();
});
afterEach(() => { document.documentElement.append(body); body.replaceChildren(); (self as { sn$vh?: unknown }).sn$vh = undefined; });

const pend = (v: string, age = 0) => sessionStorage.setItem(KEY, JSON.stringify({ v, t: Date.now() - age }));
const page = (v: string) => {
  document.documentElement.append(body);
  body.innerHTML = `<h1 ${ATTR}="${v}">x</h1><p ${ATTR}="other">y</p>`;
  return body.querySelector('h1')!;
};

test('a name pending: the draw script is held (deferred, render-blocking), and the element of that name named on pagereveal until the transition finishes', async () => {
  pend('item-2');
  run();
  const other = tag('/assets/app-head-abcdefgh.js'), draw = tag('/assets/item-draw-qv5MU_-D.js');
  await settle();
  expect([draw.async, draw.defer, draw.getAttribute('blocking')]).toEqual([false, true, 'render']);
  expect([other.async, other.defer, other.getAttribute('blocking')]).toEqual([true, false, null]);
  const h1 = page('item-2'), t = transition();
  draws();
  reveal(t.vt);
  expect(h1.style.viewTransitionName).toBe(ident('item-2'));
  // (its CSSOM property: view-transition-class comes with cross-document view transitions in Chrome and Safari)
  expect((h1.style as unknown as Record<string, string>).viewTransitionClass).toBe('sn-transition');
  expect(body.querySelector('p')!.style.viewTransitionName).toBe('');
  // taken: the rest module's `arrive` finds none
  expect(sessionStorage.getItem(KEY)).toBeNull();
  await t.done();
  expect(h1.style.viewTransitionName).toBe('');
  expect((h1.style as unknown as Record<string, string>).viewTransitionClass).toBe('');
  // (once: a later pagereveal, a restore from the back/forward cache, is the rest module's)
  pend('item-2');
  reveal(transition().vt);
  expect(h1.style.viewTransitionName).toBe('');
});

test('no name pending, or one older than PENDING_MAX: nothing is held or named', async () => {
  for (const age of [-1, PENDING_MAX + 1]) {
    if (age >= 0) pend('item-2', age);
    run();
    const draw = tag('/assets/item-draw-qv5MUqAD.js');
    await settle();
    expect([draw.async, draw.defer, draw.getAttribute('blocking')]).toEqual([true, false, null]);
    const h1 = page('item-2');
    draws();
    reveal(transition().vt);
    expect(h1.style.viewTransitionName).toBe('');
    body.remove();
    document.head.replaceChildren();
  }
});

test('no view transition (none opted in, less motion): nothing named, the name taken', async () => {
  pend('item-2');
  run();
  const h1 = page('item-2');
  draws();
  reveal(null);
  expect(h1.style.viewTransitionName).toBe('');
  expect(sessionStorage.getItem(KEY)).toBeNull();
});

test('run with a body there (a swap\'s commit runs the next page\'s head function): nothing, the name left to the swap', async () => {
  pend('item-2');
  const h1 = page('item-2');
  run();
  const draw = tag('/assets/item-draw-qv5MUqAD.js');
  await settle();
  expect(draw.async).toBe(true);
  draws();
  reveal(transition().vt);
  expect(h1.style.viewTransitionName).toBe('');
  expect(sessionStorage.getItem(KEY)).not.toBeNull();
});

test('the head file: the page functions run with the hold only when one calls it', () => {
  expect(withHold('[function(){a()}][0]()', false)).toBe('[function(){a()}][0]()');
  expect(withHold('[function(){h();a()}][0]()', true)).toBe(`(h=>{[function(){h();a()}][0]()})(${HOLD})`);
  // rt/transition.ts's literals
  expect(HOLD).toContain(`"${KEY}"`);
  expect(NAME).toContain(`"[${ATTR}]"`);
  expect(NAME).toContain(`"${KEY}"`);
  expect(HOLD).toContain(`<=${PENDING_MAX.toExponential().replace('+', '')})`);
});
