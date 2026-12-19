// @vitest-environment jsdom
// Reactivity under random handlers (CONTRIBUTING.md, Fuzz tests). Random handlers over a page with lets over
// helpers mix writes in place and reassigned, store functions, refresh(), page() and an each resource, keyed rows
// moved, rows keyed by index that a reorder gives other items and their own handlers, rows of strings with duplicates
// and no key (value and occurrence) with state and handlers of their own, emit() with listeners that
// write and that read, a synchronous click on another element (a nested handler, read around), an island whose
// prop setter fires an event in the middle of a flush, `<sn-sync>` upserts, refetches and a dropped stream, an
// optimistic action, actions whose then and catch read lets, a component's own let and a persisted scope, a plain
// object of primitives changed in place and replaced by an equal copy, the locale, with reads of lets stored into
// state between all of them; the buttons are clicked in a random order, with and without a flush between. Five
// oracles:
// - memo(): the same page with every helper wrapped in memo() gives the same page, state and stored reads, by
//   structure (a memoized result is a frozen copy);
// - the truth: after each settle, every state scope marked whole changes nothing on the page (a write path that
//   marks too little shows here, lets or not);
// - the dev module's write check (warning 36): every concrete path of the state that a step changed is reached by a
//   path it marked, whether a binding shows it or not;
// - the first paint: on a third of the seeds (a test of their own) the memoized page is the early script's first paint taken over;
// - the computed lists' rows: what they show is what the test computes from the state itself (`listsWant`). The rows
//   of a computed list read their item without a dependency, so only the list's evaluation renders them again: a
//   runtime that keeps such a row as it is leaves it stale, and marking the scope whole (the second oracle) goes
//   through the same evaluation, so it can miss what this one sees.
// Computed lists (rows that render again when their list is evaluated again, `TemplateDef.dv`): a filter over state objects
// that reads a scalar, a helper that returns its argument itself or a part of it, a helper that returns new group
// objects holding the same items with inner rows that read the group and the item, and a list of state fields
// (`col in [picked, other]`), one of them the model of a checkbox group; written by a scalar the list reads (alone, so
// that nothing of the flush is inside a value the list reads), an item in place (through the list, an alias, an inner
// row's own handler), both in one handler, the fields' arrays in place and replaced, and the group's ticks (each
// assigns its field a new array: while it changed the array in place, the write check failed 51 of 150 seeds). One
// shape is not among them, and rendering.test.ts has it by hand: a helper that hands back an object it returned before
// with other contents (helpers are pure, docs/expressions.md).
// Writes through aliases (`sel = y; sel.n += 10`; docs/spec.md, Aliases): direct, inside another object, in another
// list, a helper's element, one from reduce() the compiler cannot follow, and writes through the list they alias; and
// aliases made through a let, a loop variable over a computed list, a callback's parameter and a component event's detail.
import { expect, test } from 'vitest';
import { configure } from '../../src/index.js';
import { memo } from '../../src/memo.js';
import { eventSenders, mockRequests, mockStream, render } from '../../src/testing/index.js';
import { reset as resetCore } from '../core-flags.js';
import { Component } from '../../src/components.js';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** how long the handlers and the click scripts get (`SN_FUZZ_DEPTH`, default 1) */
const DEPTH = Number(process.env.SN_FUZZ_DEPTH ?? 1);

/** a small seeded PRNG, so a failure names its case */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** the locale (configure({ locale })), which a memoized helper takes as an argument */
let loc = 'en';

/** the helpers; each is memoized for the other page */
const HELPERS = {
  sum: (xs: number[]) => xs.reduce((p, z) => p + z, 0),
  pair: (a: number, n: number) => ({ v: a * 10 + n }),
  len: (o: { items: unknown[] }) => o.items.length,
  twice: (n: number) => n * 2,
  inc: (x: number) => x + 1,
  area: (q: { w: number; h: number }) => q.w * q.h,
  // a result that holds its argument (memo() copies it first: never the state object)
  wrap: (q: { w: number; h: number }) => ({ q, a: q.w * q.h }),
  // an element of its argument (an object list: memo() calls through)
  at: (xs: unknown[], i: number) => xs[i],
  // a list of objects: memo() calls through, every time
  big: (ys: Array<{ n: number }>) => ys.filter((y) => y.n > 1).length,
  // computed lists (lists of objects: memo() calls through): new group objects that hold the same items, their label
  // from a scalar; and the list itself, or a part of it
  groups: (ys: Array<{ n: number }>, lo: number) => [{ k: 'odd', label: 'o' + lo, items: ys.filter((y) => y.n % 2) }, { k: 'even', label: 'e' + lo, items: ys.filter((y) => !(y.n % 2)) }].filter((g) => g.items.length),
  over: (ys: Array<{ n: number }>, lo: number) => (lo ? ys.filter((y) => y.n > lo) : ys),
  // the locale is an argument, as a memoized function's must be
  tr: { word: (n: number, l: string) => (l === 'de' ? 'zwei' : 'two') + n },
};
const MEMOIZED = {
  ...Object.fromEntries(Object.entries(HELPERS).filter(([k]) => k !== 'tr').map(([k, f]) => [k, memo(f as (...a: never[]) => unknown, { maxSize: 4096 })])),
  tr: { word: memo(HELPERS.tr.word) },
};
const LETS: Array<[string, string]> = [
  ['T', 'sum(xs)'], ['P', 'pair(a, xs.length)'], ['N', 'len(o)'],
  // a let that reads another
  ['TT', 'twice(T)'], ['TS', 'sum(todos.map((t) => t.n))'],
  // keyed rows, a page of a paginated resource, an each resource fanned out over todos
  ['KS', 'sum(ks.map((k) => k.n))'], ['PG', 'sum(pg.map((x) => x.n))'], ['EV', 'sum(ev.map((x) => x.n))'],
  // a plain object of primitives: changed in place, replaced by an equal copy; a result that holds it
  ['Q', 'area(q)'], ['W', 'wrap(q)'],
  // rows that a row handler and a reorder change
  ['YS', 'sum(ys.map((y) => y.n))'],
  // memo()'s call-through path (an argument it does not key)
  ['BG', 'big(ys)'],
  // what an alias can be made from: a list's element, a helper's element, an element through a callback over a computed list
  ['YL', 'ys.length ? ys[ys.length - 1] : null'], ['YH', 'at(ys, 0) ?? null'], ['YM', 'ys.filter((y) => y.n > 0).map((y) => y).at(-1) ?? null'],
  ['L', 'tr.word(a, $locale)'],
  // over what each alias holds
  ['SL', 'twice(sel ? sel.n : 0)'], ['BL', 'twice(box ? box.it.n : 0)'], ['AL', 'sum(arr.map((x) => x.n))'], ['HL', 'twice(h ? h.n : 0)'], ['UL', 'twice(u ? u.n : 0)'],
];
const READS = ['T', 'P.v', 'N', 'TT', 'TS', 'T + N', 'P.v + TT', 'KS', 'PG', 'EV', 'KS + PG + EV', 'YS + SL', 'BL + YS', 'AL + YS', 'HL + UL + YS',
  'Q', 'W.a + W.q.w', 'YS', 'L', 'L + Q'];
const OPS = [
  // a memoized result is frozen and shared: a handler keeps a copy of one and changes the copy
  'cw = structuredClone(W); cw.a = cw.a + 1; cw.q.w = cw.q.w + 5', 'cp = structuredClone(P); cp.v = cp.v * 2',
  'a = a + 1', 'a = 7', 'xs.push(3)', 'xs = [...xs, 4]', 'xs.length && (xs[0] = xs[0] + 2)', 'xs.length > 1 && xs.pop()',
  'o.items.push(1)', 'o = { items: [...o.items, 2] }',
  'todos.length && merge(todos[0], { n: todos[0].n + 3 })', 'todos.length > 1 && remove(todos[todos.length - 1])', "upsert(todos, { id: 9, n: 90 })",
  "refresh(todos)", "emit('bump')", "emit('peek')", "$el.parentElement.querySelector('#x').click()", 'go = go + 1',
  // keyed rows moved, and moved then written through
  'ks = [...ks].reverse()', 'ks.length > 1 && (ks = [ks[ks.length - 1], ...ks.slice(0, -1)])', 'ks = [...ks].reverse(); ks[0].n = ks[0].n + 1',
  "page(pg, 2)", "page(pg, 1)", "refresh(ev)",
  'q.w = q.w + 1', 'q = { w: q.w, h: q.h }', 'q = { ...q, h: q.h + 1 }',
  'ys = [...ys].reverse()', 'ys.length > 1 && ys.shift()', 'ys.push({ n: ys.length + 5 })',
  // strings with duplicates and no key (value and occurrence): reordered, an equal value inserted and removed
  'gs = [...gs].reverse()', "gs.splice(1, 0, 'a')", "gs.includes('a') && gs.splice(gs.indexOf('a'), 1)", "gs.unshift('b')", "gs = gs.filter((g) => g != 'b')",
  "$locale = 'de'", "$locale = 'en'",
  // a nested handler (a synchronous click), then a read, a write and a read again in the outer one
  'NEST',
];
/** what a row's own handler does: through its item, the list it is in, an alias to its item */
const ROW_OPS = ['y.n = y.n + 1', 'ys = [...ys].reverse()', 'ys.length > 1 && ys.shift()', 'q.w = q.w + 1', 'y.n = y.n + 1; ys = [...ys].reverse()',
  // aliases to the row's item: a write through one in the same handler, stored inside another object, pushed to another list
  'sel = y', 'sel = y; sel.n = sel.n + 10', 'box = { it: y }', 'arr.push(y)'];
const ROW_READS = ['YR.v', 'YR.v + YS', 'YR.v + Q', 'YS + T'];
/** aliases made from the page (a helper's element, `reduce()`), and writes through each kind */
const ALIAS = ['sel && (sel.n = sel.n + 10)', 'box && (box.it.n = box.it.n + 3)', 'arr.length && (arr[arr.length - 1].n = arr[arr.length - 1].n + 4)',
  'box = ys.length ? { it: ys[ys.length - 1] } : null',
  // one field per kind, so that each rule is what keeps it right: `h` a helper's element, `u` one from reduce()
  // writes through the list itself, which reach every alias of its rows the other way round
  'ys.length && (ys[0].n = ys[0].n + 2)', 'ys.forEach((y) => (y.n = y.n + 1))', 'sel = ys.length ? ys[ys.length - 1] : null',
  'h = at(ys, 1) ?? null', 'h && (h.n = h.n + 5)',
  'u = ys.length ? ys.reduce((p, y) => (y.n > p.n ? y : p), ys[0]) : null', 'u && (u.n = u.n + 7)',
  'u = ys.length ? ys.reduce((p, y) => (y.n > p.n ? y : p), ys[0]) : null; u && (u.n = u.n + 7)', 'h = at(ys, 0) ?? null; h && (h.n = h.n + 5)',
  // an untraceable alias, then a change through another name: what reads it must see it
  'u = ys.length ? ys.reduce((p, y) => (y.n > p.n ? y : p), ys[0]) : null; ys.forEach((y) => (y.n = y.n + 1))', 'sel && (sel.n = sel.n + 1); h && (h.n = h.n + 1)',
  // aliases made through a let, a loop variable over a computed list (a row's click), a callback's parameter, a component's
  // event detail (its button's click): made, and written through
  'u = YL', 'h = YH', 'u = YM', 'u = YL; u && (u.n = u.n + 7)', 'h = YH; h && (h.n = h.n + 5)', 'u = YM; u && (u.n = u.n + 6)',
  "$el.parentElement.querySelector('.zb')?.click()", "$el.parentElement.querySelector('.zb')?.click(); u && (u.n = u.n + 1)",
  "$el.parentElement.querySelector('.ce')?.click()", "$el.parentElement.querySelector('.ce')?.click(); sel && (sel.n = sel.n + 3)",
  // an element's event that carries one of the page's objects: untraceable, written through
  "$el.parentElement.querySelector('x-grab')?.click(); h && (h.n = h.n + 9)",
  // a script's state given a copy or the prop's object, then written through
  "$el.parentElement.querySelector('.sf')?.click()", "$el.parentElement.querySelector('.sfw')?.click()",
  "$el.parentElement.querySelector('.sk')?.click()", "$el.parentElement.querySelector('.skw')?.click()"];

/**
 * What the computed lists' own handler does: the scalar their expressions read, an item in place (through the list, an
 * alias), both in one handler, and the arrays that are the items of `col in [picked, other]`, in place and replaced
 */
const LIST_OPS = ['lo = lo + 1', 'lo = 0', 'lo = lo ? 0 : 2',
  'ys.length && (ys[0].n = ys[0].n + 1)', 'ys.forEach((y) => (y.n = y.n + 1))', 'ys.length > 1 && (ys[ys.length - 1].n = ys[ys.length - 1].n + 3)',
  'sel = ys.length ? ys[0] : null; sel && (sel.n = sel.n + 3)', 'sel && (sel.n = sel.n + 1)',
  'sel && (sel.n = sel.n + 1); lo = lo + 1', 'lo = lo ? 0 : 1; ys.length && (ys[ys.length - 1].n = ys[ys.length - 1].n + 2)', 'lo = lo + 1; ys = [...ys].reverse()',
  "other.push('y' + other.length)", 'other = other.slice(1)', "picked = [...picked, 'd']", 'picked.length > 1 && picked.pop()', "picked = picked.filter((p) => p != 'd')",
  "other.push('z'); lo = lo + 1"];

const ISLAND = 'x-pinger';
if (!customElements.get(ISLAND)) {
  customElements.define(ISLAND, class extends HTMLElement {
    // a prop set in the middle of a flush fires an event whose listener writes: a handler run mid-walk
    set n(v: number) { if (v > 0) this.dispatchEvent(new CustomEvent('ping', { bubbles: true })); }
  });
}
// an element that sends one of the page's objects as an event's detail (`grab`): the build sees it make the event with a
// detail it cannot follow, so `$event.detail` of `grab` stays untraceable
const GRABBER = 'x-grab';
if (!customElements.get(GRABBER)) {
  customElements.define(GRABBER, class extends HTMLElement {
    item: unknown = null;
    connectedCallback() { this.addEventListener('click', () => this.dispatchEvent(new CustomEvent('grab', { detail: this.item, bubbles: true }))); }
  });
}
/** the components' scripts: `c-sf` follows the rules (src/script-values.ts), `c-sk` breaks them */
class CSf extends Component<{ item: { n: number } | null }, {}, {}, { c: number; cp: { n: number } | null }> {
  connected() { this.root.addEventListener('click', (e) => { if (e.target === this.root) { this.state.c = this.state.c + 1; this.state.cp = structuredClone(this.props.item); } }); }
}
class CSk extends Component<{ item: { n: number } | null }, {}, {}, { held: { n: number } | null }> {
  connected() { this.root.addEventListener('click', (e) => { if (e.target === this.root) this.state.held = this.props.item; }); }
}
const SCRIPTS = { 'c-sf': CSf, 'c-sk': CSk };
/** what this file's code sends (the page's events), read as a build reads the page's modules: `ping` with no detail, `grab` with one it cannot follow */
const SENDERS = eventSenders([fileURLToPath(import.meta.url)], dirname(fileURLToPath(import.meta.url)));

function page(r: () => number) {
  const lets = LETS.map(([n, e]) => `${n}: ${e}`).join(', ');
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  let reads = 0;
  // the same lets read before and after the outer handler's own writes, with the nested one returned in between
  const op = (o: string) => (o === 'NEST' ? `$el.parentElement.querySelector('#y').click(); r${reads++} = T + Q; xs.push(5); q.w = q.w + 1; r${reads++} = T + Q` : o);
  const handlers = Array.from({ length: 3 }, () => {
    const ops: string[] = [];
    for (let i = 0, n = 2 + Math.floor(r() * (3 * DEPTH + 2)); i < n; i++) ops.push(r() < 0.4 ? `r${reads++} = ${pick(READS)}` : op(pick(OPS)));
    if (r() < 0.35) ops.push(pick(ALIAS));
    return ops.join('; ');
  });
  // a handler of aliases only: made, written through either name, read
  const aliasOps: string[] = [];
  for (let i = 0, n = 3 + Math.floor(r() * (2 * DEPTH + 2)); i < n; i++) aliasOps.push(r() < 0.3 ? `r${reads++} = ${pick(READS.slice(-4))}` : pick(ALIAS));
  handlers.push(aliasOps.join('; '));
  const rowOps: string[] = [];
  for (let i = 0, n = 2 + Math.floor(r() * (2 * DEPTH + 1)); i < n; i++) rowOps.push(r() < 0.45 ? `r${reads++} = ${pick(ROW_READS)}` : pick(ROW_OPS));
  const rowHandler = rowOps.join('; ');
  // the computed lists' handler (drawn last: the handlers above are what they were before it existed)
  const listOps: string[] = [];
  for (let i = 0, n = 1 + Math.floor(r() * (2 * DEPTH + 2)); i < n; i++) listOps.push(pick(LIST_OPS));
  const listHandler = listOps.join('; ');
  const state = `{ a: 1, xs: [1, 2], o: { items: [1] }, ks: [{ id: 1, n: 1 }, { id: 2, n: 2 }, { id: 3, n: 3 }], go: 0, pk: null, th: null, ct: null, q: { w: 2, h: 3 }, ys: [{ n: 1 }, { n: 2 }, { n: 3 }], gs: ['a', 'b', 'a'], sel: null, box: null, arr: [], h: null, u: null, k2: 0, cw: null, cp: null, lo: 0, picked: ['a'], other: ['x'], ${Array.from({ length: reads }, (_, i) => `r${i}: null`).join(', ')} }`;
  const html = `<sn-resource name="todos" src="/api/todos" key="id"></sn-resource>
<sn-resource name="pg" src="/api/pg" select="items" total="total" key="id" paginate="{ numbered: true, size: 2 }"></sn-resource>
<sn-resource name="ev" for="t in todos" src="/api/ev?id={t.id}" key="id"></sn-resource>
<sn-sync src="/s"><sn-event name="upd" resource="todos" op="upsert"></sn-event><sn-event name="re" resource="todos" op="refresh"></sn-event></sn-sync>
<main data-sn-state="${state}" data-sn-let="{ ${lets} }" data-sn-on-bump="a = a + 10" data-sn-on-peek="pk = T + P.v" data-sn-on-ping="xs.length && (xs[0] = xs[0] + 5)">
  <${ISLAND} data-sn-with="{ n: go }"></${ISLAND}>
  <${GRABBER} data-sn-with="{ item: ys.length ? ys[0] : null }" data-sn-on-grab="h = $event.detail"></${GRABBER}>
  <p class="v" data-sn-text="[T, P.v, N, TT, TS].join(' ')"></p>
  <p class="f" data-sn-text="W.q.w + ' ' + W.a + ' ' + YS + ' ' + L + ' ' + BG + ' ' + (cw ? cw.a + cw.q.w : '-') + ' ' + (cp ? cp.v : '-')"></p>
  <p class="al"><i data-sn-text="SL"></i> <i data-sn-text="BL"></i> <i data-sn-text="AL"></i> <i data-sn-text="HL"></i> <i data-sn-text="UL"></i> <i data-sn-text="YS"></i></p>
  <ul><template data-sn-for="x in xs"><li data-sn-let="{ R: inc(x) }" data-sn-text="R + T"></li></template></ul>
  <c-v data-sn-with="{ v: sum(xs) }"></c-v>
  <c-l data-sn-with="{ xs }"></c-l>
  <ol><template data-sn-for="k in ks" data-sn-key="k.id"><li class="k" data-sn-let="{ KR: inc(k.n) }" data-sn-text="k.id + ':' + KR + ':' + KS"></li></template></ol>
  <section data-sn-state="{ ps: 1, pr: null }" data-sn-persist="fz" data-sn-let="{ PS: twice(ps) }"><b class="ps" data-sn-text="PS + T"></b><button id="pp" data-sn-on-click="pr = PS; ps = ps + 1; pr = pr + PS"></button></section>
  <button id="ok" data-sn-post="/api/ok" data-sn-body="{}" data-sn-then="th = T + KS + TS"></button>
  <button id="bad" data-sn-post="/api/bad" data-sn-body="{}" data-sn-catch="ct = T + P.v + EV"></button>
  <button id="x" data-sn-on-click="a = a + 100"></button>
  <button id="y" data-sn-on-click="k2 = k2 + 1"></button>
  <button id="unalias" data-sn-on-click="sel = null; box = null; arr = []; h = null; u = null"></button>
  <ol class="ys"><template data-sn-for="(y, i) in ys" data-sn-key="i"><li class="y" data-sn-let="{ YR: pair(y.n, i) }"><span data-sn-text="YR.v + ':' + Q + ':' + L"></span><button class="yb" data-sn-on-click="${rowHandler}"></button></li></template></ol>
  <ol class="gs"><template data-sn-for="(g, i) in gs"><li class="g" data-sn-state="{ c: 0 }" data-sn-let="{ GR: inc(i) }"><span data-sn-text="g + i + ':' + GR + ':' + c + ':' + T"></span><button class="gb" data-sn-on-click="c = c + GR"></button></li></template></ol>
  <template data-sn-for="z in ys.filter((y) => y.n > 0)"><button class="zb" data-sn-on-click="u = z; u.n = u.n + 2"></button></template>
  <c-e data-sn-with="{ ys }" data-sn-on-pick="sel = $event.detail"></c-e>
  <c-sf data-sn-with="{ item: ys.length ? ys[0] : null }"></c-sf><c-sk data-sn-with="{ item: ys.length ? ys[0] : null }"></c-sk>
  <template data-sn-for="t in todos" data-sn-key="t.id"><button class="opt" data-sn-patch="/api/t" data-sn-body="{ id: t.id }" data-sn-optimistic="merge(t, { n: 50 })"></button></template>
  <ol><template data-sn-for="z in ys.filter((y) => y.n > lo)"><li class="cf" data-sn-text="z.n + ':' + lo"></li></template></ol>
  <ol><template data-sn-for="(z, i) in over(ys, lo)"><li class="co" data-sn-text="i + ':' + z.n"></li></template></ol>
  <template data-sn-for="g in groups(ys, lo)" data-sn-key="g.k"><div class="grp"><b class="gh" data-sn-text="g.k + '/' + g.label + '/' + g.items.length"></b><template data-sn-for="z in g.items"><i class="gi" data-sn-text="g.label + ':' + z.n"></i><button class="gzb" data-sn-on-click="u = z; u.n = u.n + 1"></button></template></div></template>
  <ol><template data-sn-for="col in [picked, other]"><li class="col" data-sn-text="col.join(',')"></li></template></ol>
  <input type="checkbox" class="cb" value="b" data-sn-model="picked"><input type="checkbox" class="cb" value="c" data-sn-model="picked">
  ${handlers.map((h, i) => `<button id="h${i}" data-sn-on-click="${h}"></button>`).join('\n  ')}
  <button id="h4" data-sn-on-click="${listHandler}"></button>
  <button id="lo" data-sn-on-click="lo = (lo + 1) % 4"></button>
</main>`;
  return { html, handlers: [...handlers, rowHandler, listHandler] };
}
/** the components; `c-l` has a let of its own over a helper */
const COMPONENTS = {
  'c-v': '<template data-sn-props="{ v: number }"><b class="cv" data-sn-text="v"></b></template>',
  // components with a script: one that gives its state only a number and a copy of its prop (followed), one that keeps the
  // prop's object (untraceable); each with a button that writes through its state
  'c-sf': '<template data-sn-props="{ item: { n: number } | null }"><span class="sf" data-sn-state="{ c: 0, cp: null }"><i class="sfc" data-sn-text="c + \':\' + (cp ? cp.n : \'-\')"></i><button class="sfw" data-sn-on-click="cp && (cp.n = cp.n + 1)"></button></span></template>',
  'c-sk': '<template data-sn-props="{ item: { n: number } | null }"><span class="sk" data-sn-state="{ held: null }"><i class="skc" data-sn-text="held ? held.n : \'-\'"></i><button class="skw" data-sn-on-click="held && (held.n = held.n + 4)"></button></span></template>',
  // an event whose detail is one of its props' objects
  'c-e': '<template data-sn-props="{ ys: Array<{ n: number }> }" data-sn-emits="{ pick: { n: number } }"><button class="ce" data-sn-on-click="ys.length && emit(\'pick\', ys[ys.length - 1])"></button></template>',
  'c-l': '<template data-sn-props="{ xs: number[] }"><div data-sn-let="{ C: sum(xs) }"><b class="cl" data-sn-text="C + \':\' + xs.length"></b></div></template>',
};
const PAGES = [{ id: 11, n: 1 }, { id: 12, n: 2 }, { id: 13, n: 3 }, { id: 14, n: 4 }, { id: 15, n: 5 }];
/** the mocked API */
const requests = () => {
  const routes: Record<string, unknown> = {
    'GET /api/todos': [{ id: 1, n: 1 }, { id: 2, n: 2 }], 'PATCH /api/t': null, 'POST /api/ok': {}, 'POST /api/bad': { status: 500 },
    'GET /api/pg': (c: { url: string }) => { const q = new URL(c.url, 'http://x').searchParams, p = Number(q.get('page') ?? 1), n = Number(q.get('limit') ?? 2); return { items: PAGES.slice((p - 1) * n, p * n), total: PAGES.length }; },
    'GET /api/ev': (c: { url: string }) => { const id = Number(new URL(c.url, 'http://x').searchParams.get('id')); return [{ id: id * 100, n: id * 7 }]; },
  };
  return mockRequests(routes as Parameters<typeof mockRequests>[0]);
};
/** a fresh storage per render: `data-sn-persist` writes into it */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, String(v)); } };
}

/** what the computed lists' rows show */
function listsShown(main: Element) {
  const text = (sel: string, by = ',') => [...main.querySelectorAll(sel)].map((x) => x.textContent).join(by);
  return [text('li.cf'), text('li.co'), text('b.gh'), text('i.gi'), text('li.col', '|')].join(' | ');
}
/** what they must show: the same expressions over the state, computed here */
function listsWant(s: { ys: Array<{ n: number }>; lo: number; picked: string[]; other: string[] }) {
  const gs = HELPERS.groups(s.ys, s.lo);
  return [
    s.ys.filter((y) => y.n > s.lo).map((z) => z.n + ':' + s.lo).join(','),
    HELPERS.over(s.ys, s.lo).map((z, i) => i + ':' + z.n).join(','),
    gs.map((g) => g.k + '/' + g.label + '/' + g.items.length).join(','),
    gs.flatMap((g) => g.items.map((z) => g.label + ':' + z.n)).join(','),
    [s.picked, s.other].map((col) => col.join(',')).join('|'),
  ].join(' | ');
}

/** what the user sees, the state the handlers stored, and what was persisted */
function seen(v: Awaited<ReturnType<typeof render>>, storage: Storage) {
  const main = v.root.querySelector('main')!, sec = main.querySelector('section')!;
  const text = (sel: string) => [...main.querySelectorAll(sel)].map((x) => x.textContent).join(',');
  return `${listsShown(main)} || ${text('i.sfc')} ${text('i.skc')} | ${text('p.v')} | ${text('p.f')} | ${text('p.al')} | ${text('ul li')} | ${text('li.y span')} | ${text('li.g span')} | ${text('li.k')} | ${text('b.cv')} | ${text('b.cl')} | ${text('b.ps')} | ${JSON.stringify(v.state(main).get())} | ${JSON.stringify(v.state(sec).get())} | ${storage.getItem('sn:fz')}`;
}

const SEEDS = Number(process.env.SN_FUZZ_SEEDS ?? 150);
/** the first seed (`SN_FUZZ_FIRST`, default 1): a long sweep runs in chunks, side by side */
const FIRST = Number(process.env.SN_FUZZ_FIRST ?? 1);

/**
 * The seeds of the sweep: every third one (`takeover`) with the memoized page the early script's first paint taken over,
 * the others without (a test each: a back end without main's early script runs the others)
 */
async function sweep(takeover: boolean) {
  const failures: string[] = [];
  configure({ locale: { get: () => loc, set: (l) => { loc = l; } } });
  try {
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      if ((seed % 3 === 0) !== takeover) continue;
      // each seed on the smallest core for its page (test/core-flags.ts)
      resetCore();
      // one script of steps for both pages: which button, whether to flush, whether a server message arrives
      const sr = rng(seed * 7919);
      // b: a handler (0-2), the optimistic action (3), the action that succeeds (4) or fails (5), the persisted scope's (6),
      // a row's own handler (7, the row `row`), a row of strings' own (9, the row `row`); msg: an upsert (0-2), a refetch (3), the stream dropped and reconnected (4)
      const steps = Array.from({ length: 3 + Math.floor(sr() * (3 * DEPTH + 1)) }, () => ({ b: Math.floor(sr() * 10), row: Math.floor(sr() * 3), flush: sr() < 0.6, msg: sr() < 0.3 ? Math.floor(sr() * 5) : -1 }));
      // the computed lists' part of the script, from a generator of its own (the steps above are what they were before it
      // existed): with a step, before or after its click, the lists' handler (0-2), the scalar alone (3, 4: nothing of the
      // step is inside a value the lists read, unless the step's own handler writes there), an inner row's own handler
      // (5, the row `row`) or a checkbox of the group (6, 7)
      const cr = rng(seed * 104729 + 13);
      const extra = steps.map(() => ({ x: cr() < 0.6 ? Math.floor(cr() * 8) : -1, row: Math.floor(cr() * 3), first: cr() < 0.5 }));
      const early = seed % 3 === 0;
      const stale: string[] = [];
      const run = async (memoized: boolean) => {
        loc = 'en';
        for (const f of Object.values(MEMOIZED)) (f as { clear?: () => void }).clear?.();
        MEMOIZED.tr.word.clear();
        const { html } = page(rng(seed));
        const stream = mockStream();
        const storage = memoryStorage();
        const v = await render(html, { helpers: memoized ? MEMOIZED : HELPERS, components: COMPONENTS, requests: requests(), streams: { '/s': stream }, storage, strict: false, events: SENDERS, scripts: SCRIPTS, ...(early && memoized ? { firstPaint: true } : {}) });
        await v.settle();
        const main = v.root.querySelector('main')!;
        const out: string[] = [seen(v, storage)];
        // the truth, whatever both pages share: every scope marked whole changes nothing on the page
        // (what the page shows: marking the persisted scope saves it, which is no binding)
        const blank = memoryStorage();
        let checked = 0;
        const fresh = async () => {
          // the second truth: the dev module found no change that no mark reached (warning 36)
          // the computed lists' rows against the state itself
          const shown = listsShown(main), want = listsWant(v.state(main).get() as Parameters<typeof listsWant>[0]);
          if (shown !== want) stale.push(`${memoized ? 'memoized' : 'plain'} page, after step ${out.length - 1}: a computed list's rows are not what the state gives\n    shown ${shown}\n    state ${want}`);
          const missed = v.warnings().filter((w) => w.code == 36);
          if (missed.length > checked) { stale.push(`${memoized ? 'memoized' : 'plain'} page, after step ${out.length - 1}: ${missed[checked]!.message}`); checked = missed.length; }
          const was = seen(v, blank);
          for (const el of [main, main.querySelector('section')!]) v.state(el).update(() => {});
          await v.settle();
          const now = seen(v, blank);
          if (now !== was) stale.push(`${memoized ? 'memoized' : 'plain'} page, after step ${out.length - 1}: a binding missed a change\n    shown ${was}\n    fresh ${now}`);
        };
        const more = (e: { x: number; row: number }) => {
          if (e.x === 3 || e.x === 4) main.querySelector<HTMLElement>('#lo')?.click();
          else if (e.x === 5) main.querySelectorAll<HTMLElement>('.gzb')[e.row]?.click();
          else if (e.x === 6 || e.x === 7) main.querySelectorAll<HTMLElement>('.cb')[e.x - 6]?.click();
          else if (e.x >= 0) main.querySelector<HTMLElement>('#h4')?.click();
        };
        for (const [k, s] of steps.entries()) {
          const e = extra[k]!;
          if (e.first) more(e);
          if (s.msg === 4) { stream.drop(); await v.settle(); }
          else if (s.msg >= 0 && stream.connected) s.msg === 3 ? stream.emit('re', null) : stream.emit('upd', { id: 1 + s.msg, n: 10 * (s.msg + 1) });
          if (s.b === 7) main.querySelectorAll<HTMLElement>('.yb')[s.row]?.click();
          else if (s.b === 9) main.querySelectorAll<HTMLElement>('.gb')[s.row]?.click();
          else main.querySelector<HTMLElement>(['#h0', '#h1', '#h2', '.opt', '#ok', '#bad', '#pp', '', '#h3', '#h3'][s.b]!)?.click();
          if (!e.first) more(e);
          if (s.flush) { await v.settle(); out.push(seen(v, storage)); await fresh(); }
        }
        await v.settle();
        out.push(seen(v, storage));
        await fresh();
        return { out, handlers: page(rng(seed)).handlers };
      };
      try {
        const got = await run(true), want = await run(false);
        const at = got.out.findIndex((x, i) => x !== want.out[i]);
        if (at >= 0) failures.push(`seed ${seed} depth ${DEPTH}${early ? ' (early takeover)' : ''}: step ${at} of ${JSON.stringify(steps)} with ${JSON.stringify(extra)}\n  handlers ${JSON.stringify(got.handlers)}\n  memoized ${got.out[at]}\n  plain    ${want.out[at]}`);
        if (stale.length) failures.push(`seed ${seed} depth ${DEPTH}${early ? ' (early takeover)' : ''} of ${JSON.stringify(steps)} with ${JSON.stringify(extra)}\n  handlers ${JSON.stringify(got.handlers)}\n  ${stale[0]}`);
      } catch (e) {
        failures.push(`seed ${seed}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`);
      }
    }
  } finally { configure({ locale: null }); loc = 'en'; }
  if (process.env.SN_FUZZ_OUT) (await import('node:fs')).writeFileSync(process.env.SN_FUZZ_OUT.replace(/(\.\w+)?$/, (x) => (takeover ? '.takeover' : '') + x), failures.join('\n\n'));
  expect(failures).toEqual([]);
}

test('random handlers: the page with memoized helpers agrees with the plain one, and every scope marked whole changes nothing', () => sweep(false), Math.max(600_000, SEEDS * DEPTH * 400));
test('random handlers, the memoized page the first paint taken over (every third seed): it agrees with the plain one, and every scope marked whole changes nothing', () => sweep(true), Math.max(600_000, SEEDS * DEPTH * 200));
