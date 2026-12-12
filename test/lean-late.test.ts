// The lean back end loads what runs actions (src/lean/rt-act.ts) after the first render. A trigger before then waits
// for it, and sends what it would have sent at that moment. (The behaviour tests have the module at once;
// LEAN_LATE=1 runs them all as a browser loads it.)
import { afterEach, beforeEach, expect, test } from 'vitest';
import { render, mockRequests } from '../src/testing/index.js';

let was: string | undefined;
beforeEach(() => { was = process.env.LEAN_LATE; process.env.LEAN_LATE = '1'; });
afterEach(() => { if (was === undefined) delete process.env.LEAN_LATE; else process.env.LEAN_LATE = was; });

test('a click before the action code is here waits for it, and sends the state of the click', async () => {
  const requests = mockRequests({ 'POST /api/save': { ok: true } });
  const { root, settle } = await render(`
    <div data-sn-state="{ n: 1, done: false }">
      <form data-sn-post="/api/save" data-sn-body="{ n: n }" data-sn-then="done = true"><button>save</button></form>
      <button class="inc" type="button" data-sn-on-click="n = n + 1">+</button>
      <p data-sn-text="done ? 'saved' : ''"></p>
    </div>`, { requests, backend: 'lean' });
  const form = root.querySelector('form')!;
  const submit = new Event('submit', { bubbles: true, cancelable: true });
  form.dispatchEvent(submit);
  // (its native default is prevented at once: the browser does not submit the form)
  expect(submit.defaultPrevented).toBe(true);
  expect(requests.calls).toEqual([]);
  (root.querySelector('.inc') as HTMLButtonElement).click();
  await settle();
  expect(requests.calls.map((c) => [c.method, c.path, c.body])).toEqual([['POST', '/api/save', { n: 1 }]]);
  expect(root.querySelector('p')!.textContent).toBe('saved');
});
