// Generated code on the runtime (task 1.7's smoke test): a static page, a page with a text binding over state, and
// (task 1.8) a page with resources inside a state scope (a single object with `when`, a `call` resource), generated
// in `function` form (as render() will evaluate it, docs/proposals/next-backend.md §4.1) and mounted on happy-dom with
// the runtime's own modules (the writers are task 1.2's dom.ts).
import { afterEach, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import * as dom from '../../../src/next/rt/dom.js';
import * as scope from '../../../src/next/rt/scope.js';
import * as res from '../../../src/next/rt/res.js';
import * as resCall from '../../../src/next/rt/res-call.js';
import * as helpers from '../../../src/next/rt/helpers.js';
import * as api from '../../../src/next/rt/api.js';
import * as url from '../../../src/next/rt/url.js';
import * as urlWrite from '../../../src/next/rt/url-write.js';
import * as fail from '../../../src/next/rt/fail.js';
import * as split from '../../../src/next/rt/split.js';
import * as resPager from '../../../src/next/rt/res-pager.js';
import * as resPage from '../../../src/next/rt/res-page.js';
import * as resReturn from '../../../src/next/rt/res-return.js';
import * as resCacheWrite from '../../../src/next/rt/res-cache-write.js';
import * as ifs from '../../../src/next/rt/if.js';
import * as list from '../../../src/next/rt/list.js';
import * as reqToken from '../../../src/next/rt/req-token.js';
import * as resCache from '../../../src/next/rt/res-cache.js';
import * as resBack from '../../../src/next/rt/res-back.js';
import * as events from '../../../src/next/rt/events.js';
import * as model from '../../../src/next/rt/model.js';
import * as handlers from '../../../src/next/rt/handlers.js';
import * as act from '../../../src/next/rt/act.js';
import * as form from '../../../src/next/rt/form.js';
import * as fields from '../../../src/next/rt/fields.js';
import * as items from '../../../src/next/rt/items.js';
import * as typing from '../../../src/next/rt/typing.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { fakeEnv } from '../rt-page.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts } from './fixtures.js';

import * as focus from '../../../src/next/rt/focus.js';

const RT = '@tiaforge-ui/sinter/next/';
const modules: Record<string, object> = {
  [`${RT}core`]: core, [`${RT}dom`]: dom, [`${RT}scope`]: scope, [`${RT}res`]: res, [`${RT}res-call`]: resCall,
  [`${RT}helpers`]: helpers, [`${RT}api`]: api, [`${RT}url`]: url, [`${RT}url-write`]: urlWrite, [`${RT}fail`]: fail, [`${RT}split`]: split, [`${RT}res-pager`]: resPager, [`${RT}res-page`]: resPage, [`${RT}if`]: ifs, [`${RT}list`]: list, [`${RT}req-token`]: reqToken, [`${RT}res-cache`]: resCache, [`${RT}res-back`]: resBack, [`${RT}res-cache-write`]: resCacheWrite, [`${RT}res-return`]: resReturn,
  [`${RT}events`]: events, [`${RT}model`]: model, [`${RT}handlers`]: handlers, [`${RT}act`]: act, [`${RT}form`]: form, [`${RT}fields`]: fields, [`${RT}items`]: items, [`${RT}typing`]: typing, [`${RT}focus`]: focus,
};

let pg: core.Page | null = null;
afterEach(() => { if (pg) core.destroy(pg); pg = null; document.body.innerHTML = ''; setEnv(null); R.apis = []; });

/** The fixture's page in a fresh container, its module run with `opts`: the page, the container, and the generated page. */
function mount(name: string, opts: core.PageOpts = {}) {
  const g = generatePage(compileFixture(name), { format: 'function', todo: 'skip', ...fixtureOpts(name) });
  return mountCode(g, opts);
}
function mountCode(g: ReturnType<typeof generatePage>, opts: core.PageOpts) {
  const box = document.createElement('div');
  box.innerHTML = /<body>([\s\S]*)<\/body>/.exec(g.html)![1]!;
  document.body.append(box);
  if (g.code) pg = new Function('sn$im', 'sn$o', g.code)((s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })(), { root: box, err: (e: unknown) => { throw e; }, ...opts }) as core.Page;
  return { box, g };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('generated pages on the runtime', () => {
  test('a static page: no module, its HTML as it is', () => {
    const { box, g } = mount('static');
    expect(g.code).toBeNull();
    expect(box.querySelector('h1')!.textContent).toBe('Hello');
  });

  test('a text binding over state: painted, then live after the wire pass', async () => {
    const { box } = mount('text', { wire: 'now' });
    const p = box.querySelector('p')!;
    expect(p.textContent).toBe('Hello, Ada');
    // the state object the mount made, kept on its element (src/next/rt/scope.ts)
    const st = scope.stateOf(box.querySelector('main')!) as { name: string };
    st.name = 'Grace';
    // the handler's write: `w` of the button's `on` binding (task 1.10 generates it)
    core.mark(pg!, compileFixture('text').ir.roots[1]!.b[0]!.w![0] as number);
    await tick();
    expect(p.textContent).toBe('Hello, Grace');
  });

  test('between the passes: a write before the wire pass shows once the page is wired', async () => {
    const { box } = mount('text', { wire: 'late' });
    const p = box.querySelector('p')!;
    p.textContent = '';
    core.wire(pg!);
    expect(p.textContent).toBe('Hello, Ada');
    (scope.stateOf(box.querySelector('main')!) as { name: string }).name = 'Lin';
    core.mark(pg!, 5);
    await tick();
    expect(p.textContent).toBe('Hello, Lin');
  });

  test('resources in a state scope: loaded at once, the URL reads the state, a write reloads; a call resource', async () => {
    const sent: string[] = [], digests: unknown[][] = [];
    setEnv({
      href: () => 'http://localhost/',
      fetch: async (r) => {
        sent.push(r.url);
        const slug = /articles\/(\w+)/.exec(r.url)?.[1];
        return new Response(JSON.stringify(slug ? { article: { title: `Title ${slug}` } } : [{ id: 1 }, { id: 2 }]), { headers: { 'Content-Type': 'application/json' } });
      },
    });
    modules['/src/crypto.ts'] = { sha256: async (s: string, enc: string, c: resCall.CallContext) => { digests.push([s, enc, c.signal instanceof AbortSignal]); return `#${s}`; } };
    const { box } = mount('single', { wire: 'now' });
    expect(sent).toEqual(['http://localhost/api/articles/a', 'http://localhost/api/search?q=']);
    await tick();
    await tick();
    expect(box.querySelector('h1')!.textContent).toBe('Title a');
    expect(box.querySelector('code')!.textContent).toBe('#a');
    expect(box.querySelector('output')!.textContent).toBe('2');
    const st = scope.stateOf(box.querySelector('main')!) as { slug: string };
    st.slug = 'b';
    // the handler's write (task 1.10 generates it)
    core.mark(pg!, compileFixture('single').ir.roots[1]!.b[0]!.w![0] as number);
    await tick();
    await tick();
    expect(sent.slice(2)).toEqual(['http://localhost/api/articles/b']);
    expect(box.querySelector('h1')!.textContent).toBe('Title b');
    expect(box.querySelector('code')!.textContent).toBe('#b');
    expect(digests).toEqual([['a', 'hex', true], ['b', 'hex', true]]);
  });

  test('an earlier root and a state init read resources declared in later state scopes: the paint pass does not throw', async () => {
    const sent: string[] = [];
    setEnv({
      href: () => 'http://localhost/',
      fetch: async (r) => {
        sent.push(r.url);
        const body = r.url.includes('/items') ? [{ id: 1 }, { id: 2 }] : r.url.includes('/one') ? { name: 'Ada' } : { v: 7 };
        return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      },
    });
    // (mount's `err` throws: a throw in either pass fails the test)
    const { box } = mount('scopes', { wire: 'now' });
    expect(box.querySelector('#early')!.textContent).toBe('loading 0 / -');
    // the first scope's state was made once `one` existed (empty yet): `n` is 'none'
    expect(box.querySelector('b')!.textContent).toBe('none:');
    expect(sent).toEqual(['http://localhost/api/items?q=a', 'http://localhost/api/one', 'http://localhost/api/two/none']);
    await tick();
    await tick();
    expect(box.querySelector('#early')!.textContent).toBe('2 / Ada');
    expect(box.querySelector('b')!.textContent).toBe('none:7');
  });

  test('RealWorld\'s home: the API table, $url, a numbered pager on $url.page; the feed (`when` false) is not asked for', async () => {
    const sent: string[] = [];
    setEnv({
      href: () => 'http://localhost/?tag=dragons&page=2',
      storage: () => null,
      fetch: async (r) => {
        sent.push(r.url);
        return new Response(JSON.stringify({ articles: [{ slug: 's', title: 'T', createdAt: '2026-03-04' }], articlesCount: 31 }), { headers: { 'Content-Type': 'application/json' } });
      },
    });
    const { box } = mount('home', { wire: 'now' });
    expect(sent).toEqual(['http://localhost/api/articles?tag=dragons&offset=10&limit=10']);
    await tick();
    await tick();
    expect(box.querySelector('li')!.textContent).toBe('T March 4, 2026');
    expect(box.querySelector('p')!.textContent).toBe('page 2 of 4');
  });

  // task 1.21: a list of row code and a generic one, rows painted before the paint, a data change and a handler's
  // write (as an event's) between the passes; the same with every list on the generic path
  for (const rowCode of [true, false]) test(`lists between the passes: data, then a write, before the paint${rowCode ? '' : ' (no row code)'}`, () => {
    const env = fakeEnv();
    const parts = compileFixture('rows'), g = generatePage(parts, { format: 'function', todo: 'skip', rowCode });
    expect(/r: \[/.test(g.code!)).toBe(rowCode);
    const { box } = mountCode(g, { err: (e: unknown) => { throw e; } });
    // the written nodes of each button's handler (task 1.10 generates the handlers)
    const w = (id: 'cs' | 'sel') => parts.ir.roots.flatMap((n) => n.b).filter((b) => b.k == 'on')[id == 'cs' ? 0 : 1]!.w as number[];
    const rows = (sel: string) => [...box.querySelectorAll(`${sel} > li`)].map((li) => `${li.className}|${li.textContent}|${li.querySelector('a')?.getAttribute('href') ?? ''}`);
    expect(rows('#rc')).toEqual(['|Ada ada@x.org|mailto:ada@x.org']);
    expect(pg!.w).toBe(0);
    // the data arrives after the mount: the wire pass runs at once, the rows are painted
    const st = scope.stateOf(box.querySelector('main')!) as { cs: Array<{ id: number; name: string; mail: string }>; sel: number };
    st.cs = [{ id: 1, name: 'Ada', mail: 'ada@x.org' }, { id: 2, name: 'Grace', mail: '' }, { id: 3, name: 'Lin', mail: 'lin@x.org' }];
    for (const n of w('cs')) core.mark(pg!, n);
    env.micro();
    expect(pg!.w).toBe(1);
    expect(rows('#rc')).toEqual(['|Ada ada@x.org|mailto:ada@x.org', '|Grace |mailto:', '|Lin lin@x.org|mailto:lin@x.org']);
    expect((box.querySelectorAll('#rc a')[1] as HTMLElement).hidden).toBe(true);
    expect(rows('#gen')).toEqual(['|Ada|', '|Grace|', '|Lin|']);
    // a handler's write before the paint (sel = 2)
    st.sel = 2;
    for (const n of w('sel')) core.mark(pg!, n);
    env.micro();
    expect(rows('#rc')).toEqual(['|Ada ada@x.org|mailto:ada@x.org', 'on|Grace |mailto:', '|Lin lin@x.org|mailto:lin@x.org']);
    expect(rows('#gen')).toEqual(['|Ada|', 'on|Graceselected|', '|Lin|']);
    // after the paint: wired; still live
    env.all();
    st.sel = 3;
    st.cs = [st.cs[0]!, st.cs[1]!, { ...st.cs[2]!, name: 'Lin T' }];
    for (const n of [...w('sel'), ...w('cs')]) core.mark(pg!, n);
    env.micro();
    expect(rows('#rc')).toEqual(['|Ada ada@x.org|mailto:ada@x.org', '|Grace |mailto:', 'on|Lin T lin@x.org|mailto:lin@x.org']);
    expect(rows('#gen')).toEqual(['|Ada|', '|Grace|', 'on|Lin Tselected|']);
  });
});
