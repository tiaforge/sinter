// Units (docs/proposals/redesign-notes/stage4-units.md): a first pass's definitions compiled once per build (compile's
// `units`) and placed on every page that needs them. Each page must be what it is compiled without units, whichever page
// made the unit and in whatever order the pages come: byte for byte, but where its second pass placed a unit of its own
// (a page whose definitions ship, stage5-a1.md), whose numbers come first: there up to numbering (units2.test.ts).
import { expect, test } from 'vitest';
import { UNIT_STATS } from '../../src/compiler/units.js';
import { build, PAGES } from './units-pages.js';

/** the page through `units` as compiled without them: byte for byte, or in canonical numbering where its second pass placed a unit */
function same(name: string, body: string, units: Map<string, unknown>, check: boolean, what: string) {
  const n = UNIT_STATS.made2 + UNIT_STATS.placed2;
  const through = build(name, body, units, check);
  if (UNIT_STATS.made2 + UNIT_STATS.placed2 === n) { expect(through, what).toEqual(build(name, body, undefined, check)); return; }
  process.env.SN_CANON = '1';
  try { expect(build(name, body, units, check), `${what} (up to numbering)`).toEqual(build(name, body, undefined, check)); } finally { delete process.env.SN_CANON; }
}

test('pages of every shape, through one build\'s units, in both orders: each as compiled without them', () => {
  const placed = UNIT_STATS.placed;
  for (const order of [Object.keys(PAGES), Object.keys(PAGES).reverse()]) {
    const units = new Map<string, unknown>();
    for (let round = 0; round < 2; round++) for (const name of order) same(name, PAGES[name]!, units, false, `${name}, round ${round}`);
  }
  expect(UNIT_STATS.placed).toBeGreaterThan(placed);
});

test('under the type check: each page, and its check unit, as compiled without units', () => {
  const placed = UNIT_STATS.placed;
  for (const order of [Object.keys(PAGES), Object.keys(PAGES).reverse()]) {
    const units = new Map<string, unknown>();
    for (let round = 0; round < 2; round++) for (const name of order) same(name, PAGES[name]!, units, true, `${name}, round ${round}`);
  }
  expect(UNIT_STATS.placed).toBeGreaterThan(placed);
});

test('a first pass\'s unit is made for the second page that asks for it, and every page is the same whichever came first', () => {
  const units = new Map<string, unknown>();
  const made = () => UNIT_STATS.made, rounds: unknown[] = [], n: number[] = [];
  for (let round = 0; round < 3; round++) { const was = made(); rounds.push(build('live', PAGES.live!, units)); n.push(made() - was); }
  // (an audit compiles each page more than once)
  if (!process.env.SN_LINK_AUDIT && !process.env.SN_ONE_PASS_AUDIT) expect(n).toEqual([0, 1, 0]);
  expect(rounds[1]).toEqual(rounds[0]);
  expect(rounds[2]).toEqual(rounds[0]);
  // (one whose first pass is its output too: compiled again, its unit made or not)
  for (const name of Object.keys(PAGES)) {
    const store = new Map<string, unknown>(), first = build(name, PAGES[name]!, store);
    for (let i = 0; i < 2; i++) expect(build(name, PAGES[name]!, store), name).toEqual(first);
  }
});
