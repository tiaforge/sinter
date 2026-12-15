// A row's value binding whose expression throws (`r.o.t` for an item whose `o` is null), in a list's rows: what every
// row shows and what the console gets, on a first render, an update that makes one row's binding throw (its item
// written in place: the list's subscriber; a new item of the same key: the kept row's update), one that repairs it,
// and new rows on a later run. Each case for rows generated and the table's (`SN_ROWGEN=0` while the page compiles),
// in a production build (`dev: false`) and a dev build, and a row with a scope of its own. A production build's binding
// fails alone: nothing is written (its element keeps the markup's text, or its last value), the row's other bindings
// and the other rows render, nothing is logged (rt.ts `call`, generate.ts `genRow`). A dev build's value functions warn
// 6 and give nothing, which is written (rt-dev.ts `dv`, `dw`); sinter 0.24.0's interpreter wrote it empty in a
// production build too.
// THROW_RECORD=<file>: writes what each case saw (JSON) instead of checking it.
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { render } from '../../src/testing/index.js';

const g = globalThis as any;
let warn: ReturnType<typeof vi.spyOn>, error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { warn.mockRestore(); error.mockRestore(); });

/** three text bindings, the one at `p` reads `r.o.t` (throws for an item whose `o` is null), the others `<k><id>` */
const P = (p: number, extra = '') => `<li>${[0, 1, 2].map((k) => `<b data-sn-text="${k == p ? 'r.o.t' : `'${k}' + r.id`}">-</b>`).join('')}${extra}</li>`;
const TEMPLATES: Record<string, { row: string; show: (li: Element) => string; gen: boolean }> = {
  // the failing binding first, in the middle, last among the row's bindings
  first: { row: P(0), show: (li) => [...li.querySelectorAll('b')].map((b) => b.textContent).join('/'), gen: true },
  middle: { row: P(1), show: (li) => [...li.querySelectorAll('b')].map((b) => b.textContent).join('/'), gen: true },
  last: { row: P(2), show: (li) => [...li.querySelectorAll('b')].map((b) => b.textContent).join('/'), gen: true },
  // a class, an attribute and `show` that throw, then a text that does not: what each kind leaves (class|title|hidden|text)
  kinds: {
    row: `<li class="k" data-sn-class="{on: r.o.on}"><b title="-" data-sn-attr="{title: r.o.t}">b</b><i data-sn-show="r.o.on">i</i><s data-sn-text="r.id"></s></li>`,
    show: (li) => `${li.className}|${li.querySelector('b')!.getAttribute('title')}|${(li.querySelector('i') as HTMLElement).hidden ? 'hidden' : 'shown'}|${li.querySelector('s')!.textContent}`,
    gen: true,
  },
  // a row with a scope of its own (a branch in it): each binding an effect of its own
  scope: {
    row: P(1, `<template data-sn-if="r.id"><u>u</u></template>`),
    show: (li) => [...li.querySelectorAll('b')].map((b) => b.textContent).join('/') + (li.querySelector('u') ? '+u' : ''),
    gen: false,
  },
};

const item = (id: number, bad = false) => ({ id, o: bad ? null : { t: 't' + id, on: true } });
type Seen = Record<string, unknown>;
const RECORD = process.env.THROW_RECORD, seen: Record<string, Seen> = {};
afterAll(() => { if (RECORD) writeFileSync(RECORD, JSON.stringify(seen, null, 1)); });

async function observe(name: string, gen: boolean, dev: boolean): Promise<Seen> {
  const t = TEMPLATES[name]!;
  const was = process.env.SN_ROWGEN;
  process.env.SN_ROWGEN = gen ? 'all' : '0';
  let a: Awaited<ReturnType<typeof render>>;
  try {
    a = await render(`<div id="st" data-sn-state="{ rows: [], n: 0 }"><ul><template data-sn-for="r in rows" data-sn-key="r.id">${t.row}</template></ul>
      <button data-sn-on-click="rows = rows.slice(); n++">w</button></div>`, { dev });
  } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
  // (the page's `rg` flag: some template of it generated)
  const out: Seen = { path: g.__snNo_rg ? 'table' : 'generated' };
  const st = a.state(a.root.querySelector('#st')!);
  const step = async (k: string, f: (s: any) => void) => {
    st.update(f);
    await a.flush();
    out[k] = [...a.root.querySelectorAll('li')].map(t.show);
    out[k + ' console'] = `error ${error.mock.calls.length}, warn ${warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes('threw')).length}`;
  };
  // a first render of [good, bad, good]
  await step('first render', (s) => { s.rows = [item(1), item(2, true), item(3)]; });
  // the first row's item written in place so that its binding throws (the list's subscriber)
  await step('break row 1 in place', (s) => { s.rows[0].o = null; });
  // both repaired in place
  await step('repair in place', (s) => { s.rows[0].o = { t: 'u1', on: true }; s.rows[1].o = { t: 'u2', on: true }; });
  // new objects of the same keys, the third one bad (each row kept, its update run)
  await step('kept rows, row 3 bad', (s) => { s.rows = s.rows.map((x: any) => (x.id == 3 ? item(3, true) : { ...x })); });
  // a later run that adds a bad row and a good one
  await step('add bad 4, good 5', (s) => { s.rows = [...s.rows, item(4, true), item(5)]; });
  return out;
}

/** what each case shows (recorded with THROW_RECORD, then checked by reading: variant B) */
const EXPECT: Record<string, Seen> = {
 "first, generated, production": {
  "path": "generated",
  "first render": [
   "t1/11/21",
   "-/12/22",
   "t3/13/23"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "t1/11/21",
   "-/12/22",
   "t3/13/23"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23",
   "-/14/24",
   "t5/15/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "first, generated, dev": {
  "path": "generated",
  "first render": [
   "t1/11/21",
   "/12/22",
   "t3/13/23"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "/11/21",
   "/12/22",
   "t3/13/23"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "u1/11/21",
   "u2/12/22",
   "/13/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "u1/11/21",
   "u2/12/22",
   "/13/23",
   "/14/24",
   "t5/15/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "first, table, production": {
  "path": "table",
  "first render": [
   "t1/11/21",
   "-/12/22",
   "t3/13/23"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "t1/11/21",
   "-/12/22",
   "t3/13/23"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23",
   "-/14/24",
   "t5/15/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "first, table, dev": {
  "path": "table",
  "first render": [
   "t1/11/21",
   "/12/22",
   "t3/13/23"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "/11/21",
   "/12/22",
   "t3/13/23"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "u1/11/21",
   "u2/12/22",
   "t3/13/23"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "u1/11/21",
   "u2/12/22",
   "/13/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "u1/11/21",
   "u2/12/22",
   "/13/23",
   "/14/24",
   "t5/15/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "middle, generated, production": {
  "path": "generated",
  "first render": [
   "01/t1/21",
   "02/-/22",
   "03/t3/23"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "01/t1/21",
   "02/-/22",
   "03/t3/23"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23",
   "04/-/24",
   "05/t5/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "middle, generated, dev": {
  "path": "generated",
  "first render": [
   "01/t1/21",
   "02//22",
   "03/t3/23"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "01//21",
   "02//22",
   "03/t3/23"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "01/u1/21",
   "02/u2/22",
   "03//23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "01/u1/21",
   "02/u2/22",
   "03//23",
   "04//24",
   "05/t5/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "middle, table, production": {
  "path": "table",
  "first render": [
   "01/t1/21",
   "02/-/22",
   "03/t3/23"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "01/t1/21",
   "02/-/22",
   "03/t3/23"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23",
   "04/-/24",
   "05/t5/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "middle, table, dev": {
  "path": "table",
  "first render": [
   "01/t1/21",
   "02//22",
   "03/t3/23"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "01//21",
   "02//22",
   "03/t3/23"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "01/u1/21",
   "02/u2/22",
   "03/t3/23"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "01/u1/21",
   "02/u2/22",
   "03//23"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "01/u1/21",
   "02/u2/22",
   "03//23",
   "04//24",
   "05/t5/25"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "last, generated, production": {
  "path": "generated",
  "first render": [
   "01/11/t1",
   "02/12/-",
   "03/13/t3"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "01/11/t1",
   "02/12/-",
   "03/13/t3"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3",
   "04/14/-",
   "05/15/t5"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "last, generated, dev": {
  "path": "generated",
  "first render": [
   "01/11/t1",
   "02/12/",
   "03/13/t3"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "01/11/",
   "02/12/",
   "03/13/t3"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "01/11/u1",
   "02/12/u2",
   "03/13/"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "01/11/u1",
   "02/12/u2",
   "03/13/",
   "04/14/",
   "05/15/t5"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "last, table, production": {
  "path": "table",
  "first render": [
   "01/11/t1",
   "02/12/-",
   "03/13/t3"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "01/11/t1",
   "02/12/-",
   "03/13/t3"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3",
   "04/14/-",
   "05/15/t5"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "last, table, dev": {
  "path": "table",
  "first render": [
   "01/11/t1",
   "02/12/",
   "03/13/t3"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "01/11/",
   "02/12/",
   "03/13/t3"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "01/11/u1",
   "02/12/u2",
   "03/13/t3"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "01/11/u1",
   "02/12/u2",
   "03/13/"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "01/11/u1",
   "02/12/u2",
   "03/13/",
   "04/14/",
   "05/15/t5"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 },
 "kinds, generated, production": {
  "path": "generated",
  "first render": [
   "k on|t1|shown|1",
   "k|-|shown|2",
   "k on|t3|shown|3"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "k on|t1|shown|1",
   "k|-|shown|2",
   "k on|t3|shown|3"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3",
   "k|-|shown|4",
   "k on|t5|shown|5"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "kinds, generated, dev": {
  "path": "generated",
  "first render": [
   "k on|t1|shown|1",
   "k|null|hidden|2",
   "k on|t3|shown|3"
  ],
  "first render console": "error 0, warn 3",
  "break row 1 in place": [
   "k|null|hidden|1",
   "k|null|hidden|2",
   "k on|t3|shown|3"
  ],
  "break row 1 in place console": "error 0, warn 3",
  "repair in place": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "repair in place console": "error 0, warn 3",
  "kept rows, row 3 bad": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k|null|hidden|3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 3",
  "add bad 4, good 5": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k|null|hidden|3",
   "k|null|hidden|4",
   "k on|t5|shown|5"
  ],
  "add bad 4, good 5 console": "error 0, warn 3"
 },
 "kinds, table, production": {
  "path": "table",
  "first render": [
   "k on|t1|shown|1",
   "k|-|shown|2",
   "k on|t3|shown|3"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "k on|t1|shown|1",
   "k|-|shown|2",
   "k on|t3|shown|3"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3",
   "k|-|shown|4",
   "k on|t5|shown|5"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "kinds, table, dev": {
  "path": "table",
  "first render": [
   "k on|t1|shown|1",
   "k|null|hidden|2",
   "k on|t3|shown|3"
  ],
  "first render console": "error 0, warn 3",
  "break row 1 in place": [
   "k|null|hidden|1",
   "k|null|hidden|2",
   "k on|t3|shown|3"
  ],
  "break row 1 in place console": "error 0, warn 3",
  "repair in place": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k on|t3|shown|3"
  ],
  "repair in place console": "error 0, warn 3",
  "kept rows, row 3 bad": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k|null|hidden|3"
  ],
  "kept rows, row 3 bad console": "error 0, warn 3",
  "add bad 4, good 5": [
   "k on|u1|shown|1",
   "k on|u2|shown|2",
   "k|null|hidden|3",
   "k|null|hidden|4",
   "k on|t5|shown|5"
  ],
  "add bad 4, good 5 console": "error 0, warn 3"
 },
 "scope, table, production": {
  "path": "table",
  "first render": [
   "01/t1/21+u",
   "02/-/22+u",
   "03/t3/23+u"
  ],
  "first render console": "error 0, warn 0",
  "break row 1 in place": [
   "01/t1/21+u",
   "02/-/22+u",
   "03/t3/23+u"
  ],
  "break row 1 in place console": "error 0, warn 0",
  "repair in place": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03/t3/23+u"
  ],
  "repair in place console": "error 0, warn 0",
  "kept rows, row 3 bad": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03/t3/23+u"
  ],
  "kept rows, row 3 bad console": "error 0, warn 0",
  "add bad 4, good 5": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03/t3/23+u",
   "04/-/24+u",
   "05/t5/25+u"
  ],
  "add bad 4, good 5 console": "error 0, warn 0"
 },
 "scope, table, dev": {
  "path": "table",
  "first render": [
   "01/t1/21+u",
   "02//22+u",
   "03/t3/23+u"
  ],
  "first render console": "error 0, warn 1",
  "break row 1 in place": [
   "01//21+u",
   "02//22+u",
   "03/t3/23+u"
  ],
  "break row 1 in place console": "error 0, warn 1",
  "repair in place": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03/t3/23+u"
  ],
  "repair in place console": "error 0, warn 1",
  "kept rows, row 3 bad": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03//23+u"
  ],
  "kept rows, row 3 bad console": "error 0, warn 1",
  "add bad 4, good 5": [
   "01/u1/21+u",
   "02/u2/22+u",
   "03//23+u",
   "04//24+u",
   "05/t5/25+u"
  ],
  "add bad 4, good 5 console": "error 0, warn 1"
 }
};

for (const name of Object.keys(TEMPLATES)) for (const gen of TEMPLATES[name]!.gen ? [true, false] : [false]) for (const dev of [false, true]) {
  const key = `${name}, ${gen ? 'generated' : 'table'}, ${dev ? 'dev' : 'production'}`;
  test(key, async () => {
    const out = await observe(name, gen, dev);
    if (RECORD) { seen[key] = out; return; }
    expect(out).toEqual(EXPECT[key]);
  });
}

// a binding outside rows (an effect of its own): a production build's fails alone and writes nothing, its element keeps
// what it had (the markup's text on a first render, its last value on an update); a dev build's writes it empty and warns 6
// (the page's script alone: a first frame that meets a root binding that throws draws nothing of its own, ff.ts, and
// says so where its debug flag is on)
for (const dev of [false, true]) test(`a binding outside rows, ${dev ? 'dev' : 'production'}`, async () => {
  const a = await render(`<div id="st" data-sn-state="{ o: null, n: 0 }"><p data-sn-text="o.t">-</p><i data-sn-text="n"></i>
    <button data-sn-on-click="o = {t: 'x'}; n++">w</button></div>`, { dev, firstFrame: false });
  const st = a.state(a.root.querySelector('#st')!), out: Seen = {};
  const step = async (k: string, f: (s: any) => void) => {
    st.update(f);
    await a.flush();
    out[k] = a.root.querySelector('p')!.textContent + '|' + a.root.querySelector('i')!.textContent;
  };
  out['first render'] = a.root.querySelector('p')!.textContent + '|' + a.root.querySelector('i')!.textContent;
  await step('repaired', (s) => { s.o = { t: 'x' }; s.n = 1; });
  await step('broken again', (s) => { s.o = null; s.n = 2; });
  out.console = `error ${error.mock.calls.length}, warn ${warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes('threw')).length}`;
  if (RECORD) { seen[`outside rows, ${dev ? 'dev' : 'production'}`] = out; return; }
  expect(out).toEqual(dev
    ? { 'first render': '|0', repaired: 'x|1', 'broken again': '|2', console: 'error 0, warn 1' }
    : { 'first render': '-|0', repaired: 'x|1', 'broken again': 'x|2', console: 'error 0, warn 0' });
});

// a run whose items expression throws (`box.rows` once `box` is null). A production build: the run ends and changes
// nothing the list remembers: the rows of the last run that ended stay, the same elements in the same order, none
// twice; the next run that ends shows each of its rows once, in item order, a kept row's element the same. A dev
// build: the expression warns 6 and gives nothing (rt-dev.ts `dv`), which the list reads as no items: its rows go.
// A first render that throws shows no row, and the next run all of its rows.
const same = (a: Element[], b: Element[]) => a.length == b.length && a.every((e, i) => e === b[i]);
for (const gen of [true, false]) for (const dev of [false, true]) {
  const mode = `${gen ? 'generated' : 'table'}, ${dev ? 'dev' : 'production'}`;
  const page = async (box: unknown) => {
    const was = process.env.SN_ROWGEN;
    process.env.SN_ROWGEN = gen ? 'all' : '0';
    try {
      const a = await render(`<div id="st" data-sn-state="{ box: null, n: 0 }"><ul><template data-sn-for="r in box.rows" data-sn-key="r.id"><li data-sn-text="r.t"></li></template></ul>
        <button data-sn-on-click="box = {rows: []}; n++">w</button></div>`, { dev });
      expect(g.__snNo_rg ? 'table' : 'generated').toBe(gen ? 'generated' : 'table');
      const st = a.state(a.root.querySelector('#st')!);
      const set = async (b: unknown) => { st.update((s: any) => { s.box = b; }); await a.flush(); };
      const lis = () => [...a.root.querySelectorAll('li')];
      if (box !== null) await set(box);
      return { set, lis, texts: () => lis().map((l) => l.textContent) };
    } finally { if (was === undefined) delete process.env.SN_ROWGEN; else process.env.SN_ROWGEN = was; }
  };
  const rows = (s: string) => ({ rows: [...s].map((id) => ({ id, t: id.toLowerCase() })) });

  test(`items expression that throws: ${dev ? 'no items (warning 6)' : "the last run's rows stay"}, then a good run [${mode}]`, async () => {
    const p = await page(rows('ABC'));
    const before = p.lis();
    expect(p.texts()).toEqual(['a', 'b', 'c']);
    await p.set(null);
    expect(dev ? p.lis().length : same(p.lis(), before)).toBe(dev ? 0 : true);
    await p.set(rows('CAD'));
    expect(p.texts()).toEqual(['c', 'a', 'd']);
    // (production: C and A are the rows the list kept; dev: new rows)
    expect([p.lis()[0] === before[2], p.lis()[1] === before[0]]).toEqual(dev ? [false, false] : [true, true]);
    const now = p.lis();
    await p.set(null);
    await p.set(null);
    expect(same(p.lis(), now)).toBe(!dev);
    await p.set(rows('DB'));
    expect(p.texts()).toEqual(['d', 'b']);
    expect(p.lis()[0] === now[2]).toBe(!dev);
    expect(warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes('threw')).length > 0).toBe(dev);
  });

  test(`items expression that throws on the first render: no row, then each row once [${mode}]`, async () => {
    const p = await page(null);
    expect(p.lis()).toEqual([]);
    await p.set(rows('AB'));
    expect(p.texts()).toEqual(['a', 'b']);
    const before = p.lis();
    await p.set(null);
    expect(p.texts()).toEqual(dev ? [] : ['a', 'b']);
    await p.set(rows('BA'));
    expect(p.texts()).toEqual(['b', 'a']);
    expect([p.lis()[0] === before[1], p.lis()[1] === before[0]]).toEqual(dev ? [false, false] : [true, true]);
  });
}
