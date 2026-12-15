// @ts-nocheck -- the lean runtime, typed in a later pass
// Actions (sinter's trigger/fire/send) and write-through: what a page's actions run, loaded after the first render
// (rt.ts `action` binds them until then, and a trigger before waits for this module). Imported only dynamically.
import * as sys from './env.js';
import { config, SinterError, tok, toError, isAbort } from './net.js';
import {
  ACT, TWINS, args, STATE, X, loaders, as, busy, cause, defsAll, gen, hand, hideSignal, callError, hs, http, isObj, changedFields,
  assignAt, keyOf, markAt, marks, onEnd, pick, prevent, remove, resolve, rewrite, sub, unhandled, upsert,
  GONE,
} from './rt.js';

/** an action bound on an element once this module is here */
export function action(el, S, type, a) {
  const t = trigger(el, S, a, gen());
  hand(el, type, (e) => { prevent(e, el); t(e); return 3; });
  if (!globalThis.__snNo_debounce && a.debounce) onEnd(t.stop);
}

/** the trigger of action `a` on `el` (made once: one run at a time per element), which `run(id)` fires too */
export function trigger(el, S, a, g) {
  const by = (el.$a ??= new Map());
  let t = by.get(a);
  if (!t) { by.set(a, (t = make(el, S, a, g))); ACT.set(el, t); }
  return t;
}

function writeThrough($, a, url, body, result, all) {
  const ap = a.ap, m = a.method, def = (n) => all.find((d) => d.name == n);
  url ??= "";
  const unwrap = (b) => (ap.rq && isObj(b) ? b[ap.rq] : b);
  const at = (v, p) => (p ? pick(v, p) : v);
  const itemOf = (t) => (t.v ? resolve($, t.v) : $.$r[t.r]);
  // the store's object for `item` in resource `n`: its row (by key, else itself) in a list, the resource otherwise
  const held = (n, item) => {
    const d = def(n), cur = $.$r[n];
    if (!d?.list) return cur;
    if (!Array.isArray((cur))) return null;
    return d.key ? cur.find((x) => keyOf(d, x) === keyOf(d, item)) : cur.find((x) => (x) === (item));
  };
  const patchAt = (t, fields) => {
    const item = itemOf(t), x = isObj(item) && isObj(fields) ? held(t.r, item) : null;
    if (!isObj(x)) return;
    const diff = changedFields(x, t.p ?? [], fields);
    if (diff) rewrite(t.r, x, (c) => assignAt(c, t.p ?? [], diff));
  };
  // the item a request's body describes (a PUT, a PATCH): its fields
  if (!globalThis.__snNo_wtpatch && (m == 'PUT' || m == 'PATCH') && isObj(body)) {
    const b = unwrap(body);
    if (ap.u != null) patchAt(ap.tg[ap.u], b);
    else if (!ap.t && isObj(b)) for (const t of ap.tg) { const item = itemOf(t); if (!t.p && isObj(item) && Object.keys(b).every((k) => k in item)) patchAt(t, b); }
  }
  // objects of a named schema in the response: into the items the request was about, and the rows of that schema
  if (!globalThis.__snNo_wtrs) for (const e of ap.rs ?? []) {
    const v = at(result, e.p);
    for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) {
      if (!isObj(o)) continue;
      for (const t of ap.tg) if (t.s == e.s) patchAt(t, o);
      for (const d of all) {
        if (d.sch != e.s || !d.key?.every((k) => k in o)) continue;
        const x = held(d.name, o), diff = x && changedFields(x, [], o);
        if (diff) rewrite(d.name, x, (c) => Object.assign(c, diff));
      }
    }
  }
  // a POST to a keyed list's own URL (from a spec): what it made goes into the list, else the list loads again
  if (!globalThis.__snNo_wtpost && m == 'POST' && ap.t) for (const d of all) {
    if (!d.key || loaders[d.name]?.url() !== url) continue;
    const e = ap.rs?.find((x) => x.s == d.sch);
    if (e) {
      const v = at(result, e.p);
      for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) if (isObj(o)) upsert(d.name, o);
      continue;
    }
    const b = unwrap(body), key = [result, ...(isObj(result) ? Object.values(result) : [])].find((c) => isObj(c) && d.key.every((k) => k in c));
    if (key && isObj(b)) upsert(d.name, { ...b, ...key });
    else loaders[d.name]?.load();
  }
  // a DELETE of a row's URL (its list's, and one more segment): the row goes
  if (!globalThis.__snNo_wtdel && m == 'DELETE') for (const t of ap.tg) {
    if (!t.v || t.p?.length) continue;
    const d = def(t.r), lu = loaders[t.r]?.url(), i = url.lastIndexOf('/'), row = itemOf(t);
    if (d?.list && lu != null && i > 0 && url.slice(0, i) == lu && isObj(row) && held(t.r, row)) remove(t.r, row);
  }
  // items in nested lists under a resource's items (rt-nested.js)
  if (!globalThis.__snNo_wtnest && ap.nt) X.through?.($, ap, m, url, body, result, itemOf, unwrap, at);
}

/**
 * an action on an element: `url` (or `call`), `body` and the handlers are the page's functions, `err` the state
 * whose `$error` shows its failure (else `sn-error` from the element, which a handler reads as `$error`)
 */
function make(el, S, a, g0) {
  const all = defsAll();
  // sinter's trigger/fire/send (runtime/app.ts): one run at a time per element; `block` drops a trigger while it
  // runs, `latest` keeps only the newest waiting one, otherwise they queue
  const gone = () => g0 != gen();
  let st = { n: 0, q: [], w: null, r: null, off: null, el };
  // same id, same control (sinter's twin): an action still running on an element of a branch that went goes on as
  // this one's, which a branch swap put in its place (a toggle's second click queues behind the first)
  const o = !globalThis.__snNo_twin && el.id && TWINS.get(el.id);
  if (o && o.n && !o.el.isConnected) {
    st = o; o.el = el;
    el.setAttribute('aria-busy', 'true');
    if (o.off) for (const x of (o.off = el.elements ? [...el.elements].filter((x) => !x.disabled) : [])) x.disabled = true;
  }
  // `pre`: what rt.ts read at the trigger, before this module was here (`$`, and `args`'s answer or its error)
  const fire = async (e, pre) => {
    // `then` and `catch` run in the context of what triggered the action (a user's event, or not), as in sinter: a
    // `$url` write there is a push after a user's click, though the response came later
    const u = cause();
    if (a.concurrency == 'block' && st.n) return;
    const $ = pre?.$ ?? hs(S, el, e);
    let r;
    try { if (pre?.x) throw pre.x; r = pre ? pre.r : args(a, $, el); } catch (err) { return unhandled(toError(err), el); }
    if (!r) return;
    const [url, body] = r;
    const q = !globalThis.__snNo_confirm && a.confirm && a.confirm($);
    if (q && !(await (config.confirm ?? ((x) => window.confirm(x)))(q))) return;
    if (a.concurrency == 'block' && st.n) return;
    // an optimistic change: layers over the resources it changes (rt-layers.js), committed or rolled back as the request settles
    let settle = null, bad = null;
    if (!globalThis.__snNo_layers && a.optimistic) try { settle = X.rec(() => a.optimistic($)); } catch (err) { bad = err; }
    const drop = (ok) => { settle?.(ok); settle = null; };
    if (bad) { drop(); return unhandled(toError(bad), el); }
    const run = () => void send($, url, body, drop, u);
    if (!st.n) run();
    else if (!globalThis.__snNo_alatest && a.concurrency == 'latest') { st.w?.drop(); st.w = { run, drop }; st.r?.abort(GONE); }
    else st.q.push(run);
  };
  const send = async ($, url, body, drop, u) => {
    // the element that holds the action now (a twin's, for a run queued on the element it replaced)
    const el = st.el;
    if (!globalThis.__snNo_twin && el.id) TWINS.set(el.id, st);
    // where the element is now: an optimistic remove may take its row away before an error reports
    const up = [];
    for (let x = el.parentElement; x; x = x.parentElement) up.push(x);
    st.n++;
    if (!globalThis.__snNo_env) busy(1);
    // server errors on the form: sinter's fields module where the page loads it, else the nearest state's `$error`
    const own = !globalThis.__snNo_acall && a.call ? null : a.form ? el : el.form;
    if (own && a.err && '$error' in S[a.err]) own[STATE] ??= [+a.err.slice(2), S[a.err]];
    const fs = globalThis.__snNo_fields ? null : X.fs?.sent(el, a), holder = a.err && '$error' in S[a.err] ? S[a.err] : null;
    const err = (v) => { if (holder.$error !== v) { holder.$error = v; markAt(a.err + '.$error'); } };
    if (holder) err(null);
    el.setAttribute('aria-busy', 'true');
    if (!globalThis.__snNo_ablock && a.form && a.concurrency == 'block' && !st.off) {
      st.off = [...el.elements].filter((x) => !x.disabled);
      for (const x of st.off) x.disabled = true;
    }
    try {
      const o = !globalThis.__snNo_aretry && a.retry ? { retry: a.retry, stop: (st.r = new AbortController()).signal } : {};
      const result = !globalThis.__snNo_acall && a.call
        ? await a.call.run(body, { signal: st.r?.signal ?? hideSignal(), request: (u, i) => http().send(u, { ...o, ...i }), el })
        : await http().send(url, { method: a.method, body, ...o });
      drop(true);
      // the page is gone (a swap): the write went through, but write-through and `then` belong to that page
      if (gone()) return;
      if (a.ap) writeThrough($, a, url, body, result, all);
      if (a.then) as(u, () => a.then(sub($, { $result: result })));
      marks(a.w, $);
    } catch (err) {
      drop();
      if (isAbort(err)) return;
      const error = !globalThis.__snNo_acall && a.call ? await callError(err) : toError(err);
      if (!gone() && fs?.(error, { url, method: a.method }) && a.catch == null) return;
      if (!gone() && a.catch) return void (as(u, () => a.catch(sub($, { $error: error }))), marks(a.w, $));
      if (!gone() && holder) return void err(error);
      if (!gone() && error.status == 401 && (globalThis.__snNo_acall || !a.call) && tok.signIn?.(url)) return;
      as(u, () => unhandled(error, el.isConnected ? el : up.find((x) => x.isConnected) ?? null));
    } finally {
      st.r = null;
      if (!globalThis.__snNo_env) busy(-1);
      if (!--st.n) {
        for (const x of st.off ?? []) x.disabled = false;
        st.off = null;
        const next = st.q.shift() ?? st.w?.run;
        if (next && next == st.w?.run) st.w = null;
        if (next) next(); else { st.el.removeAttribute('aria-busy'); if (!globalThis.__snNo_twin && TWINS.get(st.el.id) == st) TWINS.delete(st.el.id); }
      }
    }
  };
  // `data-sn-debounce`: one run, that long after the last trigger, in the context of the event that caused it
  const trig = (e, pre) => {
    if (globalThis.__snNo_debounce || !a.debounce) return fire(e, pre);
    const u = cause();
    sys.clearTimeout(st.d);
    st.d = sys.setTimeout(() => as(u, () => fire(e)), a.debounce, 'debounce');
  };
  trig.stop = () => sys.clearTimeout(st.d);
  return trig;
}
