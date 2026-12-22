// The early script and next-page data: what a page can run and request before its module loads.
import type { ResourceDef, EarlyIR, NodeDef, Binding } from '../ir.js';
import { ownLang } from './declarations.js';
import { urlArrays } from './finish.js';
import { settingsOf, loadsLate, preloaded } from './bindings.js';
import { nsLocal } from './expr.js';
import { BUILTIN_CALL, memberNames, namesIn } from './code-text.js';
import { firstParams } from '../runtime/pages.js';
import { fieldsOnly } from './expr-queries.js';
import { parseExpression } from './parse.js';
import { shows } from './status-eval.js';
import { rootRel } from './component-files.js';
import { report } from './positions.js';
import type * as acorn from 'acorn';
import type { EarlyParts, CompiledParts, PrefetchParts } from './types.js';
import { inline } from './walk.js';
import { requestUrl } from './url-code.js';
import type { Compiler } from './compile.js';
import { EARLY_FORMATTERS, isContentNsModule, isPackageModule } from './markup-names.js';
import { startOf, strs } from './ir-pieces.js';

/**
 * The early chunk's bindings: outside `data-sn-for` templates and `<dialog>`s, reading only state fields whose
 * initial value needs no data (literal, helpers, `$locale`, persisted values), and no built-in
 * formatter or `$el`. A `data-sn-if` of that kind renders its branch, whose bindings follow the
 * same rule. Everything else waits for the page module, which takes the rendered DOM over.
 */
export function earlyParts(cx: Compiler): EarlyParts | null {
  const first = partsOf(cx, null);
  // (what a page has without a draw: `without`, one with nothing early but preloaded data)
  const plain = () => (!first ? null : first.without !== undefined ? first.without : strip(first));
  if (!first?.drawable?.length || !cx.opts.observe || cx.opts.draw === false) return plain();
  // the draw (docs/first-paint.md#the-draw): the same bindings once more, over the data of the resources the early file
  // requests, which it renders when their responses arrive, before the page module mounts
  const draw = partsOf(cx, new Set(first.drawable));
  if (!draw?.ir.dr || draw.pkgLeft) return plain();
  // a request's resource by name, for the ones the draw reads (the early file hands their data over by URL)
  const read = (n: string) => !!draw.ir.dr![n];
  const all = [...(first.ir.res ?? []).map((r, i) => (read(first.resNames![i]!) ? { ...r, n: first.resNames![i]! } : r)), ...first.preRes!.filter(([n]) => read(n)).map(([n, r]) => ({ ...r, n }))];
  const res = all.length ? all : undefined;
  // the embedded data the draw reads beside the requests', through the early page's scope: what only the draw reads too
  const emb = first.ir.emb || draw.ir.emb ? { ...first.ir.emb, ...draw.ir.emb } : undefined;
  // nothing for the head to do: the draw's file does it all (`EarlyParts.alone`), in an app without an early module. (Embedded
  // data that only the draw reads is left to the page module there.)
  const alone = first.without === null && !cx.opts.early?.module;
  if (alone && emb) return null;
  return {
    ...strip(first), ...(alone ? { alone: true as const } : {}), ir: { ...first.ir, ...(res ? { res } : {}), ...(emb ? { emb } : {}), ...(alone && draw.ir.path ? { path: draw.ir.path } : {}), ...(alone && draw.ir.urlArrays ? { urlArrays: draw.ir.urlArrays } : {}) },
    draw: {
      ir: { roots: draw.ir.roots, templates: draw.ir.templates, dr: draw.ir.dr, ...(draw.ir.cp ? { cp: draw.ir.cp } : {}) }, fns: draw.fns, helpers: draw.helpers, namespaces: draw.namespaces,
      ...(draw.formatters?.length ? { formatters: draw.formatters } : {}), ...(draw.renderers && Object.keys(draw.renderers).length ? { renderers: draw.renderers } : {}),
    },
  };
}

type Parts = EarlyParts & { drawable?: string[]; resNames?: string[]; preRes?: Array<[string, NonNullable<EarlyIR['res']>[number]]>; pkgLeft?: boolean; without?: EarlyParts | null };
const strip = (p: Parts): EarlyParts => { const { drawable: _d, resNames: _r, preRes: _p, pkgLeft: _k, without: _w, ...rest } = p; return rest; };

/**
 * The early parts (`draw` null), or the draw's (`draw`: the resources whose data it has): those resources' data and
 * status (`loading` false, `error` null, `loadedAt` set) are read at run time, as embedded data is, and rows and
 * choices over them render; nothing is requested.
 */
function partsOf(cx: Compiler, draw: Set<string> | null): Parts | null {
  const drawn = draw ?? new Set<string>();
  const usedDraw = new Set<string>();
  // for the draw: read beside drawn data (a calendar's week: the months kept loaded, else the week's own response), the
  // resources with a `for` are the empty lists they are as the page module mounts
  const fans = draw ? fansOf(cx) : new Set<string>(), usedFans = new Set<string>();
  const userHelpers = new Set(cx.opts.helpers.names);
  const BUILTIN = BUILTIN_CALL();
  // for requests: no formatter (their URLs and `when`s stay as before)
  const builtin = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!));
  // for bindings and state fields: the formatters the early file carries (EARLY_FORMATTERS) give the text the page module
  // writes at mount (the same functions over the same locale); `relative` reads the clock, which the early file has not
  const late = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!) && !EARLY_FORMATTERS.includes(m[1]!));
  // state fields known before data, by scope
  const fields = new Map<number, Map<string, string>>();
  // a resource with embedded data: its data is in the page, so bindings over it render early (rows too)
  const embedded = new Map(cx.resources.filter((r) => r.data != null).map((r) => [r.name, r]));
  const usedEmb = new Set<string>();
  let readsUrl = false;
  // resources whose state at mount the early file knows: no data yet, and loading if their `when` holds (`$meta.<name>.loading`,
  // `.error` and `.loadedAt`): not embedded, `each` or `call`, and a `when` the early file can evaluate. With `cache`, only in a tab
  // that has cached nothing (the early file checks): cached rows would be there at mount
  const pre = predictable(cx);
  for (const n of drawn) pre.delete(n);
  // embedded resources whose status at mount the build knows (`$meta.<name>.loading`, `.error`, `.loadedAt`): the embedded
  // payload is their first load (`loadedAt` the mount's time; a `file:` or `content:` constant's null), nothing loads at
  // mount and nothing failed. Not with `when` (falsy at mount, the payload is not stored), `paginate` (a `model` page
  // the URL names loads at mount), `each`, `call` or a stream (an event replayed at the takeover refreshes it)
  const fixed = new Map([...embedded].filter(([n, d]) => d.when == null && !d.paginate && !d.each && !d.call && !cx.page.fed.has(n)));
  const known = (deps: string[], status = true) => deps.every((d) => {
    if (d === '$locale') return true;
    // the clock, for the draw only: the page module evaluates each drawn binding again as it mounts, and writes what differs
    // (the day has changed since)
    if (d === '$now') return draw != null;
    // the URL: the browser knows it as the head is parsed
    if (d === '$url' || d.startsWith('$url.')) return (readsUrl = true);
    // with embedded or predictable data, any resource: one the early file cannot tell throws when it is read, which leaves
    // that binding to the page module (`($url.feed ? feed : articles)`)
    const r = /^\$r\.([^.]+)/.exec(d);
    if (r && drawn.has(r[1]!)) { usedDraw.add(r[1]!); return true; }
    if (r && fans.has(r[1]!)) { usedFans.add(r[1]!); return true; }
    if (r) { if (!embedded.size && !(status && pre.size)) return false; if (embedded.has(r[1]!)) usedEmb.add(r[1]!); return true; }
    // a status field, or the whole status (a `data-sn-let` of it); another resource's throws early
    const mt = /^\$meta\.([^.]+)(?:\.([^.]+))?$/.exec(d);
    if (mt && drawn.has(mt[1]!)) { usedDraw.add(mt[1]!); return mt[2] === undefined || ['loading', 'error', 'loadedAt'].includes(mt[2]); }
    if (mt) {
      if (!status) return false;
      // an embedded one: its data is read with the status (an empty placeholder throws early, and the page module loads it)
      const e = fixed.get(mt[1]!);
      if (e) { if (!e.fx) usedEmb.add(e.name); return ['loading', 'error', 'loadedAt'].includes(mt[2]!); }
      if (!pre.size) return false;
      // a field the early file knows, or the whole status (its pager and stream fields throw early)
      return mt[2] === undefined || ['loading', 'error', 'loadedAt'].includes(mt[2]);
    }
    const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
    const f = m ? fields.get(Number(m[1])) : undefined;
    if (!m || !f) return false;
    const st = cx.stateInits.find((x) => x.sid === Number(m[1]))!;
    return m[2] !== undefined ? f.has(m[2]) : f.size === st.fields.length;
  });
  for (const st of [...cx.stateInits].sort((a, b) => a.sid - b.sid)) {
    const f = new Map<string, string>();
    for (const x of st.fields) {
      // (a field over a resource's status is not: one that throws early takes its state's other fields with it)
      if (known(x.deps, false) && !late(x.code) && x.code.startsWith('($) => (')) f.set(x.key, x.code.slice('($) => ('.length, -1));
      else f.delete(x.key);
    }
    fields.set(st.sid, f);
  }
  // for requests also the clock and the URL: a URL computed from them early is the one the page
  // module computes (or the page module sends its own request), and no binding shows these fields
  const reqFields = new Map<number, Map<string, string>>();
  const knownReq = (deps: string[]) => deps.every((d) => {
    if (d === '$locale' || d === '$now' || d === '$url' || d.startsWith('$url.')) return true;
    const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
    const f = m ? reqFields.get(Number(m[1])) : undefined;
    if (!m || !f) return false;
    const st = cx.stateInits.find((x) => x.sid === Number(m[1]))!;
    return m[2] !== undefined ? f.has(m[2]) : f.size === st.fields.length;
  });
  for (const st of [...cx.stateInits].sort((a, b) => a.sid - b.sid)) {
    const f = new Map<string, string>();
    for (const x of st.fields) {
      if (knownReq(x.deps) && !builtin(x.code) && x.code.startsWith('($) => (')) f.set(x.key, x.code.slice('($) => ('.length, -1));
    }
    reqFields.set(st.sid, f);
  }
  const fns: string[] = [], index = new Map<string, number>();
  /**
   * A call of a helper the server runs, in a function of the early file: the let's wrapper and the call as the early
   * file's own (`$cw`, `$cq`: early.ts `cz`, which the early module makes over the page's compute placeholders), where
   * the page module reads them off its scope (`$.$w`, `$.$q`)
   */
  const computed = (code: string): string => {
    if (!code.includes('$.$q(')) return code;
    let ast: any;
    try { ast = parseExpression(code); } catch { return code; }
    const at: Array<[number, number, string]> = [];
    const visit = (n: any) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === '$' && (n.property.name === '$w' || n.property.name === '$q')) { at.push([n.start, n.end, n.property.name === '$w' ? '$cw' : '$cq']); return; }
      for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object') visit(v); }
    };
    visit(ast);
    for (const [a, b, t] of at.sort((x, y) => y[0] - x[0])) code = code.slice(0, a) + t + code.slice(b);
    return code;
  };
  /**
   * `$build` as the browser has it, written into a function of the early file: undefined (the page module's scope
   * answers so for a name it does not know; the early script's throws for one, and the binding would wait for the page
   * module: an `if` over `!$build && open` painted neither branch)
   */
  const noBuild = (code: string): string => {
    if (!code.includes('$.$build')) return code;
    let ast: any;
    try { ast = parseExpression(code); } catch { return code; }
    const at: Array<[number, number]> = [];
    const visit = (n: any) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === '$' && n.property.name === '$build') { at.push([n.start, n.end]); return; }
      for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object') visit(v); }
    };
    visit(ast);
    for (const [a, b] of at.reverse()) code = code.slice(0, a) + '(void 0)' + code.slice(b);
    return code;
  };
  const fn = (code: string) => { code = computed(noBuild(code)); let i = index.get(code); if (i === undefined) index.set(code, (i = fns.push(code) - 1)); return i; };
  /**
   * A binding over the resources the early file knows, with their state at mount written in: `[]` (null for one object)
   * for the data, `{ loading, error: null, loadedAt: null }` for the status, loading when the `when` holds. A resource
   * with `cache` checks first that this tab has cached nothing (else it throws, and the page module renders the binding).
   */
  /** the last `status()`'s code before its checks: the binding's value once they pass */
  let written = '';
  const status = (code: string): string => {
    let ast: acorn.Node;
    written = code;
    try { ast = parseExpression(code); } catch { return code; }
    const edits: Array<[number, number, string]> = [];
    const checks = new Set<number>(), reads = new Set<string>(), up = new Map<any, any>();
    const name = (m: any): string | null => (m.computed ? (m.property.type === 'Literal' && typeof m.property.value === 'string' ? m.property.value : null) : m.property.name);
    // `$.$meta.<name>` or `$.$r.<name>`, with `$` the function's parameter
    const at = (m: any, kind: string) => m?.type === 'MemberExpression' && m.object.type === 'MemberExpression' && !m.object.computed && m.object.object.type === 'Identifier'
      && m.object.object.name === '$' && m.object.property.name === kind ? name(m) : null;
    const visit = (n: any, parent: any) => {
      if (!n || typeof n.type !== 'string') return;
      const r = at(n, '$r'), mt = at(n, '$meta'), def = pre.get((r ?? mt)!), e = mt !== null ? fixed.get(mt) : undefined;
      if (e) {
        // an embedded resource's status at mount (above): `loading` false, `error` null, `loadedAt` null for a constant, else
        // the mount's time, which the build cannot write: `true` where only its truth counts (`!`, a `?:` test, the left of
        // `&&`, as the empty state's condition reads it). Any other read, or the whole status, is left as written: it throws
        // early, and the page module renders the binding
        const field = parent?.type === 'MemberExpression' && parent.object === n && !parent.computed ? parent.property.name : null;
        const gp = up.get(parent);
        const truth = gp && ((gp.type === 'UnaryExpression' && gp.operator === '!') || (gp.type === 'ConditionalExpression' && gp.test === parent)
          || (gp.type === 'LogicalExpression' && gp.operator === '&&' && gp.left === parent));
        const v = field === 'loading' ? 'false' : field === 'error' || (field === 'loadedAt' && e.fx) ? 'null' : field === 'loadedAt' && truth ? 'true' : null;
        if (v) { edits.push([parent.start, parent.end, v]); if (!e.fx) reads.add(e.name); }
        return;
      }
      if (def && (r !== null || mt !== null)) {
        // cached or prefetched rows would be there at mount: this resource's entries (its URL's literal start, its select
        // and total paths, as the cache and next-page data key them), checked once per binding (below). An entry without
        // data (no rows, a null object: a signed-out visitor's `{user: null}`) fills the resource with what is written in
        // here, and `loadedAt` stays null at mount, so it changes nothing: the binding stays early (otherwise a branch over
        // it renders at mount, after the first paint, in every tab that opened another page first)
        // without `cache`: its `sn:c:` entry only on Back or Forward (cache.ts), as a load's navigation type or a swap's mark says
        if (def.body == null) {
          const start = JSON.stringify(typeof def.src[0] === 'string' ? def.src[0] : '').slice(1, -1), end = `,${JSON.stringify(def.select ?? null)},${JSON.stringify(def.total ?? null)}]`;
          const none = JSON.stringify(def.key ? '[]' : 'null');
          // (the swap's mark only in an app with swaps: no other sets it)
          const kinds = def.cache != null ? '/^sn:[cp]:\\[/' : `(performance.getEntriesByType?.('navigation')[0]?.type == 'back_forward'${cx.opts.swap ? " || sessionStorage.getItem('sn:back') == location.href" : ''} ? /^sn:[cp]:\\[/ : /^sn:p:\\[/)`;
          checks.add(fn(`() => { for (const k of Object.keys(sessionStorage)) if (${kinds}.test(k) && k.includes(${JSON.stringify(start)}) && k.endsWith(${JSON.stringify(end)})) { let e; try { e = JSON.parse(sessionStorage.getItem(k)); } catch { throw 0; } if (!e || JSON.stringify(e.items) !== ${none} || e.total != null) throw 0; } }`));
        }
        // its API's token, when the operation needs it: with none stored the resource is loaded, empty, at mount (signed
        // out, `$meta.user.loadedAt && !user`), and not loading; the early file reads the storage the request layer reads
        const t = cx.needsToken.has(def.name) ? settingsOf(cx, def.name)?.t : undefined;
        const out = t ? `$so(${JSON.stringify(t.s)}, ${JSON.stringify(t.k)})` : null;
        const when = (def.when != null ? `!!f[${fn(cx.fns[def.when]!)}]($)` : 'true') + (out ? ` && !${out}` : '');
        if (r !== null) { edits.push([n.start, n.end, def.key || def.ls ? '[]' : 'null']); return; }
        const field = parent?.type === 'MemberExpression' && parent.object === n && !parent.computed ? parent.property.name : null;
        if (field === 'loading') { edits.push([parent.start, parent.end, `(${when})`]); return; }
        if (field === 'loadedAt' && out) { edits.push([parent.start, parent.end, `(${out} ? new Date() : null)`]); return; }
        if (field === 'error' || field === 'loadedAt') { edits.push([parent.start, parent.end, 'null']); return; }
        // the whole status (a `data-sn-let`, a helper): every field as it is at mount; a pager's or a stream's fields are not known
        // before then, and throw (the page module renders what reads them)
        const open = def.paginate || cx.page.fed.has(def.name);
        const at = out ? `${out} ? new Date() : null` : 'null';
        const make = fn(open
          ? `(l) => ({ loading: l, error: null, loadedAt: ${at}, get total() { throw 0; }, get live() { throw 0; }, get page() { throw 0; }, get pages() { throw 0; }, get from() { throw 0; }, get to() { throw 0; }, get hasPrev() { throw 0; }, get hasNext() { throw 0; } })`
          : `(l) => ({ loading: l, error: null, loadedAt: ${at}, total: null, live: null })`);
        edits.push([n.start, n.end, `f[${make}](${when})`]);
        return;
      }
      for (const k of Object.keys(n)) {
        if (k === 'start' || k === 'end' || k === 'type') continue;
        const v = n[k];
        if (Array.isArray(v)) for (const c of v) { up.set(c, n); visit(c, n); }
        else if (v && typeof v === 'object') { up.set(v, n); visit(v, n); }
      }
    };
    visit(ast, null);
    if (!edits.length) return code;
    let out = code;
    for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
    written = out;
    // a tab that has cached or prefetched rows of these: the binding throws, and the page module renders it; an embedded
    // resource's data, read first: a placeholder the server left empty throws, and the page module loads it
    const first = [...[...checks].map((i) => `f[${i}]()`), ...[...reads].map((n) => `$.$r${/^[A-Za-z_$][\w$]*$/.test(n) ? `.${n}` : `[${JSON.stringify(n)}]`}`)];
    return first.length ? `($) => (${first.map((x) => `${x}, `).join('')}(${out})($))` : out;
  };
  const templates: EarlyIR['templates'] = cx.templates.map(() => null);
  // a binding over a resource without data is early only when it reads a status the early file knows (a loading branch):
  // anything else of it reads data that is not there yet
  // (with embedded data on the page, as before: a binding may name another resource, which throws only if it is read,
  // `$url.feed ? feed : articles`; so too with the draw's data, where a resource not drawn reads as it is at mount)
  const statusOnly = (deps: string[]) => embedded.size > 0 || drawn.size > 0 || !deps.some((d) => { const r = /^\$r\.([^.]+)/.exec(d); return r && !embedded.has(r[1]!); })
    || deps.some((d) => { const m = /^\$meta\.([^.]+)/.exec(d); return !!m && pre.has(m[1]!); });
  /**
   * A use of a component with a script (its `cmp` binding, `[class, props, keys]`): the component, and its props as a
   * value function (`($) => ({ … })`); null for a ref's binding (`[state, name]`)
   */
  const cmpOf = (b: Binding) => {
    if (b.k !== 'cmp' || b.f === undefined) return null;
    const code = cx.fns[b.f]!;
    let e: any;
    try { e = (parseExpression(code) as any).body; } catch { return null; }
    if (e?.type !== 'ArrayExpression' || e.elements.length !== 3 || e.elements[0]?.type !== 'Identifier' || e.elements[1]?.type !== 'ObjectExpression') return null;
    const local = e.elements[0].name as string;
    const name = [...cx.scripts].find(([, x]) => x.local === local)?.[0];
    const file = name !== undefined ? cx.componentFiles.get(name) : null;
    if (!file) return null;
    return { name: name!, file, props: `($) => (${code.slice(e.elements[1].start, e.elements[1].end)})` };
  };
  /**
   * Whether a binding's function reads, on every path through it, a resource the early script cannot know: one without
   * embedded data that is not predictable (`$.$r.<name>`, `$.$meta.<name>`). The early scope throws there, so the binding
   * would never paint early: it is the page module's, with the templates, state and helpers only it needs. A read in one
   * branch only (`$url.feed ? feed : articles`, a `&&` or `||` right side, a callback) may not happen: that binding stays.
   */
  const alwaysThrows = (code: string): boolean => {
    let ast: any;
    try { ast = parseExpression(code); } catch { return false; }
    if (ast?.type !== 'ArrowFunctionExpression' || ast.params[0]?.type !== 'Identifier' || ast.params[0].name !== '$') return false;
    const unknown = (n: any) => {
      if (n.type !== 'MemberExpression' || n.object.type !== 'MemberExpression' || n.object.computed || n.object.object.type !== 'Identifier' || n.object.object.name !== '$') return false;
      const kind = n.object.property.name, name = n.computed ? (n.property.type === 'Literal' ? n.property.value : null) : n.property.name;
      if (typeof name !== 'string') return false;
      if (kind === '$r') return !embedded.has(name) && !pre.has(name) && !drawn.has(name) && !fans.has(name);
      if (kind === '$meta') return !fixed.has(name) && !pre.has(name) && !drawn.has(name);
      return false;
    };
    const must = (n: any): boolean => {
      if (!n || typeof n.type !== 'string') return false;
      if (unknown(n)) return true;
      // a field of a predictable object resource: null at mount (written in as such), so reading into it throws
      if (n.type === 'MemberExpression' && !n.optional && n.object.type === 'MemberExpression' && !n.object.computed && n.object.object.type === 'MemberExpression'
        && !n.object.object.computed && n.object.object.object.type === 'Identifier' && n.object.object.object.name === '$' && n.object.object.property.name === '$r') {
        const d = pre.get(n.object.property.name);
        if (d && !d.key && !d.ls) return true;
      }
      switch (n.type) {
        case 'ConditionalExpression': return must(n.test) || (must(n.consequent) && must(n.alternate));
        case 'LogicalExpression': return must(n.left);
        case 'ArrowFunctionExpression': case 'FunctionExpression': return false;
        case 'ChainExpression': return must(n.expression);
        case 'MemberExpression': return must(n.object) || (n.computed && !n.optional && must(n.property));
        case 'CallExpression': return must(n.callee) || (!n.optional && n.arguments.some(must));
        case 'SequenceExpression': return n.expressions.some(must);
      }
      for (const k of Object.keys(n)) {
        if (k === 'type' || k === 'start' || k === 'end') continue;
        const v = n[k];
        if (Array.isArray(v) ? v.some((c) => c && must(c)) : v && typeof v === 'object' && must(v)) return true;
      }
      return false;
    };
    return must(ast.body);
  };
  // a let that waits for a lazy helper module is not early (its module's arrival, `$lz.<i>`, is no dependency the early
  // file knows); one whose every call of such a helper is one the server runs is (`$.$q`, compute.ts): its result is
  // in the page or the let is `undefined`, early as at mount
  const deps = (b: Binding) => { const d = strs(b.d); return cx.fns[b.f!]!.includes('$.$z(') ? d : d.filter((x) => !x.startsWith('$lz.')); };
  // the draw calls a helper a package provides (a namespace or a re-export of one, `md.parse`) only where the build can
  // share the package's modules with it (`drawPackages`): bundled in, they would make the draw file as late as the page
  // module, which else renders those bindings
  const bare = isPackageModule;
  const { from = {}, namespaces: nss } = cx.opts.helpers;
  const pkg = drawn.size && !cx.opts.drawPackages ? [...cx.opts.helpers.names.filter((n) => from[n] && bare(from[n]!.module)),
    ...Object.entries(nss).flatMap(([ns, v]) => v.members.filter((m) => bare(v.from?.[m]?.module ?? v.module)).map((m) => nsLocal(ns, m)))] : [];
  // one such binding over drawn data, left to the page module, would move what the draw rendered after it when it fills at
  // mount (an article's body above its comments): then the page has no draw (`pkgLeft`)
  let pkgLeft = false;
  const fromPkg = (code: string, d: string[]) => {
    if (!pkg.length || !pkg.some(namesIn(code, pkg))) return false;
    if (d.some((x) => drawn.has(/^\$(?:r|meta)\.([^.]+)/.exec(x)?.[1] ?? ''))) pkgLeft = true;
    return true;
  };
  const value = (b: Binding) => !b.e && b.f !== undefined && statusOnly(deps(b)) && known(deps(b)) && !late(cx.fns[b.f]!) && !cx.painted.has(b) && !alwaysThrows(cx.fns[b.f]!)
    && !cx.fns[b.f]!.includes('$.$z(') && !fromPkg(cx.fns[b.f]!, deps(b));
  // a component's early renderer, where the use's props are known early: it fills the root, and the instance adopts it
  const eligible = (b: Binding) => (['text', 'attr', 'class', 'style', 'show', 'model', 'if', ...(embedded.size || drawn.size ? ['for', 'ch'] : [])].includes(b.k)
    || (b.k === 'cmp' && !!cmpOf(b)?.file.earlyDefault)) && value(b);
  /** the early renderers the page's early file imports: by local name, the module */
  const renderers: Record<string, string> = {};
  /**
   * SN543: a component whose script fills its root (the root has no content of its own) and that has no early
   * renderer, used where the early script renders (its props are known early, inside the page's roots or an early
   * branch or row): its content appears at mount, after the first paint, and moves what follows it
   */
  const unrendered = (b: Binding) => {
    const c = cmpOf(b);
    if (!c || c.file.early || !c.file.scriptFilled) return;
    // (asked without what `known` notes of the reads: nothing of this binding goes into the early file)
    const emb = [...usedEmb], dr = [...usedDraw], url = readsUrl, early = value(b);
    usedEmb.clear(); emb.forEach((n) => usedEmb.add(n)); usedDraw.clear(); dr.forEach((n) => usedDraw.add(n)); readsUrl = url;
    if (!early) return;
    // reported at the use's tag (the binding's site is the component's root)
    const root = cx.fnAt[b.f!]?.el, host = (root && cx.useOf.get(root)?.host) ?? root;
    if (host) report(cx, host, null, 'SN543', `\`<${c.name}>\` is filled by its script at mount, after the first paint, where the early script renders what is around it: its content moves what follows it`, 0, `give it an early renderer, \`${rootRel(cx, c.file.file).replace(/^\/?/, '/').replace(/\.html$/, '.early.ts')}\` (\`export default (root, props) => { … }\`), which the early script runs with the same props, or reserve its space with CSS`);
  };
  /**
   * A `data-sn-if` (without a `data-sn-else`) that the resources' state at mount closes, whether or not they load
   * (no data, not loading or loading): what the HTML shows already, so nothing to render early. One that reads
   * anything else (state, the URL) is evaluated as before.
   */
  const closedAtMount = (b: Binding) => {
    if (b.k !== 'if' || b.z !== undefined) return false;
    const names = [...new Set(strs(b.d).map((d) => /^\$(?:r|meta)\.([^.]+)/.exec(d)?.[1]).filter((n): n is string => !!n))];
    // any resource without embedded data: whether it loads at mount does not matter (both are tried), and one with cached
    // rows is the page module's either way
    const defs = names.map((n) => cx.resources.find((r) => r.name === n));
    // (one that needs a token may be loaded at mount: signed out)
    if (!names.length || defs.some((d) => !d || embedded.has(d.name) || drawn.has(d.name) || d.each || d.call || cx.needsToken.has(d.name))) return false;
    const data = Object.fromEntries(defs.map((d) => [d!.name, d!.key || d!.ls ? [] : null]));
    const code = cx.fns[b.f!]!;
    return shows(code, names, { loading: true }, [], data) === false && shows(code, names, { loading: false }, [], data) === false;
  };
  /** the page's persisted models, by the path each writes (`$s<n>.<field>`, or below a field, or an item's, a prop's) */
  const stored = [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)].flatMap((nd) => nd.b).filter((b) => b.k === 'model' && b.p !== undefined).map((b) => String(b.w?.[0]));
  /**
   * Whether what the page keeps in storage is followed: every persisted model writes a state's whole field. One that
   * writes anything else (a member of what a field holds, an item, a prop) writes where the build does not look, and
   * nothing on the page is taken to start as written.
   */
  const followed = stored.every((p) => /^\$s\d+\.[^.]+$/.test(p));
  const NONE = Symbol('not known');
  /**
   * The value a state field (`$s<n>.<field>`) starts with, in the early script and in the page module alike, when it
   * is a primitive (a string, a finite number, a boolean, null) that nothing stored can replace: its state is not
   * persisted, no persisted model writes it, and its initializer is that literal, or a value the build computed and
   * embedded (`$.$d(id)`), as the browser reads it back from its JSON. A primitive is no one else's to change through
   * a copy. NONE for anything else: an object or a list, a field computed in the browser, one that reads another, a
   * field its literal names more than once (`{ open: false, open: true }`, quoted or not: JavaScript keeps the last).
   */
  const startValue = (d: string): unknown => {
    const m = /^\$s(\d+)\.([^.]+)$/.exec(d);
    const st = m ? cx.stateInits.find((x) => x.sid === Number(m[1])) : undefined, xs = st?.fields.filter((y) => y.key === m![2]) ?? [], x = xs[0]!;
    if (!st || xs.length !== 1 || st.persist || stored.includes(d)) return NONE;
    const emb = /^\(\$\) => \(\$\.\$d\((\d+)\)\)$/.exec(x.code);
    let v: unknown = NONE;
    if (emb) { try { v = JSON.parse(cx.foldScripts.get(Number(emb[1]))!); } catch { return NONE; } } else {
      let ast: any;
      try { ast = parseExpression(x.code); } catch { return NONE; }
      const e = ast?.type === 'ArrowFunctionExpression' ? ast.body : null, neg = e?.type === 'UnaryExpression' && e.operator === '-' && e.argument.type === 'Literal' && typeof e.argument.value === 'number';
      if (neg) v = -e.argument.value; else if (e?.type === 'Literal' && !e.regex) v = e.value;
    }
    return v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : NONE;
  };
  /**
   * Whether a condition is false when the page starts, for every visitor: it is made of whole state fields, literals
   * and operators alone (`fieldsOnly`), each field starts with a primitive nothing stored can replace (`startValue`),
   * and over those values it evaluates false (here: operators over primitives, the same on any machine). Anything
   * else, an evaluation that throws included, is not known to be false.
   */
  const startsFalse = (code: string): boolean => {
    code = noBuild(code);
    const reads = followed ? fieldsOnly(code) : null;
    if (!reads) return false;
    const $: Record<string, Record<string, unknown>> = {};
    for (const d of reads) { const v = startValue(d), [s, f] = d.split('.') as [string, string]; if (v === NONE) return false; ($[s] ??= {})[f] = v; }
    // eslint-disable-next-line no-new-func -- build time only: literals, operators and the fields above (`fieldsOnly`)
    try { return !new Function('$', `"use strict"; return (${code})($);`)($); } catch { return false; }
  };
  /**
   * A `data-sn-if` (without a `data-sn-else`) whose condition is false when the page starts (`startsFalse`): the early
   * script would render nothing for it, and the page module mounts with it closed, so the binding is left out, with
   * the templates, functions and state fields only it needs. Anything else is kept.
   */
  const closedByState = (b: Binding) => b.k === 'if' && b.z === undefined && startsFalse(cx.fns[b.f!]!);
  /**
   * A `data-sn-if` (without a `data-sn-else`) whose condition, with the resources' state at mount written in (`status`),
   * reads nothing any more and is false (`user` on an API with a token: null signed out and while it loads): the early
   * script would render nothing, whether its checks pass or throw. Left out, with what the look added to the table.
   */
  const closedAsWritten = (b: Binding) => {
    if (b.k !== 'if' || b.z !== undefined) return false;
    const mark = fns.length;
    status(cx.fns[b.f!]!);
    for (const c of fns.splice(mark)) index.delete(c);
    // (a state field left in it is read off no scope, and throws: not closed)
    if (!fieldsOnly(written)) return false;
    // eslint-disable-next-line no-new-func -- build time only: literals and operators (`fieldsOnly`), nothing in scope
    try { return !new Function(`"use strict"; return (${written})();`)(); } catch { return false; }
  };
  /**
   * whether something that would be in the early file was left out because it would do nothing there (`closedByState`,
   * `closedAsWritten`, a request whose `when` is closed): a page with nothing else early keeps an early file, empty (below)
   */
  let left = false;
  /** a model with a stored value (`data-sn-persist`): the draw's state starts with it, as the head script's does and the page module's will */
  const keptModel = (b: Binding) => b.k === 'model' && b.p !== undefined;
  /**
   * Whether a binding reads what the draw brings: its own function, or one in a template it shows. The early pass wrote
   * every other binding of the page's top level, over the same scope: the draw would write the same again
   */
  const readsDrawn = (b: Binding, seen = new Set<number>()): boolean => strs(b.d).some((d) => drawn.has(/^\$(?:r|meta)\.([^.]+)/.exec(d)?.[1] ?? ''))
    || (b.k === 'if' ? [b.x, b.z] : b.k === 'for' ? [b.x] : b.c ?? []).some((x) => x !== undefined && !seen.has(x) && (seen.add(x), cx.templates[x]!.nodes.some((nd) => nd.b.some((y) => readsDrawn(y, seen)))));
  const list = (defs: NodeDef[]): NodeDef[] => {
    // a dialog's bindings wait until it opens (as in the runtime): nothing of a closed dialog is painted
    const bs = defs.map((nd) => (nd.dl || cx.lateNodes.has(nd) ? [] : nd.b.filter((b) => !draw || defs !== cx.roots || readsDrawn(b) || keptModel(b)).filter(eligible).filter((b) => !closedAtMount(b)).filter((b) => !(closedByState(b) || closedAsWritten(b)) || !(left = true))));
    // (reported once: by the early parts, not again by the draw's)
    if (!draw) for (const nd of defs) if (!nd.dl && !cx.lateNodes.has(nd)) for (const b of nd.b) unrendered(b);
    const keep = new Map<number, number>();
    defs.forEach((nd, i) => { if (nd.state !== undefined || bs[i]!.length) keep.set(i, keep.size); });
    if (defs === cx.roots) rootKeep = keep;
    const out: NodeDef[] = [];
    for (const [i, j] of keep) {
      const nd = defs[i]!, o: NodeDef = { tag: nd.tag, p: (nd.p ?? -1) >= 0 ? keep.get(nd.p!) ?? -1 : -1, b: [] };
      if (nd.id !== undefined) o.id = nd.id; else o.path = nd.path!;
      if (nd.state !== undefined) {
        // the init function once the fields the early bindings read are known (below)
        states.push(o);
        o.sid = nd.sid!;
        if (nd.persist) o.persist = nd.persist;
      }
      for (const b of bs[i]!) {
        // (its stored value only: the control has it from the head script)
        if (draw && defs === cx.roots && keptModel(b) && !readsDrawn(b)) { reads.push(...strs(b.w)); o.b.push({ k: 'model', a: fn(cx.fns[b.a!]!), p: b.p! }); continue; }
        reads.push(...strs(b.d), ...strs(b.w));
        const nb: Binding = { k: b.k, f: fn(status(cx.fns[b.f!]!)) };
        if (b.n !== undefined) nb.n = b.n;
        // (the setter is for a persisted model's stored value alone: `pm`)
        if (b.k === 'model' && b.p !== undefined) { nb.a = fn(cx.fns[b.a!]!); nb.p = b.p; }
        if (b.k === 'if') { nb.x = tpl(b.x!); if (b.z !== undefined) nb.z = tpl(b.z); }
        if (b.k === 'for') nb.x = tpl(b.x!);
        if (b.k === 'ch') nb.c = b.c!.map(tpl);
        // a component's early renderer: over its props alone (`n`: the module's local name in the early file)
        if (b.k === 'cmp') {
          const c = cmpOf(b)!, local = `$er$${c.name.replace(/-/g, '_')}`;
          nb.f = fn(status(c.props));
          nb.n = local;
          renderers[local] = c.file.early!;
        }
        o.b.push(nb);
      }
      out[j] = o;
    }
    return out;
  };
  const tpl = (x: number) => {
    if (!templates[x]) {
      const t = cx.templates[x]!;
      templates[x] = { nodes: [], ...(t.item ? { item: t.item, index: t.index ?? null } : {}), ...(t.w ? { w: 1 as const } : {}) };
      templates[x]!.nodes = list(t.nodes);
    }
    return x;
  };
  const states: NodeDef[] = [], reads: string[] = [];
  let rootKeep = new Map<number, number>();
  const roots = list(cx.roots);
  while (templates.length && templates[templates.length - 1] === null) templates.pop();
  // the resources the early file requests: `src` and `when` read only what is known early
  // (state, persisted values, `$url`, `$now`, helpers); not `call`, `each` or embedded data; a
  // paginated one: its first page, with the query parameters the pager sends for it
  // the APIs' request settings, once per page: each early request names its API's by index
  const as: NonNullable<EarlyIR['as']> = [], asAt = new Map<string, number>();
  const settings = (name: string) => {
    const x = settingsOf(cx, name);
    if (!x) return {};
    const k = JSON.stringify(x);
    let i = asAt.get(k);
    if (i === undefined) asAt.set(k, (i = as.push(x) - 1));
    return { a: i };
  };
  const res: NonNullable<EarlyIR['res']> = [];
  // by request, its resource; and the requests of preloaded resources, which only a draw that reads them sends (below)
  const resNames: string[] = [], preRes: Array<[string, NonNullable<EarlyIR['res']>[number]]> = [];
  let url = false;
  // the draw requests nothing: the early parts' requests bring its data
  const code = (i: number) => atStart(cx, cx.fns[i]!);
  if (!draw) for (const def of cx.resources) {
    // embedded signed out (`so`): requested early with the token, when one is stored (`r`: not without one)
    if (def.call || def.each || (def.data != null && !def.so) || !def.src.length || !knownReq(ownDeps(cx, def))) continue;
    // a URL the HTML preloads (see injectScript) leaves earlier than this file runs
    const pl = preloaded(cx, def);
    if (loadsLate(cx, def.name) || (pl && !pre.has(def.name))) continue;
    // another origin only when listed in `origins` (the runtime's allowlist, known at build time)
    const where = earlyOrigin(cx, def.src);
    if (!where) continue;
    const start = def.paginate?.start;
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(start != null ? [start] : [])].map(code);
    const scope = (def.scope ?? -1) < 0 ? -1 : rootKeep.get(def.scope!);
    if (scope === undefined || codes.some(builtin) || codes.some((c) => /\$(r|meta|el)\b/.test(c))) continue;
    // its `when` is false when the page starts (`startsFalse`): the early script would not send the request (`q` sends
    // only where `u()` is truthy), nor does the page module at mount; it requests it when the state lets it
    if (def.when != null && startsFalse(code(def.when))) { left = true; continue; }
    const entry = (): NonNullable<EarlyIR['res']>[number] => ({ src: def.src.map((x) => (typeof x === 'number' ? fn(code(x)) : x)), ...(def.when != null ? { when: fn(code(def.when)) } : {}), scope, ...(def.paginate ? { q: firstParams(def.paginate) } : {}), ...(def.paginate && start != null ? { sp: startOf(def.paginate, fn(code(start))) } : {}), ...(def.lo ? { lo: 1 as const } : {}), ...(where === 'listed' ? { xo: 1 as const } : {}), ...(settings(def.name)), ...(cx.needsToken.has(def.name) || def.so ? { r: 1 as const } : {}) });
    // a preloaded one: requested early only for a draw that reads it (the request takes the preload's response)
    if (pl) { preRes.push([def.name, entry()]); continue; }
    reads.push(...strs(def.deps));
    url ||= codes.some((c) => c.includes('$url'));
    res.push(entry());
    resNames.push(def.name);
  }
  let without: EarlyParts | null | undefined;
  if (!roots.some((n) => n.b.length) && !res.length && !cx.guard) {
    // nothing to run early. Where that is only because the build left out what would do nothing, the page keeps an early
    // file with nothing in it: what a build ties to a page having one stays as it was (its web fonts load after the
    // window's `load`, docs/first-paint.md#fonts-after-the-load; the page module waits for it as before)
    without = left ? { ir: { roots: [], templates: [] }, fns: [], helpers: [], namespaces: {} } : null;
    // (preloaded data, which a draw may render: `earlyParts` takes `without` when there is none)
    if (draw || !preRes.length) return without;
  }
  // only the state fields the early bindings read (and the fields those read): a field whose
  // initializer calls a heavy helper stays out of the early chunk unless something shown needs it
  const need = new Map<number, Set<string> | 'all'>();
  const add = (d: string) => {
    const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
    if (!m) return;
    const sid = Number(m[1]), cur = need.get(sid);
    if (cur === 'all') return;
    const st = cx.stateInits.find((x) => x.sid === sid)!;
    const keys = m[2] === undefined ? st.fields.map((x) => x.key) : [m[2]];
    const set = cur ?? new Set<string>();
    need.set(sid, m[2] === undefined ? 'all' : set);
    for (const k of keys) {
      if (set.has(k)) continue;
      set.add(k);
      for (const x of st.fields) if (x.key === k) x.deps.forEach(add);
    }
  };
  reads.forEach(add);
  for (const o of states) {
    const f = reqFields.get(o.sid!)!, n = need.get(o.sid!);
    const keep = [...f].filter(([k]) => n === 'all' || n?.has(k));
    const code = `($) => ({ ${keep.map(([k, code]) => `${JSON.stringify(k)}: (${code})`).join(', ')} })`;
    o.state = fn(code);
    // written here, from the state's fields: each maps to its field in `data-sn-state`
    const at = cx.stateAt.get(o.sid!);
    if (at) cx.earlySites.set(code, { ...at.site, parts: keep.map(([k, c]) => ({ code: `${JSON.stringify(k)}: (${c})`, site: at.fields.get(k) ?? null })) });
  }
  // the helpers and namespace members the early functions call
  const calls = namesIn(fns.join('\n'), [...cx.opts.helpers.names, ...EARLY_FORMATTERS, ...memberNames(cx.opts.helpers.namespaces)]);
  const helpers = cx.opts.helpers.names.filter((n) => calls(n));
  // the built-in formatters the early functions call, and only those: the page's early file bundles each
  const formatters = EARLY_FORMATTERS.filter((n) => !userHelpers.has(n) && calls(n));
  const namespaces: Record<string, string[]> = {};
  for (const [ns, { members }] of Object.entries(cx.opts.helpers.namespaces)) {
    const used = members.filter((m) => calls(nsLocal(ns, m)));
    if (used.length) namespaces[ns] = used;
  }
  const ir: EarlyIR = { roots, templates };
  // helpers the server runs, called early: the page's compute placeholders, which the early file reads
  if (fns.some((c) => c.includes('$cq(')) && cx.computeJobs.length) ir.cp = cx.computeJobs.map((j) => [j.id, j.i, j.name]);
  if (usedEmb.size) ir.emb = Object.fromEntries([...usedEmb].map((n) => [n, { id: embedded.get(n)!.data!, select: embedded.get(n)!.select ?? null, ...(embedded.get(n)!.ls ? { ls: 1 as const } : {}), ...(embedded.get(n)!.so ? { t: settingsOf(cx, n)!.t! } : {}) }]));
  if (res.length) ir.res = res;
  if (as.length) ir.as = as;
  // the page needs a session: the early script sends a visitor with no token to sign in before anything paints
  if (cx.guard) {
    const g = cx.guard;
    ir.si = { t: g.t, i: g.i, ...(g.f != null ? { f: fn(cx.fns[g.f]!) } : {}) };
    if (g.f != null) readsUrl = true;
  }
  if ((url || readsUrl) && cx.pathList.length) ir.path = cx.pathList;
  const arrays = urlArrays(cx);
  if ((url || readsUrl) && arrays.length) ir.urlArrays = arrays;
  // an app that sets no locale: the page's literal `<html lang>`, for the formatters and `$locale` (`$lang`)
  const lang = ownLang(cx);
  if (usedDraw.size) ir.dr = Object.fromEntries([...[...usedFans].map((n) => [n, { e: 1 as const }] as const), ...[...usedDraw].map((n) => { const d = cx.resources.find((r) => r.name === n)!; const t = cx.needsToken.has(n) ? settingsOf(cx, n)?.t : undefined; return [n, { select: d.select ?? null, ...(d.key || d.ls ? { ls: 1 as const } : {}), ...(t ? { t: [t.s, t.k] as ['l' | 's', string] } : {}) }] as const; })]);
  const out = { ir, fns, helpers, namespaces, ...(formatters.length ? { formatters } : {}), ...(Object.keys(renderers).length ? { renderers } : {}), ...(lang ? { lang } : {}) };
  if (draw) return pkgLeft ? { ...out, pkgLeft } : out;
  // the resources a draw can have the data of: the ones requested early whose state at mount is predictable, and preloaded ones.
  // Over state too: a field may have another value at mount than its first one (a persisted one written meanwhile, an
  // embedded resource's `then`), but the drawn data is handed over by URL, so the page module takes none of it then
  const can = predictable(cx, true), drawable = [...resNames, ...preRes.map(([n]) => n)].filter((n) => can.has(n));
  return { ...out, resNames, preRes, drawable, ...(pkgLeft ? { pkgLeft } : {}), ...(without !== undefined ? { without } : {}) };
}

/** the resources with a `for` (docs/resources.md#fan-out-with-for): empty lists as the page module mounts, since a source's items come when it has answered */
const fansOf = (cx: Compiler) => new Set(cx.resources.filter((r) => r.each && r.data == null).map((r) => r.name));
/** a function of a request (its URL, its `when`) as the page module first evaluates it: those lists written in as empty */
const atStart = (cx: Compiler, code: string) => { const fans = fansOf(cx); return fans.size ? code.replace(/\$\.\$r\.([\w$]+)/g, (m, n) => (fans.has(n) ? '[]' : m)) : code; };
/** what a request then reads: its dependencies but for those lists */
const ownDeps = (cx: Compiler, def: ResourceDef) => { const fans = fansOf(cx); return strs(def.deps).filter((d) => !fans.has(/^\$r\.([^.]+)/.exec(d)?.[1] ?? '')); };

/**
 * The resources whose state when the page module mounts the early file can tell: no data, loading
 * if their `when` holds. Not embedded, `each` or `call`; a `when` only over what the early file
 * knows (`$url`, `$now`, `$locale`, helpers but the built-in formatters; not state, but with `state`),
 * in a scope the early file has.
 */
export function predictable(cx: Compiler, state = false): Map<string, ResourceDef> {
  const out = new Map<string, ResourceDef>();
  const userHelpers = new Set(cx.opts.helpers.names);
  const builtin = (code: string) => [...code.matchAll(BUILTIN_CALL())].some((m) => !userHelpers.has(m[1]!));
  for (const def of cx.resources) {
    if (def.call || def.each || def.data != null || cx.embedded.has(def.name)) continue;
    // its URL and its `when` (and the page it starts at) over what the early file knows: then its load starts at mount
    // exactly when the `when` holds. Not state (its fields at mount may differ from their first values) unless asked for, nor another
    // resource (its data is not there at mount: the load waits for it)
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => (state ? atStart(cx, cx.fns[i]!) : cx.fns[i]!));
    if (codes.some((c) => builtin(c) || /\$(r|meta|el)\b/.test(c))) continue;
    if (!(state ? ownDeps(cx, def) : strs(def.deps)).every((d) => d === '$now' || d === '$locale' || d === '$url' || d.startsWith('$url.') || (state && /^\$s\d/.test(d)))) continue;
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
  for (const def of cx.resources) {
    if (def.call || def.each || def.data != null || def.body != null || !def.src.length) continue;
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
  return { path: cx.pathList, res, fns, helpers: cx.opts.helpers.names.filter(calls), namespaces, uses: [...puses].sort(), ...(arrays.length ? { a: arrays } : {}), ...(cx.remember ? { m: [cx.remember.cookie, cx.remember.names.join(' ')] as [string, string] } : {}), ...(g ? { g } : {}) };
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
