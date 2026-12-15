// The next back end's reactivity (src/next/rt/core.ts, docs/proposals/next-backend.md §1.3, §2.3): marks reach the
// effects the compiler's path table says they reach, with the scope checks; one flush runs each reached effect once,
// in creation order; a throwing effect keeps its element's old value and breaks nothing; the paint pass keeps
// nothing and the wire pass makes the page live, at once when a mark comes first. Path tables are the compiler's own
// (`numberPaths`), from string paths.
import { afterEach, describe, expect, test } from 'vitest';
import type { IR, PathTable } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { decode, level, passes, type Entry } from '../../src/shared/reach.js';
import { C, bind, cleanup, destroy, drop, flush, mark, page, reaches, under, wire, type Owner, type Page } from '../../src/next/rt/core.js';
import { at, root, tpl } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';

/** A path table of `deps` (read) and `writes` (written) paths, as the compiler numbers a page with them, and their node ids. */
function table(deps: string[], writes: string[], sids = [0]): { ps: PathTable; d: (p: string) => number; w: (p: string) => number } {
  const ir: IR = {
    v: 2, resources: [], actions: [], templates: [],
    roots: [
      { id: 0, tag: 'p', sid: sids[0], state: 0, b: [{ k: 'text', f: 0, d: [...deps] }, { k: 'on', n: 'click', f: 0, w: [...writes] }] },
      ...sids.slice(1).map((sid, i) => ({ id: i + 1, tag: 'p', sid, state: 0, b: [] })),
    ],
  };
  const ps = numberPaths(ir);
  const dIds = ir.roots[0]!.b[0]!.d as number[], wIds = ir.roots[0]!.b[1]!.w as number[];
  return { ps, d: (p) => dIds[deps.indexOf(p)]!, w: (p) => wIds[writes.indexOf(p)]! };
}

/** Runs queued microtasks and timers (an env override) until none is left. */
function fakeEnv() {
  const micro: Array<() => void> = [], timers: Array<{ fn: () => void; kind?: string }> = [];
  setEnv({ queueMicrotask: (fn) => void micro.push(fn), setTimeout: (fn, _ms, kind) => (timers.push({ fn, kind }), timers.length), clearTimeout: () => {} });
  return {
    micro: () => { while (micro.length) micro.shift()!(); },
    timer: () => { const t = timers.shift(); t?.fn(); return t; },
    timers,
  };
}
afterEach(() => setEnv(null));

/** Mounts `mount` with the wire pass at once (unless `wire` says otherwise), on a fresh container. */
const mountNow = (ps: PathTable, m: (pg: Page, $: any) => void, wire: 'now' | 'late' | 'auto' = 'now') =>
  page(ps, [], m, { root: document.createElement('div'), wire: wire == 'auto' ? undefined : wire });

describe('marks reach the effects the path table says', () => {
  const t = table(['$s0.a', '$s0.b', '$s0.a.c', '$s0.list'], ['$s0.a', '$s0.b', '$s0.a.c', '$s0.**']);

  test('a write reaches the effects of the paths it changes, and no other', () => {
    const runs: string[] = [];
    const pg = mountNow(t.ps, () => {
      bind([t.d('$s0.a')], () => runs.push('a'));
      bind([t.d('$s0.b')], () => runs.push('b'));
      bind([t.d('$s0.a.c')], () => runs.push('a.c'));
      bind([t.d('$s0.list')], () => runs.push('list'));
    });
    // the paint pass, then the wire pass
    expect(runs).toEqual(['a', 'b', 'a.c', 'list', 'a', 'b', 'a.c', 'list']);
    runs.length = 0;
    mark(pg, t.w('$s0.a'));
    flush(pg);
    // writing `a` changes `a.c` too
    expect(runs).toEqual(['a', 'a.c']);
    runs.length = 0;
    mark(pg, t.w('$s0.a.c'));
    flush(pg);
    // writing `a.c` changes `a` (the object read) and `a.c`
    expect(runs).toEqual(['a', 'a.c']);
    runs.length = 0;
    mark(pg, t.w('$s0.b'));
    flush(pg);
    expect(runs).toEqual(['b']);
    runs.length = 0;
    // the whole state scope (`**`), and a node with nothing to reach
    mark(pg, t.w('$s0.**'));
    mark(pg, -1);
    flush(pg);
    expect(runs).toEqual(['a', 'b', 'a.c', 'list']);
  });

  test('a fixed path by its name in `ps.x`, and the flush is a microtask', () => {
    const env = fakeEnv(), runs: number[] = [];
    const pg = mountNow(t.ps, () => bind([t.d('$s0.b')], () => runs.push(1)));
    mark(pg, t.ps.x['$s0.**']!);
    mark(pg, t.w('$s0.b'));
    expect(runs).toEqual([1, 1]);
    env.micro();
    // two marks, one run
    expect(runs).toEqual([1, 1, 1]);
  });
});

describe('scope conditions', () => {
  test('`{name}` segments: the writer\'s value against the reader\'s scope, and against a literal', () => {
    const t = table(['$s0.rows.{i}.name', '$s0.rows.1.name'], ['$s0.rows.{j}.name']);
    const runs: string[] = [];
    const pg = mountNow(t.ps, (_pg, $) => {
      for (const i of [0, 1, 2]) under(C.p, Object.assign(Object.create($), { i }), C.o, () => bind([t.d('$s0.rows.{i}.name')], (s) => runs.push(`row ${s.i}`)));
      bind([t.d('$s0.rows.1.name')], () => runs.push('literal 1'));
    });
    runs.length = 0;
    mark(pg, t.w('$s0.rows.{j}.name'), { j: 1 });
    flush(pg);
    expect(runs).toEqual(['row 1', 'literal 1']);
    runs.length = 0;
    mark(pg, t.w('$s0.rows.{j}.name'), { j: '2' });
    flush(pg);
    // the scope's value compares loosely (an index is a number, a written segment a string)
    expect(runs).toEqual(['row 2']);
    runs.length = 0;
    // a mark without the writer's scope: no value to compare, it reaches what has no literal to check
    mark(pg, t.w('$s0.rows.{j}.name'));
    flush(pg);
    expect(runs).toEqual([]);
  });

  test('a write naming a literal segment reaches the reader whose scope value equals it', () => {
    const t = table(['$s0.rows.{i}.name'], ['$s0.rows.2.name']);
    const runs: number[] = [];
    const pg = mountNow(t.ps, (_pg, $) => {
      for (const i of [1, 2]) under(C.p, Object.assign(Object.create($), { i }), C.o, () => bind([t.d('$s0.rows.{i}.name')], (s) => runs.push(s.i)));
    });
    runs.length = 0;
    mark(pg, t.w('$s0.rows.2.name'));
    flush(pg);
    expect(runs).toEqual([2]);
  });

  test('a marked row (`~`): only the rows whose item the page says was written through a callback', () => {
    // template 0's rows: `$i0` is the row's index name; `~` a write through the row's own element
    const t = table(['$s0.rows.{$i0}.done'], ['$s0.rows.~.done']);
    const items = [{ id: 'a' }, { id: 'b' }];
    const runs: string[] = [];
    const pg = mountNow(t.ps, (_pg, $) => {
      items.forEach((it, i) => under(C.p, Object.assign(Object.create($), { $i0: i, it }), C.o, () => bind([t.d('$s0.rows.{$i0}.done')], (s) => runs.push(s.it.id))));
    });
    const marked = new Set<unknown>([items[1]]);
    pg.mk = (tid, s) => tid == 0 && marked.has(s.it);
    runs.length = 0;
    mark(pg, t.w('$s0.rows.~.done'));
    flush(pg);
    expect(runs).toEqual(['b']);
  });

  test('`reaches` answers as the shared `passes` + `level` do, on random tables and scopes', () => {
    let seed = 11;
    const rnd = (n: number) => ((seed = (seed * 16807) % 2147483647) % n);
    const pick = <T>(a: T[]) => a[rnd(a.length)]!;
    const DEP = ['a', 'b', '0', '1', '*', '#', '{i}', '{j}', '{$i0}'], W = ['a', 'b', '0', '1', '*', '#', '~', '**', '{i}', '{j}', '{k}'];
    const path = (segs: string[]) => ['$s0', ...Array.from({ length: 1 + rnd(4) }, () => pick(segs))].join('.');
    let checked = 0, reached = 0;
    for (let n = 0; n < 300; n++) {
      const deps = [...new Set(Array.from({ length: 1 + rnd(8) }, () => path(DEP)))];
      const writes = [...new Set(Array.from({ length: 1 + rnd(6) }, () => path(W)))];
      const t = table(deps, writes);
      const rows = [{}, {}], marked = new Set(rows.filter(() => rnd(2)));
      const pg = { mk: (_t: number, s: any) => marked.has(s.x) } as Page;
      for (const w of writes) for (const e of (t.ps.r[t.w(w)] || []) as Entry[]) for (let k = 0; k < 6; k++) {
        const writer = rnd(4) ? { i: rnd(3), j: pick([0, 1, 'a']), k: rnd(3) } : undefined;
        const reader = { i: rnd(3), j: rnd(3), $i0: rnd(3), x: pick(rows) };
        const v = w.split('.').filter((x) => x[0] == '{').map((x) => (writer ? '' + (writer as any)[x.slice(1, -1)] : x));
        const r = decode(e);
        const want = passes(r, v) && level(r, v, reader, (_t, s) => marked.has(s.x)) > 0;
        expect(reaches(pg, e, v, reader)).toBe(want);
        checked++;
        if (want) reached++;
      }
    }
    expect(reached).toBeGreaterThan(200);
    expect(checked - reached).toBeGreaterThan(200);
  });
});

describe('flush', () => {
  const t = table(['$s0.a', '$s0.b', '$s0.c'], ['$s0.a', '$s0.b', '$s0.c']);

  test('each reached effect once, in creation order, whatever the order of the marks', () => {
    const runs: string[] = [];
    const pg = mountNow(t.ps, () => {
      bind([t.d('$s0.c')], () => runs.push('c'));
      bind([t.d('$s0.a'), t.d('$s0.b')], () => runs.push('ab'));
      bind([t.d('$s0.b')], () => runs.push('b'));
    });
    runs.length = 0;
    mark(pg, t.w('$s0.b'));
    mark(pg, t.w('$s0.a'));
    mark(pg, t.w('$s0.c'));
    mark(pg, t.w('$s0.b'));
    flush(pg);
    expect(runs).toEqual(['c', 'ab', 'b']);
  });

  test('a mark an effect makes is the next round of the same flush', () => {
    const runs: string[] = [];
    const env = fakeEnv();
    let armed = false;
    const pg = mountNow(t.ps, (p) => {
      bind([t.d('$s0.a')], () => { runs.push('a'); if (armed) mark(p, t.w('$s0.b')); });
      bind([t.d('$s0.b')], () => runs.push('b'));
    });
    runs.length = 0;
    armed = true;
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(runs).toEqual(['a', 'b']);
    // nothing left for the microtask the first mark scheduled
    runs.length = 0;
    env.micro();
    expect(runs).toEqual([]);
  });

  test('`C.t`: true while an effect runs that only keystrokes reached', () => {
    const seen: boolean[] = [];
    const pg = mountNow(t.ps, () => bind([t.d('$s0.a'), t.d('$s0.b')], () => seen.push(C.t)));
    seen.length = 0;
    mark(pg, t.w('$s0.a'), undefined, true);
    flush(pg);
    mark(pg, t.w('$s0.a'), undefined, true);
    mark(pg, t.w('$s0.b'));
    flush(pg);
    mark(pg, t.w('$s0.b'));
    mark(pg, t.w('$s0.a'), undefined, true);
    flush(pg);
    expect(seen).toEqual([true, false, false]);
    expect(C.t).toBe(false);
  });

  test('a throwing effect keeps its element\'s old value; the others run; it runs again at the next mark', () => {
    const el = document.createElement('p'), other = document.createElement('p');
    const errors: unknown[] = [];
    const state = { a: 'one' as string | null, b: 1 };
    const pg = mountNow(t.ps, (p) => {
      p.err = (e) => errors.push(e);
      bind([t.d('$s0.a')], () => { el.textContent = state.a!.toUpperCase(); });
      bind([t.d('$s0.b')], () => { other.textContent = '' + state.b; });
    });
    expect([el.textContent, other.textContent]).toEqual(['ONE', '1']);
    state.a = null;
    state.b = 2;
    mark(pg, t.w('$s0.a'));
    mark(pg, t.w('$s0.b'));
    flush(pg);
    expect([el.textContent, other.textContent]).toEqual(['ONE', '2']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
    // the context is restored after the throw
    expect(C.p).toBeUndefined();
    state.a = 'two';
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(el.textContent).toBe('TWO');
  });

  test('a throwing binding in the paint pass, and in the mount itself, keeps what was painted', () => {
    const errors: string[] = [];
    const root = document.createElement('div');
    root.innerHTML = '<p data-sn="1">server</p><p data-sn="2">x</p>';
    page(t.ps, [], (p) => {
      bind([], () => { throw new Error('binding'); });
      bind([], () => { root.lastChild!.textContent = 'y'; });
      if (!p.w) throw new Error('mount');
    }, { root, wire: 'late', err: (e) => errors.push((e as Error).message) });
    expect(root.textContent).toBe('servery');
    expect(errors).toEqual(['binding', 'mount']);
  });

  test('dropped effects stop and are forgotten; cleanups run once; a destroyed page does nothing', () => {
    const runs: string[] = [], owner: Owner = [];
    let cleaned = 0;
    const pg = mountNow(t.ps, (p, $) => {
      bind([t.d('$s0.a')], () => runs.push('page'));
      // (the mount runs twice: what is not a binding is done once)
      under(p, $, owner, () => { bind([t.d('$s0.a')], () => runs.push('branch')); if (!p.w) cleanup(() => cleaned++); });
    });
    runs.length = 0;
    drop(owner);
    expect(cleaned).toBe(1);
    expect(owner).toEqual([]);
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(runs).toEqual(['page']);
    // forgotten from the subscriptions
    expect(pg.s[t.d('$s0.a')]).toHaveLength(1);
    drop(owner);
    expect(cleaned).toBe(1);
    destroy(pg);
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(runs).toEqual(['page']);
  });

  test('an effect\'s owner is the one it was made in: what it makes while it runs is dropped with it', () => {
    const runs: string[] = [], branch: Owner = [];
    let inner = 0;
    const pg = mountNow(t.ps, (p, $) => {
      under(p, $, branch, () => bind([t.d('$s0.a')], () => { if (inner++ == 1) bind([t.d('$s0.b')], () => runs.push('inner')); }));
    });
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(runs).toEqual(['inner']);
    expect(branch).toHaveLength(2);
    drop(branch);
    mark(pg, t.w('$s0.b'));
    flush(pg);
    expect(runs).toEqual(['inner']);
  });
});

describe('the paint pass and the wire pass (§2.3)', () => {
  const t = table(['$s0.a', '$s0.b'], ['$s0.a', '$s0.b']);

  test('the paint pass writes values and keeps nothing: no effect, no subscription', () => {
    const el = document.createElement('p'), state = { a: 1 };
    const passes: number[] = [];
    const pg = mountNow(t.ps, (p) => { passes.push(p.w); bind([t.d('$s0.a')], () => { el.textContent = '' + state.a; }); }, 'late');
    expect(el.textContent).toBe('1');
    expect(passes).toEqual([0]);
    expect(pg.o).toEqual([]);
    expect(pg.s.filter(Boolean)).toEqual([]);
    state.a = 2;
    wire(pg);
    expect(passes).toEqual([0, 1]);
    // the wire pass evaluates every binding: data that came between the passes is shown
    expect(el.textContent).toBe('2');
    expect(pg.o).toHaveLength(1);
    expect(pg.s[t.d('$s0.a')]).toHaveLength(1);
    // once
    wire(pg);
    expect(passes).toEqual([0, 1]);
  });

  test('scheduled after the first paint: a frame, then a task', () => {
    const env = fakeEnv(), passes: number[] = [];
    mountNow(t.ps, (p) => passes.push(p.w), 'auto');
    expect(passes).toEqual([0]);
    expect(env.timers.map((x) => x.kind)).toEqual(['task']);
    // the frame (a fake env has no frames: its timer stands in), then the task
    env.timer();
    expect(passes).toEqual([0]);
    expect(env.timers).toHaveLength(1);
    env.timer();
    expect(passes).toEqual([0, 1]);
  });

  test('with `env.frame`, the frame first and the task after it', () => {
    const frames: Array<() => void> = [], tasks: Array<() => void> = [];
    setEnv({ frame: (fn) => void frames.push(fn), setTimeout: (fn) => tasks.push(fn) });
    const passes: number[] = [];
    mountNow(t.ps, (p) => passes.push(p.w), 'auto');
    expect([frames.length, tasks.length]).toEqual([1, 0]);
    frames.shift()!();
    expect([frames.length, tasks.length]).toEqual([0, 1]);
    tasks.shift()!();
    expect(passes).toEqual([0, 1]);
  });

  test('a mark before the wire pass: the flush wires first, the mark made before it runs nothing twice', () => {
    const env = fakeEnv();
    const el = document.createElement('p'), state = { a: 'painted', b: 0 };
    const runs: string[] = [];
    const pg = mountNow(t.ps, () => {
      bind([t.d('$s0.a')], () => { runs.push('a'); el.textContent = state.a; });
      bind([t.d('$s0.b')], () => runs.push('b'));
    }, 'auto');
    expect(runs).toEqual(['a', 'b']);
    // data arrives between the passes
    state.a = 'data';
    mark(pg, t.w('$s0.a'));
    expect(pg.w).toBe(0);
    env.micro();
    expect(pg.w).toBe(1);
    expect(el.textContent).toBe('data');
    // the wire pass evaluated each binding once; the mark made before it ran nothing again
    expect(runs).toEqual(['a', 'b', 'a', 'b']);
    // the scheduled pass finds the page wired
    while (env.timer());
    expect(runs).toEqual(['a', 'b', 'a', 'b']);
    // and from now on, marks reach effects
    state.a = 'later';
    mark(pg, t.w('$s0.a'));
    env.micro();
    expect(el.textContent).toBe('later');
    expect(runs).toEqual(['a', 'b', 'a', 'b', 'a']);
  });

  test('a mark made while the wire pass runs is flushed after it', () => {
    const runs: string[] = [];
    let once = true;
    const pg = mountNow(t.ps, (p) => {
      if (p.w && once) { once = false; mark(p, t.w('$s0.b')); }
      bind([t.d('$s0.b')], () => runs.push('b'));
    }, 'late');
    mark(pg, t.w('$s0.a'));
    flush(pg);
    expect(runs).toEqual(['b', 'b', 'b']);
  });

  test('an event before the wire pass wires the page at once (`wire()`, as events.ts calls it)', () => {
    const env = fakeEnv(), passes: number[] = [];
    const pg = mountNow(t.ps, (p) => passes.push(p.w), 'auto');
    wire(pg);
    expect(passes).toEqual([0, 1]);
    while (env.timer());
    expect(passes).toEqual([0, 1]);
  });

  test('a destroyed page is not wired', () => {
    const env = fakeEnv(), passes: number[] = [];
    const pg = mountNow(t.ps, (p) => passes.push(p.w), 'auto');
    destroy(pg);
    while (env.timer());
    expect(passes).toEqual([0]);
  });
});

describe('dom.ts: roots, templates, child steps', () => {
  test('roots by `data-sn` and by anchor comment, found by one walk; an id found twice is none (task 1.9: main\'s rule)', () => {
    const el = document.createElement('div');
    el.innerHTML = '<p data-sn="1"><b data-sn="3">x</b></p><!--sn 2--><!--/sn--><i data-sn="1"></i><!--sn-->';
    let got: Array<Node | undefined> = [];
    const pg = page({ p: [], r: [], x: {} }, [], () => {
      got = [root(1), root(2), root(3), root(4)];
      tpl(5, () => {});
    }, { root: el, wire: 'late' });
    expect(got[0]).toBeUndefined();
    expect(got[1]).toBe(el.childNodes[1]);
    expect((got[2] as Element).localName).toBe('b');
    expect(got[3]).toBeUndefined();
    expect(typeof pg.M![5]).toBe('function');
  });

  test('`at`: siblings first, then child indexes', () => {
    const el = document.createElement('div');
    el.innerHTML = '<p>a</p><ul><li>1</li><li><b>2</b><i>3</i></li></ul>';
    const first = el.firstChild!;
    expect(at(first, [0])).toBe(first);
    expect((at(first, [1]) as Element).localName).toBe('ul');
    expect(at(first, [1, 1, 1]).textContent).toBe('3');
    expect(at(first, [1, 0, 0]).nodeType).toBe(3);
  });
});
