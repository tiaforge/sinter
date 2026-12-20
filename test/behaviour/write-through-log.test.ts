// Dev builds log what write-through applied as a trace (warning 21, rt/dev.ts: `console.debug`), which strict mode does
// not fail on: one line per application (rt/res-write.ts `trace`; nested items their own line, rt/nested.ts), each
// resource with what was done to it (merge, upsert, upsert body+key, refresh, remove; nested: merge <fields>, remove
// nested). A production build has none of it (`__SN_DEV__` false: the trace is compiled out).
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { mockRequests, render } from '../../src/testing/index.js';
import { warningSink } from '../../src/shared/dev.js';

const json = (schema: unknown) => ({ description: 'ok', content: { 'application/json': { schema } } });
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const Article = { type: 'object', properties: { slug: { type: 'string' }, favoritesCount: { type: 'integer' } } };
const Label = { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } };
const Comment = { type: 'object', properties: { id: { type: 'integer' }, body: { type: 'string' }, replies: { type: 'array', items: ref('Comment') } } };
const SPEC = {
  openapi: '3.0.3',
  paths: {
    '/api/articles': { get: { responses: { '200': json({ type: 'object', properties: { articles: { type: 'array', items: ref('Article') } } }) } } },
    '/api/articles/feed': { get: { responses: { '200': json({ type: 'object', properties: { articles: { type: 'array', items: ref('Article') } } }) } } },
    '/api/articles/{slug}': { delete: { responses: { '204': { description: 'gone' } } } },
    '/api/articles/{slug}/favorite': { post: { responses: { '200': json({ type: 'object', properties: { article: ref('Article') } }) } } },
    '/api/labels': {
      get: { responses: { '200': json({ type: 'object', properties: { labels: { type: 'array', items: ref('Label') } } }) } },
      post: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } }, responses: { '200': json({ type: 'object', properties: { id: { type: 'integer' } } }) } },
    },
    '/api/c': { get: { responses: { '200': json({ type: 'array', items: ref('Comment') }) } } },
    '/api/c/{id}': {
      put: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { body: { type: 'string' } } } } } }, responses: { '200': json({ type: 'object', properties: { comment: ref('Comment') } }) } },
      delete: { responses: { '204': { description: 'gone' } } },
    },
  },
  components: { schemas: { Article, Label, Comment } },
};

let debug: MockInstance, warn: MockInstance, before = 0;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  before = warningSink().list.length;
});
afterEach(() => {
  // (never a warning: not to the console's warnings, not to the sink strict mode reads)
  expect(warn).not.toHaveBeenCalled();
  expect(warningSink().list.length).toBe(before);
  debug.mockRestore(); warn.mockRestore();
});
const traced = () => debug.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('write-through'));

test('each application logs one debug line: the request, then each resource with what was done to it', async () => {
  let n = 1;
  const requests = mockRequests({
    'GET /api/articles': { articles: [{ slug: 'x', favoritesCount: 1 }] }, 'GET /api/articles/feed': { articles: [{ slug: 'x', favoritesCount: 1 }] },
    'POST /api/articles/x/favorite': () => ({ article: { slug: 'x', favoritesCount: ++n } }),
  });
  const { root, settle } = await render(`
    <sn-resource name="articles" src="/api/articles" select="articles" key="slug"></sn-resource>
    <sn-resource name="feed" src="/api/articles/feed" select="articles" key="slug"></sn-resource>
    <ul><template data-sn-for="a in articles"><li><span data-sn-text="a.favoritesCount"></span><button data-sn-post="/api/articles/{a.slug}/favorite">fav</button></li></template></ul>`, { requests, openapi: SPEC });
  await settle();
  for (let i = 0; i < 2; i++) { root.querySelector('button')!.click(); await settle(); }
  expect(root.querySelector('span')!.textContent).toBe('3');
  expect(traced()).toEqual(Array(2).fill('sinter: write-through after `POST /api/articles/x/favorite`: articles: merge, feed: merge'));
});

test('the kinds: upsert body+key, refresh, remove', async () => {
  let posts = 0;
  const requests = mockRequests({
    'GET /api/labels': { labels: [{ id: 1, name: 'a' }] }, 'POST /api/labels': () => (++posts == 1 ? { id: 2 } : {}),
    'GET /api/articles': { articles: [{ slug: 'x', favoritesCount: 1 }] }, 'DELETE /api/articles/x': { status: 204 },
  });
  const { root, settle } = await render(`
    <sn-resource name="labels" src="/api/labels" select="labels" key="id"></sn-resource>
    <sn-resource name="articles" src="/api/articles" select="articles" key="slug"></sn-resource>
    <button id="add" data-sn-post="/api/labels" data-sn-body="{ name: 'b' }">add</button>
    <template data-sn-for="a in articles"><button class="del" data-sn-delete="/api/articles/{a.slug}">x</button></template>`, { requests, openapi: SPEC });
  await settle();
  // (the key came back: the body plus the key; then no key: the list loads again)
  for (let i = 0; i < 2; i++) { (root.querySelector('#add') as HTMLElement).click(); await settle(); }
  (root.querySelector('.del') as HTMLElement).click();
  await settle();
  expect(traced()).toEqual(['sinter: write-through after `POST /api/labels`: labels: upsert body+key', 'sinter: write-through after `POST /api/labels`: labels: refresh', 'sinter: write-through after `DELETE /api/articles/x`: articles: remove']);
});

test('nested items: their own line', async () => {
  const NODE = `<template data-sn-props="{ comment: { id: number; body: string; replies: any[] } }">
  <li><p data-sn-text="comment.body"></p>
    <button class="edit" data-sn-put="/api/c/{comment.id}" data-sn-body="{ body: 'edited' }"></button>
    <button class="del" data-sn-delete="/api/c/{comment.id}"></button>
    <ul><template data-sn-for="r in comment.replies" data-sn-key="r.id"><comment-node data-sn-with="{ comment: r }"></comment-node></template></ul>
  </li>
</template>`;
  const requests = mockRequests({
    'GET /api/c': [{ id: 1, body: 'a', replies: [{ id: 2, body: 'b', replies: [] }] }],
    'PUT /api/c/2': { comment: { id: 2, body: 'from the server', replies: [] } },
    'DELETE /api/c/2': { status: 204 },
  });
  const { root, settle } = await render(`<sn-resource name="comments" src="/api/c" key="id"></sn-resource>
    <ul><template data-sn-for="c in comments"><comment-node data-sn-with="{ comment: c }"></comment-node></template></ul>`,
  { requests, openapi: SPEC, components: { 'comment-node': NODE } });
  await settle();
  const li = (t: string) => [...root.querySelectorAll('p')].find((x) => x.textContent === t)!.parentElement!;
  (li('b').querySelector('.edit') as HTMLElement).click();
  await settle();
  (li('from the server').querySelector('.del') as HTMLElement).click();
  await settle();
  expect([...root.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['a']);
  expect(traced()).toEqual(['sinter: write-through after `PUT /api/c/2`: comments: merge replies', 'sinter: write-through after `DELETE /api/c/2`: comments: remove nested']);
});
