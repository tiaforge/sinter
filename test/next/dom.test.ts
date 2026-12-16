// The next back end's DOM writers and templates (src/next/rt/dom.ts, docs/proposals/next-backend.md §1.2, task 1.2):
// each writer writes in the paint pass, becomes an effect in the wire pass, writes nothing a node already shows, keeps
// the old value when its value function throws; main's URL and style safety; clone and child steps.
import { afterEach, describe, expect, test } from 'vitest';
import { C, bind, wire } from '../../src/next/rt/core.js';
import { at, attr, clone, cls, endOf, prop, put, root, show, sty, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { when } from '../../src/next/rt/if.js';
import { change, mountOn } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

/** Records the mutations of `el`'s subtree made by `f`. */
function mutations(el: Node, f: () => void): MutationRecord[] {
  const o = new MutationObserver(() => {});
  o.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  f();
  const r = o.takeRecords();
  o.disconnect();
  return r;
}

describe('writers', () => {
  test('text: painted, then live; the wire pass rewrites nothing; a text node is kept', () => {
    const s = { a: 'one' as unknown };
    const { pg, box } = mountOn('<p data-sn="1"></p><span data-sn="2">x<b></b></span>', [], () => {
      txt(root(1)!, () => s.a, [0]);
      txt(root(2)!, () => s.a, [0]);
    }, 'late');
    const p = box.querySelector('p')!, t = p.firstChild;
    expect(p.textContent).toBe('one');
    // the wire pass: equal values are not written
    expect(mutations(box, () => wire(pg))).toEqual([]);
    s.a = 'two';
    change(pg, 0);
    expect(p.textContent).toBe('two');
    expect(p.firstChild).toBe(t);
    // an element with other content: its text replaces it
    expect(box.querySelector('span')!.innerHTML).toBe('two');
    s.a = null;
    change(pg, 0);
    expect(p.textContent).toBe('');
    s.a = 0;
    change(pg, 0);
    expect(p.textContent).toBe('0');
  });

  test('text: a text run is its own text node', () => {
    const tn = document.createTextNode('');
    mountOn('', [], () => txt(tn, () => 'run', [0]));
    expect(tn.data).toBe('run');
  });

  test('text: a text run by its start comment, the text node between the comments', () => {
    const s = { v: '' as unknown };
    const { pg, box } = mountOn('<p>a<!--sn 1--><!----><!--/sn-->b</p>', [], () => txt(root(1)!, () => s.v, [0]), 'late');
    const p = box.querySelector('p')!;
    // nothing to show: the placeholder stays
    expect(p.innerHTML).toBe('a<!--sn 1--><!----><!--/sn-->b');
    s.v = 'X';
    wire(pg);
    expect(p.innerHTML).toBe('a<!--sn 1-->X<!--/sn-->b');
    const t = p.childNodes[2];
    s.v = 0;
    change(pg, 0);
    expect(p.innerHTML).toBe('a<!--sn 1-->0<!--/sn-->b');
    expect(p.childNodes[2]).toBe(t);
    // a start without a placeholder
    const q = mountOn('<!--sn 1--><!--/sn-->', [], () => txt(root(1)!, () => 'Y', [0]));
    expect(q.box.innerHTML).toBe('<!--sn 1-->Y<!--/sn-->');
  });

  test('a value function that throws keeps the old value and breaks nothing else', () => {
    const s = { bad: false, v: 'a' };
    const { pg, box, errs } = mountOn('<p data-sn="1"></p><i data-sn="2"></i>', [], () => {
      txt(root(1)!, () => { if (s.bad) throw new Error('x'); return s.v; }, [0]);
      txt(root(2)!, () => s.v, [0]);
    });
    s.bad = true; s.v = 'b';
    change(pg, 0);
    expect(box.querySelector('p')!.textContent).toBe('a');
    expect(box.querySelector('i')!.textContent).toBe('b');
    expect(errs).toHaveLength(1);
  });

  test('attr: null and false remove, true is empty; an unchanged value is not written again', () => {
    const s = { v: 'x' as unknown };
    const { pg, box } = mountOn('<p data-sn="1"></p>', [], () => attr(root(1) as Element, 'title', () => s.v, [0]));
    const p = box.querySelector('p')!;
    expect(p.getAttribute('title')).toBe('x');
    expect(mutations(box, () => change(pg, 0))).toEqual([]);
    for (const [v, want] of [[true, ''], [false, null], ['y', 'y'], [null, null], [undefined, null], [3, '3']] as const) {
      s.v = v;
      change(pg, 0);
      expect(p.getAttribute('title')).toBe(want);
    }
  });

  test('attr: URL attributes by main\'s scheme allowlist (src/shared/safe.ts)', () => {
    const cases: Array<[string, string, string, string | null]> = [
      ['a', 'href', 'javascript:alert(1)', null],
      ['a', 'href', ' JaVa\tScript:alert(1)', null],
      ['a', 'href', '/relative?x=1', '/relative?x=1'],
      ['a', 'href', 'https://example.com/', 'https://example.com/'],
      ['a', 'href', 'mailto:x@y.z', 'mailto:x@y.z'],
      ['a', 'href', 'data:text/html,<b>', null],
      ['img', 'src', 'data:image/png;base64,AA', 'data:image/png;base64,AA'],
      ['video', 'poster', 'data:image/png;base64,AA', null],
      ['embed', 'src', 'data:text/html,x', null],
      ['img', 'srcset', 'a.png 1x, javascript:x 2x', null],
      ['img', 'srcset', 'a.png 1x, b.png 2x', 'a.png 1x, b.png 2x'],
      ['form', 'action', 'vbscript:x', null],
      ['p', 'title', 'javascript:fine-here', 'javascript:fine-here'],
    ];
    const html = cases.map(([tag], i) => `<${tag} data-sn="${i + 1}"></${tag}>`).join('');
    const { box } = mountOn(html, [], () => cases.forEach(([, n, v], i) => attr(root(i + 1) as Element, n, () => v, [0])));
    cases.forEach(([tag, n, , want], i) => expect([tag, n, box.querySelector(`[data-sn="${i + 1}"]`)!.getAttribute(n)]).toEqual([tag, n, want]));
  });

  test('attr: form state goes to the property too (checked, value)', () => {
    const s = { on: true, v: 'a' as unknown };
    const { pg, box } = mountOn('<input type="checkbox" data-sn="1"><input data-sn="2">', [], () => {
      attr(root(1) as Element, 'checked', () => s.on, [0]);
      attr(root(2) as Element, 'value', () => s.v, [0]);
    });
    const [c, t] = [...box.querySelectorAll('input')];
    expect([c!.checked, t!.value]).toEqual([true, 'a']);
    // the user changed the controls: the binding's value still wins
    c!.checked = false; t!.value = 'typed';
    s.on = true; s.v = 'b';
    change(pg, 0);
    expect([c!.checked, t!.value]).toEqual([true, 'b']);
    s.on = false; s.v = null;
    change(pg, 0);
    expect([c!.checked, c!.hasAttribute('checked'), t!.value, t!.hasAttribute('value')]).toEqual([false, false, '', false]);
  });

  test('class: by name; `[name, on]` with the previous name removed, across the passes too', () => {
    const s = { on: true, k: ['a', true] as unknown };
    const { pg, box } = mountOn('<p class="keep" data-sn="1"></p>', [], () => {
      cls(root(1) as Element, 'on', () => s.on, [0]);
      cls(root(1) as Element, '', () => s.k, [1]);
    }, 'late');
    const p = box.querySelector('p')!;
    expect(p.className).toBe('keep on a');
    // a value that changed between the passes: the wire pass knows the painted name
    s.k = ['b', true];
    wire(pg);
    expect(p.className).toBe('keep on b');
    s.on = false; s.k = ['b', false];
    change(pg, 0, 1);
    expect(p.className).toBe('keep');
    s.k = ['c', true];
    change(pg, 1);
    expect(p.className).toBe('keep c');
    s.k = null;
    change(pg, 1);
    expect(p.className).toBe('keep');
  });

  test('style: one property, a group; values that could load a URL are refused', () => {
    const s = { c: 'red' as unknown, g: ['1px', 'blue'] as unknown };
    const { pg, box } = mountOn('<p data-sn="1"></p>', [], () => {
      sty(root(1) as Element, 'color', () => s.c, [0]);
      sty(root(1) as Element, ['margin-top', 'background-color'], () => s.g, [1]);
    });
    const st = (box.querySelector('p') as HTMLElement).style;
    expect([st.color, st.marginTop, st.backgroundColor]).toEqual(['red', '1px', 'blue']);
    s.c = 'url(https://x/y)'; s.g = [null, 'image-set("a.png" 1x)'];
    change(pg, 0, 1);
    expect([st.color, st.marginTop, st.backgroundColor]).toEqual(['', '', '']);
    s.c = false; s.g = null;
    change(pg, 0, 1);
    expect(st.color).toBe('');
  });

  test('show: hidden is the negation', () => {
    const s = { v: 0 };
    const { pg, box } = mountOn('<p data-sn="1"></p>', [], () => show(root(1) as Element, () => s.v, [0]));
    const p = box.querySelector('p')!;
    expect(p.hidden).toBe(true);
    s.v = 1;
    change(pg, 0);
    expect(p.hidden).toBe(false);
    expect(mutations(box, () => change(pg, 0))).toEqual([]);
  });

  test('prop: the property; a custom element defined later gets the latest value through its setter', async () => {
    const s = { v: { a: 1 } as unknown };
    const { pg, box } = mountOn('<input data-sn="1"><x-later data-sn="2"></x-later>', [], () => {
      prop(root(1) as Element, 'value', () => 'typed', [0]);
      prop(root(2) as Element, 'data', () => s.v, [0]);
    });
    expect(box.querySelector('input')!.value).toBe('typed');
    s.v = { a: 2 };
    change(pg, 0);
    const seen: unknown[] = [];
    customElements.define('x-later', class extends HTMLElement { set data(v: unknown) { seen.push(v); } get data() { return seen.at(-1); } });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([{ a: 2 }]);
  });
});

describe('roots', () => {
  test('an id found twice is no root, neither node is bound (main\'s rule against forged ids; task 1.9)', () => {
    const got: unknown[] = [];
    mountOn('<p data-sn="1">a</p><p data-sn="1">forged</p><!--sn 2--><!--/sn--><i data-sn="2"></i><b data-sn="3"></b>', [], () => { got.push(root(1), root(2), (root(3) as Element)?.localName); });
    expect(got.slice(0, 3)).toEqual([undefined, undefined, 'b']);
  });
});

describe('templates', () => {
  test('clone: parsed once per page; one node alone, several in a fragment, foreign content as its element\'s children', () => {
    let got: Node[][] = [];
    const all = (n: Node) => n.parentNode ? [...n.parentNode.childNodes] : [n];
    mountOn('', ['<li>a</li>', '<b>1</b><!--sn--><!--/sn--><i>2</i>', '<svg><circle r="1"></circle><rect></rect></svg>', '<svg><g></g></svg>'], () => {
      tpl(2, () => {}, 1); tpl(3, () => {}, 1);
      if (C.p.w) return;
      got = [clone(0), clone(0), clone(1), clone(2), clone(3)].map(all);
    });
    const [a, b, c, d, e] = got;
    expect(a!.map((n) => n.nodeName)).toEqual(['LI']);
    expect(a![0]!.parentNode).toBe(null);
    expect(a![0]).not.toBe(b![0]);
    expect(c!.map((n) => n.nodeName)).toEqual(['B', '#comment', '#comment', 'I']);
    expect(c![0]!.parentNode!.nodeType).toBe(11);
    expect(d!.map((n) => (n as Element).localName)).toEqual(['circle', 'rect']);
    expect((d![0] as Element).namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect((e![0] as Element).namespaceURI).toBe('http://www.w3.org/2000/svg');
  });

  test('put: inserts a clone\'s nodes with what was rendered between them', () => {
    const box = document.createElement('div'), ref = document.createComment('end');
    box.append(ref);
    let nodes: Node[] = [];
    mountOn('', ['<b></b><i></i>', '<svg><circle></circle><rect></rect></svg>', '<p></p>'], () => {
      tpl(1, () => {}, 1);
      if (C.p.w) return;
      nodes = [...clone(0).parentNode!.childNodes]; nodes[0]!.parentNode!.insertBefore(document.createElement('u'), nodes[1]!); put(nodes[0]!, ref);
      put(clone(2), ref);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      box.prepend(svg);
      put(clone(1), svg.appendChild(document.createComment('x')));
    });
    expect(box.innerHTML).toBe('<svg><circle></circle><rect></rect><!--x--></svg><b></b><u></u><i></i><p></p><!--end-->');
  });

  test('at: child steps; an anchor\'s start and end count one node each, what it rendered none', () => {
    const box = document.createElement('div');
    box.innerHTML = '<b></b><!--sn--><p>branch</p><!--sn--><x></x><!--/sn--><p>more</p><!--/sn--><i><u></u><!--sn--><s></s><!--/sn--><em></em></i>';
    const first = box.firstChild!;
    expect((at(first, [0]) as Element).localName).toBe('b');
    expect((at(first, [1]) as Comment).data).toBe('sn');
    expect((at(first, [2]) as Comment).data).toBe('/sn');
    expect((at(first, [3]) as Element).localName).toBe('i');
    expect((at(first, [3, 1]) as Comment).data).toBe('sn');
    expect((at(first, [3, 3]) as Element).localName).toBe('em');
    expect(endOf(box.childNodes[1]!)).toBe(box.childNodes[7]);
  });

  test('a make function binds a clone\'s nodes found by child steps, before and after a branch it renders', () => {
    const s = { on: true, a: 'A' };
    const { pg, box } = mountOn('<div data-sn="1"></div>', ['<p><!--sn--><!--/sn--><b></b></p>', '<i>x</i><i>y</i>'], () => {
      tpl(0, (n, _$) => {
        when(at(n, [0, 0]), 1, () => s.on, [0]);
        txt(at(n, [0, 2]), () => s.a, [1]);
      });
      if (C.p.w) return;
      const n = clone(0);
      C.p.M![0]!(n!, C.s);
      root(1)!.appendChild(n!);
    }, 'late');
    expect(box.querySelector('div')!.innerHTML).toBe('<p><!--sn--><i>x</i><i>y</i><!--/sn--><b>A</b></p>');
    void pg; void bind;
  });
});
