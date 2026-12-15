import { expect, test } from 'vitest';
import { render } from '../src/testing/index.js';


/** Small seeded PRNG (mulberry32), so failures are reproducible from the seed. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('random list changes: DOM order matches state, surviving rows keep their nodes', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const rand = rng(seed);
    const int = (n: number) => Math.floor(rand() * n);
    // (the page writes the list, so the build leaves it live: the test's writes stand for the page's)
    const { root, state: stateOf, flush } = await render(`
      <div data-sn-state="{ items: [] }"><button data-sn-on-click="items = []">clear</button>
        <ul><template data-sn-for="it in items"><li data-sn-text="it.v"></li></template></ul></div>`);
    const ul = root.querySelector('ul')!;
    const state = stateOf(ul);
    let next = 0;
    const nodes = new Map<object, Element>();
    for (let step = 0; step < 60; step++) {
      state.update((s) => {
        const a = s.items as Array<{ v: number }>;
        const op = int(5);
        if (op <= 1 || a.length < 2) a.splice(int(a.length + 1), 0, { v: next++ });
        else if (op === 2) a.splice(int(a.length), 1);
        else if (op === 3) { const [x] = a.splice(int(a.length), 1); a.splice(int(a.length + 1), 0, x!); }
        else a.reverse();
      });
      await flush();
      const items = state.get().items as Array<{ v: number }>;
      const lis = [...ul.querySelectorAll('li')];
      expect(lis.map((l) => Number(l.textContent)), `seed ${seed} step ${step}`).toEqual(items.map((i) => i.v));
      for (const [i, li] of lis.entries()) {
        const prev = nodes.get(items[i]!);
        if (prev) expect(li, `seed ${seed} step ${step}: row ${items[i]!.v} was re-created`).toBe(prev);
        nodes.set(items[i]!, li);
      }
      // the list stays contiguous between its anchor's comments
      expect(ul.firstChild!.nodeType == 8 && (ul.firstChild as Comment).data.startsWith('sn ')).toBe(true);
      expect((ul.lastChild as Comment).data).toBe('/sn');
      expect([...ul.childNodes].slice(1, -1).every((n) => (n as Element).localName == 'li')).toBe(true);
    }
  }
});
