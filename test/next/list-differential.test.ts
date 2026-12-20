// The next back end's keyed lists against main's (task 1.3, docs/proposals/next-backend.md §6): the same list of
// items, step by step, rendered by main's interpreter (render() from @tiaforge-ui/sinter/testing, the real compiler)
// and by next/rt/list.ts (a hand-written make function standing for the generator's), must show the same rows in the
// same order, and keep the same elements: each row element after a step is the same one, or as new, on both sides.
// The steps are random (a fixed seed per case: inserts, removals, moves, reversals, clears, items replaced by new
// objects with the same key, items changed in place), the idea of PR #185's rowgen-differential corpus.
import { afterEach, describe, expect, test } from 'vitest';
import { render } from '@tiaforge-ui/sinter/testing';
import { root, setText, tpl, txt } from '../../src/next/rt/dom.js';
import { setEnv } from '../../src/next/rt/env.js';
import { list, type ListDef } from '../../src/next/rt/list.js';
import { change, mountOn } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; });

/** A seeded generator (mulberry32). */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Item { id: number; t: string }
type Kind = 'key' | 'fields' | 'identity' | 'primitive';

/** Random steps: arrays of items. `unique`: no key twice in a step. */
function steps(seed: number, kind: Kind, n = 40): unknown[][] {
  const r = rng(seed), pick = (k: number) => Math.floor(r() * k);
  const pool = new Map<number, Item>(), get = (id: number) => pool.get(id) ?? pool.set(id, { id, t: 't' + id }).get(id)!;
  let cur: unknown[] = [];
  const out: unknown[][] = [];
  for (let s = 0; s < n; s++) {
    const op = pick(10);
    let next: unknown[];
    if (kind == 'primitive') {
      const letters = 'abcab';
      next = op == 0 ? [] : Array.from({ length: pick(7) }, () => (pick(4) ? letters[pick(letters.length)] : pick(3)));
      if (op == 1) next = [...cur].reverse();
    } else {
      const ids = (cur as Item[]).map((x) => x.id);
      if (op == 0) next = [];
      else if (op == 1) next = [...cur].reverse();
      else if (op == 2) { next = [...cur]; const i = pick(next.length + 1), j = pick(next.length + 1); if (next.length > 1) [next[i % next.length], next[j % next.length]] = [next[j % next.length], next[i % next.length]]; }
      else if (op == 3) { next = [...cur]; if (next.length) next.splice(pick(next.length), 1); }
      else if (op == 4) { const fresh = Array.from({ length: 1 + pick(3) }, () => get(10 + pick(30))).filter((x) => !ids.includes(x.id)); next = [...cur]; next.splice(pick(next.length + 1), 0, ...new Set(fresh)); }
      else if (op == 5) next = (cur as Item[]).map((x) => (pick(3) ? x : pool.set(x.id, { id: x.id, t: x.t + '*' }).get(x.id)!));
      else if (op == 6) { (cur as Item[]).forEach((x) => { if (!pick(3)) x.t += '~'; }); next = [...cur]; }
      else { const k = pick(9); next = [...new Set(Array.from({ length: k }, () => get(pick(12))))]; }
      // identity lists may hold the same object twice
      if (kind == 'identity' && next.length && !pick(5)) next.splice(pick(next.length), 0, next[pick(next.length)]);
    }
    out.push((cur = next));
  }
  return out;
}

/** The rows of `ul` now: their text, and each element's index in `before` (-1: new). */
const shot = (ul: Element, before: Element[]) => [...ul.children].map((e) => [e.textContent, before.indexOf(e)] as const);
const dup = (xs: unknown[], kind: Kind) => kind != 'primitive' && new Set(xs).size != xs.length;

async function main(kind: Kind, seq: unknown[][]) {
  const key = kind == 'key' || kind == 'fields' ? ' data-sn-key="r.id"' : '';
  const text = kind == 'primitive' ? 'r' : 'r.t';
  const r = await render(`<div data-sn-state="{ rows: [] }"><button data-sn-on-click="rows = []">x</button><ul><template data-sn-for="r in rows"${key}><li data-sn-text="${text}"></li></template></ul></div>`, { strict: false, backend: 'main' });
  const ul = r.root.querySelector('ul')!, out: Array<ReturnType<typeof shot>> = [];
  for (const items of seq) {
    const before = [...ul.children];
    r.state(r.root.querySelector('div')!).update((s) => { s.rows = items; });
    await r.flush();
    out.push(shot(ul, before));
  }
  return out;
}

/**
 * `rc`: the template as row code (task 1.21), else the generic path (its rows' dependency node in `d`); `q`: with the
 * quick reconcile (`ListDef.q`, identity lists)
 */
function next(kind: Kind, seq: unknown[][], rc = false, q = false) {
  const s = { items: [] as unknown[] };
  const text = ($: any) => (kind == 'primitive' ? $.r : $.r.t);
  const def: ListDef = { i: 'r', ii: '$i0', k: kind == 'key' ? ($) => $.r.id : kind == 'fields' ? ['id'] : undefined, ...(rc ? { r: [(n) => [n], [[setText, text]], { 1: 1 }] } : { d: [1] }), ...(q ? { q: 1 } : {}) };
  const { pg, box } = mountOn('<ul><!--sn 1--><!--/sn--></ul>', ['<li></li>'], () => {
    tpl(0, (n) => txt(n, text, [1]));
    list(root(1)!, 0, () => s.items, [0], def);
  });
  const ul = box.querySelector('ul')!, out: Array<ReturnType<typeof shot>> = [];
  for (const items of seq) {
    const before = [...ul.children];
    s.items = items;
    change(pg, 0, 1);
    out.push(shot(ul, before));
  }
  return out;
}

describe('next/rt list.ts against main, random steps', () => {
  for (const kind of ['key', 'fields', 'identity', 'primitive'] as Kind[]) for (const rc of [false, true, 'q' as const]) {
    if (rc == 'q' && kind != 'identity') continue;
    for (const seed of [1, 2, 3, 4, 5, 6]) test(`${kind}${rc ? ', row code' : ''}${rc == 'q' ? ', quick reconcile' : ''}, seed ${seed}`, async () => {
      // the two sides change the same items in place: each gets its own copy of the steps
      const a = await main(kind, steps(seed, kind)), b = next(kind, steps(seed, kind), !!rc, rc == 'q'), seq = steps(seed, kind);
      expect(b.length).toBe(a.length);
      a.forEach((rows, i) => {
        // the text and order of every step
        expect([i, b[i]!.map((x) => x[0])]).toEqual([i, rows.map((x) => x[0])]);
        // the elements kept, where no key repeats (main keys a repeated object or explicit key otherwise: content only)
        if (!dup(seq[i]!, kind) && !(i && dup(seq[i - 1]!, kind))) expect([i, b[i]!.map((x) => x[1])]).toEqual([i, rows.map((x) => x[1])]);
      });
    }, 30_000);
  }
});
