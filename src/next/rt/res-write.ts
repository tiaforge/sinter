// Write-through (main's src/write-through.ts): a mutation's 2xx response applied to the resources it is about, after
// the optimistic commit and before `then` (act.ts). What it is about is the compiler's (`ActionDef.ap`, `ApplyDef`):
// the resources, rows and nested entities the URL and body read (provenance), the response's objects of named
// schemas, the request body's wrapper. Main's four rules:
// 1 confirm: objects of a named schema in the response patch what the URL named and every list of that schema that
//   holds their key;
// 2 create: a POST to a list's own URL inserts the created item (the response's, else the body plus the key the
//   response gave, else the list loads again);
// 3 update: a PUT / PATCH body merges into what the URL named (without a spec, only when its keys are fields of the row);
// 4 delete: a DELETE of a row's URL removes the row.
// Only fields whose value changes are written (a write to an item drops a waiting optimistic layer's change to it, so a
// confirmation that changes nothing writes nothing). Every write goes through items.ts (`put`), cleaned there of
// `__proto__` / `constructor` / `prototype`; the fields compared here skip them too. Nested items (`ap.nt`): nested.ts
// (`throughNested`, which runs this first).
//
// The generator writes `ap: through(ap, S)` on an action with `ApplyDef`: `S` the page's keyed resources and the
// schema of each (`ResourceDef.sch`, '' for none), for rules 1 and 2.
import type { ApplyDef } from '../../ir.js';
import { BAD_KEY } from '../../shared/keys.js';
import type { Page } from './core.js';
import { find, merge, remove, upsert } from './items.js';
import { at, type Res } from './res.js';

type Target = ApplyDef['tg'][number];

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build, where the trace below is compiled out) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/**
 * A dev build's trace of what one write-through applied (main's warning 21, a `console.debug` line: rt/dev.ts):
 * `log(resource, kind)` for each write, `end()` once, which reports them, if any, as `<method> <url>`.
 */
export const trace = (pg: Page, m: string, url: string) => {
  const done: string[] = [];
  return { log: (n: string, what: string) => { done.push(`${n}: ${what}`); }, end: () => { if (done.length) pg.dv?.w(21, `${m} ${url}`, done.join(', ')); } };
};

export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v == 'object' && !Array.isArray(v);

/** `fields` set at `p` inside `item`, as a patch of the item: `{ author: { ...item.author, ...fields } }`. */
export const nest = (item: any, p: string[], fields: Record<string, any>): Record<string, any> =>
  p.length ? { [p[0]!]: { ...(isObj(item?.[p[0]!]) ? item[p[0]!] : {}), ...nest(item?.[p[0]!], p.slice(1), fields) } } : fields;

/** The fields of `fields` whose value differs from what `cur` holds at `p` (JSON equality); null when none does. */
export function changed(cur: any, p: string[], fields: Record<string, any>): Record<string, any> | null {
  cur = p.reduce((x, k) => x?.[k], cur);
  let out: Record<string, any> | null = null;
  for (const k of Object.keys(fields)) {
    if (!BAD_KEY.test(k) && (!isObj(cur) || !(k in cur) || JSON.stringify(cur[k]) !== JSON.stringify(fields[k]))) (out ??= {})[k] = fields[k];
  }
  return out;
}

/** Write-through of action `ap` (act.ts `ActDef.ap`); `S`: the page's keyed resources by name, each with its schema. */
export const through = (ap: ApplyDef, S: Record<string, string> = {}) => (pg: Page, s: any, m: string, url: string, body: unknown, result: unknown): void => {
  const rs = (pg as Page & { rs: Record<string, Res> }).rs, unwrap = (b: any) => (ap.rq && isObj(b) ? b[ap.rq] : b), T = DEV ? trace(pg, m, url) : null;
  /** the item a target names now: the row (by key), or the single resource's value */
  const cur = (r: Res, t: Target) => (r.o.k ? r.data?.[find(r, r.data, s[t.v!])] : r.data);
  /** merges `fields` into what target `t` names (at its sub-path), if the resource still has it */
  const patch = (t: Target, fields: unknown) => {
    const r = rs[t.r];
    if (!r || (r.o.k && !t.v)) return;
    const item = cur(r, t), d = isObj(item) && isObj(fields) && changed(item, t.p ?? [], fields);
    if (d) { merge(r, item, nest(item, t.p ?? [], d)); if (DEV) T!.log(t.r, `merge${t.p?.length ? ' .' + t.p.join('.') : ''}`); }
  };
  // 3 update: the body describes the entity the URL named (without a spec: its keys must be fields of the row)
  if ((m == 'PUT' || m == 'PATCH') && isObj(body)) {
    const b = unwrap(body);
    if (ap.u != null) patch(ap.tg[ap.u]!, b);
    else if (!ap.t && isObj(b)) for (const t of ap.tg) {
      const r = rs[t.r], item = r && cur(r, t);
      if (!t.p && isObj(item) && Object.keys(b).every((k) => k in item)) patch(t, b);
    }
  }
  // 1 confirm: objects of a named schema go to what the URL named, and to every list of that schema holding the key
  for (const e of ap.rs ?? []) {
    const v = at(e.p, result);
    for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) {
      if (!isObj(o)) continue;
      for (const t of ap.tg) if (t.s == e.s) patch(t, o);
      for (const n in S) {
        const r = rs[n], i = r && S[n] == e.s ? find(r, r.data, o) : -1;
        if (i >= 0) { const d = changed(r!.data[i], [], o); if (d) { merge(r!, o, d); if (DEV) T!.log(n, 'merge'); } }
      }
    }
  }
  // 2 create: a POST to a list's own URL
  if (m == 'POST' && ap.t) for (const n in S) {
    const r = rs[n];
    if (!r || r.u !== url) continue;
    const e = ap.rs?.find((x) => x.s == S[n]);
    if (e) {
      const v = at(e.p, result);
      for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) if (isObj(o)) { upsert(r, o); if (DEV) T!.log(n, 'upsert'); }
      continue;
    }
    // the key came back (`{id: 42}`, or wrapped): the item is what was sent plus the response
    const b = unwrap(body), key = [result, ...(isObj(result) ? Object.values(result) : [])].find((c) => isObj(c) && r.o.k!.every((k) => k in c));
    if (key && isObj(b)) { upsert(r, { ...b, ...key }); if (DEV) T!.log(n, 'upsert body+key'); }
    else { void r.load(); if (DEV) T!.log(n, 'refresh'); }
  }
  // 4 delete: the row whose URL this was
  if (m == 'DELETE') for (const t of ap.tg) {
    const r = rs[t.r], i = url.lastIndexOf('/'), row = t.v && s[t.v];
    if (r?.o.k && !t.p?.length && r.u != null && i > 0 && url.slice(0, i) == r.u && isObj(row) && find(r, r.data, row) >= 0) { remove(r, row); if (DEV) T!.log(t.r, 'remove'); }
  }
  if (DEV) T!.end();
};
