// The next back end's keyed lists (src/next/rt/list.ts, docs/proposals/next-backend.md §1.4, §2.3, task 1.3): the
// first render inserts rows one by one into the live parent; a full replace of a list alone in its parent is one
// replaceChildren; a run that throws leaves the document as it was and the next run shows every row once; a repeated
// key is renamed until the name is free; rows are painted first and wired after the paint, or at once when a mark
// comes first.
import { afterEach, describe, expect, test } from 'vitest';
import { C, flush, mark, page, wire, type Page } from '../../src/next/rt/core.js';
import { at, attr, root, setAttr, setClass, setText, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { when } from '../../src/next/rt/if.js';
import { list, type ListDef } from '../../src/next/rt/list.js';
import { change, fakeEnv, mountOn, tpls } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

interface It { id: number; t: string }
const it = (id: number, t = 'r' + id): It => ({ id, t });
/** effects alive on the page (each once), but a list's rows' watcher (the gatherer subscribed to the rows' dependencies) */
const live = (pg: Page) => new Set(pg.s.flat().filter((f) => f && !f.x && !f.g)).size;

/**
 * A `<ul>` list of `<li>` rows showing `t` (dependency node 1) of items `s.items` (node 0), keyed by `id` (key
 * fields) unless `def` says otherwise.
 */
function ul(items: unknown[], def: Partial<ListDef> = {}, wireMode: 'now' | 'late' | 'auto' = 'now', before = '', rowT = '<li></li>') {
  const s = { items: items as unknown[] | null | undefined, bad: -1 };
  const r = mountOn(`<ul>${before}<!--sn 1--><!--/sn--></ul>`, [rowT], () => {
    tpl(0, (n) => txt(n, ($) => { if ($.x?.id === s.bad) throw new Error('row'); return $.x?.t ?? $.x; }, [1]));
    list(root(1)!, 0, () => s.items, [0], { i: 'x', ii: '$i0', k: ['id'], d: [1], ...def });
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

  test('minimal moves (a longest increasing run stays): swap 1 and 998 of 1000 moves 2 rows; a reverse moves n - 1', () => {
    const xs = Array.from({ length: 1000 }, (_, i) => it(i));
    const { ul: box, set, texts } = ul(xs);
    const sw = [...xs];
    [sw[1], sw[998]] = [sw[998]!, sw[1]!];
    let rec = records(box, () => set(sw));
    expect(rec.filter(([a]) => a).length).toBe(2);
    expect(texts()).toEqual(sw.map((x) => x.t));
    // a removal and an insert with a move: one move, one insert
    const next = [it(5000), ...sw.slice(2, 500), sw[0]!, ...sw.slice(500, 999)];
    rec = records(box, () => set(next));
    expect(rec.filter(([a]) => a).length).toBe(2);
    expect(texts()).toEqual(next.map((x) => x.t));
    const few = next.slice(0, 6), rev = [...few].reverse();
    set(few);
    rec = records(box, () => set(rev));
    expect(rec.filter(([a]) => a).length).toBe(5);
    expect(texts()).toEqual(rev.map((x) => x.t));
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
    const env = fakeEnv();
    const s = { rows: [{ id: 1, on: true, sub: ['a', 'b'] }, { id: 2, on: false, sub: [] as string[] }] };
    const { pg, box } = mountOn('<div><!--sn 1--><!--/sn--></div>', ['<p><!--sn--><!--/sn--><b></b><!--sn--><!--/sn--></p>', '<i>on</i>', '<u></u>'], () => {
      tpl(0, (n) => {
        when(at(n, [0, 0]), 1, ($) => $.r.on, [1]);
        txt(at(n, [0, 2]), ($) => $.r.id, [1]);
        list(at(n, [0, 3]), 2, ($) => $.r.sub, [1], { i: 's' });
      });
      tpl(2, (n) => txt(n, ($) => $.s + $.r.id, [1]));
      list(root(1)!, 0, () => s.rows, [0], { i: 'r', k: ['id'], d: [1] });
    });
    const div = box.firstElementChild!;
    expect(div.innerHTML).toBe('<!--sn 1--><p><!--sn--><i>on</i><!--/sn--><b>1</b><!--sn--><u>a1</u><u>b1</u><!--/sn--></p><p><!--sn--><!--/sn--><b>2</b><!--sn--><!--/sn--></p><!--/sn-->');
    s.rows = [s.rows[1]!, { ...s.rows[0]!, on: false, sub: ['c'] }];
    change(pg, 0);
    expect(div.innerHTML).toBe('<!--sn 1--><p><!--sn--><!--/sn--><b>2</b><!--sn--><!--/sn--></p><p><!--sn--><!--/sn--><b>1</b><!--sn--><u>c1</u><!--/sn--></p><!--/sn-->');
    // (the rows are wired after the paint)
    env.all();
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
    // (a flush with no mark runs nothing)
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

/**
 * A page whose path table has a scoped write: node 0 the items, node 1 every row's `t`, node 2 `items.{$i0}`, which
 * reaches node 1 in the row whose `$i0` is the mark's value only (main's reach entry `[1, '$i0', 0]`).
 */
function scoped(def: Partial<ListDef>, mk: (n: Node) => void, items: It[] = []) {
  const box = document.createElement('div'), errs: unknown[] = [], s = { items, sel: 0 };
  box.innerHTML = '<ul><!--sn 1--><!--/sn--></ul>';
  document.body.append(box);
  const ps = { p: [-1, -1, 0], k: { 2: '{$i0}' }, r: [[0], [1], [[1, 0, [1, '$i0', 0]]]], x: {} } as any;
  const pg = page(ps, tpls(['<li><b></b><i></i></li>']), () => {
    tpl(0, mk);
    list(root(1)!, 0, () => s.items, [0], { i: 'x', ii: '$i0', k: ['id'], ...def });
  }, { root: box, err: (e) => errs.push(e) });
  const lis = () => [...box.querySelectorAll('li')];
  return { pg, box, s, errs, lis, texts: () => lis().map((e) => e.textContent) };
}

describe('painted rows and marks before the paint (task 1.21)', () => {
  test('a second flush before the paint wires only the rows a mark reaches', () => {
    const env = fakeEnv();
    const r = scoped({ d: [1] }, (n) => txt(at(n, [0, 0]), ($) => $.x.t, [1]));
    r.s.items = [it(0), it(1), it(2)];
    mark(r.pg, 0);
    env.micro();
    expect(r.texts()).toEqual(['r0', 'r1', 'r2']);
    expect(live(r.pg)).toBe(1);
    // the second flush (data arrived after the first): row 1 only
    r.s.items[1]!.t = 'one';
    mark(r.pg, 2, { $i0: 1 });
    env.micro();
    expect(r.texts()).toEqual(['r0', 'one', 'r2']);
    expect(live(r.pg)).toBe(2);
    // a mark on every row's dependency wires them all
    r.s.items[2]!.t = 'two';
    mark(r.pg, 1);
    env.micro();
    expect(r.texts()).toEqual(['r0', 'one', 'two']);
    expect(live(r.pg)).toBe(4);
    env.all();
    expect(live(r.pg)).toBe(4);
  });

  test('a mark on a dependency the rows do not read wires none', () => {
    const env = fakeEnv();
    const r = scoped({ d: [3] }, (n) => txt(at(n, [0, 0]), ($) => $.x.t, [3]));
    r.s.items = [it(0), it(1)];
    mark(r.pg, 0);
    env.micro();
    mark(r.pg, 1);
    env.micro();
    expect(live(r.pg)).toBe(1);
    env.all();
    expect(live(r.pg)).toBe(3);
  });
});

describe('a mark before the wire pass (dropped) and the rows the paint pass drew', () => {
  for (const rc of [false, true]) test(`they render again in the wire pass's first run, before the paint${rc ? ' (row code)' : ''}`, () => {
    const env = fakeEnv();
    let sel = 0;
    const text = ($: any) => $.x.t + (sel == $.x.id ? '*' : '');
    const r = scoped(rc ? { r: [(n) => [n.firstChild!], [[setText, text]], { 1: 1 }] } : { d: [1] }, (n) => txt(at(n, [0, 0]), text, [1]), [it(0), it(1)]);
    expect(r.texts()).toEqual(['r0*', 'r1']);
    // a write before the wire pass: its mark runs the wire pass at once, and is dropped
    sel = 1;
    mark(r.pg, 1);
    env.micro();
    expect(r.pg.w).toBe(1);
    expect(r.texts()).toEqual(['r0', 'r1*']);
    env.all();
    expect(r.texts()).toEqual(['r0', 'r1*']);
  });
});

describe('row code (task 1.21)', () => {
  /** row code of `<li><b>t</b><i>id</i></li>`: class `on` (node 1), `b`'s text (node 1), `i`'s text and title (no dependency) */
  const calls: string[] = [];
  const rc: ListDef['r'] = [
    (n) => { const b = n.firstChild!; return [n, b, b.nextSibling!, b.nextSibling!]; },
    [
      [setClass, ($) => $.x.t == 'on', 'on'],
      [setText, ($) => { calls.push($.x.id); if ($.x.t == 'bad') throw new Error('bad'); return $.x.t; }],
      [setText, ($) => $.x.id],
      [setAttr, ($) => 'n' + $.x.id, 'title'],
    ],
    { 1: 3 },
  ];

  test('rows have no effect, painted or wired: one watcher; values written by the value writers', () => {
    const env = fakeEnv();
    const r = scoped({ r: rc }, () => {});
    expect(live(r.pg)).toBe(0);
    r.s.items = [it(0, 'on'), it(1)];
    mark(r.pg, 0);
    env.micro();
    // (a class off on an element without a class attribute leaves it without one, as browsers and main do)
    expect(r.box.querySelector('ul')!.innerHTML).toBe('<!--sn 1--><li class="on"><b>on</b><i title="n0">0</i></li><li><b>r1</b><i title="n1">1</i></li><!--/sn-->');
    env.all();
    expect(live(r.pg)).toBe(1);
  });

  test('a mark writes the values whose masks it reaches, in the rows its scope checks pass', () => {
    const env = fakeEnv();
    const r = scoped({ r: rc }, () => {});
    r.s.items = [it(0), it(1), it(2)];
    mark(r.pg, 0);
    env.micro();
    env.all();
    calls.length = 0;
    r.s.items[1]!.t = 'on';
    mark(r.pg, 2, { $i0: 1 });
    env.micro();
    expect(calls).toEqual([1]);
    expect(r.lis().map((e) => e.className)).toEqual(['', 'on', '']);
    expect(r.texts()).toEqual(['r00', 'on1', 'r22']);
    calls.length = 0;
    for (const x of r.s.items) x.t = 'x';
    mark(r.pg, 1);
    env.micro();
    expect(calls).toEqual([0, 1, 2]);
    expect(r.texts()).toEqual(['x0', 'x1', 'x2']);
  });

  test('before the paint: a data change and a row write between the passes (painted rows, no wiring)', () => {
    const env = fakeEnv();
    const r = scoped({ r: rc }, () => {});
    r.s.items = [it(0), it(1)];
    mark(r.pg, 0);
    env.micro();
    const lis = r.lis();
    // a write as an event handler's (a row's item written in place), then new data, both before the paint
    r.s.items[0]!.t = 'clicked';
    mark(r.pg, 2, { $i0: 0 });
    env.micro();
    expect(r.texts()).toEqual(['clicked0', 'r11']);
    r.s.items = [r.s.items[1]!, { id: 0, t: 'on' }, it(5)];
    mark(r.pg, 0);
    env.micro();
    expect(r.texts()).toEqual(['r11', 'on0', 'r55']);
    expect(r.lis().slice(0, 2)).toEqual([lis[1], lis[0]]);
    expect(lis[0]!.className).toBe('on');
    env.all();
    expect(live(r.pg)).toBe(1);
  });

  test('a value that throws keeps its node\'s old value and breaks nothing else', () => {
    const env = fakeEnv();
    const r = scoped({ r: rc }, () => {});
    r.s.items = [it(0), it(1)];
    mark(r.pg, 0);
    env.micro();
    r.s.items[0]!.t = 'bad';
    r.s.items[1]!.t = 'ok';
    mark(r.pg, 1);
    env.micro();
    expect(r.texts()).toEqual(['r00', 'ok1']);
    expect(r.errs).toHaveLength(1);
  });

  test('a row whose item is a new object writes every value again', () => {
    const env = fakeEnv();
    const r = scoped({ r: rc }, () => {});
    r.s.items = [it(0), it(1)];
    mark(r.pg, 0);
    env.all();
    r.s.items = [it(0, 'on'), r.s.items[1]!];
    mark(r.pg, 0);
    env.micro();
    expect(r.texts()).toEqual(['on0', 'r11']);
    expect(r.lis()[0]!.className).toBe('on');
  });
});

describe('selection values and the quick reconcile (rows benchmark)', () => {
  /** row code of `<li><b>t</b><i>id</i></li>`: class `on` when `x.id === s.sel` (node 1, a selection value), `b`'s text */
  const sel = (s: () => { sel: unknown }, calls: number[], bad = { o: false }): ListDef['r'] => [
    (n) => [n, n.firstChild!],
    [
      [setClass, ($) => { calls.push($.x.id); if (bad.o) throw new Error('bad'); return $.x.id === s().sel; }, 'on'],
      [setText, ($) => $.x.t],
    ],
    // (node 1 stands for both sides here: the text through the scope check, the class through the selection)
    { 1: 3 },
    0,
    [{ 1: 1 }, [[0, ($) => $.x.id, () => { if (bad.o) throw new Error('bad'); return s().sel; }]]],
  ];
  const on = (r: ReturnType<typeof scoped>) => r.lis().flatMap((e, i) => (e.className ? [i] : []));

  test('a mark on the outer side writes the rows it matched and matches, not every row', () => {
    const env = fakeEnv(), calls: number[] = [];
    const r = scoped({ r: sel(() => r.s, calls) }, () => {});
    r.s.items = [0, 1, 2, 3, 4].map((i) => it(i));
    mark(r.pg, 0);
    env.all();
    expect(on(r)).toEqual([0]);
    calls.length = 0;
    r.s.sel = 2;
    mark(r.pg, 1);
    env.micro();
    expect(calls.sort()).toEqual([0, 2]);
    expect(on(r)).toEqual([2]);
    calls.length = 0;
    r.s.sel = 9;
    mark(r.pg, 1);
    env.micro();
    expect(calls).toEqual([2]);
    expect(on(r)).toEqual([]);
    // rows kept by a run that makes some (the outer side's value kept): still two rows
    r.s.items = [it(7), ...r.s.items.slice(1)];
    mark(r.pg, 0);
    env.micro();
    calls.length = 0;
    r.s.sel = 3;
    mark(r.pg, 1);
    env.micro();
    expect(calls).toEqual([3]);
    expect(on(r)).toEqual([3]);
  });

  test('an outer side that throws: values kept, then every row at the next mark', () => {
    const env = fakeEnv(), calls: number[] = [], bad = { o: false };
    const r = scoped({ r: sel(() => r.s, calls, bad) }, () => {});
    r.s.items = [0, 1, 2].map((i) => it(i));
    mark(r.pg, 0);
    env.all();
    bad.o = true;
    r.s.sel = 1;
    mark(r.pg, 1);
    env.micro();
    expect(on(r)).toEqual([0]);
    bad.o = false;
    calls.length = 0;
    r.s.sel = 2;
    mark(r.pg, 1);
    env.micro();
    expect(calls.sort()).toEqual([0, 1, 2]);
    expect(on(r)).toEqual([2]);
  });

  for (const q of [0, 1]) test(`the quick reconcile${q ? '' : ' off'}: a swap moves two rows, a removal removes one, rows keep their elements and indexes`, () => {
    const env = fakeEnv(), calls: number[] = [];
    const r = scoped({ r: sel(() => r.s, calls), k: undefined, ...(q ? { q: 1 as const } : {}) }, () => {});
    const items = [0, 1, 2, 3, 4, 5].map((i) => it(i));
    r.s.items = items.slice();
    mark(r.pg, 0);
    env.all();
    const lis = r.lis(), ul = r.box.querySelector('ul')!;
    const swap = records(ul, () => { r.s.items = [items[0]!, items[4]!, items[2]!, items[3]!, items[1]!, items[5]!]; mark(r.pg, 0); env.micro(); });
    expect(r.texts()).toEqual(['r0', 'r4', 'r2', 'r3', 'r1', 'r5']);
    expect(r.lis()).toEqual([lis[0], lis[4], lis[2], lis[3], lis[1], lis[5]]);
    expect(swap.length).toBe(4);
    const gone = records(ul, () => { r.s.items = [items[0]!, items[4]!, items[1]!, items[5]!]; mark(r.pg, 0); env.micro(); });
    expect(r.texts()).toEqual(['r0', 'r4', 'r1', 'r5']);
    expect(gone).toEqual([[0, 1], [0, 1]]);
    // the indexes: a mark checked against `$i0` reaches the row at that index now
    items[1]!.t = 'x';
    mark(r.pg, 2, { $i0: 2 });
    env.micro();
    expect(r.texts()).toEqual(['r0', 'r4', 'x', 'r5']);
    // adjacent rows swapped, nothing changed, the last row removed, an append (the full reconcile)
    r.s.items = [items[0]!, items[1]!, items[4]!, items[5]!];
    mark(r.pg, 0);
    env.micro();
    r.s.items = r.s.items.slice();
    mark(r.pg, 0);
    env.micro();
    r.s.items = r.s.items.slice(0, 3).concat(it(8));
    mark(r.pg, 0);
    env.micro();
    expect(r.texts()).toEqual(['r0', 'x', 'r4', 'r8']);
    expect(r.lis().slice(0, 3)).toEqual([lis[0], lis[1], lis[4]]);
  });
});
