// `sn-progress` and the time limit of uploads (src/progress.ts, src/runtime/request.ts), and `$event` in `then` and
// `catch`. Uploads over a real connection: test/vite/progress.test.ts.
import { expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';
import { defaultEnv, type Env } from '../../src/runtime/env.js';
import { createRequestLayer, TIMEOUT } from '../../src/runtime/request.js';
import type { SinterError } from '../../src/runtime/config.js';
import { mockRequests, render } from '../../src/testing/index.js';

const files = () => { const f = new FormData(); f.set('title', 'a'); f.set('file', new File(['abc'], 'a.txt')); return f; };

/** an environment whose timers run only by hand; `on` are the ones set and not cleared */
function layerOf(fetch: Env['fetch']) {
  const on = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  const layer = createRequestLayer({
    ...defaultEnv, fetch, href: () => 'http://localhost/',
    setTimeout: (fn, ms) => { on.set(++n, { fn, ms }); return n; },
    clearTimeout: (id) => { on.delete(id as number); },
  }, []);
  return { layer, on };
}
const hangs = (req: Request) => new Promise<Response>((_, no) => req.signal.addEventListener('abort', () => no(req.signal.reason)));
const tick = () => new Promise((r) => setTimeout(r));

test('a body with a file has no time limit where nothing tells how far it is; one without a file keeps 30 s', async () => {
  let answer = (_: Response) => {};
  const { layer, on } = layerOf(() => new Promise((ok) => { answer = ok; }));
  const p = layer.send('/files', { method: 'POST', body: files() });
  await tick();
  expect(on.size).toBe(0);
  answer(new Response(null, { status: 204 }));
  expect(await p).toBe(null);

  const plain = new FormData();
  plain.set('title', 'a');
  const other = layerOf(hangs), q = other.layer.send('/files', { method: 'POST', body: plain }).catch((e: SinterError) => e);
  await tick();
  expect([...other.on.values()].map((t) => t.ms)).toEqual([TIMEOUT]);
  [...other.on.values()][0]!.fn();
  expect((await q as SinterError).message).toBe('request timed out');
});

test('where it is told, the 30 s start again with each part that leaves', async () => {
  const { layer, on } = layerOf(async () => { throw new Error('not by fetch'); });
  let moved = () => {};
  const p = layer.send('/files', { method: 'POST', body: files(), upload: (req, m) => { moved = m; return hangs(req); } }).catch((e: SinterError) => e);
  await tick();
  const [first] = [...on.keys()];
  moved();
  expect(on.size).toBe(1);
  expect(on.has(first!)).toBe(false);
  const [last] = [...on.values()];
  expect(last!.ms).toBe(TIMEOUT);
  last!.fn();
  expect(await p).toMatchObject({ status: 0, message: 'request timed out' });
  expect(on.size).toBe(0);
});

test('only a body with a file goes by `upload`', async () => {
  const { layer } = layerOf(async () => new Response('fetched'));
  expect(await layer.send('/x', { method: 'POST', body: { a: 1 }, upload: async () => new Response('uploaded') })).toBe('fetched');
  expect(await layer.send('/x', { method: 'POST', body: files(), upload: async () => new Response('uploaded') })).toBe('uploaded');
});

test('only a page with a handler for `sn-progress` loads the module', () => {
  const of = (on: string) => compile(`<form data-sn-state="{ n: 0 }" data-sn-post="/files" ${on}><input type="file" name="f"></form>`, { file: '/p/src/x.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  expect(of('data-sn-on-sn-progress="n = $event.detail.loaded / $event.detail.total"').module).toContain('runtime/progress');
  expect(of('data-sn-on-sn-error="n = 1"').module).not.toContain('runtime/progress');
});

test('a test sends the event itself: render() sends uploads through its own fetch', async () => {
  const requests = mockRequests({ 'POST /files': { ok: true } });
  const { root, settle } = await render(`
    <main data-sn-state="{ part: 0 }" data-sn-on-sn-progress="part = $event.detail.loaded / $event.detail.total">
      <form data-sn-post="/files"><input name="title" value="a"><input type="file" name="f"></form><b data-sn-text="part"></b>
    </main>`, { requests });
  root.querySelector('form')!.dispatchEvent(new CustomEvent('sn-progress', { bubbles: true, detail: { loaded: 1, total: 4 } }));
  await settle();
  expect(root.querySelector('b')!.textContent).toBe('0.25');
  root.querySelector('form')!.requestSubmit();
  await settle();
  expect(requests.calls).toHaveLength(1);
  expect(requests.calls[0]!.body).toBeInstanceOf(FormData);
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

test('sinter check types its detail; a component\'s tag takes the handler, for an action in the component', async () => {
  const { checkPage } = await import('../../src/check/index.js');
  const page = (x: string) => `<div data-sn-state="{ n: 0 }"><form data-sn-post="/files" data-sn-on-sn-progress="n = ${x}"><input type="file" name="f"></form><b data-sn-text="n"></b></div>`;
  expect(checkPage(page('$event.detail.loaded'))).toEqual([]);
  expect(checkPage(page('$event.detail.sent')).map((d) => [d.code, d.message])).toEqual([['SN208', expect.stringMatching(/Property 'sent' does not exist/)]]);

  const { root, settle } = await render('<main data-sn-state="{ n: 0 }"><x-send data-sn-on-sn-progress="n = $event.detail.loaded"></x-send><b data-sn-text="n"></b></main>', {
    components: { 'x-send': '<template data-sn-props="" data-sn-emits="{ done: null }"><form data-sn-post="/files" data-sn-then="emit(\'done\', null)"><input type="file" name="f"></form></template>' },
  });
  root.querySelector('form')!.dispatchEvent(new CustomEvent('sn-progress', { bubbles: true, detail: { loaded: 3, total: 4 } }));
  await settle();
  expect(root.querySelector('b')!.textContent).toBe('3');
});
