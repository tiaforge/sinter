// @ts-nocheck -- the lean runtime, typed in a later pass
// What a swap does past its stub, for the lean back end's pages (sinter's swap-run.ts, which this build's swap
// stubs load in its place: vite.ts): the page's HTML fetched and parsed, its classic script run without mounting,
// what both pages keep paired, the head planned (sinter's), then the commit in one step. Left out, as the lean
// pages have none of it: early rows to hand over, streams to hand over, messages to inline, page modules to import.
// Anything unexpected is a load instead.
import { AF, GONE, pageNow, unmount } from './rt.js';
import { vtTypes } from '../vt-types.js';
import { KEPT, back, entry, track } from '../swap.js';
import { KEY, PENDING_MAX, ident } from '../transition.js';
import { pairs, heads, wanted, keepAt, classic, REVEAL_MAX } from '../swap-run.js';

const PAGES = Symbol.for('sinter.pages'), SWAPPING = Symbol.for('sinter.swapping');
/** whether the page mounted has requests out */
const loading = () => Object.values(pageNow()?.$meta ?? {}).some((m) => m.loading);

/** before the reveal: a morph's element the page renders from its first responses (sinter's `morphHeld`) */
function held() {
  let v;
  try { const e = JSON.parse(sessionStorage.getItem(KEY) ?? 'null'); if (e && Date.now() - e.t <= PENDING_MAX) v = e.v; } catch { /* none */ }
  const ready = () => [...document.querySelectorAll('[data-sn-vt]')].some((x) => x.getAttribute('data-sn-vt') == v) || !loading();
  if (!v || ready()) return;
  return new Promise((res) => {
    const end = () => { const i = AF.indexOf(check); if (i >= 0) AF.splice(i, 1); clearTimeout(timer); res(); };
    const check = () => { if (ready()) end(); };
    const timer = setTimeout(end, REVEAL_MAX);
    AF.push(check);
  });
}

/**
 * the old page goes; what it rendered in the kept elements stays (the next page's code takes it over), what it set on
 * the elements that stay goes with it: an older runtime's `sinter.*` symbols, and the lean runtime's handlers (`$h`),
 * actions (`$a`), debounced handlers' timers (`$t`, which the unmount's generation stops: rt.js `on`) and generated rows'
 * records (`$r`), else the next
 * page's binding adds its own and a click runs the old page's too, once more after each swap. The anchors' starts
 * (`$s`, on comments) stay: the next page adopts what they hold
 */
export function leave(kept) {
  unmount(kept);
  for (const el of [document.documentElement, document.body, ...kept.flatMap((o) => [o, ...o.querySelectorAll('*')])]) {
    for (const k of Object.getOwnPropertySymbols(el)) if (k.description?.startsWith('sinter.')) delete el[k];
    delete el.$h; delete el.$a; delete el.$t;
    // (a generated row's element: its record, `$r`, and with it the old page's row scope; the next page's list sets its own)
    if (!globalThis.__snNo_rgh) delete el.$r;
  }
}

/** fetch, plan, prepare: the commit, or false (a load instead) or null (aborted) */
export async function prepare(s, i, signal) {
  const url = new URL(i.to);
  if (signal?.aborted) return null;
  s.busy?.abort(GONE);
  const c = (s.busy = new AbortController()), no = () => (c.signal.aborted ? null : false);
  signal?.addEventListener('abort', () => c.abort(GONE));
  let res, html;
  try {
    res = await fetch(url, { headers: { accept: 'text/html' }, signal: c.signal, credentials: 'same-origin' });
    html = await res.text();
  } catch { return no(); }
  if (c.signal.aborted) return null;
  const final = new URL(res.url || url.href);
  if (!final.hash) final.hash = url.hash;
  if (!res.ok || final.origin != location.origin || !/^text\/html\b/.test(res.headers.get('content-type') ?? '')) return false;
  // a nonce policy: the page's own nonce becomes the document's, as sinter's does (swap-run.ts)
  const nonce = document.querySelector('meta[name=csp-nonce]')?.content;
  const top = html.slice(0, html.search(/<\/head\b|<body\b/i) >>> 0);
  const own = /<meta\b(?=[^>]*\bname=["']?csp-nonce\b)[^>]*\bcontent=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(top), theirs = own && (own[1] ?? own[2] ?? own[3]);
  if (nonce && !theirs) return false;
  if (nonce) html = html.replace(/(<(?:style|script|link)\b[^>]*?\snonce=)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, a, d, q, b) => ((d ?? q ?? b) == theirs ? `${a}"${nonce.replace(/"/g, '&quot;')}"` : m));
  const trusted = (el) => !nonce || el.getAttribute('nonce') == nonce;
  const doc = Document.parseHTMLUnsafe ? Document.parseHTMLUnsafe(html, { sanitizer: {} }) : new DOMParser().parseFromString(html, 'text/html');
  if (doc.body.hasAttribute('data-sn-failed') || doc.documentElement.getAttribute('data-sn-swap') == 'off') return false;
  // the web fonts the build moved after `load` (sinter's `fonts`)
  doc.head.append(...doc.querySelectorAll('head noscript[data-sn-fonts] link'));
  for (const n of doc.querySelectorAll('noscript')) n.remove();
  // the page's scripts: the same shared runtime (another build's: a load), the page's own (registers its mount);
  // another origin's run after the commit, as a load runs them; a module script of this one is not a lean page's
  const foreign = [], mine = [];
  for (const x of doc.querySelectorAll('script[src]')) {
    if (!trusted(x) || x.hasAttribute('data-sn-rt')) continue;
    const u = new URL(x.getAttribute('src'), final);
    if (u.origin != final.origin) foreign.push(x);
    else if (x.hasAttribute('data-sn-page')) mine.push(u.href);
    else if (x.type == 'module') return false;
  }
  const rt = doc.querySelector('script[data-sn-rt][src]'), have = document.querySelector('script[data-sn-rt][src]');
  if (mine.length && (!rt || !have || new URL(rt.getAttribute('src'), final).href != have.src)) return false;
  const g = globalThis;
  let page;
  g[SWAPPING] = (g[SWAPPING] ?? 0) + 1;
  try {
    // (a page's script is evaluated once per document, as a module is (§8zp): one registered, at its load or an earlier
    // swap, mounts again. Evaluated again, whatever its top level adds to the document, the window or the navigation
    // (an app's listeners) was added once more at each visit, acted once more, and was kept with its code)
    await Promise.all(mine.filter((u) => !g[PAGES]?.[u]).map((u) => classic(u, nonce)));
    // (a page without a script: nothing to mount)
    page = mine.length ? mine.map((u) => g[PAGES]?.[u]).find(Boolean) : { kept: [] };
  } catch { return no(); }
  finally { g[SWAPPING]--; }
  if (!page || c.signal.aborted) return no();
  const kept = pairs(document, doc, s.kept, page.kept);
  if (!kept) return false;
  const head = heads(s, doc, final);
  if (!head) return false;
  let started = false;
  c.signal.addEventListener('abort', () => started || head.undo());
  await head.ready;
  if (c.signal.aborted) return null;

  return async () => {
    let committed = false, failed = false, app;
    const commit = () => {
      if (c.signal.aborted) return;
      committed = started = true;
      s.run = undefined;
      try { swap(); } catch { failed = true; }
    };
    const swap = () => {
      if (final.href != location.href) history.replaceState(history.state, '', final.href);
      leave(kept.map(([o]) => o));
      head.done();
      const body = document.body;
      for (const [from, to] of [[doc.body, body], [doc.documentElement, document.documentElement]]) {
        for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
        for (const a of from.attributes) to.setAttribute(a.name, a.value);
      }
      const old = [...body.childNodes], stay = new Set(kept.map(([o]) => o));
      body.append(...[...doc.body.childNodes].map((n) => document.adoptNode(n)));
      for (const [o, n] of kept) keepAt(o, n);
      for (const n of old) if (!stay.has(n)) n.remove();
      s.shown = final.pathname;
      s.kept = page.kept;
      scrollTo(0, i.kind == 'traverse' ? s.y.get(entry()) ?? 0 : 0);
      const h = final.hash.slice(1);
      let target = null;
      if (i.kind != 'traverse' && h) { try { target = document.getElementById(decodeURIComponent(h)); } catch { target = document.getElementById(h); } }
      target?.scrollIntoView();
      if (i.kind != 'traverse') track(s);
      // the title, announced as a load would
      const live = (s.live ??= document.createElement('div'));
      live.setAttribute('role', 'status');
      live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
      live.textContent = '';
      body.append(live);
      setTimeout(() => { live.textContent = document.title; }, 100);
      app = page.boot ? page.boot(kept.map(([o]) => o)) ?? 1 : 1;
      for (const x of foreign) {
        const n = document.createElement('script');
        for (const a of x.attributes) n.setAttribute(a.name, a.name == 'src' ? new URL(a.value, final).href : a.value);
        if (x.nonce) n.nonce = x.nonce;
        x.isConnected ? x.replaceWith(n) : document.head.append(n);
      }
      s.bare = !page.boot;
    };
    const vt = wanted(head.held()) && document.startViewTransition;
    if (vt) {
      // a load's moments, for morphs (rt-morph.js); each kept element named, so it stays still
      const activation = { navigationType: i.kind, entry: { url: final.href, index: i.index } }, none = () => {};
      const moment = (n) => dispatchEvent(Object.assign(new Event(n), { viewTransition: t, activation }));
      const t = vt.call(document, {
        update: async () => { commit(); if (committed) { if (!failed) await held(); moment('sn-pagereveal'); } },
        types: vtTypes(i.kind, s.at, i.index),
      });
      t.ready.catch(none);
      const named = kept.map(([o]) => o);
      for (const el of named) {
        el.style.viewTransitionName = ident('keep ' + el.getAttribute(KEPT));
        el.style.setProperty('view-transition-class', 'sn-keep');
      }
      const off = () => { for (const el of named) { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); } };
      t.finished.then(off, off);
      moment('sn-pageswap');
      await t.updateCallbackDone.catch(none);
    } else commit();
    if (!committed) { head.undo(); return; }
    if (failed || !app) { if (i.kind == 'traverse') back(); location.reload(); return; }
    document.dispatchEvent(new CustomEvent('sn-page', { detail: { from: i.from, to: final.href, kind: i.kind } }));
    // Back and Forward: the position again once the page's first data is in (at most a second later)
    if (i.kind == 'traverse') {
      const key = entry(), y = s.y.get(key);
      for (let t = 0; t < 40 && loading(); t++) await new Promise((r) => setTimeout(r, 25));
      if (y != null && !c.signal.aborted && entry() === key) scrollTo(0, y);
    }
  };
}
