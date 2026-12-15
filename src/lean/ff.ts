// @ts-nocheck -- the lean runtime's style (./rt.ts)
// The first-frame script (docs/spec.md, "The first frame"; lean-direct.md §8q, §8r). A small classic script in the
// head, shared by the pages that have one (`sn-ff-c-*.js`, global `__snff`), and each such page's tables
// (`<page>-ff-*.js`), both parser-blocking and before the stylesheets; the shared runtime and the page's script are
// `defer` on such a page. Each root as the parser passes it (in the task that parsed it, before the browser can paint
// it; the last ones when the parser is done, `readystatechange` to `interactive`, before deferred scripts run) it
// renders, once, what the page's first render shows: its root states (with the values kept in storage), each
// resource as it is at the first render (the data a server embedded, `<script type="application/json" data-sn>`,
// with its `select` and `order`; signed out, loaded and empty, where no token is stored for a request that needs one,
// ./share-token.ts; loading, or not, by its `when`), its anchors' branches and rows and its roots' value bindings, from
// tables the generator writes (generate.ts `ffModule`); a template or a root's binding that calls a formatter, or reads
// a resource it cannot know, as it draws is left to the page's script (`NO`). No reactivity, no handlers. From the start it
// holds clicks and submits on what the page's script will handle (the runtime's rule, ./share.ts `heldFor`; the
// elements it draws that get a handler are marked, `$ff`), and on a page that navigates by script, a plain link click
// (`plainLink`). The page's script, when it mounts, asks it to step down (`ff` on ./share.ts `handed()`, rt.ts `boot`): what it rendered
// goes, the page renders in the same task, and what was held, the focus and a typed value move to the same place in
// what the page rendered (the same rows, as the same data and templates make them), where the runtime replays them.
// If the runtime never mounts, at the window's `load` the held interactions go on as the browser would have done them.
import { signedOut } from './share-token.js';
import { readUrl, received, inR, heldFor, plainLink, urlsOk, SCHEMES, STYLE_BAD, $hq as hq, $hv as hv, handed } from './share.js';
import { $k as kk } from '../runtime/keys.js';

// (what the tables' expressions call: this script's own exports, so that the tables import nothing else of sinter's)
export const $hq = (p) => hq(p), $hv = (v, q) => hv(v, q), $k = (k) => kk(k);
// (what this script does not draw, met as it draws: a formatter (`date`, `number`...: no Intl formatting code here), a
// resource it cannot know now (`$r`, `$meta`). The template or the root's binding that meets it is the page script's)
const NO = {};
const no = () => { throw NO; };
export const $x = no;
const not = (e) => { if (e !== NO) throw e; };
// (a template the parser has not reached yet: ff `pass`)
const W = {};

const g = globalThis, d = document, sn = handed();
const isStart = (n) => n.nodeType == 8 && (n.data == 'sn' || n.data.startsWith('sn '));
const end = (c) => {
  let k = 0;
  for (let n = c.nextSibling; n; n = n.nextSibling) if (n.nodeType == 8) { if (n.data == '/sn') { if (!k--) return n; } else if (isStart(n)) k++; }
};
const sub = (s, o) => Object.create(s, Object.getOwnPropertyDescriptors(o));
const put = (o, item, v) => { o[item] = v; if (item[0] == '$' && item[1] == 'p') o.$pp = v; };
const load = (k) => { try { const v = localStorage.getItem('sn:' + k); return v == null ? undefined : JSON.parse(v); } catch { return undefined; } };
// (a resource's: a script in the head only, as the runtime reads it, rt.ts `embedded`)
const json = (id, h = d) => { try { const t = h.querySelector(`script[data-sn="${id}"]`)?.textContent.trim(); return t ? JSON.parse(t) : undefined; } catch { return undefined; } };
const schemes = new Set(SCHEMES);
let TS, LATE, WAIT = null;

// ---- interactions before the runtime: held, then handed over (rt.ts takes `held` as its own list when it runs)
const H0 = (sn.held = []);
let NAV = 0;
const hold = (e) => {
  const m = heldFor(e, (n) => n.$ff);
  if (!m) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  sn.held.push([m, e.type, e.target, e, e.submitter]);
};
const link = (e) => { const a = NAV && plainLink(e, location.href); if (a) { e.preventDefault(); sn.link = a; } };
const listen = (f) => { for (const t of ['click', 'submit']) d[f](t, hold, true); d[f]('click', link); };
listen('addEventListener');
// (the page's script never mounted: what was held goes on as the browser would have done it; held by the runtime, its
// own `load` replays it)
addEventListener('load', () => {
  if (!sn.ff) return;
  sn.ff = null;
  listen('removeEventListener');
  if (sn.held == H0) for (const [, type, t, e, s] of H0.splice(0)) type == 'submit' ? t.requestSubmit(s) : t.dispatchEvent(new e.constructor(type, e));
  sn.link?.click();
}, { once: true });

const bind = (el, S, n) => { for (let i = n[1] === 1 ? 2 : 1; i < n.length; i++) { const b = n[i]; b[0](el, S, b[1], b[2], b[3], b[4], b[5]); } };
/** template `id` rendered in scope `S` (rt.ts `tp`, without effects) */
const tp = (id, S) => {
  const t = TS[id], w = t[0] === 0, h = typeof t[+w] == 'string', k = w + h + (t[w + h] === 1), els = [];
  let f;
  if (h) { f = d.createDocumentFragment(); t[+w] == ' ' ? f.append(' ') : f.append(new Comment('sn'), new Comment('/sn')); }
  else {
    const x = d.getElementById('sn-t-' + id);
    // (not parsed yet, where the build left the templates after the body's content: the root waits for a later pass)
    if (!x && WAIT) throw WAIT;
    f = x.content.cloneNode(true);
  }
  if (w) { const x = d.createDocumentFragment(); x.append(...f.firstChild.childNodes); f = x; }
  if (k) S = sub(S, {});
  for (let i = k; i < t.length; i++) {
    let n = f;
    for (const c of t[i][0]) { n = n.firstChild; for (let x = c; x--;) n = n.nextSibling; }
    els.push(t[i][1] === 1 ? end(n) : n);
  }
  for (let i = k; i < t.length; i++) bind(els[i - k], S, t[i]);
  return f;
};

// ---- bindings (the runtime's, once)
export const text = (el, S, f, after) => {
  const v = '' + (f(S) ?? '');
  if (el.nodeType != 3 && (after || el.localName == 'template' || el.nodeType == 8)) {
    const n = el.nextSibling;
    if (n?.nodeType == 3) el = n;
    else { const t = new Text(); n?.nodeType == 8 && !n.data ? n.replaceWith(t) : el.after(t); el = t; }
  }
  el.nodeType == 3 ? el.data !== v && (el.data = v) : el.textContent !== v && (el.textContent = v);
};
const set = (el, name, v) => (v == null || v === false ? el.removeAttribute(name) : el.setAttribute(name, v === true ? '' : '' + v));
export const attr = (el, S, name, f) => set(el, name, f(S));
/** a URL attribute the build could not judge: written where its scheme is allowed (rt.ts `attrx`) */
export const attrx = (el, S, name, f) => { const v = f(S); set(el, name, v == null || v === false || urlsOk(el, name.toLowerCase(), v === true ? '' : '' + v, schemes) ? v : null); };
/** a URL attribute the build proved relative: under an http(s) base (rt.ts `rattr`) */
export const rattr = (el, S, name, f) => set(el, name, /^https?:/i.test(d.baseURI) ? f(S) : null);
/** a form control's state (`checked`, `selected`, `indeterminate`, `value`): its attribute and property (rt.ts `fattr`) */
export const fattr = (el, S, name, f) => {
  const v = f(S);
  if (name in el) el[name] = name == 'value' ? (v == null || v === false || v === true ? '' : v) : v != null && v !== false;
  set(el, name, v);
};
export const cls = (el, S, c, f) => { const on = !!f(S); el.classList.contains(c) != on && el.classList.toggle(c, on); };
export const clsx = (el, S, f) => { const v = f(S); if (v?.[0]) el.classList.toggle(v[0], !!v[1]); };
export const show = (el, S, f) => { el.hidden = !f(S); };
export const prop = (el, S, name, f) => { el[name] = f(S); };
/** the marker a list over late data leaves after it (space.ts `goneWithRows`): gone where the first render removes it */
export const gone = (el, S, f) => { f(S) && el.remove(); };
const css = (el, n, v) => (v == null || v === false || STYLE_BAD.test(v) ? el.style.removeProperty(n) : el.style.setProperty(n, v));
export const style = (el, S, name, f) => css(el, name, f(S));
export const styles = (el, S, names, f) => { const v = f(S) ?? []; names.forEach((n, i) => css(el, n, v[i])); };
/** a two-way field's value, once the roots have rendered (a select's options first); what it wrote, for the runtime (`$ffv`) */
export const model = (el, S, kind, f) => LATE.push(() => {
  // (changed already, typed or filled in by the browser: the runtime gives the state that value)
  if (el.localName != 'select' && (el.type == 'checkbox' || el.type == 'radio' ? el.checked != el.defaultChecked : el.value != el.defaultValue)) return;
  const v = f(S);
  if (kind == 'checkbox') el.checked = Array.isArray(v) ? v.includes(el.value) : !!v;
  else if (kind == 'radio') el.checked = el.value == v;
  else if (el.multiple) for (const o of el.options) o.selected = [v].flat().includes(o.value);
  else el.value = v ?? '';
  el.$ffv = el.value;
  el.$ffc = el.checked;
});
/** an element the page's script gives a handler (1: a click's, or a control's; 2: a submit's): held as a marked one */
export const h = (el, S, m) => { el.$ff = m; };
export const st = (el, S, sid, f, key) => {
  const o = f(S), v = key && load(key);
  if (v && typeof v == 'object') for (const k of Object.keys(o)) if (Object.hasOwn(v, k)) o[k] = v[k];
  S['$s' + sid] = o;
};
export const when = (at, S, f, a, b) => { const r = f(S) ? a : b; if (r != null) at.before(tp(r, S)); };
export const list = (at, S, f, x, item, index, ii) => {
  const v = f(S);
  (v == null ? [] : Array.isArray(v) ? v : [...v]).forEach((it, i) => {
    const o = Object.create(S);
    put(o, item, it);
    if (index) o[index] = i;
    if (ii) o[ii] = i;
    at.before(tp(x, o));
  });
};
export const choose = (at, S, f, cases, items) => {
  const c = f(S);
  if (!c) return;
  const o = Object.create(S);
  put(o, items[c[0]], c[1]);
  at.before(tp(cases[c[0]], o));
};

/**
 * The page's first frame: `defs` its resources (`[name, list, when, data id, select, order, total, flags (1: a constant,
 * 2: a `then`), URL, cache]`: the URL where the page's APIs have a token or the page-load cache keeps it, then its `cache`), `states` its root
 * states (`[sid, f, key]`), `models` the root controls that keep their value in storage (`[set, key]`), `roots` its
 * roots (`[id, (1: an anchor,) binding...]`), `ts` its templates (0: one it does not render), `path` and `arrays` its
 * `$url`, `nav` whether a link waits for its navigation script, `loc` its locale (`$lang`; null: none, the browser's;
 * 1: the app's own source, `configure({ locale })`, unknown before the app's config runs), `apis` its APIs (`[{ b,
 * t: { s, k, r } }]`, where one has a token; 0: none), `part` the roots with a binding the tables leave to the page's
 * script (in a build for the check, `drew` below)
 */
export function ff(defs, states, models, roots, ts, path, arrays, nav, loc, apis, part) {
  NAV = nav;
  TS = ts;
  let $ = null, todo = roots, dead = 0;
  const R = [], left = [];
  // (the scope of the first render: its root states, the values kept in storage and its resources; read once the head is
  // parsed, where the data a server embedded is)
  const scope = () => {
    const here = location.href, $url = readUrl(here, path), q = new URL(here).searchParams;
    for (const k of arrays) $url[k] = q.getAll(k);
    const now = new Date();
    // (the locale, as the runtime's is: the app's own source is not known yet, what reads it or sorts strings by it is
    // the page script's)
    const L = () => (loc === 1 ? no() : loc ?? undefined);
    const $ = { $r: {}, $meta: {}, $now: now, $url, $d: json, get $locale() { return L(); } };
    for (const [sid, f, key] of states) st(null, $, sid, f, key);
    for (const [set, key] of models) { const v = load(key); if (v !== undefined) set($, v); }
    // each resource as the runtime has it at its first render (rt.ts `resource`): not loaded where its `when` does not
    // hold, its embedded data where there is some (a constant's never loads), signed out where no token is stored for a
    // request that needs one (loaded and empty, rt.ts `load`), else loading, with what the page-load cache kept of the
    // request (rt-cache.ts `read`); one whose `when` or URL meets what this does not draw, or a list whose order needs
    // a locale it does not know, unknown (what reads it is the page script's). Its data and total as the runtime's
    // (./share.ts `received`, `inR`). Signed out with a `then`, which the runtime runs as it mounts (it may write
    // state): none of the page is drawn
    for (const [name, l, w, id, sel, ord, tot, k, u, c] of defs) {
      try {
        let on = !w || w($), out = false, hit = null, x, r = [];
        const fx = k & 1;
        // (a URL that cannot be made: nothing loads, rt.ts `ident`)
        if ((!globalThis.__snNo_tokens || !globalThis.__snNo_cache) && on && u) try { x = u($); } catch (err) { not(err); on = false; }
        const e = on && id != null ? json(id, d.head) : undefined, ld = on && e === undefined && !fx;
        if ((!globalThis.__snNo_tokens || !globalThis.__snNo_cache) && ld && u) {
          if (!globalThis.__snNo_tokens) try { out = signedOut(apis, new URL(x, here).href, here, (s) => (s ? sessionStorage : localStorage)); } catch { /* no URL */ }
          if (!globalThis.__snNo_cache && !out && c != null) try { const h = JSON.parse(sessionStorage.getItem('sn:c:' + JSON.stringify([x, sel || null, tot || null]))); if (h && (!c || Date.now() - h.t <= c)) hit = h; } catch { /* none */ }
        }
        if (out && k & 2) throw 'then';
        if (e !== undefined) r = received(e, sel, tot);
        $.$r[name] = inR(hit ? hit.items : r[0], l, ord, L);
        $.$meta[name] = { loading: ld && !out, error: null, loadedAt: (e !== undefined && !fx) || out ? now : null, ...(tot !== 0 && { total: hit ? hit.total : r[1] ?? null }) };
      } catch (err) {
        not(err);
        for (const o of [$.$r, $.$meta]) Object.defineProperty(o, name, { get: no });
      }
    }
    return $;
  };
  // each root as the parser passes it (it, or an ancestor, has a node after it; an anchor, once its end is there), in the
  // task that parsed it: a mutation observer's callback runs before the browser next paints, so no paint shows a root
  // before this draws it (Chromium may paint before the parser is done, at the readystatechange this waited for once:
  // lean-direct.md §8zl); the rest when the parser is done
  const pass = (last) => {
    if (dead || !d.body || (!todo.length && !last)) return;
    LATE = [];
    WAIT = last ? null : W;
    try {
      $ ??= scope();
      const at = new Map(), wk = d.createTreeWalker(d.body, 129), wait = [];
      for (let n; (n = wk.nextNode());) {
        const id = n.nodeType == 1 ? n.getAttribute('data-sn') : n.data.startsWith('sn ') ? n.data.slice(3) : null;
        if (id != null) at.set(+id, at.has(+id) ? null : n);
      }
      for (const n of todo) {
        const el = at.get(n[0]);
        // (not parsed yet: a later pass; there twice: not drawn)
        if (!el) { if (!last && !at.has(n[0])) wait.push(n); continue; }
        // (a root's binding that meets what this does not draw is left as it is; an anchor, emptied)
        if (n[1] !== 1) {
          if (!last && !past(el)) { wait.push(n); continue; }
          // (one that waits for a template is bound again, whole, in a later pass: each binding sets its value)
          let w = 0;
          for (let i = 1; i < n.length; i++) try { bind(el, $, [0, n[i]]); } catch (err) { if (err === WAIT) w = 1; else { not(err); globalThis.__snFFCheck && left.push(n[0]); } }
          if (w) wait.push(n);
          continue;
        }
        const e = end(el);
        if (!e) { if (!last) wait.push(n); continue; }
        R.push([el, e]);
        try { bind(e, $, n); } catch (err) { if (err === WAIT) wait.push(n); else not(err); R.pop(); while (el.nextSibling != e) el.nextSibling.remove(); }
      }
      todo = wait;
      for (const f of LATE) try { f(); } catch (err) { not(err); }
    } catch (err) {
      // (what it could not render: nothing of it shows, the page's script renders it all)
      for (const [s, e] of R) while (s.nextSibling && s.nextSibling != e) s.nextSibling.remove();
      R.length = 0;
      dead = 1;
      globalThis.__snFFCheck && left.push(-1);
      if (g.__snFFDebug === true) console.error('sinter first frame', err);
    }
  };
  const go = () => {
    mo?.disconnect();
    pass(true);
    // (what it drew, for a check against the page's first render, ./ff-check.ts, in a build for it (`SINTER_FF_CHECK=1`,
    // vite.ts) and render()'s first-frame mode: the roots' anchors, and the roots whose bindings it left (-1: all of
    // it) or the tables do not have, `part`)
    if (globalThis.__snFFCheck) sn.drew = { a: R.map(([s]) => +s.data.slice(3)), no: [...left, ...(part || [])] };
    sn.ff = () => handOver(R);
  };
  let mo = null;
  if (d.readyState != 'loading') return go();
  (mo = new MutationObserver(() => pass(false))).observe(d, { childList: true, subtree: true });
  d.addEventListener('readystatechange', go, { once: true });
}
/** the parser is past `n`: it or an ancestor has a node after it (rt.ts `past`) */
const past = (n) => { for (; n && n !== d; n = n.parentNode) if (n.nextSibling) return true; return false; };

/**
 * the runtime mounts (rt.ts `boot`): the listeners go, and where each node an interaction, the focus or a link names
 * sits in what this rendered is noted (the anchor's start, its place after it, its path below), the nodes go; what it
 * returns, called once the page has rendered, finds each place again in what the page rendered there. Only in an
 * anchor the page rendered as this did (its nodes equal, `isEqualNode`: the same rows, in the same order): elsewhere
 * the same place may hold another item, and what was held there is dropped (its node is gone), not run on that one
 */
function handOver(R) {
  sn.ff = null;
  listen('removeEventListener');
  const tops = new Map(), was = new Map();
  for (const [s, e] of R) { const l = []; for (let x = s.nextSibling, i = 1; x && x != e; x = x.nextSibling, i++) { tops.set(x, [s, i]); l.push(x); } was.set(s, l); }
  const where = (n) => {
    const p = [];
    for (; n && !tops.has(n); n = n.parentNode) p.unshift(n.parentNode ? [].indexOf.call(n.parentNode.childNodes, n) : -1);
    return n && [...tops.get(n), p];
  };
  const H = sn.held, A = d.activeElement, L = sn.link, at = new Map();
  // (a field typed into: its value goes over too)
  const typed = [];
  for (const x of tops.keys()) for (const el of x.nodeType == 1 ? [x, ...x.querySelectorAll('input,textarea')] : []) if (/^(input|textarea)$/.test(el.localName) && !/^(checkbox|radio)$/.test(el.type) && el.value != (el.$ffv ?? el.defaultValue)) typed.push(el);
  for (const n of [...H.flatMap((x) => [x[0], x[2], x[4]]), A, L, ...typed]) if (n && !at.has(n)) { const w = where(n); if (w) at.set(n, w); }
  for (const [s, e] of R) while (s.nextSibling && s.nextSibling != e) s.nextSibling.remove();
  return () => {
    const like = (s) => {
      let x = s;
      const ok = was.get(s).every((n) => (x = x?.nextSibling) && n.isEqualNode(x)) && (x = x?.nextSibling)?.nodeType == 8 && x.data == '/sn';
      if (!ok && g.__snFFDebug === true) console.warn('sinter first frame: dropped what was held', s);
      return ok;
    };
    const to = (n) => {
      const w = at.get(n);
      if (!w || !like(w[0])) return n;
      let x = w[0];
      for (let i = w[1]; i-- && x;) x = x.nextSibling;
      for (const i of w[2]) x = x?.childNodes[i];
      return x?.nodeName == n.nodeName ? x : n;
    };
    // (held on what this rendered: bound now, replayed at once; one not found again stays on its old node, gone)
    for (const x of H) if (at.has(x[0]) || at.has(x[2])) { x[0] = to(x[0]); x[2] = to(x[2]); if (x[4]) x[4] = to(x[4]); x[5] = 1; }
    if (L) sn.link = to(L);
    for (const el of typed) { const n = to(el); if (n != el) { n.value = el.value; n.dispatchEvent(new Event('input', { bubbles: true })); } }
    if (at.has(A)) to(A).focus?.({ preventScroll: true });
  };
}
