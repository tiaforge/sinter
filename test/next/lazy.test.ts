// Component scripts (rt/components.ts), lets that wait for a lazy helper module and lazy packages (rt/lazy.ts), and
// helpers the server runs (rt/computed.ts), on the next back end (task 1.18). The behaviour tests that need handlers
// (task 1.10) or embedded data (phase 2) are listed in test/next/skips.ts; these cover what does not.
import { afterEach, describe, expect, test } from 'vitest';
import { render } from '../../src/testing/index.js';
import { Component as MainComponent } from '../../src/components.js';
import { generatePage } from '../../src/next/gen/index.js';
import { cmp } from '../../src/next/rt/components.js';
import { computed } from '../../src/next/rt/computed.js';
import { lazy, later, lets, L } from '../../src/next/rt/lazy.js';
import { page } from '../../src/next/rt/core.js';
import { callKey } from '../../src/shared/compute-key.js';
import { fakeEnv } from './rt-page.js';
import { TODO } from '../../src/testing/next.js';

const next = { backend: 'next' } as const;
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

/** The page's handler (it keeps the state a binding) left out: task 1.10 generates handlers; no event is dispatched. */
const withoutHandlers = () => { (globalThis as { [TODO]?: 'skip' })[TODO] = 'skip'; };

afterEach(() => { delete (globalThis as { [TODO]?: 'skip' })[TODO]; document.head.querySelectorAll('script[data-sn]').forEach((s) => s.remove()); });

describe('component scripts', () => {
  const RING = `<template data-sn-props="{ done: number; open: number }">
    <figure data-sn-state="{ clicks: 0 }">
      <canvas data-sn-ref="canvas"></canvas>
      <figcaption data-sn-text="done + ' / ' + (done + open) + ' (' + clicks + ')'"></figcaption>
      <template data-sn-if="open > 2"><b data-sn-ref="many">many</b></template>
    </figure>
  </template>`;

  test('per instance: connected with refs, propsChanged once per render, state writes render, emit, disconnected', async () => {
    const log: string[] = [], made: any[] = [];
    class TaskRing extends MainComponent<{ done: number; open: number }, { pick: string }, { canvas: HTMLCanvasElement; many?: HTMLElement }, { clicks: number }> {
      connected() { made.push(this); log.push(`connected ${this.props.done}/${this.props.open} ${this.refs.canvas.tagName} ${this.refs.many ? 'many' : '-'} ${this.root.tagName} ${String(this.early)}`); }
      propsChanged() { log.push(`props ${this.props.done}/${this.props.open} ${this.refs.many ? 'many' : '-'}`); }
      disconnected() { log.push(`gone ${this.props.done}`); }
    }
    withoutHandlers();
    const r = await render(`<div data-sn-state="{ items: [{ id: 1, done: 1, open: 1 }, { id: 2, done: 5, open: 0 }] }"><button data-sn-on-click="items = []"></button>
      <template data-sn-for="t in items" data-sn-key="t.id"><task-ring data-sn-with="{ done: t.done, open: t.open }"></task-ring></template>
    </div>`, { ...next, components: { 'task-ring': RING }, scripts: { 'task-ring': { TaskRing } } });
    expect(log).toEqual(['connected 1/1 CANVAS - FIGURE false', 'connected 5/0 CANVAS - FIGURE false']);
    log.length = 0;
    r.state(r.root.querySelector('div')!).update((s) => { s.items[0].open = 3; s.items[0].done = 2; });
    await r.flush();
    expect(log).toEqual(['props 2/3 many']);
    // the script writes its state: the markup shows it; its event bubbles from the root
    const picked: unknown[] = [];
    r.root.addEventListener('pick', (e) => picked.push((e as CustomEvent).detail));
    made[0].state.clicks++;
    expect(made[0].emit('pick', 'done')).toBe(true);
    await r.flush();
    expect(r.root.querySelector('figcaption')!.textContent).toBe('2 / 5 (1)');
    expect(picked).toEqual(['done']);
    log.length = 0;
    r.state(r.root.querySelector('div')!).update((s) => { s.items.splice(1, 1); });
    await r.flush();
    expect(log).toEqual(['gone 5']);
    log.length = 0;
    r.app.destroy();
    expect(log).toEqual(['gone 2']);
  });

  test('a script that loads lazily: started once it has loaded, with the props of then; a failed load is an `sn-error`', async () => {
    fakeEnv();
    const box = document.createElement('div');
    box.innerHTML = '<p></p><i></i>';
    document.body.append(box);
    const log: string[] = [], errors: string[] = [];
    box.addEventListener('sn-error', (e) => errors.push((e as CustomEvent).detail.error.message));
    class X { declare props: any; connected() { log.push(`connected ${this.props.n}`); } }
    let open!: (c: unknown) => void;
    const ok = later(() => new Promise((r) => { open = r; }), []), bad = later(() => Promise.reject(new Error('offline')), []);
    const pg = page({ p: [], r: [], x: {} }, [], () => {
      cmp(box.firstChild as Element, () => [ok, { n: 1 }, []], []);
      cmp(box.lastChild as Element, () => [bad, {}, []], []);
    }, { root: box, wire: 'now' });
    expect(pg.w).toBe(1);
    await tick();
    expect(log).toEqual([]);
    open(X);
    await tick();
    expect(log).toEqual(['connected 1']);
    expect(errors).toEqual(['offline']);
    box.remove();
  });
});

describe('lets that wait for a lazy helper module', () => {
  const lazyMod = (load?: () => Promise<Record<string, unknown>>) => {
    let open!: (m: Record<string, unknown>) => void;
    const calls: string[] = [];
    const mod = { parse: (s: string) => { calls.push(s); return { words: s.split(' ') }; } };
    const arrived = new Promise<Record<string, unknown>>((ok) => { open = ok; });
    return { calls, open: () => open(mod), helpers: { crunch: { members: ['parse'], load: load ?? (() => arrived) } } };
  };

  test('undefined until the module arrives, then what reads the let renders; a prop waits as a let', async () => {
    const m = lazyMod();
    withoutHandlers();
    const r = await render(`<main data-sn-state="{ src: 'a b' }" data-sn-let="{ doc: crunch.parse(src) }"><button data-sn-on-click="src = ''"></button>
      <p data-sn-text="doc ? doc.words.length : 'later'"></p><x-n data-sn-with="{ doc: crunch.parse(src + ' c') }"></x-n></main>`,
    { ...next, lazyHelpers: m.helpers, components: { 'x-n': '<template data-sn-props="{ doc?: any }"><b data-sn-text="doc ? doc.words.length : \'…\'"></b></template>' } });
    expect(r.root.querySelector('p')!.textContent).toBe('later');
    expect(r.root.querySelector('b')!.textContent).toBe('…');
    m.open();
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('2');
    expect(r.root.querySelector('b')!.textContent).toBe('3');
    r.state(r.root.querySelector('main')!).update((s) => { s.src = 'x y z w'; });
    await r.flush();
    expect(r.root.querySelector('p')!.textContent).toBe('4');
  });

  test('a failed load takes the unhandled-error path, once; the let stays undefined', async () => {
    const m = lazyMod(() => Promise.reject(new Error('offline')));
    const errors: string[] = [];
    const on = (e: Event) => { errors.push((e as CustomEvent).detail.error.message); e.preventDefault(); };
    document.addEventListener('sn-error', on);
    try {
      withoutHandlers();
      const r = await render(`<main data-sn-state="{ src: 'a b' }" data-sn-let="{ doc: crunch.parse(src) }"><button data-sn-on-click="src = ''"></button><p data-sn-text="doc ? 'doc' : 'later'"></p><i data-sn-text="doc ? 'doc' : 'later'"></i></main>`, { ...next, lazyHelpers: m.helpers });
      await r.settle();
      r.state(r.root.querySelector('main')!).update((s) => { s.src = 'c'; });
      await r.settle();
      expect(errors).toEqual(['offline']);
      expect(r.root.querySelector('p')!.textContent).toBe('later');
      expect(L.b).toBe(0);
    } finally { document.removeEventListener('sn-error', on); }
  });

  test('lazy(): one import while it lasts; a failed one is tried again', async () => {
    let n = 0, fail = true;
    const load = lazy(async () => { n++; if (fail) throw new Error('down'); return { ok: 1 }; });
    await expect(load()).rejects.toMatchObject({ name: 'SinterError', status: null, message: 'down' });
    fail = false;
    expect(await load()).toEqual({ ok: 1 });
    expect(await load()).toEqual({ ok: 1 });
    expect(n).toBe(2);
  });
});

describe('helpers the server runs (computed.ts)', () => {
  test('a result in the page for the arguments of now: that value, frozen, the same object, and nothing loads; else `$z`', async () => {
    fakeEnv();
    const slot = document.createElement('script');
    slot.type = 'application/json';
    slot.setAttribute('data-sn', '9');
    slot.textContent = JSON.stringify({ k: callKey(['a b']), v: { words: ['a', 'b'] } });
    document.head.append(slot);
    let loads = 0;
    const pg = page({ p: [], r: [], x: { '$lz.0': 0 } }, [], (p) => {
      lets(p, [() => { loads++; return new Promise(() => {}); }]);
      computed(p, [[9, 0, 'parse']]);
    }, { wire: 'now' });
    const $ = pg.$;
    const a = $.$w(() => $.$q(0, 'parse', () => ['a b'])), b = $.$w(() => $.$q(0, 'parse', () => ['a b']));
    expect(a).toEqual({ words: ['a', 'b'] });
    expect(a).toBe(b);
    expect(Object.isFrozen(a.words)).toBe(true);
    expect(loads).toBe(0);
    // other arguments: the module's, which is on its way: the let waits
    expect($.$w(() => $.$q(0, 'parse', () => ['other']))).toBeUndefined();
    await tick();
    expect(loads).toBe(1);
  });
});

describe('the generated code', () => {
  test('a lazy helper module and a lazy script: loaders in a build (`import()`), imported from the test\'s modules in render()', () => {
    const parts: any = {
      html: '<p data-sn="0"></p>', fns: ['($) => $.$w(() => $.$z(0, "parse")($.s))', '() => $lh$0()'], helpers: { user: [], builtin: [] }, namespaces: {},
      lazyHelpers: [{ module: '/src/lib/crunch.ts', local: '$lh$0', lazy: ['fakelib'] }], scripts: [], lazy: [],
      ir: { roots: [{ id: 0, tag: 'p', b: [{ k: 'text', f: 0, d: [] }] }], templates: [], resources: [], actions: [], lm: [1] },
    };
    const mod = generatePage(parts, { helpers: { module: null, names: [], namespaces: {} } }).code!;
    expect(mod).toMatch(/import \{ lets, later \} from "@tiaforge-ui\/sinter\/next\/lazy";/);
    expect(mod).toMatch(/import \{ load as \$lp\w* \} from "\/@sinter\/lazy\/fakelib\.js";/);
    expect(mod).toMatch(/const \$lh\$0 = later\(\(\) => import\("\/src\/lib\/crunch\.ts"\), \[\$lp\w*\]\);/);
    expect(mod).toMatch(/lets\(pg, \[\(\) => \$lh\$0\(\)\]\);/);
    const fn = generatePage(parts, { format: 'function', helpers: { module: null, names: [], namespaces: {} } }).code!;
    expect(fn).not.toContain('import(');
    expect(fn).toContain('const { sn$load: $lh$0 } = sn$im("/src/lib/crunch.ts");');
  });
});
