// render() on the next back end (src/testing/next.ts, docs/proposals/next-backend.md §4.1, task 1.9): the page compiled
// as render() compiles it, generated in `function` form and mounted on the real rt modules with render()'s environment
// and request mock; what render() drives of main's App (flush, settle, state(), busy, destroy) works on it; both passes
// have run when render() returns, unless `wire: 'late'`.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { configure } from '../../src/index.js';
import { config } from '../../src/runtime/config.js';
import { memoryStorage, mockRequests, render } from '../../src/testing/index.js';
import { TODO, type NextApp } from '../../src/testing/next.js';

const next = { backend: 'next' } as const;
const app = (r: { app: unknown }) => r.app as unknown as NextApp;

afterEach(() => { config.request = []; vi.unstubAllEnvs(); delete (globalThis as { [TODO]?: 'skip' })[TODO]; });
/** The page's handler (it keeps the state a binding) left out: task 1.10 generates handlers. */
const withoutHandlers = () => { (globalThis as { [TODO]?: 'skip' })[TODO] = 'skip'; };

describe('render() on the next back end', () => {
  test('a page with a resource: requests through the mock, settle() delivers, the list and its meta render', async () => {
    const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 2, name: 'Grace' }, { id: 1, name: 'Ada' }] } });
    const r = await render(`<sn-resource name="contacts" src="/api/contacts" select="contacts" key="id" order="name"></sn-resource>
      <p data-sn-text="$meta.contacts.loading ? 'loading' : 'idle'"></p>
      <ul><template data-sn-for="c in contacts"><li data-sn-text="c.name"></li></template></ul>`, { ...next, requests });
    expect(r.root.querySelector('p')!.textContent).toBe('loading');
    expect(app(r).req.inflight).toBe(1);
    await r.settle();
    expect([...r.root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Ada', 'Grace']);
    expect(r.root.querySelector('p')!.textContent).toBe('idle');
    expect(requests.calls.map((c) => c.url)).toEqual(['/api/contacts']);
    expect(app(r).req.inflight).toBe(0);
    expect(r.app.resource('contacts').all()).toHaveLength(2);
    expect(r.app.page.$meta.contacts.loadedAt).toEqual(new Date('2026-01-01T09:00:00Z'));
  });

  test('both passes and the rows are wired when render() returns: state(el).update() reaches a row binding', async () => {
    withoutHandlers();
    const r = await render(`<main data-sn-state="{ xs: [{ t: 'a' }, { t: 'b' }] }"><button data-sn-on-click="xs = []"></button>
      <ul><template data-sn-for="x in xs"><li data-sn-text="x.t"></li></template></ul></main>`, next);
    expect(app(r).pg.w).toBe(1);
    expect(app(r).pg.l).toBe(0);
    r.state(r.root.querySelector('main')!).update((s) => { s.xs[1].t = 'B'; });
    await r.flush();
    expect([...r.root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['a', 'B']);
  });

  test('`wire: \'late\'`: the window between the passes, until a change is flushed', async () => {
    withoutHandlers();
    const r = await render('<main data-sn-state="{ n: 1 }"><button data-sn-on-click="n++"></button><p data-sn-text="n"></p></main>', { ...next, wire: 'late' });
    expect(app(r).pg.w).toBe(0);
    expect(r.root.querySelector('p')!.textContent).toBe('1');
    await r.flush();
    expect(app(r).pg.w).toBe(0);
    r.state(r.root.querySelector('main')!).update((s) => { s.n = 5; });
    await r.flush();
    expect(app(r).pg.w).toBe(1);
    expect(r.root.querySelector('p')!.textContent).toBe('5');
  });

  test('a `call` resource is busy while its function runs; settle() waits for it', async () => {
    let done!: (v: unknown) => void;
    const r = await render('<sn-resource name="d" call="digest(\'a\')"></sn-resource><p data-sn-text="d"></p>', { ...next, actions: { digest: () => new Promise((ok) => { done = ok; }) } });
    expect(r.app.busy).toBe(1);
    setTimeout(() => done('#a'), 5);
    await r.settle();
    expect(r.app.busy).toBe(0);
    expect(r.root.querySelector('p')!.textContent).toBe('#a');
  });

  test('main\'s configuration carries over: the app\'s middleware runs before the mock', async () => {
    const seen: string[] = [];
    configure({ request: [(req, go) => { seen.push(req.url); return go(req); }] });
    const r = await render('<sn-resource name="u" src="/api/u"></sn-resource><p data-sn-text="u?.n"></p>', { ...next, requests: mockRequests({ 'GET /api/u': { n: 'Ada' } }) });
    await r.settle();
    expect(seen).toEqual(['http://localhost/api/u']);
    expect(r.root.querySelector('p')!.textContent).toBe('Ada');
  });

  test('the environment is render()\'s: the page-load cache uses the test\'s session storage', async () => {
    const session = memoryStorage();
    const html = '<sn-resource name="u" src="/api/u" cache></sn-resource><p data-sn-text="u?.n"></p>';
    await (await render(html, { ...next, session, requests: mockRequests({ 'GET /api/u': { n: 'Ada' } }) })).settle();
    const r = await render(html, { ...next, session, requests: mockRequests({ 'GET /api/u': { n: 'Grace' } }) });
    expect(r.root.querySelector('p')!.textContent).toBe('Ada');
  });

  test('a binding that throws is a runtime warning; the next render destroys the page', async () => {
    const r = await render('<p data-sn-text="boom()">x</p>', { ...next, helpers: { boom: () => { throw new Error('no'); } } });
    expect(r.root.querySelector('p')!.textContent).toBe('x');
    // (a dev build, render()'s default: the dev module names its place, once; the paint and wire passes threw the same)
    expect(r.warnings().map((w) => w.message)).toEqual(['sinter: binding `text` on <p> at /test/page.html:1:18 threw: no']);
    // (a production build: each throw as it is)
    const prod = await render('<p data-sn-text="boom()">x</p>', { ...next, dev: false, helpers: { boom: () => { throw new Error('no'); } } });
    expect(prod.warnings().map((w) => w.message)).toEqual(['sinter: no', 'sinter: no']);
    await render('<p>y</p>', next);
    expect(app(prod).pg.x).toBe(1);
  });

  test('`firstPaint`: the page\'s draw module draws over the HTML, then the first module adopts what it drew', async () => {
    const page = `<!doctype html><html><head><script type="application/json" data-sn-resource="c">{"c":[{"id":1,"name":"Ada"},{"id":2,"name":"Grace"}]}</script></head><body>
      <sn-resource name="c" src="/api/c" select="c" key="id"></sn-resource><ul><template data-sn-for="x in c"><li data-sn-text="x.name"></li></template></ul></body></html>`;
    let drawn: Element[] = [], queue: unknown;
    const r = await render(page, { ...next, firstPaint: { afterEarly: () => { drawn = [...document.querySelectorAll('li')]; queue = (globalThis as { sn$q?: unknown }).sn$q; } } });
    expect(drawn.map((l) => l.textContent)).toEqual(['Ada', 'Grace']);
    expect(Array.isArray(queue) && (queue as unknown[]).length).toBe(6);
    // adopted: the same nodes, the queue taken
    expect([...r.root.querySelectorAll('li')]).toEqual(drawn);
    expect((globalThis as { sn$q?: unknown }).sn$q).toBe(0);
  });
  test('`firstPaint: { early }`: not run on the next back end, which never runs the app\'s early module; the page warns (SN550)', async () => {
    let ran = 0;
    const r = await render('<p data-sn-text="$locale"></p>', { ...next, strict: false, firstPaint: { early: () => { ran++; configure({ locale: { get: () => 'de', set() {} } }); } } });
    expect(ran).toBe(0);
    expect(r.diagnostics.map((d) => d.code)).toContain('SN550');
    expect(r.diagnostics.find((d) => d.code === 'SN550')!.message).toContain('Move its `configure(...)` call into the config module');
    expect(r.root.querySelector('p')!.textContent).not.toBe('de');
    // (strict: an error, as a strict build fails on it)
    await expect(render('<p></p>', { ...next, strict: true, firstPaint: { early: () => { ran++; } } })).rejects.toThrow(/SN550/);
    expect(ran).toBe(0);
    // main runs it
    await render('<p></p>', { backend: 'main', firstPaint: { early: () => { ran++; } } });
    expect(ran).toBe(1);
  });
});
