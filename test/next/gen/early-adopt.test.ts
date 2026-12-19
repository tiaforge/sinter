// The early script (the head file) and the page module together (task 1.15): RealWorld's home, its head script run first at
// the page's URL with a token stored, then the generated module mounted with rt/handover.ts in the request core.
// The page's own requests (req.ts, req-token.ts: the headers, the credentials) are the ones the script sent: each is
// taken from the map, none goes out again. (happy-dom; the module registry is this file's own, so handover.ts reads
// the map the script made.)
import { afterAll, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import * as dom from '../../../src/next/rt/dom.js';
import * as scope from '../../../src/next/rt/scope.js';
import * as res from '../../../src/next/rt/res.js';
import * as helpers from '../../../src/next/rt/helpers.js';
import * as api from '../../../src/next/rt/api.js';
import * as url from '../../../src/next/rt/url.js';
import * as resPager from '../../../src/next/rt/res-pager.js';
import * as list from '../../../src/next/rt/list.js';
import * as reqToken from '../../../src/next/rt/req-token.js';
import * as resCache from '../../../src/next/rt/res-cache.js';
import * as resBack from '../../../src/next/rt/res-back.js';
import * as urlWrite from '../../../src/next/rt/url-write.js';
import * as fail from '../../../src/next/rt/fail.js';
import * as resPage from '../../../src/next/rt/res-page.js';
import * as resReturn from '../../../src/next/rt/res-return.js';
import * as resCacheWrite from '../../../src/next/rt/res-cache-write.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts } from './fixtures.js';

const RT = '@tiaforge-ui/sinter/next/';
let pg: core.Page | null = null;
afterAll(() => { if (pg) core.destroy(pg); setEnv(null); R.apis = []; delete (globalThis as Record<symbol, unknown>)[Symbol.for('sinter.er')]; });

// (the Fetch standard's header iteration, names lowercase and sorted, as browsers and Node have it: happy-dom keeps
// the names' case)
const iterate = Headers.prototype[Symbol.iterator];
Headers.prototype[Symbol.iterator] = function (this: Headers) {
  return [...iterate.call(this)].map(([k, v]) => [k.toLowerCase(), v] as [string, string]).sort((a, b) => (a[0] < b[0] ? -1 : 1))[Symbol.iterator]();
};
afterAll(() => { Headers.prototype[Symbol.iterator] = iterate; });

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

test('the page takes the script\'s requests: none goes out again', async () => {
  const href = 'http://localhost/?tag=a%20b&page=3', token = 'T0k';
  const name = 'home', parts = compileFixture(name, { backend: 'next' });
  const g = generatePage(parts, { format: 'function', todo: 'skip', ...fixtureOpts(name), early: {} });
  expect(g.imports).toContain(`${RT}handover`);
  const storage = { getItem: (k: string) => (k == 'jwt' ? token : null), setItem() {}, removeItem() {} };
  // the head: its requests, as the browser's fetch has them
  const early: string[] = [];
  new Function('self', 'location', 'localStorage', 'fetch', g.early!.script!)(globalThis, new URL(href), storage, (u: string) => {
    early.push(u);
    return Promise.resolve(json({ articles: [{ slug: 's', id: 1, title: 'Early', createdAt: '2026-03-04' }], articlesCount: 31 }));
  });
  expect(early).toHaveLength(1);
  const map = (globalThis as Record<symbol, unknown>)[Symbol.for('sinter.er')] as Map<string, unknown>;
  expect([...map.keys()]).toEqual(early);
  // the page module, the request core with handover.ts at its end: loaded while the document loads (its sweep waits
  // for `load`), the page mounted in the same task, as the render script does
  Object.defineProperty(document, 'readyState', { value: 'interactive', configurable: true });
  const handover = await import('../../../src/next/rt/handover.js');
  const modules: Record<string, object> = {
    [`${RT}core`]: core, [`${RT}dom`]: dom, [`${RT}scope`]: scope, [`${RT}res`]: res, [`${RT}helpers`]: helpers, [`${RT}api`]: api,
    [`${RT}url`]: url, [`${RT}res-pager`]: resPager, [`${RT}list`]: list, [`${RT}req-token`]: reqToken, [`${RT}res-cache`]: resCache, [`${RT}res-back`]: resBack, [`${RT}handover`]: handover,
    [`${RT}url-write`]: urlWrite, [`${RT}fail`]: fail, [`${RT}res-page`]: resPage, [`${RT}res-cache-write`]: resCacheWrite, [`${RT}res-return`]: resReturn, [`${RT}focus`]: await import('../../../src/next/rt/focus.js'),
  };
  const sent: string[] = [];
  setEnv({ href: () => href, storage: () => storage as unknown as Storage, fetch: async (r) => { sent.push(r.url); return json({}); } });
  const box = document.createElement('div');
  box.innerHTML = /<body>([\s\S]*)<\/body>/.exec(g.html)![1]!;
  document.body.append(box);
  pg = new Function('sn$im', 'sn$o', g.code!)((s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })(), { root: box, wire: 'now', err: (e: unknown) => { throw e; } }) as core.Page;
  for (let i = 0; i < 4; i++) await new Promise<void>((r) => setTimeout(r, 0));
  // nothing went out again: each request was the script's, taken
  expect(sent).toEqual([]);
  expect(map.size).toBe(0);
  expect(box.textContent).toContain('Early');
  delete (document as unknown as Record<string, unknown>).readyState;
  core.destroy(pg);
  pg = null;
  box.remove();
});
