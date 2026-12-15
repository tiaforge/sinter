// The lean runtime binds a page's roots as the parser goes (src/lean/rt.ts `roots`): a pass on each batch of parsed
// nodes looks for the roots still waiting. Their nodes are found by one walk over the page's elements and comments
// (`index`); while the document loads, the walk goes on from where the last pass stopped, over the nodes parsed since,
// and the last pass (DOMContentLoaded, or a page already parsed) walks the whole page once more. Here a page comes in
// in pieces: `document.readyState` is set by hand and each piece is appended as the parser would.
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import { roots, unmount } from '../src/lean/rt.js';

let state: DocumentReadyState = 'loading';
const own = Object.getOwnPropertyDescriptor(document, 'readyState');
Object.defineProperty(document, 'readyState', { configurable: true, get: () => state });
afterAll(() => { if (own) Object.defineProperty(document, 'readyState', own); else delete (document as any).readyState; });

// nodes visited by the runtime's walks, and the walks started
let walked = 0, walks = 0;
const create = document.createTreeWalker;
beforeEach(() => {
  walked = walks = 0; state = 'loading';
  document.head.innerHTML = ''; document.body.innerHTML = '';
  document.createTreeWalker = function (this: Document, ...a: Parameters<Document['createTreeWalker']>) {
    const w = create.apply(this, a);
    if (a[0] === document) {
      walks++;
      const next = w.nextNode.bind(w);
      w.nextNode = () => { const n = next(); if (n) walked++; return n; };
    }
    return w;
  } as Document['createTreeWalker'];
});
// (a test that ends while its page loads: its DOMContentLoaded, so that its observer is gone before the next test)
afterEach(async () => { if (state != 'complete') await loaded(); unmount(null); document.createTreeWalker = create; });

/** a piece of the page parsed (into the body, or the head), and the observer's callback run */
const parse = async (html: string, into: Element = document.body) => { into.insertAdjacentHTML('beforeend', html); await new Promise((r) => setTimeout(r, 0)); };
const loaded = async () => { state = 'interactive'; document.dispatchEvent(new Event('DOMContentLoaded')); await new Promise((r) => setTimeout(r, 0)); };
/** root `id` whose binding notes its node in `seen` */
const seen: Array<[number, Node]> = [];
beforeEach(() => { seen.length = 0; });
const root = (id: number, ...more: unknown[]) => [id, ...more, (el: Node) => { seen.push([id, el]); }];
const ids = () => seen.map(([id]) => id);

test('while the page streams in, each node is walked once; the last pass walks the whole page once more', async () => {
  roots({}, [root(1)], undefined);
  const piece = '<p>a</p><p>b<i>c</i></p>'.repeat(10); // 30 elements
  for (let i = 0; i < 40; i++) await parse(piece);
  await parse('<div data-sn="1"></div><p>after</p>');
  // (bound as soon as the parser is past it)
  expect(ids()).toEqual([1]);
  const nodes = document.querySelectorAll('*').length;
  // a walk of the whole page on each of the 42 passes would visit about 42 x 600 nodes: the walk goes on from where it stopped
  expect(walked).toBeLessThanOrEqual(nodes);
  expect(walks).toBe(1);
  await loaded();
  expect(ids()).toEqual([1]);
});

test('the last pass walks the whole page, once', async () => {
  roots({}, [root(1)], undefined);
  for (let i = 0; i < 5; i++) await parse('<p>x</p>'.repeat(20));
  await parse('<div data-sn="1"></div>');
  expect(ids()).toEqual([]);
  const before = walked;
  await loaded();
  expect(ids()).toEqual([1]);
  expect(walks).toBe(2);
  expect(walked - before).toBe(document.querySelectorAll('*').length);
});

test('a root is found on a later pass, an anchor too, and one waits for its template in the head', async () => {
  roots({}, [root(1), root(2, 1), root(3)], [[], [], ['t3']]);
  await parse('<p>x</p>');
  expect(ids()).toEqual([]);
  await parse('<div data-sn="1"></div><p>y</p><!--sn 2--><!--/sn--><p>z</p>');
  expect(ids()).toEqual([1, 2]);
  // (an anchor's bindings get its end, which knows its start)
  expect([(seen[1][1] as Comment).data, (seen[1][1] as any).$s.data]).toEqual(['/sn', 'sn 2']);
  await parse('<div data-sn="3"></div><p>w</p>');
  // (the template it renders is not there yet)
  expect(ids()).toEqual([1, 2]);
  await parse('<template id="sn-t-t3"><b></b></template>', document.head);
  expect(ids()).toEqual([1, 2, 3]);
  await loaded();
  expect(ids()).toEqual([1, 2, 3]);
});

test('an id twice gives none, also when its two nodes come in different pieces', async () => {
  roots({}, [root(1), root(2)], [['t'], []]);
  await parse('<div data-sn="1"></div><p>x</p><div data-sn="2"></div><div data-sn="2"></div><p>y</p>');
  await parse('<div data-sn="1"></div><p>z</p>');
  await parse('<template id="sn-t-t"></template>', document.head);
  await loaded();
  expect(ids()).toEqual([]);
});

test('a root a binding puts before where the walk stopped is found by the last pass', async () => {
  roots({}, [[1, (el: Element) => { el.insertAdjacentHTML('afterend', '<b data-sn="2"></b>'); }], root(2)], undefined);
  await parse('<div data-sn="1"></div><p>x</p>');
  await parse('<p>y</p>');
  await loaded();
  expect(ids()).toEqual([2]);
  expect(seen[0][1]).toBe(document.querySelector('b'));
});

test('the walk starts again when the node it stopped at has left the page', async () => {
  roots({}, [root(1)], undefined);
  await parse('<p>x</p><p id="last">y</p>');
  // (a script of the page takes the last parsed node away)
  document.getElementById('last')!.remove();
  await parse('<div data-sn="1"></div><p>z</p>');
  // found while the page loads, not only by the last pass
  expect(ids()).toEqual([1]);
});

test('a page already parsed: one whole walk, every root bound at once', async () => {
  document.body.innerHTML = '<div data-sn="1"></div><!--sn 2--><!--/sn--><p>x</p>';
  state = 'complete';
  roots({}, [root(1), root(2, 1)], undefined);
  expect(ids()).toEqual([1, 2]);
  expect(walks).toBe(1);
});

test('the next page (a swap) walks from the start: a root before the old page\'s place is found while it loads', async () => {
  roots({}, [root(1)], undefined);
  await parse('<div id="kept"><div data-sn="1"></div></div><p>x</p>');
  expect(ids()).toEqual([1]);
  await loaded();
  unmount(null);
  // the next page's root is in the kept element, before where the old page's walk stopped
  document.querySelector('#kept > div')!.setAttribute('data-sn', '5');
  state = 'loading'; seen.length = 0;
  roots({}, [root(5)], undefined);
  await parse('<p>y</p>');
  expect(ids()).toEqual([5]);
});

test('the observer\'s pass for the parser\'s last piece (readyState already interactive, before DOMContentLoaded) binds it', async () => {
  roots({}, [root(1), root(2)], undefined);
  await parse('<div data-sn="1"></div><p>x</p>');
  expect(ids()).toEqual([1]);
  // the parser appends its last piece and stops in the same task: the observer's callback runs after readyState changed
  document.body.insertAdjacentHTML('beforeend', '<p>y</p><div data-sn="2"></div><p>z</p>');
  state = 'interactive';
  await new Promise((r) => setTimeout(r, 0));
  expect(ids()).toEqual([1, 2]);
});

test('a node the walk sees again (its place moved back) is not taken for a second one', async () => {
  roots({}, [root(2)], [['t']]);
  await parse('<div data-sn="2"></div><p>a</p><p id="m">b</p>');
  // (a script moves the last parsed node, where the walk stopped, to the front: the walk goes on from there)
  document.body.prepend(document.getElementById('m')!);
  await parse('<p>c</p>');
  await parse('<template id="sn-t-t"></template>', document.head);
  // bound while the page loads, not taken for an id twice
  expect(ids()).toEqual([2]);
});
