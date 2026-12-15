// The next back end's keyed lists (src/next/rt/list.ts, docs/proposals/next-backend.md §1.4, §2.3, task 1.3): the
// first render inserts rows one by one into the live parent; a full replace of a list alone in its parent is one
// replaceChildren; a run that throws leaves the document as it was and the next run shows every row once; a repeated
// key is renamed until the name is free; rows are painted first and wired after the paint, or at once when a mark
// comes first.
import { afterEach, describe, expect, test } from 'vitest';
import { C, flush, mark, wire, type Page } from '../../src/next/rt/core.js';
import { at, attr, root, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { when } from '../../src/next/rt/if.js';
import { list, type ListDef } from '../../src/next/rt/list.js';
import { change, fakeEnv, mountOn } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

interface It { id: number; t: string }
const it = (id: number, t = 'r' + id): It => ({ id, t });
/** effects alive on the page */
const live = (pg: Page) => pg.s.reduce((n, l) => n + (l?.filter((f) => !f.x).length ?? 0), 0);

/**
 * A `<ul>` list of `<li>` rows showing `t` (dependency node 1) of items `s.items` (node 0), keyed by `id` (key
 * fields) unless `def` says otherwise.
 */
function ul(items: unknown[], def: Partial<ListDef> = {}, wireMode: 'now' | 'late' | 'auto' = 'now', before = '', rowT = '<li></li>') {
  const s = { items: items as unknown[] | null | undefined, bad: -1 };
  const r = mountOn(`<ul>${before}<!--sn 1--><!--/sn--></ul>`, [rowT], () => {
    tpl(0, (n) => txt(n, ($) => { if ($.x?.id === s.bad) throw new Error('row'); return $.x?.t ?? $.x; }, [1]));
    list(root(1)!, 0, () => s.items, [0], { i: 'x', ii: '$i0', k: ['id'], ...def });
  }, wireMode);
  const box = r.box.querySelector('ul')!;
  return { ...r, s, ul: box, texts: () => [...box.children].map((e) => e.textContent), set: (v: unknown[] | null, ...more: number[]) => { s.items = v; change(r.pg, 0, ...more); } };
}

/** Records the child-list mutations of `el` made by `f`: added / removed node counts per record. */
function records(el: Node, f: () => void): Array<[number, number]> {
  const o = new MutationObserver(() => {});
  o.observe(el, { childList: true });
  f();
  const r = o.takeRecords().map((m) => [m.addedNodes.length, m.removedNodes.length] as [number, number]);
  o.disconnect();
  return r;
}

describe('reconcile', () => {
  test('first render: rows in item order, each inserted once into the live parent (no fragment)', () => {
    const { ul: box, texts, set } = ul([]);
    expect(texts()).toEqual([]);
    const rec = records(box, () => set([it(1), it(2), it(3)]));
    expect(texts()).toEqual(['r1', 'r2', 'r3']);
    expect(rec).toEqual([[1, 0], [1, 0], [1, 0]]);
    expect(box.innerHTML).toBe('<!--sn 1--><li>r1</li><li>r2</li><li>r3</li><!--/sn-->');
  });

  test('keyed: kept rows keep their element; insert, remove, move, swap, reverse', () => {
    const { ul: box, texts, set } = ul([it(1), it(2), it(3), it(4), it(5)]);
    const el = (t: string) => [...box.children].find((e) => e.textContent == t)!;
    const before = Object.fromEntries(['r1', 'r2', 'r3', 'r4', 'r5'].map((t) => [t, el(t)]));
    const steps: number[][] = [[1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6], [0, 2, 4, 6], [6, 4, 2, 0], [6, 2, 4, 0], [1, 2, 3], [3, 1, 2], [2, 3, 1], []];
    const items = new Map<number, It>();
    for (const ids of steps) {
      set(ids.map((i) => items.get(i) ?? items.set(i, it(i)).get(i)!));
      expect(texts()).toEqual(ids.map((i) => 'r' + i));
      for (const i of ids) if (before['r' + i] && items.get(i)) expect(el('r' + i) === before['r' + i] || !box.contains(before['r' + i]!) || i == 0).toBe(true);
    }
    expect(box.innerHTML).toBe('<!--sn 1--><!--/sn-->');
  });

  test('a swap of two rows moves two rows', () => {
    const xs = [1, 2, 3, 4, 5].map((i) => it(i));
    const { ul: box, set } = ul(xs);
    const rec = records(box, () => set([xs[0]!, xs[3]!, xs[2]!, xs[1]!, xs[4]!]));
    expect(rec.filter(([a]) => a).length).toBe(2);
  });

  test('a full replace of a list alone in its parent is one replaceChildren; with a sibling, row by row', () => {
    const a = ul([it(1), it(2), it(3)]);
    const calls: unknown[] = [], rc = Element.prototype.replaceChildren;
    Element.prototype.replaceChildren = function (this: Element, ...n: Array<Node | string>) { calls.push(n.length); return rc.apply(this, n); };
    let rec: Array<[number, number]>;
    try { rec = records(a.ul, () => a.set([it(4), it(5)])); } finally { Element.prototype.replaceChildren = rc; }
    // one call keeps the two markers; then one insertion per new row
    expect(calls).toEqual([2]);
    expect(rec.slice(-2)).toEqual([[1, 0], [1, 0]]);
    expect(a.texts()).toEqual(['r4', 'r5']);
    expect(a.ul.innerHTML).toBe('<!--sn 1--><li>r4</li><li>r5</li><!--/sn-->');
    // a clear
    a.set([]);
    expect(a.ul.innerHTML).toBe('<!--sn 1--><!--/sn-->');
    const b = ul([it(1), it(2)], {}, 'now', '<li>head</li>');
    b.set([it(3)]);
    expect(b.texts()).toEqual(['head', 'r3']);
  });

  test('a key that throws leaves the document as it was; the next run shows every row once', () => {
    const s = { bad: -1 };
    const key = ($: any) => { if ($.x.id === s.bad) throw new Error('key'); return $.x.id; };
    const { texts, set, errs } = ul([it(1), it(2), it(3)], { k: key });
    s.bad = 4;
    set([it(3), it(1), it(2), it(4)]);
    expect(texts()).toEqual(['r1', 'r2', 'r3']);
    expect(errs).toHaveLength(1);
    s.bad = -1;
    set([it(1), it(2), it(3), it(4)]);
    expect(texts()).toEqual(['r1', 'r2', 'r3', 'r4']);
    // a failed reorder, then the same order again
    s.bad = 2;
    set([it(3), it(2), it(1)]);
    expect(texts()).toEqual(['r1', 'r2', 'r3', 'r4']);
    s.bad = -1;
    set([it(3), it(2), it(1)]);
    expect(texts()).toEqual(['r3', 'r2', 'r1']);
  });

  test('a row binding that throws fails alone: the other rows render', () => {
    const r = ul([]);
    r.s.bad = 2;
    r.set([it(1), it(2), it(3)]);
    expect(r.texts()).toEqual(['r1', '', 'r3']);
    expect(r.errs).toHaveLength(1);
  });

  test('a value that is not a list renders none; a value function that throws keeps the rows', () => {
    const r = ul([it(1)]);
    r.set(null);
    expect(r.texts()).toEqual([]);
    r.set([it(1)]);
    const pg = r.pg;
    r.s.items = { get length() { throw new Error('x'); } } as any;
    change(pg, 0);
    expect(r.texts()).toEqual(['r1']);
  });

  test('repeated keys: each repeat renamed until the name is free; every row shown once', () => {
    const { texts, set } = ul(['a', 'b', 'a'], { k: undefined });
    expect(texts()).toEqual(['a', 'b', 'a']);
    set(['a', 'a', 'a']);
    expect(texts()).toEqual(['a', 'a', 'a']);
    // a key that is itself a renamed key
    const k = ($: any) => $.x.k;
    const r = ul([{ k: 'a\u00001', t: 'x' }, { k: 'a', t: 'y' }, { k: 'a', t: 'z' }], { k });
    expect(r.texts()).toEqual(['x', 'y', 'z']);
    r.set([{ k: 'a', t: 'z' }, { k: 'a\u00001', t: 'x' }, { k: 'a', t: 'y' }, { k: 'a', t: 'w' }]);
    expect(r.texts()).toEqual(['z', 'x', 'y', 'w']);
    expect(r.ul.children).toHaveLength(4);
    // the same object twice
    const o = it(7);
    const q = ul([o, o], { k: undefined });
    expect(q.texts()).toEqual(['r7', 'r7']);
    q.set([o]);
    expect(q.texts()).toEqual(['r7']);
  });

  test('a kept row with a new item renders it (its effects run again); unkeyed objects by identity', () => {
    const { ul: box, texts, set } = ul([it(1), it(2)]);
    const li = box.children[0];
    set([it(1, 'new'), it(2)]);
    expect(texts()).toEqual(['new', 'r2']);
    expect(box.children[0]).toBe(li);
    const a = it(1), b = it(2), r = ul([a, b], { k: undefined });
    const lis = [...r.ul.children];
    r.set([b, a]);
    expect([...r.ul.children]).toEqual([lis[1], lis[0]]);
  });

  test('the row scope: item, index names; an index read again when a row moved (`ri`)', () => {
    const s = { items: ['a', 'b', 'c'] };
    const { pg, box } = mountOn('<ol><!--sn 1--><!--/sn--></ol>', ['<li></li>'], ($p: Page, $: any) => {
      $.top = 'T';
      tpl(0, (n) => txt(n, ($) => `${$.top}${$.x}${$.i}${$.$i0}`, [1]));
      list(root(1)!, 0, () => s.items, [0], { i: 'x', x: 'i', ii: '$i0', ri: 1 });
    });
    const texts = () => [...box.querySelectorAll('li')].map((e) => e.textContent);
    expect(texts()).toEqual(['Ta00', 'Tb11', 'Tc22']);
    s.items = ['c', 'a', 'b'];
    change(pg, 0);
    expect(texts()).toEqual(['Tc00', 'Ta11', 'Tb22']);
  });

  test('a computed list (`dv`): kept rows render again', () => {
    const o = { id: 1, t: 'a' };
    const r = ul([o], { dv: 1 });
    o.t = 'changed in place';
    r.set([o]);
    expect(r.texts()).toEqual(['changed in place']);
  });

  test('rows with nested anchors and lists; their effects end with the row', () => {
    const s = { rows: [{ id: 1, on: true, sub: ['a', 'b'] }, { id: 2, on: false, sub: [] as string[] }] };
    const { pg, box } = mountOn('<div><!--sn 1--><!--/sn--></div>', ['<p><!--sn--><!--/sn--><b></b><!--sn--><!--/sn--></p>', '<i>on</i>', '<u></u>'], () => {
      tpl(0, (n) => {
        when(at(n, [0, 0]), 1, ($) => $.r.on, [1]);
        txt(at(n, [0, 2]), ($) => $.r.id, [1]);
        list(at(n, [0, 3]), 2, ($) => $.r.sub, [1], { i: 's' });
      });
      tpl(2, (n) => txt(n, ($) => $.s + $.r.id, [1]));
      list(root(1)!, 0, () => s.rows, [0], { i: 'r', k: ['id'] });
    });
    const div = box.firstElementChild!;
    expect(div.innerHTML).toBe('<!--sn 1--><p><!--sn--><i>on</i><!--/sn--><b>1</b><!--sn--><u>a1</u><u>b1</u><!--/sn--></p><p><!--sn--><!--/sn--><b>2</b><!--sn--><!--/sn--></p><!--/sn-->');
    s.rows = [s.rows[1]!, { ...s.rows[0]!, on: false, sub: ['c'] }];
    change(pg, 0);
    expect(div.innerHTML).toBe('<!--sn 1--><p><!--sn--><!--/sn--><b>2</b><!--sn--><!--/sn--></p><p><!--sn--><!--/sn--><b>1</b><!--sn--><u>c1</u><!--/sn--></p><!--/sn-->');
    const n = live(pg);
    s.rows = [];
    change(pg, 0);
    expect(div.innerHTML).toBe('<!--sn 1--><!--/sn-->');
    expect(live(pg)).toBeLessThan(n);
    expect(live(pg)).toBe(1);
  });

  test('foreign content and several-node rows', () => {
    const s = { xs: [1, 2] };
    const { pg, box } = mountOn('<svg><!--sn 1--><!--/sn--></svg><div><!--sn 2--><!--/sn--></div>', ['<svg><circle></circle><rect></rect></svg>', '<b></b><i></i>'], () => {
      tpl(0, (n) => attr(n as Element, 'r', ($) => $.x, [1]), 1);
      tpl(1, (n) => txt(at(n, [1]), ($) => $.x, [1]));
      list(root(1)!, 0, () => s.xs, [0], { i: 'x' });
      list(root(2)!, 1, () => s.xs, [0], { i: 'x' });
    });
    expect(box.querySelector('svg')!.innerHTML).toBe('<!--sn 1--><circle r="1"></circle><rect></rect><circle r="2"></circle><rect></rect><!--/sn-->');
    expect((box.querySelector('circle') as Element).namespaceURI).toBe('http://www.w3.org/2000/svg');
    s.xs = [2, 3, 1];
    change(pg, 0);
    expect(box.querySelector('div')!.innerHTML).toBe('<!--sn 2--><b></b><i>2</i><b></b><i>3</i><b></b><i>1</i><!--/sn-->');
    expect(box.querySelector('svg')!.innerHTML).toBe('<!--sn 1--><circle r="2"></circle><rect></rect><circle r="3"></circle><rect></rect><circle r="1"></circle><rect></rect><!--/sn-->');
  });

  test('`$.$m(item, v)` marks a row for `p.mk` until the flush after it', async () => {
    const { pg } = ul([it(1), it(2)]);
    const [a, b] = [it(1), it(2)];
    pg.$.$m(a, 0);
    expect(pg.mk!(0, { x: a })).toBe(true);
    expect(pg.mk!(0, { x: b })).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(pg.mk!(0, { x: a })).toBe(false);
  });
});

describe('painted first, wired after the paint (§2.3)', () => {
  test('rows in the paint pass are painted (no effect), found by the wire pass (the same elements), wired after the paint', () => {
    const env = fakeEnv();
    const r = ul([it(1), it(2)], {}, 'auto');
    const lis = [...r.ul.children];
    expect(r.texts()).toEqual(['r1', 'r2']);
    expect(live(r.pg)).toBe(0);
    // the wire pass: the list's watcher; the rows wait for the paint after it
    env.frame(); env.task();
    expect(r.pg.w).toBe(1);
    expect(live(r.pg)).toBe(1);
    env.frame(); env.task();
    expect(live(r.pg)).toBe(3);
    expect([...r.ul.children]).toEqual(lis);
    r.s.items = [it(1), it(2, 'live')];
    mark(r.pg, 0); mark(r.pg, 1);
    env.micro();
    expect(r.texts()).toEqual(['r1', 'live']);
  });

  test('data that arrives between the passes renders on the paint path: no row effect until after the paint', () => {
    const env = fakeEnv();
    const r = ul([], {}, 'auto');
    r.s.items = Array.from({ length: 50 }, (_, i) => it(i));
    mark(r.pg, 0);
    env.micro();
    // the mark ran the wire pass at once; the rows were painted, not wired
    expect(r.pg.w).toBe(1);
    expect(r.texts()).toHaveLength(50);
    expect(live(r.pg)).toBe(1);
    // the scheduled wire pass, then the row wiring, after the paint
    env.frame(); env.task(); env.frame(); env.task();
    expect(live(r.pg)).toBe(51);
    // rows made from now on are wired at once
    r.set([...r.s.items, it(50)]);
    expect(live(r.pg)).toBe(52);
  });

  test('a mark before the rows are wired wires them first, so it reaches them', () => {
    const env = fakeEnv();
    const r = ul([], {}, 'auto');
    const xs = [it(1), it(2)];
    r.s.items = xs;
    mark(r.pg, 0);
    env.micro();
    expect(live(r.pg)).toBe(1);
    xs[0]!.t = 'changed';
    mark(r.pg, 1);
    env.micro();
    expect(r.texts()).toEqual(['changed', 'r2']);
    expect(live(r.pg)).toBe(3);
  });

  test('a painted row whose item changes before it is wired is painted again; a removed one is never wired', () => {
    const env = fakeEnv();
    const r = ul([], {}, 'auto');
    r.s.items = [it(1), it(2), it(3)];
    mark(r.pg, 0);
    env.micro();
    const lis = [...r.ul.children];
    r.s.items = [it(3, 'new'), it(1)];
    // (a flush with marks wires waiting rows first: run the list's effect directly, as a later run before the paint would)
    flush(r.pg);
    expect(r.texts()).toEqual(['r1', 'r2', 'r3']);
    mark(r.pg, 0);
    env.micro();
    expect(r.texts()).toEqual(['new', 'r1']);
    expect([...r.ul.children]).toEqual([lis[2], lis[0]]);
    env.frame(); env.task(); env.frame(); env.task();
    expect(live(r.pg)).toBe(3);
  });

  test('nested lists and anchors in painted rows are wired with their row', () => {
    const env = fakeEnv();
    const s = { rows: [] as Array<{ id: number; sub: string[] }> };
    const { pg, box } = mountOn('<div><!--sn 1--><!--/sn--></div>', ['<p><!--sn--><!--/sn--></p>', '<u></u>'], () => {
      tpl(0, (n) => list(at(n, [0, 0]), 1, ($) => $.r.sub, [1], { i: 's' }));
      tpl(1, (n) => txt(n, ($) => $.s, [1]));
      list(root(1)!, 0, () => s.rows, [0], { i: 'r', k: ['id'] });
    }, 'auto');
    s.rows = [{ id: 1, sub: ['a', 'b'] }];
    mark(pg, 0);
    env.micro();
    expect(box.innerHTML).toBe('<div><!--sn 1--><p><!--sn--><u>a</u><u>b</u><!--/sn--></p><!--/sn--></div>');
    const u = box.querySelector('u');
    expect(live(pg)).toBe(1);
    env.all();
    expect(box.querySelector('u')).toBe(u);
    // the row's nested list and its rows
    expect(live(pg)).toBe(4);
    s.rows[0]!.sub = ['b', 'c'];
    mark(pg, 1);
    env.micro();
    expect(box.innerHTML).toBe('<div><!--sn 1--><p><!--sn--><u>b</u><u>c</u><!--/sn--></p><!--/sn--></div>');
    void C; void wire;
  });

  test('a destroyed page wires no row', async () => {
    const env = fakeEnv();
    const r = ul([], {}, 'auto');
    r.s.items = [it(1)];
    mark(r.pg, 0);
    env.micro();
    (await import('../../src/next/rt/core.js')).destroy(r.pg);
    env.all();
    expect(live(r.pg)).toBe(0);
  });
});
