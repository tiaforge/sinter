// Uploads have no time limit (src/runtime/request.ts), `$event` in `then` and `catch` is the event that started the action,
// and a component's tag takes handlers for sinter's own events.
import { expect, test } from 'vitest';
import { defaultEnv, type Env } from '../../src/runtime/env.js';
import { createRequestLayer, TIMEOUT } from '../../src/runtime/request.js';
import type { SinterError } from '../../src/runtime/config.js';
import { mockRequests, render } from '../../src/testing/index.js';

const files = () => { const f = new FormData(); f.set('title', 'a'); f.set('file', new File(['abc'], 'a.txt')); return f; };

/** an environment whose timers run only by hand; `on` are the ones set and not cleared */
function layerOf(fetch: Env['fetch']) {
  const on = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  const env: Env = {
    ...defaultEnv, fetch, href: () => 'http://localhost/',
    setTimeout: (fn, ms) => { on.set(++n, { fn, ms }); return n; },
    clearTimeout: (id) => { on.delete(id as number); },
  };
  return { layer: createRequestLayer(env, []), on };
}
const hangs = (req: Request) => new Promise<Response>((_, no) => req.signal.addEventListener('abort', () => no(req.signal.reason)));
const tick = () => new Promise((r) => setTimeout(r));

test('a form with files has no time limit; other bodies keep 30 s', async () => {
  let answer = (_: Response) => {};
  const { layer, on } = layerOf(() => new Promise((ok) => { answer = ok; }));
  const p = layer.send('/files', { method: 'POST', body: files() });
  await tick();
  expect(on.size).toBe(0);
  answer(new Response(null, { status: 204 }));
  expect(await p).toBe(null);

  const other = layerOf(hangs), q = other.layer.send('/files', { method: 'POST', body: { title: 'a' } }).catch((e: SinterError) => e);
  await tick();
  expect([...other.on.values()].map((t) => t.ms)).toEqual([TIMEOUT]);
  [...other.on.values()][0]!.fn();
  expect((await q as SinterError).message).toBe('request timed out');
});

test('a file as the body is sent as it is, with its type and no time limit', async () => {
  const sent: Request[] = [];
  const { layer, on } = layerOf((req) => { sent.push(req); return new Promise(() => {}); });
  void layer.send('/file', { method: 'POST', body: new File(['abc'], 'a.txt', { type: 'text/plain' }) });
  void layer.send('/file', { method: 'PUT', body: new Blob(['{"a":1}'], { type: 'text/plain' }), headers: { 'Content-Type': 'application/x-own' } });
  void layer.send('/file', { method: 'POST', body: new Blob(['abc']) });
  await tick();
  expect(on.size).toBe(0);
  expect(sent.map((r) => r.headers.get('Content-Type'))).toEqual(['text/plain', 'application/x-own', null]);
  expect(await Promise.all(sent.map((r) => r.text()))).toEqual(['abc', '{"a":1}', 'abc']);
});

test('`$event` in `then` and `catch` is the event that started the action, null with run()', async () => {
  const requests = mockRequests({ 'POST /ok': null, 'POST /no': { status: 500 } });
  const { root, settle } = await render(`
    <main data-sn-state="{ log: '' }">
      <div data-sn-post="/ok" data-sn-trigger="pick" data-sn-then="log += 'then ' + $event.detail + ';'" id="ok"></div>
      <div data-sn-post="/no" data-sn-trigger="pick" data-sn-catch="log += 'catch ' + $event.detail + ';'" id="no"></div>
      <button id="save" data-sn-post="/ok" data-sn-then="log += ($event ? $event.type : 'none') + ';'"></button>
      <button id="runs" data-sn-on-click="run('save')"></button><b data-sn-text="log"></b>
    </main>`, { requests });
  for (const id of ['ok', 'no']) { root.querySelector(`#${id}`)!.dispatchEvent(new CustomEvent('pick', { bubbles: true, detail: id })); await settle(); }
  for (const id of ['save', 'runs']) { root.querySelector<HTMLElement>(`#${id}`)!.click(); await settle(); }
  expect(root.querySelector('b')!.textContent).toBe('then ok;catch no;click;none;');
});

test('a component that declares its events: its tag takes a handler for sinter\'s own too', async () => {
  const requests = mockRequests({ 'POST /files': { status: 500 } });
  const { root, settle } = await render('<main data-sn-state="{ n: 0 }"><x-send data-sn-on-sn-error="n = $event.detail.error.status; $event.preventDefault()"></x-send><b data-sn-text="n"></b></main>', {
    requests, components: { 'x-send': '<template data-sn-props="" data-sn-emits="{ done: null }"><button data-sn-post="/files" data-sn-then="emit(\'done\', null)"></button></template>' },
  });
  root.querySelector('button')!.click();
  await settle();
  expect(root.querySelector('b')!.textContent).toBe('500');
});
