// What another page can request for this one before it is opened (`prefetchParts`, `firstPrefetch`), the resources
// whose state at mount the build can tell (`predictable`), and whether a resource's URL may be requested before the
// page's code (`earlyOrigin`): the request analyses both back ends use (split from early-parts.ts, main's early script).
import type { ResourceDef } from '../ir.js';
import { urlArrays } from './finish.js';
import { settingsOf, loadsLate, preloaded } from './bindings.js';
import { nsLocal } from './expr.js';
import { BUILTIN_CALL, memberNames, namesIn } from './code-text.js';
import { firstParams } from '../shared/pages.js';
import type { CompiledParts, PrefetchParts } from './types.js';
import { inline } from './walk.js';
import { requestUrl } from './url-code.js';
import type { Compiler } from './compile.js';
import { isContentNsModule } from './markup-names.js';
import { startOf, strs } from './ir-pieces.js';

/**
 * The resources whose state when the page module mounts the early file can tell: no data, loading
 * if their `when` holds. Not embedded, `each` or `call`; a `when` only over what the early file
 * knows (`$url`, `$now`, `$locale`, helpers but the built-in formatters; not state),
 * in a scope the early file has.
 */
export function predictable(cx: Compiler): Map<string, ResourceDef> {
  const out = new Map<string, ResourceDef>();
  const userHelpers = new Set(cx.opts.helpers.names);
  const builtin = (code: string) => [...code.matchAll(BUILTIN_CALL())].some((m) => !userHelpers.has(m[1]!));
  for (const def of cx.resources) {
    if (def.call || def.each || def.data != null || cx.embedded.has(def.name)) continue;
    // its URL and its `when` (and the page it starts at) over what the early file knows: then its load starts at mount
    // exactly when the `when` holds. Not state (its fields at mount may differ from their first values), nor another
    // resource (its data is not there at mount: the load waits for it)
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => cx.fns[i]!);
    if (codes.some((c) => builtin(c) || /\$(r|meta|el)\b/.test(c))) continue;
    if (!strs(def.deps).every((d) => d === '$now' || d === '$locale' || d === '$url' || d.startsWith('$url.'))) continue;
    out.set(def.name, def);
  }
  return out;
}

/**
 * After the walk (`prefetchLater`): this page's description's `prefetch` (`finishPage`'s, `prefetchOff` or
 * `prefetchParts()`), or why it is not known yet: a page that needs a session has its guard from `finishPage`
 */
export function firstPrefetch(cx: Compiler): NonNullable<CompiledParts['firstPrefetch']> {
  if (cx.signedIn) return { why: 'a page that needs a session' };
  return { parts: cx.prefetchOff ? null : prefetchParts(cx) };
}

/**
 * The resources another page can request for this one before it is opened: a `src` and `when`
 * that read only `$url`, constants and the app's helpers (no state, resources, clock, formatters
 * or messages); not `for`, `call`, `method="POST"` or embedded data. A paginated one at the page its
 * first load requests: the first, or with `model` (paginate) the one the URL names (a `$url` read too).
 */
export function prefetchParts(cx: Compiler): PrefetchParts | null {
  const userHelpers = new Set(cx.opts.helpers.names);
  const BUILTIN = BUILTIN_CALL();
  const builtin = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!));
  const messages = Object.entries(cx.opts.helpers.namespaces).filter(([, v]) => isContentNsModule(v.module)).map(([k]) => k);
  const fns: string[] = [], index = new Map<string, number>();
  const fn = (code: string) => { let i = index.get(code); if (i === undefined) index.set(code, (i = fns.push(code) - 1)); return i; };
  const res: PrefetchParts['res'] = [];
  const puses = new Set<string>();
  // the next back end's inline script reads the same list (one analysis): its API's settings, its token rule, whether
  // the HTML preloads it or it waits for the page's code (main's rules, `preloaded` and `loadsLate`)
  const next = cx.opts.backend === 'next';
  const as: NonNullable<PrefetchParts['as']> = [], asAt = new Map<string, number>();
  const nextOf = (def: ResourceDef): Partial<PrefetchParts['res'][number]> => {
    const x = settingsOf(cx, def.name);
    let a: number | undefined;
    if (x) { const k = JSON.stringify(x); a = asAt.get(k); if (a === undefined) asAt.set(k, (a = as.push(x) - 1)); }
    const p = !def.lo && preloaded(cx, def), l = !p && (!!def.lo || loadsLate(cx, def.name) || !earlyOrigin(cx, def.src));
    // (an optional token's signed-out answer, embedded: requested only with a token stored, the signed-in answer, as
    // main's early file; `r`)
    return { n: def.name, ...(a !== undefined ? { a } : {}), ...(cx.needsToken.has(def.name) || def.so ? { r: 1 as const } : {}), ...(p ? { p: 1 as const } : {}), ...(l ? { l: 1 as const } : {}) };
  };
  for (const def of cx.resources) {
    if (def.call || def.each || (def.data != null && !(next && def.so)) || def.body != null || !def.src.length) continue;
    if (!strs(def.deps).every((d) => d === '$url' || d.startsWith('$url.'))) continue;
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : [])].map((i) => cx.fns[i]!);
    if (codes.some((c) => /\$\.\$(?!url\b)/.test(c) || builtin(c) || messages.some((m) => c.includes(`${m}$`)))) continue;
    // its URL as code over the link's `$url` (its `when` first: false, nothing is requested), the first page's
    // parameters in it as in the early file
    const vals: string[] = [];
    for (const x of def.src) if (typeof x === 'number') vals[x] = inline(cx, x);
    const sp = def.paginate?.start != null ? startOf(def.paginate, 0) : null;
    let u = requestUrl(def.src, vals, def.paginate ? firstParams(def.paginate) : undefined, sp ? { ...sp, code: inline(cx, def.paginate!.start!) } : undefined, puses);
    if (def.when != null) u = `${inline(cx, def.when)} && ${u}`;
    res.push({
      u: fn(`($) => ${u}`),
      ...(def.select != null ? { i: def.select } : {}), ...(def.total != null ? { t: def.total } : {}), ...(def.key ? { k: 1 as const } : {}),
      ...(def.paginate ? { q: firstParams(def.paginate) } : {}),
      ...(sp ? { sp: { k: sp.k, s: sp.s, ...(sp.o ? { o: sp.o } : {}) } } : {}),
      ...(next ? nextOf(def) : {}),
    });
  }
  if (!res.length) return null;
  const calls = namesIn(fns.join('\n'), [...memberNames(cx.opts.helpers.namespaces), ...cx.opts.helpers.names]);
  const namespaces: Record<string, string[]> = {};
  for (const [ns, { members }] of Object.entries(cx.opts.helpers.namespaces)) {
    const used = members.filter((m) => calls(nsLocal(ns, m)));
    if (used.length) namespaces[ns] = used;
  }
  const arrays = urlArrays(cx);
  // a page that needs a session: a signed-out visitor is sent on from it, so its data is not requested ahead
  const g = cx.guard ? { t: cx.guard.t, ...(cx.guard.f != null ? { f: fn(cx.fns[cx.guard.f]!) } : {}) } : null;
  return { path: cx.pathList, res, fns, helpers: cx.opts.helpers.names.filter(calls), namespaces, uses: [...puses].sort(), ...(arrays.length ? { a: arrays } : {}), ...(g ? { g } : {}), ...(as.length ? { as } : {}) };
}

/**
 * whether a resource's literal `src` may be requested before the page module: same-origin, or a listed origin. The
 * early file requests it with no check of its origin at runtime: its literal start fixes it (a value is encoded, so
 * it cannot start another `/` or `\`, nor go on with the host), as URL parsers read it (tabs and newlines dropped)
 */
export function earlyOrigin(cx: Compiler, src: ResourceDef['src']): 'same' | 'listed' | null {
  const head = typeof src[0] === 'string' ? src[0].replace(/[\t\n\r]/g, '') : '';
  // (`/` alone before a value is not enough: an empty value and a `/` after it would make `//host`)
  if (src.length === 1 ? /^\/(?![/\\])/.test(head) : /^\/[^/\\]/.test(head)) return 'same';
  const m = /^https?:\/\/[^/?#\\]+(?=[/?#\\])/i.exec(head);
  if (!m) return null;
  const origin = new URL(m[0]).origin;
  if ((cx.opts.origins ?? []).some((o) => { try { return new URL(o).origin === origin; } catch { return false; } })) return 'listed';
  cx.unlisted.add(origin);
  return null;
}
