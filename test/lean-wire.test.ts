// The lean generator's wired path table (src/lean/generate.ts `wire`): for a page whose reach leaves no check to the
// run time, each write's row is everything a mark of it runs, dependencies the same writes reach are one number, and
// the page's lists are numbered for it. Checked here against the compiler's table, as the runtime's general `spread`
// reads it: every write list must run the same dependency lists, from inside a value or not, as before.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { compileParts } from '../src/compiler/passes.js';
import { compactIR } from '../src/ir.js';
import { eachList, wire } from '../src/lean/generate.js';

type Lists = { deps: number[][]; writes: number[][] };
const lists = (ir: any): Lists => {
  const out: Lists = { deps: [], writes: [] };
  eachList(ir, (v: number[]) => out.deps.push(v), (v: number[]) => out.writes.push(v));
  return out;
};
const numbered = (html: string, helpers: string[] = [], actions: string[] = []) => compactIR(compileParts(html, {
  file: 'index.html', root: '/test', dev: false, helpers: { module: helpers.length ? '/test/src/sinter.helpers.js' : null, names: helpers, namespaces: {} },
  actions: { module: 'actions', names: actions, namespaces: {} }, moduleSrc: 'about:blank', componentNames: [], lazy: true,
} as any).ir) as any;

/** what a mark of each of `ws` runs of `ds`, by the compiler's table: 0 nothing, 1 it runs, 2 from inside a value */
const before = (ps: any, ws: number[], ds: number[]) => {
  const depth = (n: number) => { let d = 0; for (; n >= 0; n = ps.p[n]) d++; return d; };
  let out = 0;
  for (const w of ws) {
    const es: number[] = ps.r[w] || [];
    for (const d of ds) {
      if (es.includes(d)) out = Math.max(out, (ps.k?.[w] == '**' ? depth(w) - 1 <= depth(d) : depth(w) > depth(d)) ? 2 : 1);
      else if (d === w) out = Math.max(out, 1);
    }
  }
  return out;
};
/** the same of the wired table (`ws` and `ds` in its numbers) */
const after = (ps: any, ws: number[], ds: number[]) => {
  let out = 0;
  for (const w of ws) if (w >= 0) for (const x of ps.r ? ps.r[w] || [] : [w]) if (ds.includes(x < 0 ? ~x : x)) out = Math.max(out, x < 0 ? 2 : 1);
  return out;
};

/** every write list against every dependency list, and each fixed path the runtime marks by name */
function same(ir0: any, w: ReturnType<typeof wire>, marks: boolean) {
  const a = lists(ir0), b = lists(w.ir), ps0 = ir0.ps, ps = w.ps as any;
  expect(b.deps.length).toBe(a.deps.length);
  expect(b.writes.length).toBe(a.writes.length);
  let pairs = 0;
  a.writes.forEach((ws, i) => a.deps.forEach((ds, j) => { pairs++; expect([i, j, after(ps, b.writes[i]!, b.deps[j]!)]).toEqual([i, j, before(ps0, ws, ds)]); }));
  for (const [name, node] of Object.entries(ps0.x as Record<string, number>)) {
    const kept = name in ps.x;
    // (not marked in a built page: a state's `**` is the testing module's, its `$error` an action's)
    if (!kept && ((!marks && /^\$s\d+\.\*\*$/.test(name)) || (!ir0.actions.length && /^\$s\d+\.\$error$/.test(name)))) continue;
    a.deps.forEach((ds, j) => expect([name, j, kept ? after(ps, [ps.x[name]], b.deps[j]!) : 0]).toEqual([name, j, before(ps0, [node], ds)]));
  }
  // a persisted state: any write under it runs its saving
  const top = (n: number) => { while (ps0.p[n] >= 0) n = ps0.p[n]; return n; };
  for (const nd of [...ir0.roots, ...ir0.templates.flatMap((t: any) => t.nodes)]) if (nd.state != null && nd.persist) {
    const t = ps0.p[ps0.x[`$s${nd.sid}.**`]], y = ps.y?.['$s' + nd.sid];
    a.writes.forEach((ws, i) => expect([nd.sid, i, y != null && after(ps, b.writes[i]!, [y]) > 0]).toEqual([nd.sid, i, ws.some((x) => top(x) == t)]));
  }
  return pairs;
}

test('a page of state, handlers and resources: wired, its dependencies merged, the same reach as the compiler\'s table', () => {
  const ir0 = numbered(`<div data-sn-state="{ a: 1, b: { c: 2, d: [1, 2] }, q: '' }">
    <sn-resource name="items" src="/api/items?q={q}" type="any"></sn-resource>
    <p id="a" data-sn-text="a"></p><p id="c" data-sn-text="b.c + b.d.length"></p><p id="n" data-sn-text="items ? items.name : ''"></p>
    <p data-sn-show="$meta.items.loading">…</p><p data-sn-text="$meta.items.error ? 'failed' : ''"></p>
    <button id="x" data-sn-on-click="a = a + 1"></button><button id="y" data-sn-on-click="b.c = 3"></button>
    <button id="z" data-sn-on-click="b = { c: 0, d: [] }"></button><button id="p" data-sn-on-click="b.d.push(1)"></button>
    <input data-sn-model="q">
  </div>`);
  for (const [marks, dev] of [[false, false], [true, false], [true, true]] as const) {
    const w = wire(ir0, marks, dev);
    expect(same(ir0, w, marks)).toBeGreaterThan(20);
    // fewer numbers than the compiler's nodes: what is always marked together is one
    const most = (ir: any) => Math.max(...lists(ir).deps.flat());
    expect(most(w.ir)).toBeLessThan(most(ir0));
    // the testing module marks a state as a whole, by name; a built page has no such name
    expect('$s0.**' in w.ps.x).toBe(marks);
    expect(w.ps).not.toHaveProperty('p');
    // a dev build keeps each write's own node for its write check
    if (dev) expect(w.wm!.length).toBeGreaterThan(0);
  }
  // the compiler's IR is not changed
  expect(ir0.ps).toHaveProperty('p');
});

test('a write inside a value an effect reads is `~dependency`', () => {
  const ir0 = numbered(`<div data-sn-state="{ user: { name: 'a', tags: [] } }">
    <p data-sn-text="JSON.stringify(user)"></p><p data-sn-text="user.name"></p>
    <button data-sn-on-click="user.name = 'b'"></button>
  </div>`);
  const w = wire(ir0, false, false);
  same(ir0, w, false);
  expect((w.ps as any).r.flat().some((x: number) => x < 0)).toBe(true);
});

test('a persisted state: every write under it reaches its top, which the runtime follows by name', () => {
  const ir0 = numbered(`<div data-sn-state="{ saved: '', n: 0 }" data-sn-persist="k">
    <p data-sn-text="saved"></p><button data-sn-on-click="saved = 'x'"></button><button data-sn-on-click="n++"></button>
  </div>`);
  const w = wire(ir0, false, false);
  same(ir0, w, false);
  expect((w.ps as any).y).toHaveProperty('$s0');
  // (`n` is read by nothing: its write still saves)
  const y = (w.ps as any).y.$s0;
  for (const ws of lists(w.ir).writes) expect(after(w.ps, ws, [y])).toBe(1);
});

test('a persisted model keeps the compiler\'s numbers: its saving follows its own write list', () => {
  const ir0 = numbered(`<div data-sn-state="{ q: '', n: 0 }"><input data-sn-model="q" data-sn-persist="q"><p data-sn-text="q + n"></p><button data-sn-on-click="n++"></button></div>`);
  const model = [...ir0.roots, ...ir0.templates.flatMap((t: any) => t.nodes)].flatMap((nd: any) => nd.b).find((b: any) => b.k == 'model');
  expect(model.p).toBe('q');
  const w = wire(ir0, false, false);
  expect(lists(w.ir)).toEqual(lists(ir0));
  same(ir0, w, false);
  expect(w.wm).toBeNull();
  // what the model writes runs what follows its write list as a dependency
  expect(after(w.ps, model.w, model.w)).toBe(1);
});

test('where every write reaches one dependency, a write has that dependency\'s number and the table has no rows', () => {
  const ir0 = numbered(`<div data-sn-state="{ a: 1, b: 2 }"><p data-sn-text="a"></p><p data-sn-text="b"></p><button data-sn-on-click="a++"></button><button data-sn-on-click="b++; a++"></button></div>`);
  const w = wire(ir0, false, false);
  same(ir0, w, false);
  expect(w.ps).not.toHaveProperty('r');
  // (a dev build keeps the rows: each write its own number)
  expect(wire(ir0, false, true).ps).toHaveProperty('r');
  same(ir0, wire(ir0, false, true), false);
});

test('the weather example is wired, without rows', () => {
  const html = readFileSync(resolve(__dirname, '../examples/weather/index.html'), 'utf8');
  const names = (f: string) => [...readFileSync(resolve(__dirname, '../examples/weather/src', f), 'utf8').matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]!);
  const ir0 = numbered(html, names('sinter.helpers.js'), names('sinter.actions.js'));
  const w = wire(ir0, false, false);
  expect(same(ir0, w, false)).toBeGreaterThan(100);
  expect(w.ps).not.toHaveProperty('r');
  expect(Object.keys(w.ps.x).sort()).toEqual(['$meta.here', '$meta.place', '$meta.weather', '$r.here', '$r.place', '$r.weather']);
});

test('a list with simple rows and no check left is wired: its rows\' dependency lists are numbered like the others', () => {
  // (a state besides the item, the list replaced, a row's handler that writes the page's state: no reach entry with a condition)
  const ir0 = numbered(`<div data-sn-state="{ rows: [{ id: 1, t: 'a' }], sel: 0, n: 0 }">
    <ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-class="{ on: r.id == sel }"><span data-sn-text="r.t + n"></span><button data-sn-on-click="sel = r.id"></button></li></template></ul>
    <button data-sn-on-click="rows = [...rows, { id: rows.length + 1, t: 'b' }]"></button><button data-sn-on-click="n++"></button>
  </div>`);
  expect(ir0.templates.some((t: any) => t.sm)).toBe(true);
  expect((ir0.ps.r as any[]).every((es) => !es || es.every((e: unknown) => typeof e == 'number'))).toBe(true);
  for (const dev of [false, true]) expect(same(ir0, wire(ir0, false, dev), false)).toBeGreaterThan(4);
});
