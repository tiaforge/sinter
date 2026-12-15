// `sinter({ apis })`: POST resources, and the head's preload links.
import { afterEach, describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { config, configure, setEnv } from '../../src/runtime/config.js';
import { defaultEnv } from '../../src/runtime/env.js';
import { compile } from '../../src/compiler/index.js';
import { mockRequests, render } from '../../src/testing/index.js';
import { apiProject, SPEC } from '../apis.test.js';

const doc = parse(SPEC);
afterEach(() => {
  setEnv(defaultEnv); configure({ retry: null });
  config.apis = [];
});

describe('request settings per API', () => {

  test('render({ defaultApi }) is renamed to the API\'s own `default: true`', async () => {
    await expect(render('<p></p>', { apis: { main: { base: '/v1' }, other: { base: '/v2' } }, defaultApi: 'main' } as never)).rejects.toThrow('render({ defaultApi }) is renamed to `apis: { main: { default: true } }`');
    const requests = mockRequests({ 'GET /v2/x': { n: 1 } });
    const { root, settle } = await render('<sn-resource name="x" src="/x"></sn-resource><p data-sn-text="x?.n"></p>', { requests, apis: { main: { base: '/v1' }, other: { base: '/v2', default: true, operations: { 'GET /x': {} } } } });
    await settle();
    expect(root.querySelector('p')!.textContent).toBe('1');
  });

  test('render({ apis }): `items` in a shape is renamed to `select`', async () => {
    await expect(render('<p></p>', { apis: { main: { base: '/v1', operations: { 'GET /me': { items: 'user' } as never } } } })).rejects.toThrow("`main.operations['GET /me'].items` is renamed to `select`");
  });

  test('render: a page written with paths of an API', async () => {
    const requests = mockRequests({ 'GET /v1/contacts': { contacts: [{ id: 1, name: 'Ada' }] } });
    const { root, settle } = await render('<sn-resource name="contacts" src="/contacts"></sn-resource><p data-sn-text="contacts[0].name"></p>', {
      requests, apis: { main: { openapi: doc, headers: { 'X-Api': '2' }, defaults: { 'GET /contacts': { select: 'contacts', key: 'id' } } } },
    });
    await settle();
    expect(root.querySelector('p')!.textContent).toBe('Ada');
    expect(requests.calls.map((c) => [c.url, c.headers['x-api']])).toEqual([['/v1/contacts', '2']]);
  });
});

describe('method="POST" resources', () => {
  test('loaded with a POST of its body, again when the body changes; shared by URL and body', async () => {
    const requests = mockRequests({ 'POST /v1/search': (req: { body: { q: string } }) => [{ id: 1, name: req.body.q }] });
    const { root, settle, flush } = await render(`
      <div data-sn-state="{ q: 'a' }">
        <sn-resource name="hits" src="/search" method="POST" body="{ q }" key="id"></sn-resource>
        <sn-resource name="same" src="/search" method="POST" body="{ q }" key="id"></sn-resource>
        <input data-sn-model="q"><p data-sn-text="hits[0].name + same[0].name"></p>
      </div>`, { requests, url: 'https://api.example.com/', apis: { main: { openapi: doc } } });
    await settle();
    expect(root.querySelector('p')!.textContent).toBe('aa');
    expect(requests.calls.map((c) => [c.method, c.url, c.body])).toEqual([['POST', '/v1/search', { q: 'a' }]]);
    const input = root.querySelector('input')!;
    input.value = 'b';
    input.dispatchEvent(new Event('input'));
    await flush();
    await settle();
    expect(root.querySelector('p')!.textContent).toBe('bb');
    expect(requests.calls.map((c) => c.body)).toEqual([{ q: 'a' }, { q: 'b' }]);
  });

  test('refused with cache, paginate, each; body needs POST; checked against the API', () => {
    const p = apiProject({ apis: { main: { openapi: 'openapi.yml' } } });
    const codes = (html: string) => compile(html, { file: `${p.root}/page.html`, root: p.root, dev: false, readFile: p.readFile, helpers: { module: null, names: [], namespaces: {} }, openapi: p.openapi, apis: p.apis })
      .diagnostics.map((d) => `${d.code} ${d.message}`);
    expect(codes('<sn-resource cache name="h" src="/search" method="POST" key="id"></sn-resource><p data-sn-text="h"></p>')[0]).toMatch(/^SN401 `cache` does not combine with `method="POST"`/);
    expect(codes('<sn-resource name="h" src="/search" body="{}" key="id"></sn-resource><p data-sn-text="h"></p>')[0]).toMatch(/^SN102 `body` needs `method="POST"`/);
    expect(codes('<sn-resource name="h" src="/contacts/{1}" method="POST" key="id"></sn-resource><p data-sn-text="h"></p>')[0]).toMatch(/^SN326 `POST \/contacts\/\{…\}` is no operation/);
  });
});

describe('the build: preloads, embedding', () => {
  const build = (o: Record<string, unknown>, html: string) => {
    const p = apiProject({ apis: { main: { openapi: 'openapi.yml', defaults: { 'GET /contacts': { select: 'contacts', key: 'id' } }, ...o } } });
    return compile(html, { file: `${p.root}/page.html`, root: p.root, dev: false, readFile: p.readFile, helpers: { module: null, names: [], namespaces: {} }, openapi: p.openapi, apis: p.apis, origins: ['https://api.example.com'], embed: !!o.embed, preloads: true, moduleSrc: '/x.js' });
  };
  const PAGE = '<html><head></head><body><sn-resource name="contacts" src="/contacts"></sn-resource><p data-sn-text="contacts.length"></p></body></html>';
  const link = (html: string) => /<link rel="preload" as="fetch"[^>]*>/.exec(html)?.[0] ?? null;

  test('a preload link: crossorigin, use-credentials for credentials: include, none for static headers', () => {
    expect(link(build({}, PAGE).html)).toBe('<link rel="preload" as="fetch" crossorigin="" href="https://api.example.com/v1/contacts">');
    expect(link(build({ credentials: 'include' }, PAGE).html)).toBe('<link rel="preload" as="fetch" crossorigin="use-credentials" href="https://api.example.com/v1/contacts">');
    expect(link(build({ headers: { 'X-Api': '2' } }, PAGE).html)).toBeNull();
  });

  test('the page module sets the APIs; the manifest lists the static headers', () => {
    expect(build({ headers: { 'X-Api': '2' } }, PAGE).module).toContain('$apis([{"n":"main","b":"https://api.example.com/v1","h":{"X-Api":"2"}},{"n":"site","b":""}]);');
    // without settings too: `apiOf(url)` names a request's API for middleware
    expect(build({}, PAGE).module).toContain('$apis([{"n":"main","b":"https://api.example.com/v1"},{"n":"site","b":""}]);');
    const embedded = build({ headers: { 'X-Api': '2' }, embed: true } as never, '<html><head></head><body><sn-resource name="contacts" src="/contacts?q={$url.q}"></sn-resource><p data-sn-text="contacts.length"></p></body></html>');
    expect(embedded.embed?.[0]).toMatchObject({ resource: 'contacts', headers: { 'X-Api': '2' } });
  });
});
