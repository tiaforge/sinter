// What the compiler would emit for the js-framework-benchmark page, from its IR:
// handler write lists (w), binding deps (d), the selection index (s), `$m` row marks and the template's make plan.
import { page, events, anchor, list } from './rt.js';
import { rows } from '../../js-framework-benchmark/src/sinter.helpers.js';

const DATA = 1, NEXT = 2, SEL = 4, ROWS = 8; // paths: data (#), next, selected, data[*] fields (~)
const s = { data: [], selected: 0, next: 1 };
const root = document.querySelector('[data-sn="0"]');
const tpl = document.getElementById('sn-t-0').content.firstChild;
const marked = [];
let sel = null; // the row whose `danger` binding is on (selection index on row.id === selected)
const byId = new Map();

const flush = (d) => {
  if (d & DATA) list(L, s.data);
  if (d & ROWS) { for (const it of marked) { const r = L.m.get(it); r && patch(r); } marked.length = 0; }
  if (d & (SEL | DATA)) select();
};
const dirty = page(flush);

// template: <tr class:danger={row.id === selected}><td>{row.id}</td><td><a on:click>{row.label}</a></td><td><a on:click>…</a></td><td></td></tr>
const pick = (row) => { s.selected = row.it.id; dirty(SEL); };
const drop = (row) => { s.data.splice(s.data.indexOf(row.it), 1); dirty(DATA); };
const make = (it) => {
  const el = tpl.cloneNode(true), td = el.firstChild, a = td.nextSibling.firstChild;
  td.textContent = it.id; a.textContent = it.label;
  const x = a.parentNode.nextSibling.firstChild; a.$h = pick; x.$h = drop;
  const r = { el, it, a, l: it.label, id: it.id, i: 0 };
  el.$r = r; byId.set(it.id, r);
  return r;
};
const patch = (r) => { const it = r.it; if (r.l !== it.label) r.a.firstChild.data = r.l = it.label; if (r.id !== it.id) { byId.delete(r.id); byId.set((r.id = it.id), r); r.el.firstChild.firstChild.data = it.id; } };
const L = { s: null, e: null, m: new Map(), r: [], make, drop: (r) => { byId.get(r.id) === r && byId.delete(r.id); if (sel === r) sel = null; } };
[L.s, L.e] = anchor(root, 7);
const select = () => {
  const r = byId.get(s.selected) ?? null;
  if (r !== sel) { if (sel) sel.el.className = ''; if (r) r.el.className = 'danger'; sel = r; }
};

const on = (id, f) => (root.querySelector(`[data-sn="${id}"]`).$h = f);
on(1, () => { s.data = rows(s.next, 1000); s.next += 1000; dirty(DATA | NEXT); });
on(2, () => { s.data = rows(s.next, 10000); s.next += 10000; dirty(DATA | NEXT); });
on(3, () => { s.data = s.data.concat(rows(s.next, 1000)); s.next += 1000; dirty(DATA | NEXT); });
on(4, () => { s.data.forEach((row, i) => i % 10 || (marked.push(row), (row.label += ' !!!'))); dirty(ROWS); });
on(5, () => { s.data = []; dirty(DATA); });
on(6, () => { s.data.length > 998 && s.data.splice(1, 1, s.data.splice(998, 1, s.data[1])[0]); dirty(DATA); });

events(root, ['click']);
