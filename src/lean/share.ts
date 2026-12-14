// @ts-nocheck -- the lean runtime's style (./rt.ts)
// What the runtime (./rt.ts) and the first-frame script (./ff.ts) both do, written once: how a page reads `$url`,
// how a list is ordered, which URL and style values are written, which early click or submit is held, and which link
// click waits for the navigation script. The first-frame script is a classic script of its own, before the runtime
// (made of its source, vite.ts `firstFrames`): each has its copy of these in its bytes, from one source, so what the
// first frame draws and holds is what the runtime renders and holds.
export { readUrl, $hq, $hv } from '../runtime/url.js';
export { STYLE_BAD } from '../runtime/security.js';

/**
 * what sinter's scripts in a page hand each other (the early-requests script's responses `er`, the first frame's
 * step-down `ff`, the interactions it holds `held` and the link `link`, the app modules' once-per-document marks, the
 * Trusted Types policy `tt`, the swap script's load `swap`): one object under a Symbol. Not a global by name: the
 * browser gives `window` a property for each element with an `id` (or a form's, an image's `name`), which page content
 * could set (named access); no element reaches a Symbol-keyed property. The build writes the same expression in its
 * own scripts (vite.ts `SN`)
 */
export const handed = () => (globalThis[Symbol.for('sinter')] ??= {});

/**
 * sinter's order (its store's): strings by the locale's collation, none last. `loc()` gives the locale, asked for only
 * once two strings are compared (a document's first Intl object loads its locale data, ~20 ms on a phone, which
 * numbers do not need): the runtime's is the app's locale source (`configure({ locale })`, else the page's language,
 * `$lang`), the first frame's the same as the build knows it (ff.ts); none (null, '') is the browser's own. `make`: the
 * collator for a locale (the runtime's keeps one per locale, ../runtime/store.ts `collator`, the same rule)
 */
export const sortBy = (list, order, loc, make = (l) => new Intl.Collator(l || undefined, { numeric: true })) => {
  const desc = order[0] == '-', f = desc ? order.slice(1) : order;
  let c = null;
  return [...list].sort((a, b) => {
    const x = a?.[f], y = b?.[f];
    return x == null || y == null ? +(x == null) - +(y == null) : (typeof x == 'string' && typeof y == 'string' && !(x.length == y.length && ISO.test(x) && ISO.test(y)) ? (c ??= make(loc())).compare(x, y) : +(x > y) - +(x < y)) * (desc ? -1 : 1);
  });
};
/**
 * timestamps (`toISOString()`'s and its date) that `sortBy` compares by code unit, without a collator: two of the same
 * length have the same shape (each length is one shape), so they first differ inside a digit run of the same length
 * in both, where a numeric collation's order is the code units' order, in every locale (test/lean-sort-iso.test.ts)
 */
const ISO = /^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d{3})?Z)?$/;

/** a dotted path's value (`select`, `total`); the value itself for none */
export const pick = (v, p) => { if (p) for (const k of p.split('.')) v = v?.[k]; return v; };
/**
 * A resource's state as a response, the data a server embedded or the page-load cache's entry leaves it, the same in
 * the runtime (rt.ts `store`, `fill`) and the first frame (ff.ts), so that what the first frame draws is the first
 * render: `b` the response, `[data, total]` (its `select`, its `total` as a number, else null); `inR`: what `$r`
 * holds of `v` (a list: an array, ordered by `order` in `loc()`'s locale, `sortBy`; else the value or null)
 */
export const received = (b, select, total) => { const t = total ? pick(b, total) : null; return [pick(b, select), t == null ? null : +t]; };
export const inR = (v, list, order, loc, make) => (list ? (order ? sortBy : (l) => l)(Array.isArray(v) ? v : [], order, loc, make) : v ?? null);

/** the scheme a URL parser gives `v`, without `:` (sinter's schemeOf), else undefined: relative */
export const schemeOf = (v) => /^[\0- ]*([a-z][a-z\d+.-]*):/i.exec(v.replace(/[\t\n\r]/g, ''))?.[1].toLowerCase();
/** the schemes a URL attribute may have, besides those a page's config adds (`config.urlSchemes`) */
export const SCHEMES = ['http', 'https', 'mailto', 'tel'];
/** sinter's urlAllowed for one value: its scheme (a relative one the base's) in `schemes`; data: and blob: only as media's src */
const urlOk = (el, n, v, schemes) => {
  const p = schemeOf(v) ?? schemeOf(document.baseURI);
  return !!p && ((schemes.has(p) && !/^(javascript|vbscript|data)$/.test(p)) || (/^(data|blob)$/.test(p) && n == 'src' && /^(img|video|audio|source)$/.test(el.localName)));
};
/** a URL attribute's value (a srcset's each candidate) allowed */
export const urlsOk = (el, name, v, schemes) => (name.endsWith('srcset') ? v.split(',').every((c) => urlOk(el, 'src', c.trim().split(/\s+/)[0], schemes)) : urlOk(el, name, v, schemes));

/**
 * The element an early click or submit is held for (rt.ts `early`): the nearest marked element (`data-sn-click`,
 * `data-sn-submit`), for a click unless a link, a form control or a `commandfor` button is nearer; else null. `own(el)`:
 * what the first-frame script marked an element it drew for (1 click, 2 submit), which counts as the attribute does
 */
const OWN = '[data-sn-click],a[href],input,select,textarea,label,[commandfor]';
export const heldFor = (e, own) => {
  const sub = e.type == 'submit';
  for (let n = e.target.nodeType == 1 ? e.target : null; n; n = n.parentElement) {
    const f = own?.(n);
    if (f) return f & (sub ? 2 : 1) ? n : null;
    if (sub ? n.hasAttribute('data-sn-submit') : n.matches(OWN)) return n.hasAttribute(sub ? 'data-sn-submit' : 'data-sn-click') ? n : null;
  }
  return null;
};

/**
 * the link a click follows that waits for the navigation script (rt.ts `navs`): a plain click (primary button, no
 * modifier, not prevented) on a link without `download` or another target, not to a fragment of the page `here`; else null
 */
export const plainLink = (e, here) => {
  const a = e.target?.closest?.('a[href],area[href]');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.matches('[download],[target]:not([target=_self])')) return null;
  let u;
  try { u = new URL(a.getAttribute('href'), here); } catch { return null; }
  const h = new URL(here);
  return u.hash && u.origin + u.pathname + u.search == h.origin + h.pathname + h.search ? null : a;
};

// ---- an API's token (net.ts `apiFor`, net-token.ts): which API a URL is of, and whether a GET of it is signed out

/** an API's base URL, without a trailing slash (`here`: the page's URL) */
export const apiBase = (a, here) => new URL(a.b || '/', here).href.replace(/\/$/, '');
/** the API the absolute `url` belongs to: of `apis`, the one with the longest base it starts with; else null */
export const apiIn = (apis, url, here) => {
  let best = null, n = -1;
  for (const a of apis) {
    const b = apiBase(a, here), c = url[b.length];
    if (url.startsWith(b) && (c == null || c == '/' || c == '?' || c == '#') && b.length > n) { best = a; n = b.length; }
  }
  return best;
};
