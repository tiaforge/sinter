// The next back end's if / else and choice anchors (src/next/rt/if.ts, docs/proposals/next-backend.md §1.2, §2.3,
// task 1.2): the paint pass paints the branch; the wire pass finds it between the anchor's comments (the same nodes)
// and makes it live; a change replaces the branch and ends the old one's effects; a throwing condition keeps it.
import { afterEach, describe, expect, test } from 'vitest';
import { C, wire, type Page } from '../../src/next/rt/core.js';
import { at, root, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { choice, when } from '../../src/next/rt/if.js';
import { change, mountOn } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

/** The anchor's content: elements as their outer HTML, comments as `<!--…-->`. */
const html = (el: Element) => el.innerHTML;
const live = (pg: Page) => pg.s.reduce((n, l) => n + (l?.filter((f) => !f.x).length ?? 0), 0);

describe('when', () => {
  test('painted, found by the wire pass (the same nodes), then live; else; nothing', () => {
    const s = { on: 1 as unknown, t: 'a' };
    const { pg, box } = mountOn('<div><!--sn 1--><!--/sn--></div>', ['<b>yes</b><i></i>', '<u>no</u>'], () => {
      tpl(0, (n) => txt(at(n, [1]), () => s.t, [1]));
      when(root(1)!, 0, () => s.on, [0], 1);
    }, 'late');
    const div = box.firstElementChild!;
    expect(html(div)).toBe('<!--sn 1--><b>yes</b><i>a</i><!--/sn-->');
    const b = div.querySelector('b');
    s.t = 'between';
    wire(pg);
    expect(div.querySelector('b')).toBe(b);
    expect(html(div)).toBe('<!--sn 1--><b>yes</b><i>between</i><!--/sn-->');
    s.t = 'live';
    change(pg, 1);
    expect(div.querySelector('i')!.textContent).toBe('live');
    // the else branch; the old branch's effects end
    s.on = 0;
    change(pg, 0);
    expect(html(div)).toBe('<!--sn 1--><u>no</u><!--/sn-->');
    expect(live(pg)).toBe(1);
    s.on = 1;
    change(pg, 0);
    expect(html(div)).toBe('<!--sn 1--><b>yes</b><i>live</i><!--/sn-->');
    expect(live(pg)).toBe(2);
  });

  test('no else: nothing between the comments; a condition that throws keeps the branch', () => {
    const s = { on: true as unknown, bad: false };
    const { pg, box, errs } = mountOn('<!--sn 1--><!--/sn-->', ['<b>yes</b>'], () => when(root(1)!, 0, () => { if (s.bad) throw new Error('x'); return s.on; }, [0]));
    expect(html(box)).toBe('<!--sn 1--><b>yes</b><!--/sn-->');
    s.bad = true;
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><b>yes</b><!--/sn-->');
    expect(errs).toHaveLength(1);
    s.bad = false; s.on = null;
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><!--/sn-->');
  });

  test('a branch that changed between the passes is replaced in the wire pass', () => {
    const s = { on: true };
    const { pg, box } = mountOn('<!--sn 1--><!--/sn-->', ['<b>yes</b>', '<u>no</u>'], () => when(root(1)!, 0, () => s.on, [0], 1), 'late');
    s.on = false;
    wire(pg);
    expect(html(box)).toBe('<!--sn 1--><u>no</u><!--/sn-->');
  });

  test('nested anchors: painted inside the clone, found in the wire pass, dropped with their branch', () => {
    const s = { a: true, b: true, t: 'x' };
    const { pg, box } = mountOn('<!--sn 1--><!--/sn-->', ['<p><!--sn--><!--/sn--><s></s></p>', '<em></em>'], () => {
      tpl(0, (n) => { when(at(n, [0, 0]), 1, () => s.b, [1]); txt(at(n, [0, 2]), () => s.t, [2]); });
      tpl(1, (n) => txt(n, () => s.t, [2]));
      when(root(1)!, 0, () => s.a, [0]);
    }, 'late');
    expect(html(box)).toBe('<!--sn 1--><p><!--sn--><em>x</em><!--/sn--><s>x</s></p><!--/sn-->');
    const em = box.querySelector('em');
    wire(pg);
    expect(box.querySelector('em')).toBe(em);
    expect(live(pg)).toBe(4);
    s.t = 'y';
    change(pg, 2);
    expect(html(box)).toBe('<!--sn 1--><p><!--sn--><em>y</em><!--/sn--><s>y</s></p><!--/sn-->');
    s.b = false;
    change(pg, 1);
    expect(html(box)).toBe('<!--sn 1--><p><!--sn--><!--/sn--><s>y</s></p><!--/sn-->');
    s.a = false;
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><!--/sn-->');
    expect(live(pg)).toBe(1);
  });

  test('an anchor without its end comment gets one', () => {
    const { box } = mountOn('<!--sn 1--><i></i>', ['<b></b>'], () => when(root(1)!, 0, () => 1, [0]));
    expect(html(box)).toBe('<!--sn 1--><b></b><!--/sn--><i></i>');
  });
});

describe('choice', () => {
  test('the case its value names, in a child scope with the props; a new case replaces it, new props keep it', () => {
    const s = { v: [0, { name: 'a' }] as unknown };
    const scopes: any[] = [];
    const { pg, box } = mountOn('<!--sn 1--><!--/sn-->', ['<b></b>', '<i></i>'], ($p: Page, $: any) => {
      $.page = 'P';
      tpl(0, (n, $) => { scopes.push($); txt(n, ($) => `${$.$p0.name} ${$.$pp.name} ${$.page} ${$.$i0}`, [0]); });
      tpl(1, (n) => txt(n, ($) => $.$p1.name, [0]));
      choice(root(1)!, [0, 1], () => s.v, [0], ['$p0', '$p1'], ['$i0']);
    });
    expect(html(box)).toBe('<!--sn 1--><b>a a P 0</b><!--/sn-->');
    const b = box.querySelector('b');
    s.v = [0, { name: 'b' }];
    change(pg, 0);
    expect(box.querySelector('b')).toBe(b);
    expect(html(box)).toBe('<!--sn 1--><b>b b P 0</b><!--/sn-->');
    s.v = [1, { name: 'c' }];
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><i>c</i><!--/sn-->');
    s.v = null;
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><!--/sn-->');
    expect(Object.getPrototypeOf(scopes[0])).toBe(pg.$);
    void C;
  });

  test('painted, then wired: the scope the paint pass made stays, so what was made in it reads the new props', () => {
    const s = { v: [0, { name: 'a' }] as unknown };
    const scopes: any[] = [];
    const { pg, box } = mountOn('<!--sn 1--><!--/sn-->', ['<b></b>'], () => {
      tpl(0, (n, $) => { scopes.push($); txt(n, ($) => $.$p0.name, [0]); });
      choice(root(1)!, [0], () => s.v, [0], ['$p0']);
    }, 'late');
    // (a scope a row painted inside the branch made, as list.ts keeps a painted row's)
    const inner = Object.create(scopes[0]);
    wire(pg);
    s.v = [0, { name: 'b' }];
    change(pg, 0);
    expect(html(box)).toBe('<!--sn 1--><b>b</b><!--/sn-->');
    expect(scopes.every((x) => x === scopes[0])).toBe(true);
    expect(inner.$p0.name).toBe('b');
  });
});
