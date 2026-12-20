// list.ts's paths a page's build leaves out without them (`GeneratedPage.rows`, phase 4 rows parity): selection values
// (`RowCode[4]`) and the quick reconcile (`ListDef.q`), generated for the lists that have the pattern only.
import { describe, expect, test } from 'vitest';
import { generatePage } from '../../../src/next/gen/index.js';
import { FIXTURES, compileFixture, fixtureOpts } from './fixtures.js';

const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const gen = (body: string) => {
  FIXTURES.rowsFlags = { html: page(body) };
  try { return generatePage(compileFixture('rowsFlags'), { todo: 'skip', ...fixtureOpts('rowsFlags') }); } finally { delete FIXTURES.rowsFlags; }
};
/** writes the list and the selection (a state nobody writes is the build's constant) */
const W = (l = 'data') => `<button data-sn-on-click="${l} = [{ id: 1, label: 'a' }]; selected = 2">w</button>`;
const ROW = '<tr data-sn-class="{danger: row.id === selected}"><td data-sn-text="row.id"></td><td><a data-sn-on-click="selected = row.id" data-sn-text="row.label"></a></td></tr>';

describe('rows flags', () => {
  test('the jsfb page: a selection value and the quick reconcile', () => {
    const out = gen(`<div data-sn-state="{ data: [], selected: 0 }">${W()}<table><tbody><template data-sn-for="row in data">${ROW}</template></tbody></table></div>`);
    expect(out.rows).toBe(3);
    expect(out.code).toMatch(/q: 1/);
    // the selection's outer side by its dependency node, and the value's bit, row side and outer side
    expect(out.code).toMatch(/\[\{"\d+":1\}, \[\[0, /);
  });

  test('keyed, a resource or computed list, primitives: no quick reconcile; `==`: no selection value', () => {
    expect(gen(`<div data-sn-state="{ data: [], selected: 0 }">${W()}<table><tbody><template data-sn-for="row in data" data-sn-key="row.id">${ROW.replace('===', '==')}</template></tbody></table></div>`).rows).toBeUndefined();
    expect(gen(`<div data-sn-state="{ data: [], selected: 0 }">${W()}<table><tbody><template data-sn-for="row in data.slice(1)">${ROW}</template></tbody></table></div>`).rows).toBe(1);
    expect(gen(`<div data-sn-state="{ tags: [], selected: 0 }">${W('tags')}<ul><template data-sn-for="(t, i) in tags"><li><button data-sn-on-click="tags.splice(i, 1)" data-sn-text="t"></button></li></template></ul></div>`).rows).toBeUndefined();
  });
});
