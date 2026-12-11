// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's nested lists (sinter's nested module, `comments>replies`): imported only by pages whose
// handlers or write-through name one. It fills in the core's hooks (`X`).
import { X, defs, keyOf, raw, pageNow, loaders, isObj, changedFields, assignAt, byItem, rewrite } from './rt.js';

/** where `item` is in a list under resource `r`'s items (its fields `fs`, at any depth): `[owner, field, index]` */
function findNested(r, fs, item, byId) {
  const d = defs[r], ri = raw(item), k = d?.key && ri && typeof ri == 'object' ? keyOf(d, ri) : null;
  const same = (x) => raw(x) === ri || (!byId && k != null && x && typeof x == 'object' && keyOf(d, x) === k);
  const under = (x) => {
    for (const f of fs) {
      const l = x?.[f];
      if (!Array.isArray(l)) continue;
      for (let i = 0; i < l.length; i++) {
        if (same(l[i])) return [x, f, i];
        const deeper = l[i] && typeof l[i] == 'object' ? under(l[i]) : null;
        if (deeper) return deeper;
      }
    }
    return null;
  };
  const cur = pageNow().$r[r];
  for (const top of Array.isArray(cur) ? cur : [cur]) { const c = top && typeof top == 'object' ? under(top) : null; if (c) return c; }
  return null;
}

/** `merge`/`remove` in a nested list: the item itself (`byId`), else by the resource's key */
X.nested = (op, names, item, set, byId) => names.some((n) => {
  const [r, f] = n.split('>');
  const c = f != null && findNested(r, f.split(','), item, byId);
  if (!c) return false;
  const [o, fl, i] = c;
  // (copies: the rows that show what changed render again)
  rewrite(r, o, (x) => { x[fl] = op == 'remove' ? x[fl].filter((_, j) => j != i) : x[fl].with(i, { ...x[fl][i], ...set }); });
  return true;
});

/** `upsert(['comments>replies'], c, 'replies', x)`: the item that holds the list gets it, by the resource's key */
X.upsert = (name, v, field, x) => {
  if (!v || typeof v != 'object') return;
  const d = defs[name[0].split('>')[0]], l = Array.isArray(v[field]) ? raw(v[field]) : [];
  const i = d?.key && x && typeof x == 'object' ? l.findIndex((y) => y && keyOf(d, y) === keyOf(d, x)) : -1;
  const next = i < 0 ? [...l, x] : l.with(i, x);
  if (!name.some((n) => rewrite(n.split('>')[0], v, (c) => { c[field] = next; }))) v[field] = next;
};

/** write-through into nested lists (`ap.nt`): sinter's nested module's rules */
X.through = ($, ap, m, url, body, result, itemOf, unwrap, at) => {
  const nt = ap.nt;
  const wt = (t, fields) => {
    const item = itemOf(t);
    if (!isObj(item)) return;
    const src = [`${t.r}>${t.n.join(',')}`];
    if (fields === null) return void byItem('remove', src, item);
    if (!isObj(fields)) return;
    const p = t.p ?? [], diff = changedFields(item, p, fields);
    if (!diff) return;
    // the store's object, where it is; else its nested item, by key (copies: the rows that show it render again)
    if (!rewrite(t.r, item, (x) => assignAt(x, p, diff))) {
      const c = findNested(t.r, t.n, item, false);
      if (c) rewrite(t.r, c[0][c[1]][c[2]], (x) => assignAt(x, p, diff));
    }
  };
  if ((m == 'PUT' || m == 'PATCH') && isObj(body)) {
    const b = unwrap(body);
    if (ap.nu != null) wt(nt[ap.nu], b);
    else if (!ap.t && isObj(b)) for (const t of nt) { const item = itemOf(t); if (!t.p && isObj(item) && Object.keys(b).every((k) => k in item)) wt(t, b); }
  }
  for (const e of ap.rs ?? []) {
    const v = at(result, e.p);
    for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) if (isObj(o)) for (const t of nt) if (t.s == e.s) wt(t, o);
  }
  if (m == 'DELETE') for (const t of nt) {
    const lu = loaders[t.r]?.url(), i = url.lastIndexOf('/');
    if (!t.p?.length && lu != null && i > 0 && url.slice(0, i) == lu) wt(t, null);
  }
};
