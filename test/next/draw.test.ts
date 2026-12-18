// The draw pass's adoption (CONTRACT.md "Draw pass", docs/proposals/next-backend.md §2.4): what a draw script drew
// before the runtime (`sn$q`: `t, first, last` per template instance, in the order drawn) the paint pass adopts in
// place (clone / put, list rows with their last node, if anchors), writing only what differs; what it does not adopt
// goes at the end of the paint pass; clicks the draw script queued (`sn$e`) are passed on by `listen()`.
import { afterEach, describe, expect, test } from 'vitest';
import { PS, change, fakeEnv, tpls } from './rt-page.js';
import { page, type Mount } from '../../src/next/rt/core.js';
import { at, root, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { listen, on, type Ev } from '../../src/next/rt/events.js';
import { act } from '../../src/next/rt/act.js';
import { handlers } from '../../src/next/rt/handlers.js';
import { R } from '../../src/next/rt/req.js';
import { when } from '../../src/next/rt/if.js';
import { list } from '../../src/next/rt/list.js';
import { model, read } from '../../src/next/rt/model.js';

const g = globalThis as any;
afterEach(() => { setEnv(null); document.body.innerHTML = ''; g.sn$q = g.sn$e = undefined; R.mw = []; });

/** Template `h`'s content, as the draw script clones it: its nodes and the queue entry. */
function draw(q: unknown[], t: number, h: string, at_: Node, text?: string[]): Node[] {
  const e = document.createElement('template');
  e.innerHTML = h;
  const n = [...e.content.childNodes];
  q.push(t, n[0], n[n.length - 1]);
  if (text) n.filter((x) => x.nodeType == 1).forEach((x, i) => (x.textContent = text[i]!));
  at_.parentNode!.insertBefore(e.content, at_);
  return n;
}

/** Child-list mutations under `el` while `f` runs. */
function changes(el: Node, f: () => void): number {
  const o = new MutationObserver(() => {});
  o.observe(el, { childList: true, subtree: true, characterData: true, attributes: true });
  f();
  const n = o.takeRecords().length;
  o.disconnect();
  return n;
}

describe('the draw pass adopted', () => {
  test('in place: list rows keep their nodes, a value drawn wrong is written, nothing else', () => {
    const box = document.createElement('div');
    box.innerHTML = '<ul><!--sn 1--><!--/sn--></ul>';
    document.body.append(box);
    const end = box.querySelector('ul')!.lastChild!, q: unknown[] = (g.sn$q = []);
    const drawn = [draw(q, 0, '\n<li></li>\n', end, ['a']), draw(q, 0, '\n<li></li>\n', end, ['B?'])];
    const s = { items: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }] };
    const env = fakeEnv();
    let pg!: ReturnType<typeof mountAt>;
    const writes = changes(box, () => {
      pg = mountAt(box, ['\n<li></li>\n'], () => {
        tpl(0, (n) => txt(at(n, [1]), ($) => $.x.t, [1]));
        list(root(1)!, 0, () => s.items, [0], { i: 'x', k: ['id'] });
      });
    });
    const lis = [...box.querySelectorAll('li')];
    expect(lis).toEqual([drawn[0]![1], drawn[1]![1]]);
    expect(lis.map((e) => e.textContent)).toEqual(['a', 'b']);
    // one write: the wrong text
    expect(writes).toBe(1);
    expect(g.sn$q).toBe(0);
    // later: a swap moves each row with its three nodes (the drawn row's last node is its own)
    env.all();
    s.items = [s.items[1]!, s.items[0]!];
    change(pg, 0);
    expect(box.querySelector('ul')!.innerHTML).toBe('<!--sn 1-->\n<li>b</li>\n\n<li>a</li>\n<!--/sn-->');
  });

  test('not adopted: removed at the end of the paint pass, in the same task', () => {
    const box = document.createElement('div');
    box.innerHTML = '<ul><!--sn 1--><!--/sn--></ul><p><!--sn 2--><!--/sn--></p>';
    document.body.append(box);
    const q: unknown[] = (g.sn$q = []), [ul, p] = [box.querySelector('ul')!, box.querySelector('p')!];
    for (const t of ['a', 'b', 'c']) draw(q, 0, '<li></li>', ul.lastChild!, [t]);
    // a branch the paint pass does not show (its condition is false now)
    draw(q, 1, '<i></i>', p.lastChild!, ['x']);
    fakeEnv();
    mountAt(box, ['<li></li>', '<i></i>'], () => {
      tpl(0, (n) => txt(n, ($) => $.x, [1]));
      list(root(1)!, 0, () => ['a', 'b'], [0], { i: 'x' });
      when(root(2)!, 1, () => false, [0]);
    });
    expect(ul.innerHTML).toBe('<!--sn 1--><li>a</li><li>b</li><!--/sn-->');
    expect(p.innerHTML).toBe('<!--sn 2--><!--/sn-->');
  });

  test('if anchors and nested lists: the drawn branch and its rows are kept', () => {
    const box = document.createElement('div');
    box.innerHTML = '<div><!--sn 1--><!--/sn--></div>';
    document.body.append(box);
    const q: unknown[] = (g.sn$q = []), d = box.firstChild!;
    const [h2, , list_] = draw(q, 0, '<h2></h2>\n<ol><!--sn--><!--/sn--></ol>', d.lastChild!) as [HTMLElement, Node, HTMLElement];
    h2.textContent = 'T';
    const r = ['x', 'y'].map((t) => draw(q, 1, '<li></li>', list_.lastChild!, [t])[0]);
    fakeEnv();
    const n = changes(box, () => mountAt(box, ['<h2></h2>\n<ol><!--sn--><!--/sn--></ol>', '<li></li>'], () => {
      tpl(1, (n) => txt(n, ($) => $.x, [1]));
      tpl(0, (n) => { txt(n, () => 'T', [1]); list(at(n, [2, 0]), 1, () => ['x', 'y'], [0], { i: 'x' }); });
      when(root(1)!, 0, () => true, [0]);
    }));
    expect(n).toBe(0);
    expect(box.querySelector('h2')).toBe(h2);
    expect([...box.querySelectorAll('li')]).toEqual(r);
    expect(box.innerHTML).toBe('<div><!--sn 1--><h2>T</h2>\n<ol><!--sn--><li>x</li><li>y</li><!--/sn--></ol><!--/sn--></div>');
  });

  test('early clicks: listen() takes the draw script\'s listener off and passes the queued events on after the mount', () => {
    const E: any = (g.sn$e = []);
    E.f = (e: Event) => E.push(e);
    document.addEventListener('click', E.f, true);
    const box = document.createElement('div');
    box.innerHTML = '<button></button>';
    document.body.append(box);
    box.firstChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const env = fakeEnv(), got: Event[] = [];
    const pg = mountAt(box, [], (p) => listen(p as any, ['click'])) as any as Ev;
    expect(g.sn$e).toBe(0);
    pg.h = (e) => got.push(e);
    env.micro();
    expect(got.map((e) => e.type)).toEqual(['click']);
    // the draw script's listener is gone: a click now goes to the page's own listener only
    box.firstChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect([E.length, got.length]).toEqual([1, 2]);
  });

  test('a control typed in before the runtime keeps its value until the queued event is read (RealWorld e2e: the editor\'s title)', () => {
    const E: any = (g.sn$e = []);
    // (the draw module's early listener on a page with model bindings, emit-draw.ts `selfStart`)
    E.f = (e: any) => { E.push(e); if (e.type == 'input' || e.type == 'change') e.target.snt = 1; };
    document.addEventListener('input', E.f, true);
    const box = document.createElement('div');
    box.innerHTML = '<input><input>';
    document.body.append(box);
    const [a, b] = [...box.querySelectorAll('input')] as [HTMLInputElement, HTMLInputElement];
    a.value = 'typed';
    a.dispatchEvent(new Event('input', { bubbles: true }));
    b.value = 'drawn';
    const s = { a: '', b: 'x' }, env = fakeEnv(), got: Event[] = [];
    const pg = mountAt(box, [], (p) => {
      listen(p as any, ['input']);
      model(a, 'text', () => s.a, [0]);
      model(b, 'text', () => s.b, [0]);
    }) as any;
    // the typed control keeps its value; another one is written as always
    expect([a.value, b.value]).toEqual(['typed', 'x']);
    pg.h = (e: Event) => got.push(e);
    env.micro();
    expect(got.map((e) => e.target)).toEqual([a]);
    // the replay reads it into the model; from then on the model writes it
    s.a = read(a, 'text', () => s.a) as string;
    s.a = 'later';
    change(pg, 0);
    expect(a.value).toBe('later');
  });

  test('a drawn form adopted sends its action (RealWorld e2e: settings, login\'s errors)', async () => {
    const box = document.createElement('div');
    box.innerHTML = '<div><!--sn 1--><!--/sn--></div>';
    document.body.append(box);
    const q: unknown[] = (g.sn$q = []), [form] = draw(q, 0, '<form><input name="a"></form>', box.firstChild!.lastChild!);
    const sent: string[] = [];
    R.mw = [async (r) => { sent.push(r.method + ' ' + new URL(r.url).pathname); return new Response('{}', { headers: { 'Content-Type': 'application/json' } }); }];
    fakeEnv();
    mountAt(box, ['<form><input name="a"></form>'], (p) => {
      listen(p as any, ['submit']);
      handlers(p as any, [[{ e: 'submit', a: act({ m: 'PUT', u: () => '/user', f: 1 }) }]]);
      tpl(0, (n) => on(n, 0));
      when(root(1)!, 0, () => true, [0]);
    });
    expect(box.querySelector('form')).toBe(form);
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['PUT /user']);
  });

  test('a drawn form sent before the runtime is held, its action sent at the replay (not natively: a GET with its fields in the URL; RealWorld e2e: settings)', async () => {
    const E: any = (g.sn$e = []);
    E.f = (e: Event) => { E.push(e); if (e.type == 'submit' && (e.target as Element).closest('[data-sn-s]')) e.preventDefault(); };
    for (const t of ['click', 'submit']) document.addEventListener(t, E.f, true);
    const box = document.createElement('div');
    box.innerHTML = '<div><!--sn 1--><!--/sn--></div>';
    document.body.append(box);
    const q: unknown[] = (g.sn$q = []), [form] = draw(q, 0, '<form data-sn-s><input name="password"><button>go</button></form>', box.firstChild!.lastChild!) as [HTMLFormElement];
    const early = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(early);
    expect(early.defaultPrevented).toBe(true);
    const sent: string[] = [];
    R.mw = [async (r) => { sent.push(r.method + ' ' + new URL(r.url).pathname); return new Response('{}', { headers: { 'Content-Type': 'application/json' } }); }];
    const env = fakeEnv();
    mountAt(box, ['<form data-sn-s><input name="password"><button>go</button></form>'], (p) => {
      listen(p as any, ['submit']);
      handlers(p as any, [[{ e: 'submit', a: act({ m: 'PUT', u: () => '/user', f: 1 }) }]]);
      tpl(0, (n) => on(n, 0));
      when(root(1)!, 0, () => true, [0]);
    });
    expect(sent).toEqual([]);
    env.micro();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['PUT /user']);
  });
});

/** Mounts on `box` as it is (the drawn nodes in it), both passes. */
const mountAt = (box: HTMLElement, T: string[], mount: Mount) => page(PS(4), tpls(T), mount, { root: box, wire: 'now' });
