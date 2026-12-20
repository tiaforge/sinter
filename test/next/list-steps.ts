// Seeded random steps for a keyed list (test/next/list-main.test.ts, and the recorder that wrote
// test/next/fixtures/list-main.json from main's interpreter): arrays of items, one per step, from a fixed seed.
// The idea of PR #185's rowgen-differential corpus.

/** A seeded generator (mulberry32). */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface Item { id: number; t: string }
/**
 * `key`: keyed by an expression; `fields`: keyed by a field; `identity`: no key (objects by identity, the same object
 * may come twice); `primitive`: strings and numbers; `runs`: identity again, with steps that mostly remove a run of
 * rows or swap two (the quick reconcile's cases, `ListDef.q`)
 */
export type Kind = 'key' | 'fields' | 'identity' | 'primitive' | 'runs';

/** Random steps: arrays of items. The items are changed in place by later steps: each side takes its own copy. */
export function steps(seed: number, kind: Kind, n = 40): unknown[][] {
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
    } else if (kind == 'runs') {
      next = [...cur];
      if (op < 4 && next.length) next.splice(pick(next.length), 1 + pick(3));
      else if (op < 7 && next.length > 1) { const i = pick(next.length), j = pick(next.length); [next[i], next[j]] = [next[j], next[i]]; }
      else if (op < 8 && next.length) (next[pick(next.length)] as Item).t += '~';
      else next = [...new Set([...next, ...Array.from({ length: 2 + pick(6) }, () => get(pick(40)))])];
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

/** A step's items as text, as the fixture holds them (`id:t` for an item, JSON for a primitive), to check the steps are the recorded ones. */
export const itemsText = (xs: unknown[]) => xs.map((x) => (x && typeof x == 'object' ? `${(x as Item).id}:${(x as Item).t}` : JSON.stringify(x))).join(' ');

/** Whether a step holds the same object twice: there, main keyed the repeated object by content, so which elements stayed is not compared. */
export const dup = (xs: unknown[], kind: Kind) => kind != 'primitive' && new Set(xs).size != xs.length;
