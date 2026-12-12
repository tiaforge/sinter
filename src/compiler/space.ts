// Reserved space: what the layout keeps for content that arrives after the first paint (lists, branches, waits).
import { isElement, attr, setAttr, detach, type P5Element, type P5Template, type P5Parent } from './dom.js';
import { pageSpec, lineColOf, report, tag } from './positions.js';
import { PLACEHOLDER_BASE, type Reserved, type Layout } from './layout.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { keptOf } from './finish.js';
import { unsizedFix } from './bindings.js';
import { BUILTIN_CALL } from './code-text.js';
import type { NodeDef, ResourceDef, Binding } from '../ir.js';
import { devBinding } from './walk.js';
import { shows } from './status-eval.js';
import type { Compiler, Ctx } from './compile.js';
import { strs } from './ir-pieces.js';

/**
 * The lists outside templates (and dialogs): each one's placeholder for the rows its resource brings
 * after the first paint (`Layout.reserve`: a paginated resource's `size` rows, or
 * `data-sn-reserve="n"`), and the box around it whose width follows its content
 * (`Layout.contentSized`). Read before the walk, which removes the bindings the cascade looks at.
 */
/** the roots a component's own `<style>` reaches from (its root, slot content it passes on), which the layout does not read */
export function styledRoots(cx: Compiler): Set<P5Element> {
  const styled = new Set(cx.componentFiles.size ? [...cx.uses].filter(([n]) => cx.componentFiles.get(n)?.css).flatMap(([, us]) => us.map((u) => u.root)) : []);
  for (const x of cx.slotEls) if (cx.componentFiles.get(x.caller)?.css) styled.add(x.el);
  return styled;
}

export function planSpace(cx: Compiler, doc: DefaultTreeAdapterMap['document'], layout: Layout, styledIn?: Set<P5Element>) {
  const resources = new Map<string, P5Element>(), lists: P5Element[] = [];
  const walk = (p: P5Parent, dialog: boolean) => {
    for (const c of p.childNodes) {
      if (!isElement(c)) continue;
      if (c.tagName === 'sn-resource' && attr(c, 'name')) resources.set(attr(c, 'name')!, c);
      if (c.tagName === 'template') {
        if (attr(c, 'data-sn-for') !== undefined && !dialog) lists.push(c);
        continue;
      }
      walk(c, dialog || c.tagName === 'dialog');
    }
  };
  walk(doc, false);
  const words = (t: string) => new Set(t.match(/[A-Za-z_$][\w$]*/g) ?? []);
  // the roots a component's own `<style>` reaches from (its root, slot content it passes on): the layout reads the page's
  // stylesheets, not these
  const styled = styledIn ?? styledRoots(cx);
  const inStyled = (tpl: P5Element) => {
    for (let up = tpl.parentNode as P5Element | null; up && 'attrs' in up; up = up.parentNode as P5Element | null) if (styled.has(up)) return true;
    const down = (p: P5Parent): boolean => p.childNodes.some((c) => isElement(c) && (styled.has(c) || down(c.tagName === 'template' ? (c as P5Template).content : c)));
    return down((tpl as P5Template).content);
  };
  for (const tpl of lists) {
    const sized = layout.contentSized(tpl);
    const m = /^\s*(?:\(\s*[A-Za-z_]\w*\s*,\s*[A-Za-z_]\w*\s*\)|[A-Za-z_]\w*)\s+in\s+([\s\S]+)$/.exec(attr(tpl, 'data-sn-for')!);
    let space: Reserved | null = null, names: string[] = [], form: 'static' | 'if' = 'static', why: string | null = null;
    // what follows a content-sized box waits for the list (`waitFor`): needs no row count, only which resources it can be
    let cands: string[] = [], waitForm: 'static' | 'if' = 'if';
    // read here: the walk removes the box's directives before it reaches the list
    const waitOff = sized ? attr(sized.el, 'data-sn-wait')?.trim() === 'off' : false;
    // planned in dev too (no placeholders there): what SN529 says follows the same plan as a build
    if (m) {
      const list = m[1]!.trim();
      // the resources the list can be: named in its expression, or in a `data-sn-let` around it that the expression reads
      // each `data-sn-let` entry around the list, innermost first, that the list's expression names
      // (and, for the resources, the entries those name in turn)
      const around: Array<{ k: string; v: string }> = [];
      for (let up = tpl.parentNode as P5Element | null; up && 'attrs' in up; up = up.parentNode as P5Element | null) {
        const l = attr(up, 'data-sn-let')?.trim().replace(/^\{|\}$/g, '');
        if (l) for (const [, k, v] of l.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([^,]*(?:\([^)]*\)[^,]*)*)/g)) around.push({ k: k!, v: v! });
      }
      const used = words(list);
      for (const { k, v } of around) if (used.has(k)) for (const w of words(v)) used.add(w);
      names = [...used].filter((n) => resources.has(n));
      cands = names.slice();
      // worth a note when it does not work out: a list over a paginated resource
      if (names.some((n) => attr(resources.get(n)!, 'paginate') !== undefined)) why = '';
      if (names.length && !names.every((n) => attr(resources.get(n)!, 'paginate') !== undefined)) { names = []; why &&= ''; if (why === '') why = 'it can be a resource without `paginate`, whose rows the build cannot count'; }
      // only a choice between resources (`$url.feed ? feed : articles`, `a ?? b`): no call, member or index (a filter, a
      // field), whose rows the build could not count
      const chooses = (t: string) => {
        const bare = t.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`$]*`/g, '0').replace(/\$url\.[A-Za-z_$][\w$]*/g, '0');
        return !/[.[\]{}]|[\w$)\]]\s*\(|=>/.test(bare);
      };
      const lets = around.filter(({ k }) => words(list).has(k)).map(({ v }) => v);
      if (![list, ...lets].every(chooses)) cands = [];
      if (cands.some((c) => ['for', 'call'].some((x) => attr(resources.get(c)!, x) !== undefined))) cands = [];
      waitForm = cands.length === 1 && list === cands[0] && attr(resources.get(cands[0])!, 'when') === undefined ? 'static' : 'if';
      if (![list, ...lets].every(chooses)) { if (why === '') why = 'the list is not a resource or a choice between resources (a filter, a field), whose rows the build could count'; names = []; }
      const rs = names.map((n) => resources.get(n)!);
      // paginated (their size, the least), loading by URL or always: not `each` or `call`, nor data the page has (embedded)
      const ok = rs.length && rs.every((r) => attr(r, 'paginate') !== undefined && !['for', 'call'].some((x) => attr(r, x) !== undefined));
      if (rs.length && !ok && why === '') why = 'a resource with `for` or `call`';
      // the list is a resource that always loads: the placeholder is page markup; else it shows by its resources' status,
      // which the early file decides (`if`)
      form = names.length === 1 && list === names[0] && attr(rs[0]!, 'when') === undefined ? 'static' : 'if';
      const n = ok ? Math.min(...rs.map((r) => pageSpec(cx, r)?.size ?? NaN)) : NaN;
      // in a box whose width follows its content, only rows of a width of their own (the placeholder takes it)
      if (Number.isInteger(n) && n > 0 && styled.size && inStyled(tpl)) { if (why === '') why = 'a component\'s own `<style>` styles the rows or their container, and the build reads only the page\'s stylesheets'; }
      else if (Number.isInteger(n) && n > 0) {
        // (the `if` form's anchor after the rows is comments: `:last-child` and the like see the rows as the last elements)
        // the dry run (`styledIn`: the copy): the first pass's result, when what it read is the same in the copy
        const dry = cx.dry, count = Math.min(n, 1000);
        const trace = styledIn && dry ? dry.traces.get(tpl) : undefined;
        const reused = trace ? layout.reuse(trace, (el) => dry!.twin.get(el)) : undefined;
        if (reused !== undefined) space = reused;
        else if (dry && !styledIn && dry.twin.has(tpl)) {
          const tr = layout.reserveTraced(tpl, count, { sized: !!sized });
          dry.traces.set(dry.twin.get(tpl)!, tr);
          space = tr.result;
        } else space = layout.reserve(tpl, count, { sized: !!sized });
        if (!space && why === '') why = sized && layout.unreserved?.startsWith('the box') ? `the box around it is as wide as its content (${sized.widths}), and the rows have no width of their own (SN529)` : layout.unreserved ?? 'unknown';
      }
    }
    // images in the rows without a height before their file: each one grows its row when it loads
    // with what its `src` is bound to (read here: the walk removes the bindings), for the fix SN530 suggests
    const unsized: Array<{ el: P5Element; src: string | null; v: string | null }> = [];
    const v = /^\s*(?:\(\s*([A-Za-z_]\w*)\s*,\s*[A-Za-z_]\w*\s*\)|([A-Za-z_]\w*))\s+in\b/.exec(attr(tpl, 'data-sn-for')!);
    const srcOf = (c: P5Element) => /(?:^|[{,]\s*)src\s*:\s*([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+)\s*(?=[,}])/.exec(attr(c, 'data-sn-attr') ?? '')?.[1]?.replace(/\?\./g, '.') ?? null;
    const scan = (p: P5Parent) => { for (const c of p.childNodes) { if (!isElement(c)) continue; if (/^(img|video|iframe|embed|object)$/.test(c.tagName) && layout.sized(c) === false) unsized.push({ el: c, src: srcOf(c), v: v?.[1] ?? v?.[2] ?? null }); scan(c.tagName === 'template' ? (c as P5Template).content : c); } };
    scan((tpl as P5Template).content);
    cx.spacePlan.set(tpl, { sized, space, resources: space ? names : [], names: cands, waitForm, waitOff, form, list: m?.[1]!.trim() ?? '', why: why || null, unsized });
  }
}

/**
 * A placeholder's class: unique across pages, should two pages' rules end up in one stylesheet; in a kept element,
 * from its name and its own count, the same on every page that keeps it (the next page's rule sizes the one kept)
 */
function spaceKey(cx: Compiler, pre: string, el: P5Element): string {
  const kn = keptOf(cx, el), rel = kn !== undefined ? `kept:${kn}` : cx.opts.file.slice(cx.opts.root.length).replace(/^[\\/]+/, '');
  let hash = 0x811c9dc5;
  for (const ch of rel) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193);
  const n = kn !== undefined ? cx.keptSpaceN.get(kn) ?? 0 : cx.spaceN++;
  if (kn !== undefined) cx.keptSpaceN.set(kn, n + 1);
  return `${pre}${(hash >>> 0).toString(36).slice(0, 4)}${kn !== undefined ? 'k' : ''}${n}`;
}

/**
 * After a list's template is compiled: SN529 for a list over late data in a box whose width its rows
 * decide, and the planned placeholder after the template. `static` (the list is a resource that always
 * loads): an element whose one binding removes it once the resource has rows or no load is running.
 * `if` (a `when`, a `data-sn-let` or an expression over resources): a `data-sn-if` over the same, so
 * the early file decides it from the resources' status at mount, and the page module removes it as any
 * branch. A "Loading…" branch over the same status right before the list takes the placeholder's place.
 */
export function spaceFor(cx: Compiler, el: P5Element, node: NodeDef, ctx: Ctx) {
  const plan = cx.spacePlan.get(el);
  const b = node.b.find((x) => x.k === 'for');
  if (!plan || !b || ctx.tid >= 0) return;
  const late = strs(b.d).map((d) => /^\$r\.([^.]+)/.exec(d)?.[1]).filter((n): n is string => !!n && !cx.embedded.has(n));
  const names = plan.resources, deps = strs(b.d);
  const reads = (d: string) => names.some((n) => d === `$r.${n}` || d.startsWith(`$r.${n}.`));
  // the static form: the list's only dependency is its resource; the if form: the resources and what the first paint knows
  // every resource's load starts at mount: else the space would go at mount and come back. The static form needs no more
  // (a `src` over state starts from its first values); the if form needs its resources `predictable`
  const pre = predictable(cx);
  const starts = (n: string) => { const def = cx.resources.find((r) => r.name === n); return !!def && !def.src.some((x) => typeof x === 'number' && /\$(r|meta|el)\b/.test(cx.fns[x]!)); };
  const held = !!plan.space && names.length > 0 && !names.some((n) => cx.embedded.has(n)) && names.every((n) => /^[A-Za-z_$][\w$]*$/.test(n))
    && names.every((n) => (plan.form === 'static' ? starts(n) : pre.has(n)))
    && (plan.form === 'static' ? deps.every(reads) : deps.every((d) => reads(d) || d === '$url' || d.startsWith('$url.') || d === '$locale'));
  const waits = plan.sized?.siblings && late.length && !held ? waitFor(cx, el, plan, deps, starts, pre, ctx) : false;
  if (plan.sized?.siblings && late.length && !held && !waits) {
    const what = plan.sized.el.tagName + (attr(plan.sized.el, 'class') ? `.${attr(plan.sized.el, 'class')!.trim().split(/\s+/).join('.')}` : '');
    report(cx, el, 'data-sn-for', 'SN529', `this list's rows arrive after the first paint inside \`<${what}>\`, whose width follows its content (${plan.sized.widths}): the rows widen it and move what is beside it`, 0,
      'give that box a width or flex basis of its own (`flex: 1 1 0`, `width: 100%`), or give the rows a width');
  }
  if (late.length) for (const u of plan.unsized) report(cx, u.el, null, 'SN530', `\`<${u.el.tagName}>\` in a list whose rows arrive after the first paint has no height before its file loads: when it does, its row grows and what follows moves`, 0,
    unsizedFix(cx, u, plan.list));
  const note = (why: string) => {
    const o = cx.origins.get(el), at = o && el.sourceCodeLocation ? lineColOf(cx, o.src, el.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
    cx.unheld.push({ file: o?.file ?? cx.opts.file, line: at.line, col: at.col, why });
  };
  if (plan.why && !waits) note(plan.why);
  else if (plan.space && !held) note(!names.every((n) => (plan.form === 'static' ? starts(n) : pre.has(n))) ? 'a resource\'s `src` or `when` reads more than the URL (state, another resource): its load may not start when the page module mounts' : 'the list reads more than its resources and the URL');
  if (!held || !plan.space || !cx.opts.paintCss) return;
  const k = spaceKey(cx, 'snr', el);
  const tag = plan.space.tag, markup = `<${tag} class="sn-reserve ${k}" aria-hidden="true"></${tag}>`;
  if (plan.form === 'static') {
    const ph = afterList(cx, el, markup);
    cx.spaces.push({ list: el, names, k, space: plan.space, note, ph, node: goneWithRows(cx, el, tag, names[0]!, ctx) });
  } else {
    // no rows yet, and one of the resources loading: the walk compiles it next, as page markup
    const t = branchAfterList(cx, el, `!(${plan.list})?.length && (${names.map((n) => `$meta.${n}.loading`).join(' || ')})`, markup);
    cx.spaces.push({ list: el, names, k, space: plan.space, note, tpl: t });
  }
}

/** `markup`'s element, put right after the list's template `el` */
function afterList(cx: Compiler, el: P5Element, markup: string): P5Element {
  const parent = el.parentNode as P5Element, at = parent.childNodes.indexOf(el) + 1;
  const x = parse5.parseFragment(markup).childNodes[0] as P5Element;
  x.parentNode = parent;
  parent.childNodes.splice(at, 0, x as never);
  return x;
}

/** a `data-sn-if` template over `cond` holding `markup`, right after the list's template `el`: the walk compiles it next, as page markup */
function branchAfterList(cx: Compiler, el: P5Element, cond: string, markup: string): P5Element {
  const t = afterList(cx, el, `<template data-sn-if="${cond.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${markup}</template>`);
  const origin = cx.origins.get(el);
  if (origin) tag(cx, t, origin);
  return t;
}

/**
 * The node of an element after the list `el` that removes itself once the resource `name` has rows or no load
 * is running: it ended (empty, failed) or never started (a `src` that cannot be built); the load starts at mount, before this runs
 */
function goneWithRows(cx: Compiler, el: P5Element, tag: string, name: string, ctx: Ctx): NodeDef {
  const r = `.${name}`;
  return { tag, p: ctx.stateIdx, b: [devBinding(cx, { k: 'imp', f: cx.fn(`($) => ($.$r${r}?.length || !$.$meta${r}.loading) && $.$el.remove()`, { el, attr: 'data-sn-for', shift: 0 }), d: [`$r.${name}`, `$meta.${name}`], e: 1 })] };
}

/**
 * A list over late data in a box whose width follows its content, with boxes after it (SN529's case), and no
 * space held: what follows the box stays invisible (`visibility: hidden`, still laid out) while the list's first
 * rows load, so when they widen or lengthen the box nothing that is shown moves. A marker after the list's
 * template is there exactly then: the static form's element is removed for good once the resource has rows or no
 * load is running; the `if` form's branch shows with no rows while one of its resources the early file knows
 * makes its first load (`!loadedAt`): a resource it cannot tell (a `when` over another resource, as "Your Feed"
 * over the user) never shows it. The box's following siblings are hidden by a rule over the marker (`:has()`;
 * a browser without it shows them, as before), for at most 3 s (an animation), should the page script never run.
 * Builds only; dev plans the same and reports nothing. Returns whether it did (then no SN529).
 */
function waitFor(cx: Compiler, el: P5Element, plan: NonNullable<ReturnType<typeof cx.spacePlan.get>>, deps: string[], starts: (n: string) => boolean, pre: Map<string, ResourceDef>, ctx: Ctx): boolean {
  const names = plan.names, box = plan.sized?.el;
  if (!box || !names.length || names.some((n) => cx.embedded.has(n) || !/^[A-Za-z_$][\w$]*$/.test(n))) return false;
  if (plan.waitOff) return false;
  const reads = (d: string) => names.some((n) => d === `$r.${n}` || d.startsWith(`$r.${n}.`));
  const known = names.filter((n) => pre.has(n));
  if (plan.waitForm === 'static' ? !(names.every(starts) && deps.every(reads)) : !(known.length && deps.every((d) => reads(d) || d === '$url' || d.startsWith('$url.') || d === '$locale'))) return false;
  const o = cx.origins.get(el), at = o && el.sourceCodeLocation ? lineColOf(cx, o.src, el.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
  const what = box.tagName + (attr(box, 'class') ? `.${attr(box, 'class')!.trim().split(/\s+/).join('.')}` : '');
  cx.waits.push({ file: o?.file ?? cx.opts.file, line: at.line, col: at.col, what, widths: plan.sized!.widths });
  if (!cx.opts.paintCss) return true;
  const k = spaceKey(cx, 'snw', el);
  setAttr(box, 'class', [attr(box, 'class'), k].filter(Boolean).join(' '));
  const markup = `<i class="${k}m" hidden></i>`;
  if (plan.waitForm === 'static') {
    const mk = afterList(cx, el, markup);
    cx.pendingSpace.push({ el: mk, node: goneWithRows(cx, el, 'i', names[0]!, ctx) });
  } else branchAfterList(cx, el, `!(${plan.list})?.length && (${known.map((n) => `$meta.${n}.loading && !$meta.${n}.loadedAt`).join(' || ')})`, markup);
  if (!cx.waitRules.length) cx.waitRules.push('@keyframes sn-wait { to { visibility: visible } }');
  // `:not(#_)`: an id's weight, over the author's rules for those boxes; the animation shows them after 3 s whatever happens
  // only at the widths where the box follows its content: elsewhere nothing moves, and nothing is hidden
  const rule = `.${k}:has(.${k}m) ~ :not(#_) { visibility: hidden; animation: sn-wait 0s 3s forwards }`;
  for (const [lo, hi] of plan.sized!.ranges) {
    // the breakpoints are the stylesheets' own: `max-width` one hundredth below the next so the two never overlap
    const q = [lo > 0 ? `(min-width: ${Math.round(lo * 100) / 100}px)` : '', hi !== undefined ? `(max-width: ${Math.round(hi * 100) / 100 - 0.02}px)` : ''].filter(Boolean).join(' and ');
    cx.waitRules.push(q ? `@media ${q} { ${rule} }` : rule);
  }
  return true;
}

/**
 * After the walk, every binding compiled: each planned placeholder against the page's loading indicators,
 * the `data-sn-if` and `data-sn-show` bindings over one of its resources' status (tried with `shows`: while
 * loading with no rows, with rows, and loaded). One that does not show while loading with no rows never meets
 * it. A branch right before the list (only templates between) with one element, which shows exactly then,
 * takes the placeholder's place: the rows' box, and the placeholder hidden while it shows. Any other that may
 * show then leaves the list without space, as the two would be taller than the rows.
 */
export function settleSpace(cx: Compiler) {
  const elOf = new Map<NodeDef, P5Element>([...cx.paints.map((x) => [x.node, x.el] as const), ...cx.tplEls]);
  const bindings = [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)].flatMap((nd) => nd.b.filter((b) => (b.k === 'if' || b.k === 'show') && b.f !== undefined).map((b) => ({ b, el: elOf.get(nd) })));
  for (const sp of cx.spaces) {
    const reads = (b: Binding) => strs(b.d).some((d) => sp.names.some((n) => d === `$meta.${n}` || d.startsWith(`$meta.${n}.`)));
    const kids = (sp.list.parentNode as P5Element).childNodes.filter(isElement), at = kids.indexOf(sp.list);
    let branch: P5Element | null = null, clash = false;
    for (const { b, el } of bindings) {
      if (!reads(b) || (sp.tpl && el === sp.tpl)) continue;
      const code = cx.fns[b.f!]!, now = shows(code, sp.names, { loading: true }, []);
      if (now === false) continue;
      const i = el ? kids.indexOf(el) : -1;
      const roots = b.k === 'if' && el ? ((el as P5Template).content?.childNodes ?? []).filter((c) => isElement(c) || (c.nodeName === '#text' && /\S/.test((c as DefaultTreeAdapterMap['textNode']).value))) : [];
      if (now === true && !branch && b.k === 'if' && i >= 0 && i < at && kids.slice(i + 1, at).every((x) => x.tagName === 'template')
        && shows(code, sp.names, { loading: true }, [{}]) === false && shows(code, sp.names, { loading: false }, []) === false && roots.length === 1 && isElement(roots[0]!)) branch = roots[0] as P5Element;
      else clash = true;
    }
    // a resource the server embeds (a slot the walk added, `embed`): its rows are in the first frame
    const served = sp.names.some((n) => cx.resources.find((r) => r.name === n)?.data != null);
    if (served || clash) {
      sp.note(served ? 'its data is embedded by the server, in the first frame' : 'a loading indicator over the same status may show with the space, and the two would be taller than the rows (one "Loading…" branch right before the list, as one element, takes its place)');
      if (sp.ph) detach(sp.ph);
      // the inserted branch never shows
      if (sp.tpl) { const nd = cx.paints.find((x) => x.el === sp.tpl)?.node, ib = nd?.b.find((x) => x.k === 'if'); if (ib) ib.f = cx.fn('($) => (false)'); }
      continue;
    }
    if (sp.ph && sp.node) cx.pendingSpace.push({ el: sp.ph, node: sp.node });
    // `:not(#_)` counts as an id: the rules win over the author's, `!important` ones of an id and two classes or less included
    if (!cx.paintRules.length) cx.paintRules.push(`.sn-reserve:not(#_) { ${PLACEHOLDER_BASE} }`);
    const k = sp.k, sel = `.sn-reserve.${k}:not(#_)`, media = (from: number, rule: string) => (from ? `@media (min-width: ${Math.round(from * 100) / 100}px) { ${rule} }` : rule);
    for (const p of sp.space.pieces) cx.paintRules.push(media(p.from, `${sel} { ${p.decls} }`));
    if (branch) {
      // the branch takes the rows' box (their height, their outer margins, which collapse with what is around as the rows'
      // will), and while it shows, the placeholder after it does not
      setAttr(branch, 'class', [attr(branch, 'class'), `${k}b`].filter(Boolean).join(' '));
      cx.paintRules.push(`.${k}b ~ .sn-reserve.${k}:not(#_) { display:none !important }`);
      for (const p of sp.space.pieces) cx.paintRules.push(media(p.from, `.${k}b:not(#_) { box-sizing:border-box !important;min-height:${p.height} !important;margin-top:${p.mt} !important;margin-bottom:${p.mb} !important }`));
    }
  }
}

/**
 * The resources whose state when the page module mounts the build can tell: no data, loading
 * if their `when` holds. Not embedded, `each` or `call`; a `when` only over what the first paint
 * knows (`$url`, `$now`, `$locale`, helpers but the built-in formatters; not state).
 */
export function predictable(cx: Compiler): Map<string, ResourceDef> {
  const out = new Map<string, ResourceDef>();
  const userHelpers = new Set(cx.opts.helpers.names);
  const builtin = (code: string) => [...code.matchAll(BUILTIN_CALL())].some((m) => !userHelpers.has(m[1]!));
  for (const def of cx.resources) {
    if (def.call || def.each || def.data != null || cx.embedded.has(def.name)) continue;
    // its URL and its `when` (and the page it starts at) over what the first paint knows: then its load starts at mount
    // exactly when the `when` holds. Not state (its fields at mount may differ from their first values), nor another
    // resource (its data is not there at mount: the load waits for it)
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => cx.fns[i]!);
    if (codes.some((c) => builtin(c) || /\$(r|meta|el)\b/.test(c))) continue;
    if (!strs(def.deps).every((d) => d === '$now' || d === '$locale' || d === '$url' || d.startsWith('$url.'))) continue;
    out.set(def.name, def);
  }
  return out;
}
