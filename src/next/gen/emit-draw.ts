// The draw module (docs/proposals/next-backend.md §2.3, decision D-draw): a page's first frame as straight-line DOM
// code, from the same plan the paint pass runs (the IR, the page's functions, the same template HTML as the module's
// `T`). It reads the first frame's data (state inits, `$url`, embedded resource data), clones the templates and writes
// their values with dom.ts's value writers (what the paint pass writes, compared the same way), with no scope objects
// of the runtime, effects, marks or list reconciliation: a branch is the template its condition picks, a list a loop
// over its items. Each template instance it clones is recorded in creation order (`sn$q`: flat, `t, first, last` per
// instance: the template id and the instance's first and last top-level node, in the paint pass's clone order), so the runtime's paint pass adopts the
// drawn nodes in place of cloning (CONTRACT.md "The draw module").
//
// What it does not cover gives no draw module (`Draw.code` null, `Draw.reason` saying what): the page keeps its paint
// pass alone. test/next/gen/draw.test.ts compares the drawn DOM with the paint pass's, byte for byte, for every fixture.
import type * as acorn from 'acorn';
import { runtimeApi, type ApisDef } from '../../compiler/apis.js';
import { parseExpression } from '../../compiler/parse.js';
import { BAD_KEY } from '../../shared/keys.js';
import { STYLE_BAD } from '../../shared/safe.js';
import type { Binding, NodeDef, ResourceDef } from '../../ir.js';
import type { Cx } from './emit-dom.js';
import { NAME_START, type Imports } from './imports.js';
import { takesAhead, tokenApi, urlStart } from './emit-res.js';
import { SUBMIT_MARK } from './tpl-html.js';
import { modelsFirst, persistedModels, statesOf } from './kept.js';
import type { PersistedFact } from './branches.js';

/** A page's draw module, or why it has none. */
export interface Draw {
  /** the module (see `DrawIn.format`), or null: the page keeps its paint pass alone */
  code: string | null;
  /** why there is none */
  reason?: string;
  /** the templates the module holds (its `T`, `self.sn$T`): the first frame's, by id */
  ids?: number[];
  /** it runs a component's early renderer (CONTRACT.md "Draw pass" 13) */
  r?: true;
  /**
   * SN551: the module paints nothing, and would paint the uses with `data-sn-early="off"` (`NodeDef.lt`) without the
   * attribute: their tags (`lateOnly`)
   */
  late?: string[];
  /** the functions it inlined, as it wrote them (gen/map.ts `drawSources`: the source map finds them as it finds a function) */
  texts?: DrawText[];
  /**
   * the module shows none of the page's content (`bare`): it draws no template, runs no early renderer, holds no
   * placeholder, and its writes into the HTML's own elements read no data it has (only state and loading flags)
   */
  bare?: true;
}

/**
 * A function the draw module inlined (`fns[i]`'s body with its scope's name for `$`): `text`, as written; `from`, where
 * the body starts in the function; `subs`, where in the body each `$` was replaced by `sc`.
 */
export interface DrawText { i: number; text: string; from: number; subs: number[]; sc: string }

/** What the draw emitter reads (gen/index.ts gives it). */
export interface DrawIn {
  ir: Cx['ir'];
  fns: string[];
  /** template HTML by id, as the page module's `T` (null: a template the page cannot render) */
  templates: Array<string | null>;
  im: Imports;
  name(base: string): string;
  apis?: ApisDef | null;
  /** the imports and declarations of what functions `used` call (gen/index.ts `imports`), into `im` */
  calls(used: number[]): string[];
  /** setup lines before the resources (`$lang`), written with `im` */
  setup: string[];
  /** the page's language (a build per locale): ordered resources sort strings in it, as res.ts in the app's locale */
  lang?: string;
  /**
   * the app sets a locale source itself (`configure({ locale })`, compiler `appLocale`): `$locale` at mount is the
   * runtime's, not `lang`
   */
  appLocale?: boolean;
  /** with `appLocale`: the built-in formatters the page calls (`date`, `number`...), which read that source too */
  formatters?: string[];
  /** `module`: `export default function draw(root)`; `function`: a body that returns it (`new Function('sn$im', code)`) */
  format: 'module' | 'function';
  /** the resources the page's early code requests (gen/inline.ts `EarlyHead.early`): their data may come
   * before the draw or after it (rt/handover.ts), so the first frame does not know them; the module draws their
   * responses as they come (CONTRACT.md "Draw pass" 11) */
  early?: string[];
  /** the page's CSS branches are in its HTML (`[data-sn-v]`): removed first, as the mount's `unvary()` */
  unvary?: boolean;
  /**
   * persisted facts (branches.ts `persistedFacts`, CONTRACT.md §3.2): set on `<html>` by the module's top level, before
   * the body parses, when one of the anchor's persist keys is stored and its condition holds over the stored state
   */
  pfacts?: PersistedFact[];
  /**
   * a build's early code (gen/inline.ts `EarlyHead.script`), in the head file that runs before the module (CONTRACT.md
   * "Draw pass" 12); `si`: it sends a signed-out visitor to sign in (`self.sn$si`), so the drawing's own guard only
   * reads that flag
   */
  pre?: { si: boolean };
  /**
   * the CSS branches' held placeholders (branches.ts `Branches.holds`, `[data-sn-h="<id>"]`): each removed once its
   * anchor's condition `f` holds or its resources `res` are no longer loading, as the mount's `hold()` (a drawing again
   * tests them again)
   */
  holds?: Array<{ id: number; f: number; res: string[] }>;
  /** next-page data on (GenOpts.ahead): a resource that takes what another page prefetched (rt/res-ahead.ts) draws it */
  ahead?: true | readonly string[];
  /**
   * the components' early renderers (`<name>.early.ts` with a default export, compiler `CompiledParts.scripts`): the
   * module by the local name of the component's class in the page's functions; the draw runs one where it draws a use
   * (CONTRACT.md "Draw pass" 13), so only a page that draws such a use bundles it
   */
  renderers?: Record<string, string>;
}

class Skip extends Error {}

/** Stops the draw emitter: the page gets no draw module, `what` the reason. */
export const skipDraw = (what: string): never => { throw new Skip(what); };

const lit = (v: unknown) => JSON.stringify(v);
/** `draw`'s own local names (its helpers, the make functions' parameters) */
const LOCALS = new Set(['R', 'K', 'A', 'S', 'Q', 'C', 'L', 'W', 'E', 'PR', 'PK', 'r', 'w', 'pr', 'sel', 'root', 'n', 'z', 'ns', 'xs', 'a', 't', 'f', 'i', 'x', 'ii', 'v', 'j', 's', 'k', 'h', 'b', 'o', 'u', 'meta', 'empty', 'url', 'tok', 'g', 'q', 'c']);
/** the scope `$` itself as a value (`f($)`, `[...$]`), not a read of one of its names (`$.n`) */
const WHOLE = new RegExp(`${NAME_START}\\$(?![\\w$.])`);
/**
 * Whether a URL attribute's value always starts with a literal that settles its scheme: a path, query or fragment
 * (no scheme: the document's, as dom.ts setAttr's check reads it) or an allowed scheme. The value is the literal, or the
 * literal `+` more, or a template literal whose text starts so: the check would always pass.
 */
export function safeStart(fn: string): boolean {
  let body = fn.replace(/^\(\$\) =>\s*/, '').trim();
  const bare = (x: string) => x.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (q) => q[0]!.repeat(q.length));
  // (outer parentheses around the whole value)
  for (;;) {
    const x = bare(body);
    if (x[0] != '(') break;
    let d = 0, end = -1;
    for (let i = 0; i < x.length; i++) { if (x[i] == '(') d++; else if (x[i] == ')' && !--d) { end = i; break; } }
    if (end != x.length - 1) break;
    body = body.slice(1, -1).trim();
  }
  // (one value at the top level: no conditional, logical, comma or assignment there)
  const x = bare(body);
  let d = 0;
  for (let i = 0; i < x.length; i++) {
    const c = x[i]!;
    if ('([{'.includes(c)) d++;
    else if (')]}'.includes(c)) d--;
    else if (!d && (/[|&,=]/.test(c) || (c == '?' && x[i + 1] != '.'))) return false;
  }
  const m = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*(\+|$)/.exec(body) ?? /^`((?:[^`\\$]|\\.)*)/.exec(body);
  if (!m) return false;
  const text = m[0][0] == '`' ? m[1]! : m[1]!.slice(1, -1);
  return /^(\/|\?|#|\.\.?\/|(?:https?|mailto|tel):)/i.test(text);
}
/** the bindings that write a value (not a branch, list, handler or component) */
const VALUE = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'model']);
/** dom.ts setAttr's URL attributes (srcset apart) */
const URL_ATTR = /^(href|src|action|formaction|poster|cite|data|ping|xlink:href)$/;
/** the events a visitor can cause before the runtime: the app's own (custom) events cannot fire yet */
const NATIVE = new Set(['click', 'dblclick', 'auxclick', 'contextmenu', 'toggle', 'beforetoggle', 'input', 'beforeinput', 'change', 'close', 'cancel', 'submit', 'reset', 'keydown', 'keyup', 'keypress', 'focus', 'blur', 'focusin', 'focusout', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'paste', 'cut', 'copy', 'drop', 'dragstart', 'wheel', 'scroll', 'select', 'invalid', 'load', 'error', 'command']);

/**
 * The draw module of a page, or null with the reason. The module's function `draw(root = document)` draws into the
 * page's roots under `root` and returns the instances it drew (also `globalThis.sn$q`).
 */
/**
 * Whether a function reads the time the draw writes: `$now`, a `$meta` object whole (`$meta.x`, `$meta`: a helper's
 * argument), or `loadedAt` other than as a test (`!…`, `… &&`, `… ?`, `… == null`: whether it loaded, not when).
 */
const readsClock = (f: string): boolean => /\$\.\$now\b|\$\.\$meta(?:\.[\w$]+|\[[^\]]+\])?(?!\s*\??\.[\w$]|[\w$[])/.test(f)
  || /(?<!![\w$.?[\]"'\s]*)\??\.loadedAt\b(?!\s*(?:&&|\?(?!\.)|[!=]==?\s*null\b))/.test(f);

export function emitDraw(d: DrawIn): Draw {
  try {
    const ids: number[] = [], late: string[] = [], texts: DrawText[] = [], nil: boolean[] = [];
    const code = emit(d, ids, late, texts, nil);
    return { code, ids, ...(nil[0] ? { bare: true as const } : {}), ...(code.includes('.snE = 1') ? { r: true as const } : {}), ...(late.length ? { late } : {}), ...(texts.length ? { texts } : {}) };
  } catch (e) {
    if (e instanceof Skip) return { code: null, reason: e.message };
    throw e;
  }
}

function emit(d: DrawIn, out: number[], lateOut: string[], texts: DrawText[], nil: boolean[]): string {
  const { ir, im } = d;
  // (a use's `cmp` binding with an early renderer: in the draw, its props alone, the class left out)
  const rs = renderersOf(d), fns = rs.size ? d.fns.map((f, i) => rs.get(i)?.f ?? f) : d.fns, rn = new Map<string, string>();
  const no = (what: string): never => { throw new Skip(what); };
  // (server-event streams are not generated by the next back end yet (gen/index.ts `pageLater`): the paint pass has
  // none, nor does the draw)
  // `$locale` (locale.ts: the app's source, `configure({ locale })`, else the page's `$lang`): the page's language when
  // the app sets no source and the page has one (the runtime's `$lang` then); else unknown before the runtime (the
  // app's config module is the first-render file's), and a binding that reads it is the runtime's (`out`, as a
  // component use with `data-sn-early="off"`); any other code that reads it (a state's init, a resource) gives no draw
  // (with the app's source the built-in formatters read it too: a call of one is the runtime's as well)
  const fmt = d.appLocale && d.formatters?.length ? new RegExp(`${NAME_START}(?:${d.formatters.join('|')})\\(`) : null;
  const readsLocale = (i: number | undefined) => i != null && (/\$\.\$locale\b/.test(fns[i]!) || !!fmt?.test(fns[i]!));
  const locale = d.appLocale ? undefined : d.lang;
  const dom = (n: string) => im.rt('dom', n);
  const used = new Set<number>();
  const F = (i: number) => { used.add(i); let n = fname.get(i); if (!n) fname.set(i, (n = d.name(`f${i}`))); return n; };
  // module-level names avoid every identifier of the page's functions (they are module-level too); the draw
  // function's own locals cannot shadow what those read
  const L: Record<string, string> = { R: 'R', K: 'K', A: 'A', S: 'S', Q: 'Q', C: 'C', L: 'L', W: 'W', E: 'E', PR: 'PR', PK: 'PK' };
  // (module-level with persisted facts: names that avoid the page's)
  if (d.pfacts?.length) { L.PR = d.name('PR'); L.PK = d.name('PK'); }
  for (const n of ['put', 'tx', 'ta', 'tc', 'tv', 'ts', 'tk', 'tu', 'sch', 'X', 'T', 'M', 'c', 'fw', 'so', 'at', 'col', 'same', 'path', 'draw', 'done', 'go', 'ee', 'er', 'rd']) L[n] = d.name(n);
  const fname = new Map<number, string>();
  // (only what the first frame can render: firstFrame)
  // (the early resources it draws: not one whose data shows a component's script, `cmpGated`)
  const gated = d.early?.length ? cmpGated(ir, fns) : new Set<string>(), early = new Set((d.early ?? []).filter((n) => !gated.has(n)));
  const frame = (late: boolean) => firstFrame(ir, fns, (t) => d.templates[t] != null, (r) => { const t = r.call || r.body != null ? null : token(d, r); return !!t && tokenNeed(d, r, t) !== false; }, early, (b) => locale == null && readsLocale(b.f), late);
  const { ids, skip, decided, deep, waits } = frame(true), helpers = new Set<string>();
  // (a use whose props read a resource the first frame knows is loading: its renderer never runs in the draw (`cr`
  // leaves the root to the runtime), so the draw neither calls nor bundles it)
  for (const [f, r] of rs) if (r.ld.some(waits)) rs.delete(f);
  // (SN551: nothing painted here, and the uses with `data-sn-early="off"` would be: `lateOnly`)
  lateOut.push(...lateOnly(d, rs, { ids, skip }, () => frame(false)));
  nil[0] = bare(d, rs, early, { ids, skip });
  /** a value binding that writes nothing here: left to the runtime, or a value the HTML has (`Binding.pw`) */
  // (persisted models that take their stored values first: kept.ts `modelsFirst`, as the first-render module)
  const first = modelsFirst(ir.roots, fns, deep), hoisted = new Set([...first.values()].flat());
  const quiet = (b: Binding) => skip.has(b) || (!!b.pw && VALUE.has(b.k));
  const need = (h: string) => { helpers.add(h); return L[h] ?? h; };

  /** A value function `i` in scope `s` (with `$el` `e` for a value that reads it). */
  const val = (b: Binding, s: string, e: string) => (b.e ? `${F(b.f!)}({ __proto__: ${s}, $el: ${e} })` : `${F(b.f!)}(${s})`);

  /** A state node's init: a persisted state's with its stored fields (persist.ts `kept`). */
  const init = (nd: NodeDef) => (nd.persist ? `${need('PK')}(${F(nd.state!)}, ${lit(nd.persist)})` : F(nd.state!));

  /** One binding's statement in scope `s`, its node `e`; null for none (a handler). */
  const binding = (nd: NodeDef, b: Binding, s: string, e: string): string | null => {
    // (a value the build wrote into the HTML, `Binding.pw`: the page has it already)
    if (quiet(b)) return null;
    // a value writer through `X` (its value and write in a try: a throw keeps the node's old value, as `bind`)
    const lw = (wr: string, ...a: string[]) => { need(wr); if (wr == 'tc' || wr == 'tv' || wr == 'tu') need('ta'); return `${need('X')}(${[L[wr]!, e, F(b.f!), b.e ? `{ __proto__: ${s}, $el: ${e} }` : s, ...a].join(', ')});`; };
    const w = (wr: string, ...a: string[]) => `${need('X')}(${[dom(wr), e, F(b.f!), b.e ? `{ __proto__: ${s}, $el: ${e} }` : s, ...a].join(', ')});`;
    switch (b.k) {
      // (an element's whole text: textContent, the same DOM as dom.ts setText; an anchor's or a '+' run: setText)
      case 'text': return nd.tag != '#' && b.n != '+' ? lw('tx') : w('setText', ...(b.n == '+' && nd.tag != '#' ? ['"+"'] : []));
      // (attributes by kind: a plain one, a property-backed boolean, a URL attribute checked as dom.ts setAttr does)
      case 'attr': {
        const n = b.n!.toLowerCase();
        // (`value`: dom.ts setAttr's property and attribute, without its URL check, which passes any value of a name
        // that is no URL attribute; a `srcset`'s list is checked by setAttr)
        if (b.n == 'value') return lw('tv', lit(b.n));
        if (n == 'value' || n.endsWith('srcset')) return w('setAttr', lit(b.n));
        return lw(URL_ATTR.test(n) && !safeStart(fns[b.f!]!) ? 'tu' : /^(checked|selected|indeterminate)$/.test(n) ? 'tc' : 'ta', lit(b.n));
      }
      // (a class by name: dom.ts setClass's toggle, the module's own; a name from the value: setClass)
      case 'class': return b.n ? lw('tk', lit(b.n)) : w('setClass', '""');
      // (one property: dom.ts setStyle's, the module's own, its refusal of a value that could load a URL included; a group: setStyle)
      // (a page with a group too: setStyle for both, `ts` its name)
      case 'style': return b.g == null ? lw('ts', lit(b.n)) : (need('sg'), w('setStyle', lit(ir.sg![b.g])));
      case 'show': return w('setShow');
      case 'prop': return w('setProp', lit(b.n));
      // (a condition the first frame decides at build time: its template, or none)
      case 'if': need('A'); return decided.has(b) ? `${L.A}(${e}, ${decided.get(b) ? b.x : b.z ?? -1}, ${s});` : `${L.A}(${e}, () => ${val(b, s, e)} ? ${b.x} : ${b.z ?? -1}, ${s});`;
      case 'ch': {
        need('A');
        const names = b.c!.map((t) => ir.templates[t]!.item ?? '$pp');
        return `${need('C')}(${e}, ${lit(b.c)}, ${lit(names)}, () => ${val(b, s, e)}, ${s});`;
      }
      case 'for': {
        // (a list the first frame knows is empty: nothing to draw)
        if (decided.has(b) && !decided.get(b)) return null;
        const t = ir.templates[b.x!]!;
        return `${need('L')}(${e}, ${b.x}, () => ${val(b, s, e)}, ${lit(t.item)}, ${lit(t.index ?? 0)}, ${lit(t.ii ?? `$i${b.x}`)}, ${s});`;
      }
      case 'on': return null;
      // a component's script (components.ts: its instance connects after the paint) or a ref: nothing drawn; a use whose
      // component has an early renderer: the renderer fills the root from the props, and the instance adopts it
      // (CONTRACT.md "Draw pass" 13), unless a resource its props read is loading (main's early script: not known)
      case 'cmp': {
        const r = b.r ? undefined : rs.get(b.f!);
        if (!r) return null;
        let n = rn.get(r.m);
        if (!n) rn.set(r.m, (n = im.from(r.m, 'default', d.name('er'))));
        const ld = r.ld.map((x) => `${s}.$meta[${lit(x)}]?.loading`).join(' || ');
        L.cr ??= d.name('cr');
        return `${need('cr')}(${e}, ${n}, () => ${val(b, s, e)}${ld ? `, ${ld}` : ''});`;
      }
      // `data-sn-import`'s loads are the runtime's; a reserved space's placeholder (compiler/space.ts) removes itself
      case 'imp': return b.e ? `try { ${val(b, s, e)}; } catch {}` : null;
      case 'model':
        need('W:' + b.n);
        return `try { ${need('W')}(${e}, ${lit(b.n)}, ${val(b, s, e)}); } catch {}`;
      default: return no(`\`${b.k}\` bindings`);
    }
  };

  /** The code of a node list (roots, or a template's nodes), nested by state scope, in scope `s0`. */
  const nodes = (list: NodeDef[], el: (nd: NodeDef) => string, s0: string, ind: string): string[] => {
    const inner = new Map<number, number[]>();
    list.forEach((nd, i) => { const p = nd.p ?? -1; let l = inner.get(p); if (!l) inner.set(p, (l = [])); l.push(i); });
    // persisted models (persist.ts `keepModel`): the stored value set through the model's setter first in its scope's code
    const keptModel = (nd: NodeDef, s: string, ind: string) => nd.b.filter((b) => b.k == 'model' && b.p != null && !hoisted.has(b)).map((b) => `${ind}try { const v = ${need('PR')}(${lit(b.p)}); if (v !== void 0) ${F(b.a!)}(${s}, v); } catch {}`);
    const kept = (p: number, s: string, ind: string) => (inner.get(p) ?? []).filter((i) => list[i]!.state == null && !list[i]!.dl).flatMap((i) => keptModel(list[i]!, s, ind));
    const block = (p: number, s: string, ind: string, k = true): string[] => [...(k ? kept(p, s, ind) : []), ...(inner.get(p) ?? []).flatMap((i) => node(i, s, ind))];
    const node = (i: number, s: string, ind: string): string[] => {
      const nd = list[i]!;
      // a closed <dialog>'s content (the element itself included) is the runtime's: not visible in the first frame
      if (nd.dl) return [];
      // handlers' models first, as emit-act.ts `handlerCalls` puts them, then the bindings in order
      const bs = [...nd.b.filter((b) => b.k == 'model'), ...nd.b.filter((b) => b.k != 'model')].filter((b) => !quiet(b));
      if (nd.state == null && !bs.some((b) => b.k != 'on')) return block(i, s, ind);
      // (the node's expression in place when one binding uses it, else a local)
      const one = nd.state == null && bs.filter((b) => b.k != 'on' && !(b.k == 'cmp' && (b.r || !rs.has(b.f!))) && !(b.k == 'imp' && !b.e)).length == 1 && !bs.some((b) => b.e);
      const e = one ? el(nd) : d.name('e'), out = one ? [] : [`${ind}{`, `${ind}  const ${e} = ${el(nd)};`];
      let s1 = s;
      if (nd.state != null) {
        s1 = d.name('$');
        const own = [...keptModel(nd, s1, ind + '  '), ...kept(i, s1, ind + '  ')];
        const lines = bs.map((b) => binding(nd, b, s1, e)).filter((c): c is string => !!c).map((c) => `${ind}  ${c}`);
        const inner = block(i, s1, ind + '  ', false);
        // (a state scope nothing in the first frame reads: not made)
        if (!own.length && !lines.length && !inner.length) return [];
        return [...out, `${ind}  const ${s1} = ${need('S')}(${e}, ${nd.sid}, ${init(nd)}, ${s});`, ...own, ...lines, ...inner, `${ind}}`];
      }
      for (const b of bs) { const c = binding(nd, b, s1, e); if (c) out.push(`${ind}  ${c}`); }
      if (one) return [...out, ...block(i, s1, ind, true)];
      out.push(...block(i, s1, ind + '  ', true), `${ind}}`);
      return out;
    };
    return block(-1, s0, ind);
  };

  // the page's persisted models that take their stored values before the rest, as the first-render module's
  // (kept.ts `modelsFirst`): each in its states (`S` keeps each state's object on its element)
  const before = (list: NodeDef[], el: (nd: NodeDef) => string): string[] => [...first].map(([i, ms]) => {
    let s = '$';
    const lines = statesOf(list, i).map((j) => { const x = list[j]!, s1 = d.name('$'), l = `const ${s1} = ${need('S')}(${el(x)}, ${x.sid}, ${init(x)}, ${s});`; s = s1; return l; });
    return `  { ${[...lines, ...ms.map((b) => `try { const v = ${need('PR')}(${lit(b.p)}); if (v !== void 0) ${F(b.a!)}(${s}, v); } catch {}`)].join(' ')} }`;
  });

  // templates: a make function each (`M[t]`), its nodes found from the clone's first node (dom.ts `at`)
  const makes: string[] = [];
  for (const t of ids) {
    const def = ir.templates[t]!;
    if (d.templates[t] == null) continue;
    const body = nodes(def.nodes, (nd) => `${dom('at')}(n, ${lit(nd.path)})`, '$', '    ');
    if (body.length) makes.push(`  ${L.M}[${t}] = (n, $) => {`, '    try {', ...body.map((l) => '  ' + l), '    } catch {}', '  };');
  }

  // resources (res.ts, res-embed.ts): in the paint pass's order, those in state scopes inside their states
  const roots = [...before(ir.roots, (nd) => `r[${nd.id}]`), ...nodes(ir.roots, (nd) => `r[${nd.id}]`, '$', '  ')];
  const guard = ir.si && d.pre?.si ? [`  if (self.sn$si) return ${L.Q};`] : ir.si ? [`  { let k; try { k = ${ir.si.t.s == 's' ? 'sessionStorage' : 'localStorage'}.getItem(${lit(ir.si.t.k)}) || null; } catch { k = null; } try { if (!k${ir.si.f != null ? ` && ${F(ir.si.f)}($)` : ''}) return ${L.Q}; } catch {} }`] : [];

  const res = resources(d, early, F, need, no, init, [...used].map((i) => fns[i]!));
  // (held placeholders: dom.ts `hold`'s test, after the roots are drawn)
  const holdLines = (d.holds ?? []).map((h) => `  try { if (${F(h.f)}($) || !(${h.res.map((r) => `$.$meta[${lit(r)}]?.loading`).join(' || ')})) for (const e of root.querySelectorAll('[data-sn-h="${h.id}"]')) e.remove(); } catch {}`);
  if (locale == null && [...used].some(readsLocale)) no('`$locale` or a formatter before the runtime, which the app\'s locale source sets, in a state\'s init or a resource');
  // persisted facts (§3.2): at the module's top level, before the body parses; `<html>` only. Each in its own try (one
  // that throws sets nothing); the states made as the drawing makes them (`PK`: the init, then the stored fields)
  const top: string[] = [];
  if (d.pfacts?.length) {
    const st = d.name('st');
    top.push(`{ const ${st} = (k) => { try { return localStorage.getItem("sn:" + k) != null; } catch {} }, $ = {};`, 'try {');
    for (const p of d.pfacts.filter((p, k, a) => a.findIndex((q) => q.i == p.i) == k)) {
      let s = '$';
      const lines = p.chain.map((j) => { const x = ir.roots[j]!, s1 = d.name('$'); const l = `const ${s1} = Object.create(${s}); ${s1}.$s${x.sid} = ${init(x)}(${s});`; s = s1; return l; });
      top.push(`  try { if (${p.keys.map((k) => `${st}(${lit(k)})`).join(' || ')}) { ${lines.join(' ')} if (${F(p.f)}(${s})) document.documentElement.setAttribute("data-sn-f${p.i}", ""); } } catch {}`);
    }
  }
  const setupUrl = urlSetup(d);
  if (top.length) top.splice(2, 0, ...setupUrl.map((l) => l.slice(2)));
  if (top.length) top.push('} catch {} }');
  // a function used once, with a `$` parameter and an expression body, inlined where it is called (a value write in
  // its own try, as `X`; a condition or list in its closure), its scope's name for `$`
  const code = [guard, makes, res, roots, top];
  const inlined = new Set<number>();
  for (const i of used) {
    const n = fname.get(i)!, m = /^\(\$\) => ([^{][\s\S]*)$/.exec(fns[i]!);
    if (!m) continue;
    const re = new RegExp(`(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');
    if (code.reduce((k, ls) => k + ls.reduce((j, l) => j + (l.match(re)?.length ?? 0), 0), 0) != 1) continue;
    // (`$` only as the scope: never inside a string)
    const body = m[1]!, bare = body.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""'), dollar = new RegExp(`${NAME_START}\\$(?=\\.)`, 'g');
    if ((body.match(dollar)?.length ?? 0) != (bare.match(dollar)?.length ?? 0) || WHOLE.test(bare)) continue;
    // (inside `draw` its locals are in scope: a body that names one stays a module-level function)
    const own = new Set([...bare.matchAll(/\(([^()]*)\)\s*=>|([A-Za-z_$][\w$]*)\s*=>/g)].flatMap((x) => (x[1] ?? x[2]!).split(',').map((p) => p.trim().replace(/\s*=.*$/, ''))));
    if ([...bare.matchAll(new RegExp(`${NAME_START}[A-Za-z_$][\\w$]*`, 'g'))].some((x) => LOCALS.has(x[0]) && !own.has(x[0]))) continue;
    const at = (sc: string) => {
      const text = `(${body.replace(dollar, () => sc)})`;
      // (as written, for the source map; a function an early renderer rewrote is not the compiler's text)
      if (fns[i] === d.fns[i]) texts.push({ i, text, from: fns[i]!.length - body.length, subs: [...body.matchAll(dollar)].map((x) => x.index!), sc });
      return text;
    };
    const x = new RegExp(`${L.X!.replace(/\$/g, '\\$')}\\((\\w+), (.+?), ${n.replace(/\$/g, '\\$')}, (\\$\\w*)(, "[^"]*")?\\);`), call = new RegExp(`${n.replace(/\$/g, '\\$')}\\((\\$\\w*)\\)`);
    for (const ls of code) for (let j = 0; j < ls.length; j++) {
      if (!re.test(ls[j]!)) continue;
      re.lastIndex = 0;
      const l = ls[j]!.replace(x, (_, w, e, sc, a) => `try { ${w}(${e}, ${at(sc)}${a ?? ''}); } catch {}`).replace(call, (_, sc) => at(sc));
      if (l != ls[j]) { ls[j] = l; inlined.add(i); }
    }
    re.lastIndex = 0;
  }
  if (!code.some((ls) => ls.some((l) => l.includes(`${L.X}(`)))) helpers.delete('X');
  const fnLines = [...used].filter((i) => !inlined.has(i)).sort((a, b) => a - b).map((i) => `const ${fname.get(i)} = ${fns[i]};`);
  const decl = d.calls([...used]);
  const T = d.templates.map((x, i) => (ids.includes(i) ? x : null));
  const W = ids.filter((t) => ir.templates[t]!.w);
  const pre = prelude(d, L, helpers, W);

  const body = [
    `function ${L.draw}(root = document) {`,
    `  const ${L.Q} = (self.sn$q = []), $ = {}, sel = [];`,
    ...pre.inner,
    ...(d.unvary ? ['  for (const e of root.querySelectorAll("[data-sn-v]:not([data-sn-h])")) e.remove();'] : []),
    ...d.setup.map((l) => '  ' + l),
    ...(locale != null && [...used].some((i) => /\$\.\$locale\b/.test(fns[i]!)) ? [`  $.$locale = ${lit(locale)};`] : []),
    ...setupUrl,
    // `$now` (clock.ts): the time now; the paint pass's own `Date` writes what differs
    ...(fns.some((f) => /\$\.\$now\b/.test(f)) ? ['  $.$now = new Date(self.sn$t);'] : []),
    // the server's results (`sinter({ compute })`, rt/computed.ts): a waiting let's call that has one in the page is
    // that value, as in the paint pass (`$w` lets it through); a miss is `$z`'s, which the draw has not: what reads the
    // let is left out (the paint pass renders it waiting), as without a result
    ...(ir.cp?.length && [...used].some((i) => fns[i]!.includes('$.$q(')) ? [`  $.$w = (f) => f(); ${im.rt('computed', 'computed')}({ $, n: root }, ${JSON.stringify(ir.cp.map(([id, m, n]) => [id, m, n]))});`] : []),
    // folded values (res-embed.ts `fold`): a state init's value the build computed, parsed per read
    ...(fns.some((f) => f.includes('$.$d(')) ? ['  $.$d = (id) => { try { return JSON.parse((root.ownerDocument ?? root).querySelector(`[data-sn="${id}"]`).textContent); } catch {} };'] : []),
    // `data-sn-signed-in` (signed-in.ts `guard`): signed out, the visitor goes to sign in and nothing is drawn
    // (with a condition: when it holds; a condition that throws keeps the page)
    ...guard,
    ...makes,
    ...res,
    ...roots,
    ...(helpers.has('W') ? ['  for (const f of sel) f();'] : []),
    ...holdLines,
    `  return ${L.Q};`,
    '}',
    ...top,
    ...(d.format == 'module' ? selfStart(L, ir.ev ?? [], hasHandlers(ir), true) : [`return ${L.draw};`]),
  ];
  // (the drawing's time, for the dates it writes (`loadedAt`, `$now`): the runtime's `now()` in its paint pass, env.ts
  // `now`, so it writes the same; only for a page whose code reads them, a `$meta` object whole included (a helper's
  // argument): a `loadedAt` nothing reads takes the browser's clock, and the page's first-render script leaves the
  // handover out, build/plugin.ts `__SN_CLOCK__`)
  if (!fns.some(readsClock)) for (let i = 0; i < body.length; i++) body[i] = body[i]!.replaceAll('new Date(self.sn$t)', 'new Date()');
  else if (body.some((l) => l.includes('new Date(self.sn$t)'))) body.splice(2, 0, '  self.sn$t = Date.now();');
  out.push(...ids);
  // (`self.sn$T`: 1 for each template it draws, in the page's HTML; the runtime's first-render module's `T` takes them,
  // CONTRACT.md "Draw pass" 9)
  const head = [...im.lines(d.format), `const ${L.T} = (self.sn$T = [${T.map((x) => (x == null ? '' : '1')).join(', ').replace(/(, )+$/, '')}]);`, ...decl, ...fnLines, ...pre.outer];
  return [...head, ...body, ''].join('\n');

  /**
   * `$url`: the names the drawn code reads, as url.ts reads them (the query's last value, a list for an array
   * parameter, the decoded segment of the first path pattern that matches, the segment as it is when it does not
   * decode), from `location`; url.ts's own `url()` (every name) where code reads `$url` whole or passes the scope on.
   */
  function urlSetup(d: DrawIn): string[] {
    const reads = [...used].map((i) => fns[i]!), models = helpers.has('E:g') ? ir.resources.flatMap((r) => (r.paginate?.model ? [r.paginate.model] : [])) : [];
    if (!reads.some((f) => /\$\.\$url\b/.test(f)) && !models.length) return [];
    // (`$` passed on: whole; but for a state's init wrapped by the compiler, `(($) => …)($)`, compiler/walk.ts)
    const whole = reads.some((f) => /\$\.\$url\b(?!\??\.[A-Za-z_$])/.test(f) || WHOLE.test(f.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""').replace(/^\(\$(?:, \w+)?\) =>/, '').replace(/^ Object\.assign\(\(\(\$\) =>([\s\S]*)\)\(\$\), \{ \$error: null \}\)$/, '$1')));
    const names = [...new Set([...reads.flatMap((f) => [...f.matchAll(/\$\.\$url\??\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!)), ...models])];
    if (whole || names.some((n) => BAD_KEY.test(n))) return [`  ${d.im.rt('url', 'url')}({ $ }${ir.path?.length || ir.urlArrays?.length ? `, ${lit(ir.path ?? [])}` : ''}${ir.urlArrays?.length ? `, ${lit(ir.urlArrays)}` : ''});`];
    const pats = (ir.path ?? []).map((p) => p.split('/').filter(Boolean)), arr = ir.urlArrays ?? [];
    let seg = false, dec = false;
    const value = (n: string) => {
      if (arr.includes(n)) return `q.getAll(${lit(n)})`;
      const q = `g(${lit(n)})`, last = pats.findLastIndex((p) => p.includes(':' + n));
      // (the patterns up to the last that has the name: the first that matches decides)
      return pats.slice(0, last + 1).map((p) => {
        seg = true;
        const test = [`s.length == ${p.length}`, ...p.flatMap((x, i) => (x[0] == ':' ? [] : [`s[${i}] == ${lit(x)}`]))].join(' && ');
        const i = p.indexOf(':' + n);
        if (i >= 0) dec = true;
        return `${test} ? ${i >= 0 ? `d(s[${i}])` : q} : `;
      }).join('') + q;
    };
    const fields = names.map((n) => `${/^[A-Za-z_$][\w$]*$/.test(n) ? n : lit(n)}: ${value(n)}`);
    return [`  { const q = new URLSearchParams(location.search), g = (k) => q.getAll(k).pop()${seg ? ', s = location.pathname.split("/").filter(Boolean)' : ''}${dec ? ', d = (x) => { try { return decodeURIComponent(x); } catch { return x; } }' : ''}; $.$url = { __proto__: null, ${fields.join(', ')} }; }`];
  }
}

/**
 * Whether a page has handlers (events.ts `listen` runs: the early events' queue is taken), as bits: 1 handlers; 2 model
 * bindings (a control typed in early is marked, `selfStart`); 4 a `submit` binding (a form sent early is held when its
 * element or one around it has the build's mark, gen/index.ts `SUBMIT_MARK`).
 */
const hasHandlers = (ir: DrawIn['ir']): number => {
  const bs = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])].flatMap((nd) => nd.b);
  const model = bs.some((b) => b.k == 'model');
  return (model || bs.some((b) => b.k == 'on') ? 1 : 0) | (model ? 2 : 0) | (bs.some((b) => b.k == 'on' && b.n == 'submit') ? 4 : 0);
};

/**
 * A build's draw module runs itself (CONTRACT.md "Draw pass"): early events queued (`sn$e`, a page with handlers), the
 * drawing once the document is parsed (`readystatechange`, a frame loop as a fallback), at once, once ("Draw pass" 1).
 */
/** the id of the page's `<template>` holding its first-render script (build/html.ts `withScripts`), which a build's draw module clones in */
export const FIRST_MARK = 'sn-f';

export function selfStart(L: Record<string, string>, ev: string[], handlers: number | boolean, load = false): string[] {
  const { draw, done, go, ee } = L as Record<'draw' | 'done' | 'go' | 'ee', string>, types = [...new Set(['click', ...ev.filter((x) => NATIVE.has(x))])];
  // a control typed in before the runtime (a page with model bindings, `input` or `change` queued): marked (`snt`), its
  // value stays until the event's replay reads it (model.ts `write`, CONTRACT.md "Draw pass" 6); the event keeps the
  // value it had (`snv`): the replay reads each in turn (typed, Enter, typed again), not the last
  const typed = +handlers & 2 && types.some((t) => t == 'input' || t == 'change');
  // a form sent before the runtime whose `submit` the runtime handles (the build marked it or an element around it,
  // `SUBMIT_MARK`): held, its action runs at the replay; not sent natively (a GET of the page with its fields, a
  // password too, in the URL). A form without handlers is sent natively, as without script
  const held = +handlers & 4 && types.includes('submit');
  const body = [
    ...(typed ? ['if (e.type == "input" || e.type == "change") e.target.snt = 1, e.snv = e.target.value;'] : []),
    ...(held ? [`if (e.type == "submit" && e.target.closest("[${SUBMIT_MARK}]")) e.preventDefault();`] : []),
  ];
  return [
    ...(handlers ? [`const ${ee} = (self.sn$e = []);`, body.length ? `${ee}.f = (e) => { ${ee}.push(e); ${body.join(' ')} };` : `${ee}.f = (e) => ${ee}.push(e);`, `for (const t of ${lit(types)}) document.addEventListener(t, ${ee}.f, true);`] : []),
    `let ${done} = 0;`,
    // (`sn$q` 0: the runtime has started (dom.ts `drawn`; a cached first-render file can run before this file): it
    // renders the page, nothing is drawn)
    // (`done` 1: drawn or left to the runtime, at the first of: the document parsed, or its draw templates parsed
    // (`<template id="sn-d">` after them; the first module's templates may still be loading). `done` 2, `load`: the
    // page's first-render script inserted (a clone of `<template id="sn-f">`'s, no script URL from a string: Trusted
    // Types): once the document is parsed (`sn-f` and every template the first render clones are in), in the task
    // that sees it, not a frame later, before the drawing when both happen then (a drawing that throws leaves the page
    // to the runtime): a script inserted before the page's `load` holds it back until it ran, so the app's code runs
    // before `load` (RealWorld's e2e, tools that take `load` as ready); not after a sign-in redirect, `self.sn$si`)
    // (no `sn-f` once parsed: the body is not the page's, a server ended it with its error text, `<body data-sn-failed>`
    // (server.ts `errorTail`, sinter-axum): nothing is drawn or loaded, as main's `parsed()` never resolved there)
    `const ${go} = (t) => { const p = document.readyState != "loading"; ${load ? `if (p && !(${done} & 2)) { ${done} |= 2; (t = document.getElementById(${lit(FIRST_MARK)})) ? self.sn$si || document.head.append(document.importNode(t.content.firstChild)) : ${done} = 3; } ` : ''}if (!(${done} & 1) && (p || document.getElementById("sn-d"))) { ${done} |= 1; self.sn$q !== 0 && ${draw}(); } };`,
    `document.addEventListener("readystatechange", ${go});`,
    // (a fallback for the drawing: a frame loop until it started)
    `requestAnimationFrame(function f() { ${go}(); ${done} & 1 || requestAnimationFrame(f); });`,
    `${go}();`,
    `export default ${draw};`,
  ];
}

/**
 * The resources' code: each sets `$.$r[name]` and `$.$meta[name]` as res.ts leaves them after the paint pass's first
 * run: its embedded data (res-embed.ts: select, key dedupe, order), else loading (a URL) or not (no URL, `when` false).
 */
function resources(d: DrawIn, early: Set<string>, F: (i: number) => string, need: (h: string) => string, no: (w: string) => never, init: (nd: NodeDef) => string, reads: string[]): string[] {
  const { ir, fns } = d;
  if (!ir.resources.length) return [];
  // only the resources the drawn code reads (`$.$r.<name>`, `$.$meta.<name>`), and those their URLs read; all when a
  // code reads `$r` / `$meta` whole or passes the scope on
  const fnsOf = (r: ResourceDef) => [r.call ? r.call.args : r.u, r.when, r.then, r.each?.list, r.body].filter((x): x is number => x != null).map((i) => fns[i]!);
  const all = (f: string) => /\$\.\$(?:r|meta)\b(?!\.[A-Za-z_$])/.test(f) || WHOLE.test(f.replace(/^\(\$(?:, \w+)?\) =>/, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""'));
  const want = new Set<string>(), todo = [...reads];
  const gated = d.ahead ? cmpGated(ir, fns) : new Set<string>();
  // (a status read whole, or its `total` / `live`: the status has every field of res.ts's at mount, null; else they
  // are left out, `E:M`)
  // (the scope passed on, as `all`, but not into an init's own arrow, `(($) => …)($)`)
  const whole = (f: string) => /\$\.\$meta\b(?!\.[A-Za-z_$])|\$\.\$meta\.[A-Za-z_$][\w$]*(?![\w$]|\??\.(?!(?:total|live)\b)[A-Za-z_$])/.test(f) || all(f.replace(/\(\$\) =>|\)\(\$\)/g, ''));
  while (todo.length) {
    const f = todo.pop()!;
    if (whole(f)) need('E:M');
    const names = all(f) ? ir.resources.map((r) => r.name) : [...f.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!);
    // (a `for` resource's list's own resource too: its `loadedAt` decides an empty list's, res-each.ts)
    for (const n of names) if (!want.has(n)) { want.add(n); for (const r of ir.resources) if (r.name == n) todo.push(...fnsOf(r), ...(r.each?.of ? [`$.$meta.${r.each.of}`] : [])); }
  }
  const out: string[] = [];
  const byScope = new Map<number, string[]>();
  const order: number[] = [];
  // the token each resource's GET needs (`a`): decided at build where the URL's path says (`needsToken`); none after
  // the early code's sign-in guard over the same token with no condition (the draw only runs signed in, `self.sn$si`);
  // one storage and key for the page: the module reads it as such (`a` then only says whether, `1`, or which paths)
  const toks = new Map<ResourceDef, { s: string; k: string; b: string; r?: string[]; need: boolean | null }>();
  for (const r of ir.resources) {
    // (not a `for` resource's (res-each.ts sends its requests itself) nor a POST's (res.ts: a replaced load is never
    // skipped signed out))
    const t = want.has(r.name) && !r.call && !r.each && r.body == null ? token(d, r) : null;
    if (!t) continue;
    const need = tokenNeed(d, r, t);
    if (need !== false || (r.so && r.data != null)) toks.set(r, { ...t, need });
  }
  const one = new Set([...toks.values()].map((t) => t.s + t.k)).size == 1 ? [...toks.values()][0]! : null;
  if (one) need(`E:a1:${one.s}:${one.k}`);
  if ([...toks.values()].some((t) => t.need == null)) need('E:m');
  for (const r of ir.resources) {
    // (keyset pages: drawn before their first page only, res-keyset.ts's meta then)
    if (r.paginate?.mode == 'keyset' && (r.data != null || r.cache != null || early.has(r.name) || r.call)) no('keyset pagination over embedded, cached or early data');
    if (r.paginate && r.call) no('a paginated `call` resource');
    // (a `then` runs when data comes: in the first frame only from embedded data, which gen/index.ts `drawIR` leaves
    // out for the draw, but a `file:` resource's constant, which never loads; not for data a cache showed, exec.ts)
    if (r.then != null && r.data != null) no('a `file:` resource\'s `then`');
    // (`refresh` changes nothing of the first frame: its first load is any resource's)
    // (`for`, res-each.ts: before any source answers; its cache shows nothing, `drawIR`)
    if (r.each && (r.data != null || r.paginate || !r.key || r.call)) no('a `for` resource with embedded data, a pager or no key');
    // (POST, res-post.ts: loading, as a GET's first load)
    if (r.body != null && (r.data != null || r.cache != null || r.paginate || early.has(r.name))) no('a POST resource with embedded data, a cache or a pager');
    if (!r.call && r.u == null) no(`resource \`${r.name}\` without a URL`);
    if (r.order && fns.some((f) => /\$\.\$locale\s*=(?!=)/.test(f))) no('`order` with `$locale` writes');
    if (!want.has(r.name)) continue;
    // (a `call` resource's "URL" is its arguments: res-call.ts; it never takes a token)
    const t = toks.get(r), tok = t && lit({ ...(one ? {} : { s: t.s, k: t.k }), ...(t.need == null ? { b: t.b, r: t.r } : t.need ? {} : { r: [] }) }).replace(/^\{\}$/, '1');
    const o: string[] = [];
    if (r.when != null) o.push(`w: ${F(r.when)}`);
    // (`for="a in accounts"`: the list, the item's name, the list's own resource)
    if (r.each) o.push(`f: [${F(r.each.list)}, ${lit(r.each.item)}${r.each.of ? `, ${lit(r.each.of)}` : ''}]`);
    // (`file:`: its constant, never loaded, `loadedAt` null: res-embed.ts `fixed`)
    if (r.fx) o.push('x: 1');
    if (r.key) o.push(`k: ${lit(r.key)}`);
    if (r.select) o.push(`s: ${lit(r.select)}`);
    if (r.total) o.push(`t: ${lit(r.total)}`);
    if (r.order) o.push(`o: ${lit(r.order)}`);
    if (r.ls) o.push('ls: 1');
    if (r.data != null) o.push(`e: ${r.data}`);
    // (the inline script requests it: its response's body, once the draw module has read it, CONTRACT.md "Draw pass" 11;
    // not with `then`, which the draw does not run, nor one whose data shows a component's script: the runtime's)
    const er = early.has(r.name) && r.then == null;
    if (er) o.push('r: 1');
    if (tok) o.push(`a: ${tok}`);
    if (r.cache != null) o.push(`c: ${r.cache || 0}`);
    // (next-page data, res-ahead.ts: after the cache, as the runtime's extensions; not a pager's, whose meta the draw
    // would not make, nor one whose data shows a component's script, `cmpGated`)
    const pf = takesAhead(d.ahead, r) && !r.paginate && !gated.has(r.name);
    if (pf) o.push('p: 1');
    if (r.paginate?.mode == 'keyset') o.push(`q: ${r.paginate.skipParam ? 2 : 1}`);
    else if (r.paginate) {
      // res-pager.ts: `pager` (numbered: its page from `$url.<model>`) or `append`; the URL gets their parameters
      const p = r.paginate, dv = p.directionValues ?? {};
      o.push(`g: ${lit(p.mode == 'append' ? { a: 1, z: p.size, l: p.sizeParam, d: [p.directionParam, dv.first ?? 'first'], ...(p.more ? { y: p.more } : {}) }
        : { z: p.size, l: p.sizeParam, p: p.skipParam ?? p.pageParam, ...(p.skipParam ? { o: 1 } : {}), ...(p.model ? { m: p.model } : {}), ...(p.more ? { y: p.more } : {}) })}`);
    }
    if (r.so && r.data != null) { if (!tok) no('an optional token\'s signed-out data without its API'); o.push('so: 1'); }
    // (the features the draw's resource code needs, prelude `E`)
    // (the pager's kinds: append, numbered, its `more`, a numbered one's page from `$url`, by offset; all, some or none)
    const pg = r.paginate?.mode == 'keyset' ? undefined : r.paginate;
    if (pg) for (const [f, on] of [['ga', pg.mode == 'append'], ['gn', pg.mode != 'append'], ['gy', pg.more], ['gm', pg.mode != 'append' && pg.model], ['gM', pg.mode != 'append' && !pg.model],
      ['go', pg.mode != 'append' && pg.skipParam], ['gO', pg.mode != 'append' && !pg.skipParam]] as const) if (on) need('E:' + f);
    for (const [f, on] of [['g', pg], ['q', r.paginate?.mode == 'keyset'], ['f', r.each], ['x', r.fx], ['a', tok], ['e', r.data != null], ['r', er], ['b', r.data != null || er], ['c', r.cache != null], ['p', pf], ['P', !pf], ['o', r.order && (r.data != null || er)],
      ['G', pg && (r.data != null || er)], ['T', r.total && (r.data != null || er)], ['K', r.key && (r.data != null || er)], ['A', (r.key || r.ls) && (r.data != null || er)],
      ['w', r.when != null], ['s', r.select], ['t', r.total], ['l', r.ls], ['k', r.key], ['S', r.so && r.data != null]] as const) if (on) need('E:' + f);
    const s = r.scope ?? -1;
    if (!byScope.has(s)) { byScope.set(s, []); order.push(s); }
    byScope.get(s)!.push(`${need('E')}(${lit(r.name)}, ${F(r.call ? r.call.args : r.u!)}, { ${o.join(', ')} }, $);`);
  }
  out.push(...(byScope.get(-1) ?? []).map((l) => '  ' + l));
  // (state scopes in root order, as emit-res.ts does when no init reads a later resource)
  for (const s of order.filter((x) => x >= 0).sort((a, b) => a - b)) {
    const chain: NodeDef[] = [];
    for (let j = s; j >= 0; j = ir.roots[j]!.p ?? -1) if (ir.roots[j]!.state != null) chain.unshift(ir.roots[j]!);
    for (const nd of chain) if (/\$\.\$(?:r|meta)\./.test(fns[nd.state!]!)) no('a state init that reads a resource');
    let sc = '$';
    const lines: string[] = ['  {'];
    for (const nd of chain) {
      const n = d.name('$');
      lines.push(`    const ${n} = ${need('S')}(r[${nd.id}], ${nd.sid}, ${init(nd)}, ${sc});`);
      sc = n;
    }
    lines.push(...byScope.get(s)!.map((l) => '    ' + l.replace(/, \$\);$/, `, ${sc});`)), '  }');
    out.push(...lines);
  }
  return out;
}

/**
 * The uses whose component has an early renderer (`DrawIn.renderers`), by the function of their `cmp` binding
 * (`($) => [class, { props }, keys]`, compiler/walk.ts): the renderer's module, the props alone as a function, and the
 * resources the props read (`$r` or `$meta` whole: every one): while one loads the draw does not render the use (its
 * props are not known yet: main's early script leaves the root to the script there too).
 */
function renderersOf(d: DrawIn): Map<number, { m: string; f: string; ld: string[] }> {
  const out = new Map<number, { m: string; f: string; ld: string[] }>();
  if (!d.renderers || !Object.keys(d.renderers).length) return out;
  for (const nd of [...d.ir.roots, ...d.ir.templates.flatMap((t) => t?.nodes ?? [])]) for (const b of nd.b) {
    if (b.k != 'cmp' || b.r || b.f == null || out.has(b.f)) continue;
    const code = d.fns[b.f]!;
    let e: any;
    try { e = (parseExpression(code) as any).body; } catch { continue; }
    const m = e?.type == 'ArrayExpression' && e.elements.length == 3 && e.elements[0]?.type == 'Identifier' && e.elements[1]?.type == 'ObjectExpression' ? d.renderers[e.elements[0].name] : undefined;
    if (!m) continue;
    const props = code.slice(e.elements[1].start, e.elements[1].end);
    const ld = /\$\.\$(?:r|meta)\b(?!\.[A-Za-z_$])/.test(props) ? d.ir.resources.map((r) => r.name) : [...new Set([...props.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_$][\w$]*)/g)].map((x) => x[1]!))];
    out.set(b.f, { m, f: `($) => (${props})`, ld });
  }
  return out;
}

/**
 * The resources whose data picks a template that holds a component's script (a `cmp` binding, not a ref): the nearest
 * anchors around it whose value reads resources (through anchors that read none, e.g. a row's list or a state flag).
 * The script fills its element only after the runtime's paint pass, so drawn from such a resource's early response,
 * the branch would paint without it and what follows it would move when the runtime fills it (RealWorld's article:
 * `<md-doc>`). Their responses are not drawn (the first frame knows them as not loaded): the runtime renders the
 * branch whole.
 */
export function cmpGated(ir: DrawIn['ir'], fns: string[]): Set<string> {
  const out = new Set<string>(), seen = new Set<number>(), holder = new Map<NodeDef, number>();
  ir.templates.forEach((t, i) => t?.nodes.forEach((nd) => holder.set(nd, i)));
  const todo = ir.templates.flatMap((t, i) => (t?.nodes.some((nd) => nd.b.some((b) => b.k == 'cmp' && !b.r)) ? [i] : []));
  const all = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])];
  while (todo.length) {
    const t = todo.pop()!;
    if (seen.has(t)) continue;
    seen.add(t);
    for (const nd of all) for (const b of nd.b) {
      if (!((b.k == 'if' || b.k == 'for') && (b.x == t || b.z == t)) && !(b.k == 'ch' && b.c!.includes(t))) continue;
      const f = b.f == null ? '' : fns[b.f]!;
      // (a read of `$r` / `$meta` whole: every resource)
      const names = /\$\.\$(?:r|meta)\b(?!\.[A-Za-z_$])/.test(f) ? ir.resources.map((r) => r.name) : [...f.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!);
      for (const x of names) out.add(x);
      // (an anchor that reads no resource: the ones around it decide)
      const h = holder.get(nd);
      if (!names.length && h != null) todo.push(h);
    }
  }
  return out;
}

/** The token of the API resource `r` requests from (`b` the API's base, `r` the paths that need it), or null for none. */
function token(d: DrawIn, r: ResourceDef): { s: string; k: string; b: string; r?: string[] } | null {
  const start = urlStart(d.fns[r.u!]!);
  if (!tokenApi(d.apis, start)) return null;
  const list = d.apis?.list ?? [];
  // the API the URL's literal start names (the longest base it starts with, as req.ts `apiFor`)
  let best: (typeof list)[number] | null = null;
  for (const a of list) if (start != null && (a.base == '' || start.startsWith(a.base)) && a.base.length >= (best?.base.length ?? -1)) best = a;
  if (!best?.token || list.some((a) => a != best && a.token && start != null && a.base.startsWith(start))) throw new Skip('a resource whose API the URL does not settle');
  const t = runtimeApi(best).t!;
  return { s: t.s, k: t.k, b: best.base, ...(t.r ? { r: t.r } : {}) };
}

/** Whether resource `r`'s first load needs its token `t` (`needsToken`); false after the early code's sign-in guard over it. */
function tokenNeed(d: DrawIn, r: ResourceDef, t: { s: string; k: string; b: string; r?: string[] }): boolean | null {
  const si = d.ir.si;
  return d.pre?.si && si && si.f == null && si.t.s == t.s && si.t.k == t.k ? false : needsToken(d.fns[r.u!]!, t);
}

/**
 * Whether a GET of resource `r`'s URL needs its API's token (req-token.ts `needs`: no `r`, every path; else a path
 * that is one of `r`'s, a `{…}` segment any one): true, false, or null when only the URL at run time tells (a value's
 * segment where a path has a word). The URL's path read at build: its literals (characters a URL keeps as they are)
 * and `$hv` values (one segment each: `$hv` encodes `/` and refuses dot segments), up to its query (`?`, `#`, `$hq`).
 */
export function needsToken(fn: string, t: { b: string; r?: string[] }): boolean | null {
  if (!t.r) return true;
  let f: acorn.Expression;
  try { f = parseExpression(fn); } catch { return null; }
  if (f.type != 'ArrowFunctionExpression' || f.body.type == 'BlockStatement') return null;
  // the URL as text, `\0` for each value
  const terms: acorn.Expression[] = [];
  const flat = (n: acorn.Expression) => { if (n.type == 'BinaryExpression' && n.operator == '+') { flat(n.left as acorn.Expression); flat(n.right); } else terms.push(n); };
  flat(f.body);
  let url = '';
  for (const [i, x] of terms.entries()) {
    if (x.type == 'Literal' && typeof x.value == 'string') { url += x.value; continue; }
    const call = x.type == 'CallExpression' && x.callee.type == 'Identifier' ? x.callee.name : null;
    if (call == '$hv' && x.type == 'CallExpression' && x.arguments.length == 1) { url += '\0'; continue; }
    // (`$hq`: the query, "" or `?…`, the URL's end)
    if (call == '$hq' && i == terms.length - 1) { url += '?'; break; }
    return null;
  }
  // (the API's base: the URL's start, as req-token.ts `pathOf` cuts it)
  const base = t.b.replace(/\/$/, '');
  if (!url.startsWith(base) || !(base ? /^(https?:\/\/[a-z0-9.-]+(:\d+)?)?\/[\w\-~!$&()*+,;=:@/]*$/i.test(base) || /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(base) : /^\//.test(url))) return null;
  const path = url.slice(base.length).split(/[?#]/)[0] || '/';
  if (!/^\/[\w\-~!$&()*+,;=:@/\0]*$/.test(path)) return null;
  const segs = path.split('/');
  let maybe = false;
  for (const op of t.r) {
    const a = op.split('/');
    if (a.length != segs.length) continue;
    if (a.every((w, j) => w[0] == '{' || w == segs[j])) return true;
    if (a.every((w, j) => w[0] == '{' || w == segs[j] || segs[j]!.includes('\0'))) maybe = true;
  }
  return maybe ? null : false;
}

/** The helper functions the body uses (`L` their names): those inside `draw` (`inner`, they read `root` / `Q`) and the module's (`outer`). */
function prelude(d: DrawIn, L: Record<string, string>, h: Set<string>, W: number[]): { inner: string[]; outer: string[] } {
  const inner: string[] = [], outer: string[] = [];
  const dom = (n: string) => d.im.rt('dom', n);
  // roots: elements by `data-sn`, anchors by `<!--sn N-->`; an id found twice is no root (dom.ts `root`)
  inner.push(
    // (one walk over elements and comments: an element's `data-sn`, a comment's `sn N`; `r[id]` a root)
    `  const r = [], w = document.createTreeWalker(root, 129);`,
    `  for (let n, a; (n = w.nextNode());) if ((a = n.nodeType == 1 ? n.getAttribute("data-sn") : /^sn (\\d+)$/.exec(n.data)?.[1]) != null) r[+a] = +a in r ? void 0 : n;`,
  );
  // a template's clone (dom.ts `clone`: the page's `<template id="sn-t-N">`'s content), recorded; foreign content gives
  // its element's children
  outer.push(
    `const ${L.M} = [], ${L.c} = []${W.length ? `, ${L.fw} = new Set(${lit(W)})` : ''};`,
  );
  inner.push(
    `  const ${L.K} = (t, $) => {`,
    `    let x = ${L.c}[t];`,
    `    if (!x) { x = document.getElementById("sn-t-" + t).content;${W.length ? ` if (${L.fw}.has(t)) x = x.firstChild;` : ''} ${L.c}[t] = x; }`,
    // (a template with no nodes: its empty content, put as nothing; no instance, the runtime's paint pass makes its
    // own rows)
    `    const n = x.childNodes.length == 1 ? x.firstChild.cloneNode(true) : x.cloneNode(true).firstChild;`,
    `    if (!n) return x;`,
    `    const j = ${L.Q}.push(t, n, n);`,
    // (the last node once the make function wrote its values, as list.ts records a row it makes: a text binding at
    // the end replaces the template's empty placeholder comment with its text, `setText`)
    `    ${L.M}[t]?.(n, $);`,
    `    ${L.Q}[j - 1] = n.parentNode ? n.parentNode.lastChild : n;`,
    `    return n;`,
    `  };`,
  );
  if (h.has('A') || h.has('C') || h.has('L')) {
    // (dom.ts put without the runtime's adoption: a clone's nodes before the anchor's end)
    outer.push(`const ${L.put} = (n, z) => { const p = n.parentNode; if (p) while (p.firstChild) z.parentNode.insertBefore(p.firstChild, z); else z.parentNode.insertBefore(n, z); };`);
    // an anchor: what is between its comments goes, the template's clone made and put before its end (if.ts)
    inner.push(
      `  const ${L.A} = (a, t, $) => {`,
      `    if (typeof t == "function") try { t = t(); } catch { return; }`,
      // (a template of the rest module: the paint pass's anchor keeps what it shows and waits, if.ts)
      `    if (t >= 0 && ${L.T}[t] == null) return;`,
      `    const z = ${dom('endOf')}(a);`,
      `    while (a.nextSibling != z) a.nextSibling.remove();`,
      `    if (t >= 0) ${L.put}(${L.K}(t, $), z);`,
      `  };`,
    );
  }
  if (h.has('C')) inner.push(
    // a choice (if.ts `choice`): the case's scope has its props under the case template's item name, and `$pp`
    `  const C = (a, c, n, f, $) => {`,
    `    let v; try { v = f(); } catch { return; }`,
    `    if (!v) return ${L.A}(a, -1, $);`,
    `    const s = Object.create($); s.$pp = s[n[v[0]] ?? "$pp"] = v[1];`,
    `    ${L.A}(a, c[v[0]], s);`,
    `  };`,
  );
  if (h.has('L')) inner.push(
    // a list's first run (list.ts): a row per item in a child scope with the item, index and internal index, made in
    // item order, then put before the end
    `  const L = (a, t, f, i, x, ii, $) => {`,
    `    let xs; try { xs = Array.from(f() ?? []); } catch { return; }`,
    `    const z = ${dom('endOf')}(a), ns = xs.map((v, j) => {`,
    `      const s = Object.create($); s[i] = v; if (i[1] == "p") s.$pp = v; if (x) s[x] = j; s[ii] = j;`,
    `      return ${L.K}(t, s);`,
    `    });`,
    `    for (const n of ns) ${L.put}(n, z);`,
    `  };`,
  );
  if (h.has('tx')) outer.push(`const ${L.tx} = (e, v) => { e.textContent = "" + (v ?? ""); };`);
  if (h.has('ta')) outer.push(`const ${L.ta} = (e, v, n) => { v == null || v === false ? e.removeAttribute(n) : e.setAttribute(n, v === true ? "" : "" + v); };`);
  if (h.has('tk')) outer.push(`const ${L.tk} = (e, v, n) => (v || e.hasAttribute("class")) && e.classList.toggle(n, !!v);`);
  // (safe.ts STYLE_BAD: a value that could load a URL is removed)
  if (h.has('ts')) outer.push(h.has('sg') ? `const ${L.ts} = ${dom('setStyle')};` : `const ${L.ts} = (e, v, n) => { const s = e.style; v == null || v === false || ${STYLE_BAD}.test(v) ? s.removeProperty(n) : s.setProperty(n, v); };`);
  if (h.has('tv')) outer.push(`const ${L.tv} = (e, v, n) => { if (n in e) e[n] = v == null || typeof v == "boolean" ? "" : v; ${L.ta}(e, v, n); };`);
  if (h.has('tc')) outer.push(`const ${L.tc} = (e, v, n) => { if (n in e) e[n] = v != null && v !== false; ${L.ta}(e, v, n); };`);
  // (dom.ts setAttr's check: the scheme of the value, else of the document's base URL, http(s) / mailto / tel, or data / blob for media src)
  if (h.has('tu')) outer.push(
    // (the scheme without its colon, or null, which neither test passes)
    `const ${L.sch} = (v) => /^[\\0- ]*([a-z][a-z\\d+.-]*):/i.exec(v.replace(/[\\t\\n\\r]/g, ""))?.[1] ?? null;`,
    `const ${L.tu} = (e, v, n) => { if (v != null && v !== false) { v = v === true ? "" : "" + v; const k = ${L.sch}(v) ?? ${L.sch}(document.baseURI); if (/^(https?|mailto|tel)$/i.test(k) || /^(data|blob)$/i.test(k) && n == "src" && /^(img|video|audio|source)$/.test(e.localName)) return ${L.ta}(e, v, n); } e.removeAttribute(n); };`,
  );
  if (h.has('X')) outer.push(`const ${L.X} = (w, e, f, $, n) => { try { w(e, f($), n); } catch {} };`);
  // a component's early renderer `r` on its root `e` with the props `f` gives (main's early.ts `cr`), unless a resource
  // they read is loading (`l`): `snE` set when it filled the root (not false, no throw), for the instance that adopts
  // it (components.ts `early`); a throw is reported, the root left to the script (a drawing again tries again)
  if (h.has('cr')) outer.push(`const ${L.cr} = (e, r, f, l) => { e.snE = 0; if (l) return; let v; try { v = f(); } catch { return; } try { if (r(e, v) !== false) e.snE = 1; } catch (x) { setTimeout(() => { throw x; }); } };`);
  // persisted state and models (persist.ts): the stored JSON under `sn:<key>` (module-level for persisted facts, which
  // the top level evaluates; else the drawing's own)
  if (h.has('PR') || h.has('PK')) (d.pfacts?.length ? outer : inner).push(...[
    `const ${L.PR} = (k) => { try { const v = localStorage.getItem("sn:" + k); return v == null ? void 0 : JSON.parse(v); } catch {} };`,
    `const ${L.PK} = (f, k) => ($) => { const o = f($), v = ${L.PR}(k); if (v && typeof v == "object") for (const x of Object.keys(o)) if (!/^(constructor|__proto__|prototype)$/.test(x) && Object.hasOwn(v, x)) o[x] = v[x]; return o; };`,
  ].map((l) => (d.pfacts?.length ? l : '  ' + l)));
  if (h.has('S')) {
    // a state scope (scope.ts): its object made once per element, a throwing init `{}`
    outer.push(`const ${L.so} = new WeakMap();`);
    inner.push(`  const ${L.S} = (e, sid, f, $) => { let v = ${L.so}.get(e); if (!v) { try { v = f($); } catch { v = {}; } ${L.so}.set(e, v); } const s = Object.create($); s["$s" + sid] = v; return s; };`);
  }
  if (h.has('W')) {
    // a model's value written to its control (model.ts `write`), only for the kinds the page has; a <select>'s again at
    // the end (its options rendered)
    const k = new Set([...h].filter((x) => x.startsWith('W:')).map((x) => x.slice(2)));
    const own = ['checkbox', 'radio', 'multi'].filter((x) => k.has(x)), values = [...k].filter((x) => !own.includes(x));
    const one = k.size == 1;
    const tests: Record<string, string> = {
      checkbox: 'el.checked = Array.isArray(v) ? has(el.value) : !!v;',
      radio: 'el.checked = v != null && "" + v == el.value;',
      multi: 'for (const o of el.options) o.selected = has(o.value);',
    };
    const num = '(v == null || v === "" ? el.value !== "" : el.value === "" || +el.value != +v)', str = 'el.value != (v ?? "")';
    const value = `if (${!values.includes('number') ? str : values.length == 1 ? num : `k == "number" ? ${num} : ${str}`}) el.value = v ?? "";`;
    const chain = [...own.map((x, i) => (one ? tests[x]! : `${i ? 'else ' : ''}if (k == "${x}") ${tests[x]}`)), ...(values.length ? [own.length ? `else ${value}` : value] : [])];
    inner.push(
      `  const W = (el, k, v, again) => {`,
      ...(k.has('checkbox') || k.has('multi') ? [`    const has = (x) => Array.isArray(v) && v.map(String).includes(x);`] : []),
      ...chain.map((l) => '    ' + l),
      ...(k.has('select') || k.has('multi') ? [`    if (!again && (k == "select" || k == "multi")) sel.push(() => W(el, k, v, 1));`] : []),
      `  };`,
    );
  }
  if (h.has('E')) {
    // a resource's first run (res.ts, res-embed.ts)
    outer.push(
      `const ${L.at} = (p, v) => (p ? p.split(".").reduce((x, k) => x?.[k], v) : v);`,
    );
    // (only the code of the features the page's resources use: `F` the features, tagged lines left out otherwise)
    const F = new Set([...h].filter((x) => x.startsWith('E:')).map((x) => x.slice(2)));
    // (one token for the page: its storage and key)
    const a1 = [...F].find((x) => x.startsWith('a1:')), one = a1 ? [a1[3]!, a1.slice(5)] as const : null;
    if (F.has('o')) outer.push(`let ${L.col};`);
    const x = (...ls: Array<string | [string, string]>) => ls.flatMap((l) => (typeof l == 'string' ? [l] : [...l[0]].every((f) => F.has(f)) ? [l[1]] : []));
    const kl = F.has('k') || F.has('l');
    const [ga, gn, gy, gm, gM, go, gO] = ['ga', 'gn', 'gy', 'gm', 'gM', 'go', 'gO'].map((f) => F.has(f));
    inner.push(...x(
      `  const E = (name, u, o, s) => {`,
      `    const meta = { loading: false, error: null${F.has('M') ? ', total: null, live: null' : ''}, loadedAt: null }, empty = ${kl ? (F.has('k') && F.has('l') ? 'o.k || o.ls' : F.has('k') ? 'o.k' : 'o.ls') + ' ? [] : null' : 'null'};`,
      `    ($.$r ??= {})[name] = empty; ($.$meta ??= {})[name] = meta;`,
      // a `for` resource (res-each.ts): loading while an item has a URL (its request, the runtime's, not sent yet); none:
      // loaded once the list's own resource is
      ['f', `    if (o.f) {`],
      ['f', `      let y, n = 0; try { y = !o.w || !!o.w(s); } catch { y = false; }`],
      ['f', `      if (y) { try { const l = o.f[0](s) ?? []; for (const x of Array.isArray(l) ? l : [...l]) if (x && typeof x == "object") try { u(Object.assign(Object.create(s), { [o.f[1]]: x })) != null && n++; } catch {} } catch {}`],
      ['f', `        meta.loading = n > 0; if (!n && (!o.f[2] || $.$meta[o.f[2]]?.loadedAt)) meta.loadedAt = new Date(self.sn$t); }`],
      ['f', `      return;`],
      ['f', `    }`],
      // keyset pages (res-keyset.ts, res-pager.ts `wrap`): before the first page
      ['q', `    if (o.q) Object.assign(meta, { from: null, to: null, pages: null, hasPrev: false, hasNext: false }, o.q > 1 ? { page: 1 } : {});`],
      `    let url; try { url = ${F.has('w') ? 'o.w && !o.w(s) ? null : ' : ''}u(s); } catch { url = null; }`,
      ['g', `    const g = o.g; let q = 1;`],
      ['g', `    if (g) {`],
      ['g', `      Object.assign(meta, { pages: null, from: null, to: null, hasPrev: false, hasNext: false });`],
      ['g', !gn ? '' : `      ${ga && gn ? 'if (!g.a) { ' : ''}meta.page = 1;${gm ? ` q = ${gM ? 'g.m ? ' : ''}Math.max(parseInt($.$url[g.m]) || 1, 1)${gM ? ' : 1' : ''};` : ''}${ga && gn ? ' }' : ''}`],
      ['g', `      if (url != null) url += (url.includes("?") ? "&" : "?") + new URLSearchParams(${ga && gn ? 'g.a ? ' : ''}${ga ? '{ [g.l]: g.z, [g.d[0]]: g.d[1] }' : ''}${ga && gn ? ' : ' : ''}${gn ? `{ [g.p]: ${go && gO ? 'g.o ? (q - 1) * g.z : q' : go ? '(q - 1) * g.z' : 'q'}, [g.l]: g.z }` : ''});`],
      ['g', `    }`],
      ['a', `    const tok = o.a && (() => { try { return ${one ? `${one[0] == 's' ? 'sessionStorage' : 'localStorage'}.getItem(${lit(one[1])})` : '(o.a.s == "s" ? sessionStorage : localStorage).getItem(o.a.k)'} || null; } catch { return null; } })();`],
      ['e', `    const t = o.e != null && (root.ownerDocument ?? root).head?.querySelector(\`script[data-sn="\${o.e}"]\`)?.textContent?.trim();`],
      ['b', `    let b = E;`],
      ['e', `    if (t && url != null${F.has('S') ? ' && !(o.so && tok != null)' : ''}) try { b = JSON.parse(t); } catch {}`],
      // (the inline script's response, its body read: handover.ts `R.ed`, res.ts stores it at the load's start)
      ['r', `    if (o.r${F.has('e') ? ' && b === E' : ''} && url != null) { const x = ${L.er}?.get(new URL(url, location.href).href); if (x && "b" in x) b = x.b; }`],
      ['b', `    if (b !== E) {`],
      ['b', `      let v = ${F.has('s') ? `${L.at}(o.s, b)` : 'b'};`],
      ...(kl ? [['A', `      if (${F.has('k') && F.has('l') ? 'o.k || o.ls' : F.has('k') ? 'o.k' : 'o.ls'}) {`] as [string, string],
        ['A', `        v = Array.isArray(v) ? v : [];`] as [string, string]] : []),
      ['K', `        ${F.has('l') ? 'if (o.k) ' : ''}v = [...new Map(v.map((x) => [o.k.map((f) => x[f]).join("\\x1f"), x])).values()];`],
      ['o', `        if (o.o) { const f = o.o.replace(/^-/, ""), g = o.o[0] == "-" ? -1 : 1; v.sort((p, q) => { const x = p[f], y = q[f]; return x == null || y == null ? +(x == null) - +(y == null) : g * (typeof x == "string" && typeof y == "string" ? (${L.col} ??= new Intl.Collator(${d.lang ? JSON.stringify(d.lang) : 'void 0'}, { numeric: true })).compare(x, y) : +(x > y) - +(x < y)); }); }`],
      ...(kl ? [['A', `      }`] as [string, string]] : []),
      ['T', `      const n = o.t && ${L.at}(o.t, b);`],
      ['b', `      $.$r[name] = v ?? null;`],
      ['T', `      if (o.t) meta.total = n == null ? null : +n;`],
      ['b', `      meta.loadedAt = ${F.has('x') ? 'o.x ? null : ' : ''}new Date(self.sn$t);`],
      ['G', `      if (g) {`],
      ['G', `        const k = $.$r[name].length, p = meta.total != null ? Math.max(1, Math.ceil(meta.total / g.z)) : null${gy ? `, y = g.y && b ? !!${L.at}(g.y, b) : null` : ''};`],
      ['G', !ga ? '' : `        ${gn ? 'if (g.a) ' : ''}Object.assign(meta, { pages: p, from: +!!k, to: k, hasNext: ${gy ? 'y ?? ' : ''}k >= g.z });`],
      ['G', !gn ? '' : `        ${ga ? 'else ' : ''}{ const f = k ? (q - 1) * g.z + 1 : 0; Object.assign(meta, { page: q, pages: p, from: f, to: k ? f + k - 1 : 0, hasPrev: q > 1, hasNext: ${gy ? 'y ?? ' : ''}(p != null ? q < p : k >= g.z) }); }`],
      ['G', `      }`],
      ['b', `      return;`],
      ['b', `    }`],
      // (`file:`: never loaded)
      ['x', `    if (o.x) return;`],
      // the page-load cache (res-cache.ts): an entry not too old shows while the load runs
      ['c', `    if (o.c != null && url) try {`],
      ['c', `      const c = JSON.parse(sessionStorage.getItem("sn:c:" + JSON.stringify([url, ${F.has('s') ? 'o.s ?? null' : 'null'}, ${F.has('t') ? 'o.t ?? null' : 'null'}])));`],
      ['c', `      if (c && !(o.c && Date.now() - c.t > o.c)) { $.$r[name] = c.items;${F.has('t') ? ' if (o.t && meta.total !== c.total) meta.total = c.total;' : ''} }`],
      ['c', `    } catch {}`],
      // no URL: no load (the first run's URL is null as before); signed out of a token it needs: loaded empty
      `    if (url == null) return;`,
      // next-page data (res-ahead.ts): an entry another page prefetched, under 30 s old, shows while the load runs (the
      // runtime takes it: left in place; its key's undefined select and total are nulls, as the runtime's)
      // (`o.p` only asked when a drawn resource takes none: `P`)
      ['p', `    ${F.has('P') ? 'if (o.p) ' : ''}try { const c = JSON.parse(sessionStorage.getItem("sn:p:" + JSON.stringify([url, o.s, o.t]))); if (Date.now() - c.t < 3e4) { $.$r[name] = c.items;${F.has('t') ? ' if (o.t && meta.total !== c.total) meta.total = c.total;' : ''} } } catch {}`],
      ['a', `    if (o.a && tok == null${F.has('m') ? ` && (!o.a.r || o.a.r.some((p) => ${L.same}(p, ${L.path}(o.a.b, url))))` : F.has('S') ? ' && !o.a.r' : ''}) { $.$r[name] = empty;${F.has('t') ? ' if (o.t) meta.total = null;' : ''} meta.loadedAt = new Date(self.sn$t); return; }`],
      `    meta.loading = true;`,
      `  };`,
    ));
    if (F.has('r')) {
      // the early requests' responses (handover.ts): each 2xx JSON body read from a clone as it arrives (the response
      // itself stays the runtime's) and left on its entry (`b`); one that comes after the drawing draws the page again
      outer.push(
        `let ${L.rd}; const ${L.er} = self[Symbol.for("sinter.er")];`,
        `${L.er}?.forEach((x) => x.p.then((r) => r.ok && /[/+]json\\b/i.test(r.headers.get("content-type")) && r.clone().json().then((v) => { x.b = v; ${L.rd}?.(); })).catch(Date));`,
      );
      // (again: what it drew goes, then the drawing; not once the runtime took the queue, nor over a visitor's events)
      inner.push(`  ${L.rd} = () => { if (self.sn$q === ${L.Q} && !self.sn$e?.length) { for (let i = 1; i < ${L.Q}.length; i += 3) for (let n = ${L.Q}[i], x; n; n = n == ${L.Q}[i + 1] ? 0 : x) { x = n.nextSibling; n.remove(); } ${L.draw}(root); } };`);
    }
    if (F.has('m')) outer.push(
      `const ${L.same} = (op, p) => { const a = op.split("/"), b = p.split("/"); return a.length == b.length && a.every((w, j) => w[0] == "{" || w == b[j]); };`,
      `const ${L.path} = (b, u) => new URL(u, location.href).href.slice(new URL(b || "/", location.href).href.replace(/\\/$/, "").length).split(/[?#]/)[0] || "/";`,
    );
  }
  return { inner, outer };
}

/** the templates an anchor binding may render: a condition's two, a choice's cases, a list's row */
const anchorsOf = (b: Binding): number[] => (b.k == 'ch' ? b.c!.filter((t) => t != null) : b.k == 'if' || b.k == 'for' ? [b.x!, ...(b.z != null ? [b.z] : [])] : []);
/** the attributes whose values paint nothing: what assistive technology and the keyboard read (SN551) */
const UNSEEN = /^(?:aria-[\w-]+|role|title|tabindex)$/i;
/** the binding kinds `emit` draws: any other gives the page no draw module */
const DRAWN = new Set([...VALUE, 'if', 'ch', 'for', 'on', 'cmp', 'imp']);

/**
 * SN551: the uses with `data-sn-early="off"` (`NodeDef.lt`, their tags) that leave the draw with nothing to paint. Only
 * when the first frame (`ff`) draws no template and writes nothing seen into the roots (no value but an attribute
 * `UNSEEN` names, no component's early renderer, no held placeholder), and the first frame without the attribute
 * (`bare`, computed only then) would, every binding it draws one `emit` covers. Empty otherwise: a page whose draw is
 * empty for other reasons (its data, a dialog) does not report.
 */
function lateOnly(d: DrawIn, rs: ReturnType<typeof renderersOf>, ff: { ids: number[]; skip: Set<Binding> }, bare: () => { ids: number[]; skip: Set<Binding> }): string[] {
  const { ir } = d;
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])];
  if (d.holds?.length || !nodes.some((nd) => nd.lt)) return [];
  const seen = (nd: NodeDef, b: Binding, skip: Set<Binding>) => !nd.dl && !skip.has(b) && !(b.pw && VALUE.has(b.k))
    && (b.k == 'attr' ? !UNSEEN.test(b.n!) : b.k == 'cmp' ? !b.r && rs.has(b.f!) : b.k == 'imp' ? !!b.e : VALUE.has(b.k));
  const paints = (f: { ids: number[]; skip: Set<Binding> }) => f.ids.length > 0 || ir.roots.some((nd) => nd.b.some((b) => seen(nd, b, f.skip)));
  if (paints(ff)) return [];
  const all = bare();
  if (!paints(all)) return [];
  const drawn = [...ir.roots, ...all.ids.flatMap((t) => ir.templates[t]!.nodes)].filter((nd) => !nd.dl);
  if (drawn.some((nd) => nd.b.some((b) => !all.skip.has(b) && !DRAWN.has(b.k)))) return [];
  const tags = new Set<string>();
  for (const nd of drawn) if (nd.lt && nd.b.some((b) => seen(nd, b, all.skip) || anchorsOf(b).some((t) => all.ids.includes(t)))) tags.add(nd.lt);
  // (a template only a use with the attribute leaves out, drawn from another anchor: every such use)
  return [...(tags.size ? tags : new Set(nodes.flatMap((nd) => (nd.lt ? [nd.lt] : []))))];
}

/**
 * Whether the first frame (`ff`) shows none of the page's content: it draws no template, runs no component's early
 * renderer, has no held placeholder, and every value it writes into the HTML's own elements (the roots, outside a
 * closed dialog; not one the build wrote, `Binding.pw`) is a field's value (`model`), an attribute nothing paints
 * (`UNSEEN`) or one that follows a resource's loading status (`$meta`), and reads no data the draw has: a resource's that
 * is embedded, cached or requested early (`early`), `$url`, a folded value or the server's results. Such writes show
 * the loading state the HTML has, which the first render writes a frame later: the page gets no draw module (plugin.ts;
 * CONTRACT.md "Draw pass" 14).
 */
function bare(d: DrawIn, rs: ReturnType<typeof renderersOf>, early: Set<string>, ff: { ids: number[]; skip: Set<Binding> }): boolean {
  const { ir } = d;
  if (ff.ids.length || d.holds?.length) return false;
  const has = ir.resources.filter((r) => r.data != null || r.cache != null || early.has(r.name) || r.each).map((r) => r.name);
  const data = new RegExp(`\\$\\.\\$(?:url\\b|d\\(|q\\(|r\\s*\\[|r\\??\\.(?:${has.length ? has.map((n) => n.replace(/\$/g, '\\$')).join('|') : '(?!)'})(?![\\w$]))`);
  // (a value is content unless it is a field's value (`model`: what a visitor typed or kept), an attribute nothing
  // paints, or follows a resource's loading status (`$meta`): the loading state the HTML shows until the first render)
  const shown = (b: Binding) => (b.k == 'model' || (b.k == 'attr' && UNSEEN.test(b.n!)) || /\$\.\$meta\b/.test(d.fns[b.f!]!) ? data.test(d.fns[b.f!]!) : true);
  return !ir.roots.some((nd) => !nd.dl && nd.b.some((b) => !ff.skip.has(b) && !(b.pw && VALUE.has(b.k))
    && (b.k == 'cmp' ? !b.r && rs.has(b.f!) : b.f != null && (VALUE.has(b.k) || (b.k == 'imp' && !!b.e)) && shown(b))));
}

/** Thrown while evaluating at build time when the code reads what the first frame's build-time state does not know. */
class Unknown extends Error {}
/** A form's state init (compiler/walk.ts): the init's object with `$error: null` */
const FORM = /^\(\$\) => (?:Object\.assign\([\s\S]*, \{ \$error: null \}\)|\(\{ \$error: null \}\))$/;

/**
 * The templates the first frame can render (the draw module's `T` and make functions) and the anchors it leaves to the
 * runtime. From the roots through every anchor: an `if` / choice / list whose value the initial state decides (it
 * reads only state fields with constant inits: no resource, `$url`, token, row item or helper) renders only what that
 * value picks; any other renders every template it may (data decides). An anchor inside a `<dialog>` (closed at start:
 * its content is the runtime's) is not drawn. Not-drawn templates keep their index in `T` as a hole. `honour` false: the
 * frame as if no use had `data-sn-early="off"` (SN551's comparison, `lateOnly`).
 */
export function firstFrame(ir: DrawIn['ir'], fns: string[], has: (t: number) => boolean, tokenOf: (r: ResourceDef) => boolean = () => false, early: Set<string> = new Set(), out: (b: Binding) => boolean = () => false, honour = true): { ids: number[]; skip: Set<Binding>; decided: Map<Binding, unknown>; deep: boolean; waits: (name: string) => boolean } {
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])];
  // state whose value at mount is not its init's: persisted, written by a resource's `then` or a persisted model
  const unknown = new Set<number>(), stateOf = new Map<number, number>();
  for (const nd of nodes) {
    if (nd.sid != null && nd.state != null) stateOf.set(nd.sid, nd.state);
    if (nd.persist != null && nd.sid != null) unknown.add(nd.sid);
  }
  // (a persisted model's state; and, when one writes into an object, every object a state holds: plan.ts `persistedModels`)
  const deep = persistedModels(nodes, fns, unknown);
  for (const r of ir.resources) if (r.then != null) for (const m of fns[r.then]!.matchAll(/\$\.\$s(\d+)\b/g)) unknown.add(+m[1]!);
  const compiled = new Map<number, (s: unknown) => unknown>();
  const fn = (i: number) => {
    let f = compiled.get(i);
    // eslint-disable-next-line no-new-func -- build time: the page's compiled expressions, over a sandboxed scope
    if (!f) compiled.set(i, (f = new Function('"use strict"; return (' + fns[i] + ')')() as (s: unknown) => unknown));
    return f;
  };
  const inits = new Map<number, unknown>();
  let err: null | undefined = null, erred = false;
  // resources the first frame knows: no embedded data and no page-load cache, so not loaded yet: their value is the
  // empty one (res.ts); their status too when the URL is known at build time and no token or pager is involved
  const rs = new Map<string, ResourceDef>();
  // (not one the early script (the head file) requests: its response may be there first, rt/handover.ts; nor a `for`
  // resource, whose status its list decides, res-each.ts)
  for (const r of ir.resources) if (r.data == null && r.cache == null && !early.has(r.name) && !r.each) rs.set(r.name, r);
  const metas = new Map<string, object | Unknown>();
  const metaOf = (n: string) => {
    let m = metas.get(n);
    if (m === undefined) {
      metas.set(n, (m = new Unknown()));
      const r = rs.get(n)!, w = r.when == null ? true : known(r.when), u = r.call ? r.call.args : r.u;
      if (!r.paginate && !tokenOf(r) && u != null && !(w instanceof Unknown)) {
        const url = w ? known(u) : null;
        if (!(url instanceof Unknown)) metas.set(n, (m = Object.freeze({ loading: url != null, error: null, total: null, live: null, loadedAt: null })));
      }
    }
    return m;
  };
  const res = (meta: boolean) => new Proxy({}, {
    get(_, k) {
      if (typeof k != 'string' || !rs.has(k)) throw new Unknown();
      if (!meta) { const r = rs.get(k)!; return r.key || r.ls ? Object.freeze([]) : null; }
      const m = metaOf(k);
      if (m instanceof Unknown) throw m;
      return m;
    },
    has() { throw new Unknown(); },
  });
  const R0 = res(false), M0 = res(true);
  const scope: object = new Proxy({}, {
    get(_, k) {
      if (k == '$r') return R0;
      if (k == '$meta') return M0;
      const m = typeof k == 'string' ? /^\$s(\d+)$/.exec(k) : null, sid = m ? +m[1]! : -1;
      if (!stateOf.has(sid) || unknown.has(sid)) throw new Unknown();
      if (!inits.has(sid)) {
        inits.set(sid, new Unknown());
        try { inits.set(sid, fn(stateOf.get(sid)!)(scope)); } catch { inits.set(sid, new Unknown()); }
      }
      const v = inits.get(sid);
      // (a form's state, compiler/walk.ts: `$error` is null until a handler sets it, whatever the rest of its init reads)
      if (v instanceof Unknown && FORM.test(fns[stateOf.get(sid)!]!)) return new Proxy({}, { get: (_, k) => { if (k == '$error') { erred = true; return err; } throw new Unknown(); }, has() { throw new Unknown(); } });
      if (v instanceof Unknown || v == null || typeof v != 'object') throw new Unknown();
      return deep ? new Proxy(v, { get(o, k) { const x = Reflect.get(o, k); if (x !== null && typeof x == 'object') throw new Unknown(); return x; } }) : v;
    },
    has() { throw new Unknown(); },
  });
  /** `f`'s value with the initial state, or `Unknown` (also for a code that reads globals: a helper, `Date`...). */
  const known = (f: number): unknown => {
    // (only `$.$sN.field…` reads, literals and operators: no other name, so no helper, global or row value)
    const rest = fns[f]!.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`$]*`/g, '""').replace(/^\(\$\) =>/, '').replace(/\$\.\$s\d+/g, '0').replace(/\$\.\$(?:r|meta)\.(?=[A-Za-z_$])/g, '0.').replace(/\??\.[A-Za-z_$][\w$]*/g, '');
    if ([...rest.matchAll(/[A-Za-z_$][\w$]*/g)].some((m) => !['true', 'false', 'null', 'undefined', 'typeof', 'void'].includes(m[0]))) return new Unknown();
    // (a form's `$error` is null, or undefined when its init throws (scope.ts: `{}`): a value both give alike, the
    // conditions' (null and undefined: no template, no row))
    try { err = null; erred = false; const v = fn(f)(scope); if (!erred) return v; err = undefined; const w = fn(f)(scope); return Object.is(v, w) || (v == null && w == null) ? v : new Unknown(); } catch { return new Unknown(); }
  };
  const ids = new Set<number>(), skip = new Set<Binding>(), todo: number[] = [], decided = new Map<Binding, unknown>();
  // a component use with `data-sn-early="off"` (`NodeDef.lt`), or a binding `out` leaves to the runtime: none of its
  // bindings, and no template one of its anchors renders, at any depth, wherever else it is rendered (an instance left
  // out would shift the paint pass's adoption of that template's instances, CONTRACT.md "Draw pass" 4)
  const late = new Set<number>(), lt: number[] = [], anchors = anchorsOf;
  for (const nd of nodes) for (const b of nd.b) if ((honour && nd.lt) || out(b)) { skip.add(b); lt.push(...anchors(b)); }
  while (lt.length) { const t = lt.pop()!; if (late.has(t) || !ir.templates[t]) continue; late.add(t); for (const nd of ir.templates[t]!.nodes) for (const b of nd.b) lt.push(...anchors(b)); }
  const visit = (list: NodeDef[]) => {
    for (const nd of list) for (const b of nd.b) {
      if (b.k != 'if' && b.k != 'ch' && b.k != 'for') continue;
      if (nd.dl || skip.has(b) || anchors(b).some((t) => late.has(t))) { skip.add(b); continue; }
      const v = b.f == null ? new Unknown() : known(b.f);
      const k = !(v instanceof Unknown);
      if (k && b.k != 'ch') decided.set(b, b.k == 'for' ? v != null && Array.from(v as ArrayLike<unknown>).length > 0 : !!v);
      if (b.k == 'if') todo.push(...(!k ? [b.x!, ...(b.z != null ? [b.z] : [])] : v ? [b.x!] : b.z != null ? [b.z] : []));
      else if (b.k == 'ch') todo.push(...(!k ? b.c! : v ? [b.c![(v as [number])[0]]!].filter((t) => t != null) : []));
      else if (!k || (v != null && Array.from(v as ArrayLike<unknown>).length)) todo.push(b.x!);
    }
  };
  visit(ir.roots);
  while (todo.length) {
    const t = todo.pop()!;
    if (ids.has(t) || !has(t)) continue;
    ids.add(t);
    visit(ir.templates[t]!.nodes);
  }
  // (a resource the first frame knows is loading: not embedded, cached, requested early nor a `for` one, its URL known)
  const waits = (n: string) => { if (!rs.has(n)) return false; const m = metaOf(n); return !(m instanceof Unknown) && (m as { loading: boolean }).loading; };
  return { ids: [...ids].sort((a, b) => a - b), skip, decided, deep, waits };
}
