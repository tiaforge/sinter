// A list's empty state over an embedded resource (docs/spec.md, "Resource status early"): the embedded payload is the
// resource's first load, so at mount it is loaded (`loadedAt` set), not loading and has no error.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mockRequests, render } from '../../src/testing/index.js';

const PAGE = (data: unknown, res = '', body = '') => `<!doctype html><html><head>${data === undefined ? '' : `<script type="application/json" data-sn-resource="c">${typeof data === 'string' ? data : JSON.stringify(data)}</script>`}</head><body>
  <sn-resource name="c" src="/api/c" select="c" key="id" ${res}></sn-resource>
  ${body || '<ul><template data-sn-for="x in c"><li data-sn-text="x.name"></li></template><template data-sn-else><li id="none">None</li></template></ul>'}
</body></html>`;
const none = () => document.getElementById('none');
const shape = () => document.body.querySelector('ul')?.outerHTML.replace(/<!--[^>]*-->/g, '') ?? '';

// a request sent at mount would never be answered here
beforeEach(() => { vi.stubGlobal('fetch', () => new Promise(() => {})); });
afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

test('the page module mounts an embedded resource loaded, not loading, without error', async () => {
  const r = await render(PAGE({ c: [] }, '', `<p id="s" data-sn-text="[!!$meta.c.loadedAt, $meta.c.loading, $meta.c.error].join()"></p>`), { requests: mockRequests({}) });
  expect(r.root.querySelector('#s')!.textContent).toBe('true,false,');
  // a `refresh` reloads quietly: still not loading after its first reload starts
  const q = await render(PAGE({ c: [] }, 'refresh="1s"', `<p id="s" data-sn-text="$meta.c.loading"></p>`), { requests: mockRequests({}) });
  expect(q.root.querySelector('#s')!.textContent).toBe('false');
});


test('a placeholder the server left empty: the page module loads it, and the empty state waits for that load', async () => {
  let early = 'unset';
  const requests = mockRequests({ 'GET /api/c': { c: [] } });
  const r = await render(PAGE(''), { requests, firstPaint: { afterEarly: () => { early = shape(); } } });
  expect(early).not.toContain('None');
  await r.settle();
  expect(none()).not.toBeNull();
});
