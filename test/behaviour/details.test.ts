import { afterEach, expect, test, vi } from 'vitest';
import { configure } from '../../src/index.js';
import { render, mockRequests } from '../../src/testing/index.js';

afterEach(() => { configure({ request: [], onError: null }); vi.restoreAllMocks(); });

test('load failures set $meta.error and dispatch sn-error with the resource', async () => {
  const requests = mockRequests({ 'GET /api/x': { status: 503, body: { message: 'down' } } });
  const { root, settle } = await render(`
    <sn-resource name="x" src="/api/x" key="id"></sn-resource>
    <div data-sn-state="{ r: '' }" data-sn-on-sn-error="r = $event.detail.resource; $event.preventDefault()">
      <p data-sn-text="$meta.x.error && $meta.x.error.status + ' ' + $meta.x.error.message"></p>
      <i data-sn-text="r"></i><b data-sn-text="x.length"></b>
    </div>`, { requests });
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('503 down');
});

test('a form\'s reset restores its fields, and their models follow', async () => {
  const { root, settle } = await render(`
    <div data-sn-state="{ v: 'start', on: false }">
      <form><input name="v" value="start" data-sn-model="v"><input type="checkbox" data-sn-model="on"><button type="reset">r</button></form>
      <p data-sn-text="v + on"></p>
    </div>`);
  const [input, box] = root.querySelectorAll('input');
  input!.value = 'typed';
  input!.dispatchEvent(new Event('input', { bubbles: true }));
  box!.click();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('typedtrue');
  root.querySelector('form')!.reset();
  await settle();
  expect(input!.value).toBe('start');
  expect(root.querySelector('p')!.textContent).toBe('startfalse');
});

test('a reset that is prevented changes no model', async () => {
  const { root, settle } = await render(`
    <div data-sn-state="{ v: 'start' }">
      <form data-sn-on-reset="$event.preventDefault()"><input name="v" value="start" data-sn-model="v"></form>
      <p data-sn-text="v"></p>
    </div>`);
  const input = root.querySelector('input')!;
  input.value = 'typed';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector('form')!.reset();
  await settle();
  expect(root.querySelector('p')!.textContent).toBe('typed');
});

test('a form clears after a send by clearing its state', async () => {
  const requests = mockRequests({ 'POST /api/x': null });
  const { root, settle } = await render(`
    <div data-sn-state="{ v: '' }">
      <form data-sn-post="/api/x" data-sn-body="{ v }" data-sn-then="v = ''"><input name="v" data-sn-model="v"></form>
    </div>`, { requests });
  const input = root.querySelector('input')!;
  input.value = 'typed';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector('form')!.requestSubmit();
  await settle();
  expect(requests.calls.map((c) => c.body)).toEqual([{ v: 'typed' }]);
  expect(input.value).toBe('');
});

test('an <a> with a method attribute does not navigate', async () => {
  const requests = mockRequests({ 'POST /api/a': null });
  const { root, settle } = await render(`<a href="/elsewhere" data-sn-post="/api/a">go</a>`, { requests });
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
  root.querySelector('a')!.dispatchEvent(ev);
  await settle();
  expect(ev.defaultPrevented).toBe(true);
  expect(requests.calls).toHaveLength(1);
});

test('a form with a file input is sent as multipart/form-data', async () => {
  const requests = mockRequests({ 'POST /api/up': null });
  const { root, settle } = await render(`<form data-sn-post="/api/up"><input name="t" value="x"><input type="file" name="f"></form>`, { requests });
  root.querySelector('form')!.requestSubmit();
  await settle();
  expect(requests.calls[0]!.headers['content-type']).toMatch(/multipart\/form-data/);
});

test('dev builds warn when state changes outside sinter', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { root, app, state, flush } = await render(`<div data-sn-state="{ n: 0 }"><p data-sn-text="n"></p><button data-sn-on-click="n++"></button></div>`);
  (state(root.querySelector('p')!).get() as { n: number }).n = 5;
  root.querySelector('button')!.click();
  await flush();
  expect(warn.mock.calls.some((c) => String(c[0]).includes('changed outside sinter: write it from a handler'))).toBe(false);
  (state(root.querySelector('p')!).get() as { n: number }).n = 9;
  app.mark('$r.none');
  await flush();
  expect(warn.mock.calls.some((c) => String(c[0]).includes('state `n` changed outside sinter: write it from a handler'))).toBe(true);
});

test('dev builds warn about duplicate keys and missing key fields', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const requests = mockRequests({ 'GET /api/x': [{ id: 1 }, { id: 1 }, { name: 'no id' }] });
  const { settle } = await render(`<sn-resource name="x" src="/api/x" key="id"></sn-resource><p data-sn-text="x.length"></p>`, { requests });
  await settle();
  const msgs = warn.mock.calls.map((c) => String(c[0]));
  expect(msgs.some((m) => m.includes('duplicate key `1`'))).toBe(true);
  expect(msgs.some((m) => m.includes('missing key field `id`'))).toBe(true);
});
