// Instances: each component use's scope (props, state, slots, fills), recursion points, tree fills and choices placed
// at runtime, and the shared definitions compiled once per build.
import { analyze, aliasNote, wild, type ComponentScope, type LetEntry, type Scope, type SlotScope, type ExprResult } from './expr.js';
import { crossesPackage, componentFile } from './component-files.js';
import { touch, unitCheck } from './units.js';
import { report } from './positions.js';
import { entryValue, stateKeys } from './expr-queries.js';
import { didYouMean } from './diagnostics.js';
import { isSecondPass } from './hand-off.js';
import { typeMembers } from './components.js';
import { attr, isElement, setAttr, detach, hasSnDeep, type P5Node, type P5Element, type P5Template, type P5Parent } from './dom.js';
import type { NodeDef, Binding } from '../ir.js';
import * as parse5 from 'parse5';
import { lateTag, defaultShape, shapeChildren, once, placements, expandComponents } from './expand.js';
import type * as acorn from 'acorn';
import { parseExpression } from './parse.js';
import { recordChild, replay as replayUnit, type Refused, type Plan } from './link.js';
import { unitShiftBy, SHIFT_STATS } from './route-switches.js';
import type { Compiler, Use, FillChain, Placement, Site, Ctx, ChoiceGroup } from './compile.js';
import { useDepth, realNode, exclusive, propsDecl, CHOICE_TABLE, landingOf } from './component-uses.js';
import { usesEl } from './ir-pieces.js';
import { mergeText, INERT_FILLS } from './node-marks.js';
import { parsedText, describedAttr, quietElement, quietMarkup } from './parse-caches.js';
import { foldConstants, locOf, expr, typeLast, tagFill, checkNames, lazyLet, checkExpr, addSources, position, devBinding, newTemplate, walkChildren, bindings, devAt } from './walk.js';
import { cloneTree } from './second-pass.js';
import { aliasSites } from './aliases.js';

/**
 * The scope of a component's markup: its props, each the caller's expression (inlined where it
 * is read, as `data-sn-let`), and nothing else of the caller's.
 */
export function componentScope(cx: Compiler, use: Use, caller: Scope): Scope {
  touch(cx, use);
  use.caller = caller;
  const name = use.name;
  const declared = use.props?.map((m) => m.name) ?? null;
  // the shared definition of a component used inside itself: its props are the row's item, given at each use
  const def = cx.defHosts.get(use.host);
  const { lets, passed } = def
    ? { lets: (use.props ?? []).map((m): LetEntry => ({ name: m.name, code: `$.${def.rt}.${m.name}`, deps: [], usesEl: false, usesIndex: false, resource: null, prop: true, src: [`@def:${name}:${m.name}`] })), passed: new Set(declared) }
    : propLets(cx, use, caller);
  if (!def && !use.head && !use.shape) foldConstants(cx, use, lets);
  const outer = new Set<string>([...(caller.lets ?? []).map((l) => l.name), ...caller.loops.map((l) => l.name), ...caller.states.flatMap((x) => [...x.names])]);
  // no `data-sn-emits`: no events; one the compiler cannot list (an alias): not checked here
  const around = caller.component?.runtime;
  const runtime: Set<string> | 'all' = def || around === 'all' ? 'all' : new Set([...(around ?? []), ...caller.loops.map((l) => l.rt ?? l.name)]);
  // tree slots: the fills its markup's tree placements take, nearer roots over outer ones (rule 4); a shared
  // definition takes them from its row's item, at run time
  // a root in caller markup (slot content, a fill, a page) starts a new contract (rule 3); in its own package's
  // markup, the fills of slots it also declares pass into it, and one written on its tag wins (rule 4)
  const inherit = def ? { expr: `$.${def.rt}.$f`, own: new Map<string, number | null>() } : cx.slotOf.has(use.host) || crossesPackage(cx, use) ? undefined : caller.component?.fills;
  let fills = inherit;
  if (use.slots?.size) {
    const own = new Map(inherit?.own ?? []);
    for (const k of use.slots.keys()) {
      const id = use.treeFills?.get(k)?.id;
      if (id !== undefined) own.set(k, id);
      else if (!inherit || (!own.has(k) && !inherit.expr)) own.set(k, null);
    }
    fills = { expr: inherit?.expr ?? null, own };
  }
  const cs: ComponentScope = { name, outer, runtime, id: cx.useIds, ...(use.layout ? {} : { level: useDepth(use) + 1 }), ...(fills ? { fills } : {}), ...(use.late || caller.component?.late ? { late: true } : {}), ...(use.emitsText === null ? { emits: null } : use.emits ? { emits: use.emits.map((m) => m.name) } : {}) };
  use.scope = cs;
  cx.useById.set(cx.useIds++, use);
  if (cx.checking) {
    cx.frameOf.set(cs, cx.checkFrames.length);
    cx.checkFrames.push({ kind: 'props', component: name, type: { kind: 'ts', text: use.propsText.trim() || '{}', loc: locOf(cx, use.template, use.layout ? 'data-sn-layout' : use.head ? 'data-sn-head' : 'data-sn-component') }, names: declared ?? [...passed], ...(!use.props && !use.layout ? { alias: true } : {}) });
  }
  return { loops: [], states: [], lets, component: cs };
}

/**
 * What a head component's markup sees, computed once for all its elements. `base`: the scope where
 * its elements are. Its caller is the page there, or the head component whose markup has the tag,
 * or, for slot content, the caller of the component it was passed into.
 */
export function headMarkup(cx: Compiler, use: Use, base: Scope): Scope {
  return use.markup ??= componentScope(cx, use, headCaller(cx, use, base));
}

export function headCaller(cx: Compiler, use: Use, base: Scope): Scope {
  const slot = cx.slotOf.get(use.host);
  if (slot) return slot.caller ?? (slot.head ? (headMarkup(cx, slot, base), slot.caller!) : base);
  if (use.head?.parent) return headMarkup(cx, use.head.parent, base);
  return base;
}

/**
 * What a fill sees: the scope of the markup that wrote it, and `$slot`. `at`: the component's scope at
 * the placement, where its `data-sn-with` is compiled; through forwarding slots, each outer
 * placement's `data-sn-with` is compiled with the inner one's `$slot`. Computed once per fill.
 */
/** The scope a fill was compiled in, for the children its `<slot>` places: at the fill's instance, which is the longest one recorded that `inst` (theirs, in a row deeper down) starts with. */
export function fillAt(cx: Compiler, chain: FillChain, inst: string): { at: Scope; fill: Scope } | undefined {
  // (rows copied inside the children, whose fill was not copied: the chain they were copied from)
  let c: FillChain | undefined = chain;
  while (c && !cx.fillScopes.has(c)) c = cx.chainCopyOf.get(c);
  const byInst = c && cx.fillScopes.get(c);
  if (!byInst) return undefined;
  let best: string | null = null;
  for (const k of byInst.keys()) if (inst.startsWith(k) && (best === null || k.length > best.length)) best = k;
  return best === null ? undefined : byInst.get(best);
}

export function fillScope(cx: Compiler, chain: FillChain, at: Scope, writer: Use | null, inst = ''): Scope {
  let byInst = cx.fillScopes.get(chain);
  if (!byInst) cx.fillScopes.set(chain, byInst = new Map());
  let rec = byInst.get(inst);
  if (!rec) {
    let scope = at;
    for (let i = chain.length - 1; i >= 0; i--) {
      const p = chain[i]!;
      scope = { ...(p.use.caller ?? scope), slot: placementData(cx, p, scope) };
    }
    rec = { at, fill: scope };
    byInst.set(inst, rec);
  }
  return writer?.caller ? { ...writer.caller, slot: rec.fill.slot! } : rec.fill;
}

/** A placement's `data-sn-with`, in the component's scope at the placement: `$slot`, checked against the slot's `T`. */
export function placementData(cx: Compiler, p: Placement, scope: Scope): SlotScope {
  const el = p.el, T = p.member.slot!;
  const members = new Map<string, LetEntry>();
  const src = attr(el, 'data-sn-with');
  const known = typeMembers(T);
  if (src !== undefined) {
    const r = expr(cx, el, 'data-sn-with', scope, { mode: 'value', object: 'literal-keys' });
    if (cx.checking) typeLast(cx, { returns: { kind: 'ts', text: T, loc: locOf(cx, p.use.template, 'data-sn-component', p.member.offset) } });
    for (const e of r.entries ?? []) {
      if (known && !known.some((m) => m.name === e.key)) {
        const names = known.map((m) => m.name);
        report(cx, el, 'data-sn-with', 'SN313', `\`${e.key}\` is not in \`Slot<${T}>\` of \`${p.name}\`; ${names.length ? `it passes ${names.map((x) => `\`${x}\``).join(', ')}` : 'it passes nothing'}.${didYouMean(e.key, names)}`, e.offset);
        continue;
      }
      if (members.has(e.key)) continue;
      const v = entryValue(r, e);
      const q = v ? analyze(src.slice(v.start, v.end), scope, cx.page, { mode: 'value', report: () => {} }) : null;
      members.set(e.key, { name: `$slot.${e.key}`, code: q?.ok ? q.inner : 'undefined', deps: q?.deps ?? [], usesEl: q?.usesEl ?? false, usesIndex: q?.usesIndex ?? false, resource: q?.resource ?? null, src: q?.itemOf ?? null, list: q?.listOf ?? null, ...(q?.pieces ? { pieces: q.pieces } : {}) });
    }
    for (const m of known ?? []) if (!m.optional && !members.has(m.name)) report(cx, el, 'data-sn-with', 'SN313', `the placement of \`${p.name}\` passes no \`${m.name}\`, which \`Slot<${T}>\` needs`, 0);
  }
  const all = [...members.values()];
  const whole: LetEntry = {
    name: '$slot', code: `{ ${[...members].map(([k, l]) => `${JSON.stringify(k)}: (${l.code})`).join(', ')} }`,
    deps: [...new Set(all.flatMap((l) => l.deps))], usesEl: all.some((l) => l.usesEl), usesIndex: all.some((l) => l.usesIndex), resource: null,
  };
  const out: SlotScope = { name: p.name, component: p.use.name, whole, members };
  if (cx.checking) {
    cx.frameOf.set(out, cx.checkFrames.length);
    cx.checkFrames.push({ kind: 'slot', type: { kind: 'ts', text: T, loc: locOf(cx, p.use.template, 'data-sn-component', p.member.offset) }, name: p.name, component: p.use.name });
  }
  return out;
}

/** What a component's markup sees when its root is not one plain element: computed once, at the first of its top nodes. */
/** The instance path `el` is in: its own, or that of the nearest row of an unrolled loop or instance expanded at build time around it. */
export function instOf(cx: Compiler, el: P5Node): string {
  for (let x: P5Node | null = el; x; x = (x as { parentNode: P5Node | null }).parentNode) {
    const at = isElement(x) ? cx.instAt.get(x) ?? cx.rowOf.get(x)?.inst ?? cx.caseInst.get(x) : undefined;
    if (at !== undefined) return at;
  }
  return '';
}

export function markupOf(cx: Compiler, u: Use, at: Scope, inst = '', here = false): Scope {
  // (per instance: the copies of an unrolled row, or of an expanded instance, share the use)
  // the caller's scope: the slot content's writer's, with `$slot` when the tag is a fill (`at`: where it is placed)
  const caller = () => (cx.fillOf.has(u.host) ? tagFill(cx, u, at, inst) : (here ? undefined : u.hostSlot?.caller) ?? at);
  if (!inst) return u.markup ??= componentScope(cx, u, caller());
  let byInst = cx.markups.get(u);
  if (!byInst) cx.markups.set(u, byInst = new Map());
  let s = byInst.get(inst);
  if (!s) byInst.set(inst, s = componentScope(cx, u, caller()));
  return s;
}

/** `data-sn-state` on `el`, compiled onto `node`: the scope its subtree sees. */
export function stateOf(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope): Scope {
  const r = expr(cx, el, 'data-sn-state', scope, { mode: 'value', object: 'state' });
  if (r.ok) {
    const sid = cx.nextSid++;
    node.state = cx.fn(r.code);
    node.sid = sid;
    const entry = { sid, names: new Set(r.entries!.map((e) => e.key)) };
    if (cx.checking) {
      cx.frameOf.set(entry, cx.checkFrames.length);
      const first = [...entry.names].map((n) => r.entries!.find((e) => e.key === n)!);
      const locs = first.map((e) => locOf(cx, el, 'data-sn-state', e.offset));
      const nested = first.filter((e) => e.nested).map((e) => `${JSON.stringify(e.key)}: ${e.nested}`);
      cx.checkFrames.push({ kind: 'state', names: [...entry.names], init: cx.lastExpr, locs, ...(nested.length ? { nested: `{ ${nested.join('; ')} }` } : {}) });
    }
    checkNames(cx, el, 'data-sn-state', scope, [...entry.names]);
    scope = { ...scope, states: [...scope.states, entry] };
    if (attr(el, 'data-sn-persist') !== undefined && attr(el, 'data-sn-model') === undefined) {
      node.persist = attr(el, 'data-sn-persist')!;
      cx.features.add('persist');
    }
    cx.stateInits.push({ sid, fields: r.entries!.map((e) => ({ key: e.key, code: e.code, deps: e.deps })), persist: node.persist ?? null });
    // a field initialized with one of the page's objects (a prop, a resource's item) is an alias of it
    for (const e of r.entries!) {
      const a0 = cx.page.aliases?.length ?? 0;
      for (const p of e.pieces ?? []) (cx.page.aliases ??= []).push({ t: wild([`$s${sid}`, e.key, ...p.sub]), s: p.src && wild(p.src), ...aliasNote(p) });
      aliasSites(cx, a0, el, 'data-sn-state', attr(el, 'data-sn-state') ?? '', e.offset);
      if (!e.prim) (cx.page.objectFields ??= new Set()).add(`$s${sid}.${e.key}`);
    }
    const site: Site = { el, attr: 'data-sn-state', shift: 0 };
    cx.stateAt.set(sid, { site, fields: new Map(r.entries!.map((e) => [e.key, { ...site, shift: e.offset }])) });
  }
  return scope;
}

/** A use's props: each the caller's expression (checked against the declaration), as `data-sn-let` names. */
export function propLets(cx: Compiler, use: Use, caller: Scope): { lets: LetEntry[]; passed: Set<string> } {
  const host = use.host, name = use.name;
  const lets: LetEntry[] = [];
  const passed = new Set<string>();
  const declared = use.props?.map((m) => m.name) ?? null;
  const src = attr(host, 'data-sn-with');
  if (src !== undefined) {
    const r = expr(cx, host, 'data-sn-with', caller, { mode: 'value', object: 'literal-keys', waits: true });
    // a missing prop the compiler reports itself (SN313); TypeScript checks each given one against its declared type,
    // so `undefined` fits only an optional one (`at: last?.tick` for `at: number` is an error under strictNullChecks;
    // a given undefined is passed, over a default of the root's state). (`& Partial<…>`: a key it does not declare
    // is an error there too, as when it is given alone)
    if (cx.checking) {
      const given = [...new Set((r.entries ?? []).map((e) => e.key).filter((k) => declared?.includes(k)))];
      const props = use.propsText.trim() || '{}';
      typeLast(cx, { returns: { kind: 'ts', text: use.props ? `Pick<${props}, ${given.map((k) => JSON.stringify(k)).join(' | ') || 'never'}> & Partial<${props}>` : use.propsText, loc: locOf(cx, use.template, use.layout ? 'data-sn-layout' : use.head ? 'data-sn-head' : 'data-sn-component') } });
    }
    for (const e of r.entries ?? []) {
      const slot = use.slots?.get(e.key);
      if (slot) {
        report(cx, host, 'data-sn-with', 'SN313', `\`${e.key}\` is a slot of \`<${name}>\` (\`Slot<${slot.slot}>\`), not a prop: it is filled with markup`, e.offset,
          `put the content in the tag: \`<${name}><span slot="${e.key}" data-sn-text="$slot…"></span></${name}>\``);
        continue;
      }
      if (declared && !declared.includes(e.key)) {
        report(cx, host, 'data-sn-with', 'SN313', `\`${e.key}\` is not a prop of \`<${name}>\`; ${declared.length ? `its props are ${declared.map((x) => `\`${x}\``).join(', ')}` : 'it declares none'}.${didYouMean(e.key, declared)}`, e.offset);
        continue;
      }
      if (passed.has(e.key)) continue;
      passed.add(e.key);
      const v = entryValue(r, e);
      const q = v ? analyze(src.slice(v.start, v.end), caller, cx.page, { mode: 'value', waits: true, report: () => {} }) : null;
      // a prop is a let: inlined, or waiting for a lazy helper module
      const waiting = q?.ok ? lazyLet(cx, q.inner, q.deps) : null;
      lets.push({ name: e.key, code: waiting?.code ?? (q?.ok ? q.inner : 'undefined'), deps: waiting?.deps ?? q?.deps ?? [], usesEl: q?.usesEl ?? false, usesIndex: q?.usesIndex ?? false, resource: q?.resource ?? null, prop: true, src: q?.itemOf ?? null, list: q?.listOf ?? null, ...(q?.pieces ? { pieces: q.pieces } : {}) });
    }
  }
  // `data-sn-model`: the `value` prop (and the `change` handler, with the other bindings)
  if (attr(host, 'data-sn-model') !== undefined) {
    const ok = (!declared || declared.includes('value')) && (!use.emits || use.emits.some((m) => m.name === 'change'));
    if (!ok) {
      report(cx, host, 'data-sn-model', 'SN313', `\`data-sn-model\` binds a component through its \`value\` prop and \`change\` event; \`<${name}>\` declares ${declared?.includes('value') ? 'no `change` event' : 'no `value` prop'}`, 0,
        `declare both: \`data-sn-props="{ value: … }" data-sn-emits="{ change: … }"\`, and \`emit('change', v)\` when the value changes`);
    } else if (passed.has('value')) {
      report(cx, host, 'data-sn-model', 'SN209', '`data-sn-model` passes the `value` prop; `data-sn-with` cannot pass it too', 0);
    } else {
      const q = analyze(attr(host, 'data-sn-model')!, caller, cx.page, { mode: 'value', report: () => {} });
      passed.add('value');
      lets.push({ name: 'value', code: q.ok ? q.inner : 'undefined', deps: q.deps, usesEl: q.usesEl, usesIndex: q.usesIndex, resource: q.resource, prop: true });
    }
  }
  // a prop not given is undefined, unless the root's state gives it a default
  const defaults = stateKeys(attr(use.root, 'data-sn-state'));
  for (const m of use.props ?? []) {
    if (passed.has(m.name)) continue;
    if (!m.optional) report(cx, host, null, 'SN313', `\`<${name}>\` needs the prop \`${m.name}\``, 0, `pass it with \`data-sn-with="{ ${m.name}: … }"\``);
    if (!defaults.has(m.name)) lets.push({ name: m.name, code: 'undefined', deps: [], usesEl: false, usesIndex: false, resource: null, prop: true });
  }
  return { lets, passed };
}

/**
 * A component used inside itself (through a `data-sn-for` or `data-sn-if` template): one shared
 * definition, a `<template>` in the head, compiled once as a row template whose item is the props.
 * Each use is a list anchor over `[props]` (two comments in the page) whose row is that definition;
 * the runtime and the early script render it from the head, so a tree renders at any depth.
 */
export function recursionPoint(cx: Compiler, host: P5Element, name: string, ctx: Ctx, index: number): null {
  // a description (`describeOnly`) keeps none of a definition's code: one that can add nothing to what a description
  // reads is left out of it, so its walk (a component library's whole node dispatch, on every page) is not paid twice
  if (cx.opts.describeOnly && describesNothing(cx, host, name, ctx)) { host.childNodes = []; cx.remove.push(host); return null; }
  const def = definition(cx, name);
  if (!def) { detach(host); return null; }
  const d0 = cx.diagnostics.length;
  const use: Use = { ...def.use, host, chain: [] };
  const choice = cx.choices.get(host);
  // `<sn-component use>`: the name, checked once against `ComponentName` (the app's components)
  let pick: ExprResult | null = null;
  if (choice) {
    if (choice.first) pick = expr(cx, host, 'use', ctx.scope, { mode: 'value' }, undefined, 0, !(cx.checking && choice.keys));
    else {
      // the candidates are clones of one tag, walked in one scope: `use` reads the same there for each
      const src = attr(host, 'use')!, l = choice.group.later;
      pick = l && l.scope === ctx.scope && l.src === src ? l.r : (choice.group.later = { scope: ctx.scope, src, r: analyze(src, ctx.scope, cx.page, { mode: 'value', report: () => {} }) }).r;
    }
    // a map in the markup: TypeScript types its values as strings, so the key is what must fit (its keys); the values are checked above.
    // With a `data-sn-else` after it, any other key renders the else: the key is checked, of any value
    if (choice.first && cx.checking && choice.keys) {
      const src = attr(host, 'use')!;
      expr(cx, host, 'use', ctx.scope, { mode: 'value' }, choice.keySrc!, src.lastIndexOf(choice.keySrc!));
      if (!choice.hasElse) typeLast(cx, { returns: { kind: 'ts', text: choice.keys.map((k) => JSON.stringify(k)).join(' | ') || 'never', loc: locOf(cx, host, 'use') } });
    } else if (choice.first && cx.checking) typeLast(cx, { returns: { kind: 'ts', text: [...new Set([...(choice.pool ?? cx.opts.componentNames ?? []), ...choice.names])].sort().map((n) => JSON.stringify(n)).join(' | ') || 'never', loc: locOf(cx, host, 'use') } });
  }
  const { lets } = propLets(cx, use, ctx.scope);
  // each candidate's props, checked with the data narrowed to its value (convention, map; a helper hides the link)
  if (choice?.key != null && cx.checking && cx.lastExpr !== null && attr(host, 'data-sn-with') !== undefined) {
    const e = checkExpr(cx, cx.lastExpr);
    // (in parentheses when there are several keys: the guard is joined with others)
    e.guard = choice.also?.length ? `(${[choice.key, ...choice.also].map((k) => `(${choice.keySrc}) === ${JSON.stringify(k)}`).join(' || ')})` : `(${choice.keySrc}) === ${JSON.stringify(choice.key)}`;
    e.guardAt = { name: choice.name, key: choice.key, loc: locOf(cx, host, 'use', choice.keyAt ?? 0) };
  }
  for (const l of lets) if (l.src?.length) addSources(cx, `@def:${name}:${l.name}`, l.src);
  const tagAttrs = pointAttrs(cx, host, ctx, `$p${def.tid}`);
  // tree slots: the fills chosen here travel down the definition in its item
  const fills = reachesTree(cx, name) ? fillsCode(cx, ctx.scope) : null;
  const props = `[{ ${[...lets.map((l) => `${JSON.stringify(l.name)}: (${l.code})`), ...(tagAttrs ? [`"$a": ${tagAttrs.code}`] : []), ...(fills ? [`"$f": ${fills}`] : [])].join(', ')} }]`;
  // dev builds: a value outside the candidates, with no `data-sn-else` to show, is reported (once per value and place)
  const warn = pick && choice!.first && !choice!.hasElse && cx.opts.dev
    ? `if (!${JSON.stringify(choice!.names)}.includes(v) && !(($.$f.$snw ??= new Set()).has(${JSON.stringify(position(cx, host))} + v))) { $.$f.$snw.add(${JSON.stringify(position(cx, host))} + v); console.warn(${JSON.stringify(`sinter: <sn-component use> at ${position(cx, host)} is `)} + JSON.stringify(v) + ${JSON.stringify(`, not one of its components (${choice!.names.join(', ')}): nothing is rendered. Add the component, or a <template data-sn-else> after the element`)}); } `
    : '';
  const deps = [...new Set([...lets.flatMap((l) => l.deps), ...(pick?.deps ?? []), ...(tagAttrs?.deps ?? [])])].sort();
  if (choice) {
    if (choice.first && pick?.usesEl) report(cx, host, 'use', 'SN213', '`$el` in `use`: a component chosen by data is marked by comments in the page, so there is no element to read', 0, 'choose with the data alone');
    // (reported on a candidate here: the second pass's expansion of the case it renders reports it again, `rowRenderer`)
    if (cx.diagnostics.length > d0) {
      const first = choice.group.site?.el ?? host;
      let names = cx.choiceDiags.get(first);
      if (!names) cx.choiceDiags.set(first, names = new Set());
      names.add(choice.name);
    }
    // one choice anchor for the whole `<sn-component use>`: each candidate adds its case; the first makes the node
    const g = choice.group;
    g.cases.push({ name: choice.name, tid: def.tid, props: props.slice(1, -1), deps, ...(choice.keys && choice.key !== null ? { keys: [choice.key, ...(choice.also ?? [])] } : {}) });
    // (removed after the walk: detaching it now would make the walk skip the node after it)
    if (g.node) { cx.remove.push(host); return null; }
    g.pick = pick!.ok ? pick!.inner : 'undefined';
    if (pick!.ok && choice.keys && choice.keySrc !== null) {
      const k = analyze(choice.keySrc, ctx.scope, cx.page, { mode: 'value', report: () => {} });
      g.key = k.ok ? k.inner : null;
    }
    g.warn = warn;
    g.site = { el: host, attr: 'data-sn-with', shift: 0 };
    cx.choiceGroups.push(g);
  }
  const code = `($) => ${props}`;
  const node: NodeDef = { tag: 'template', p: ctx.stateIdx, b: [choice
    ? devBinding(cx, { k: 'ch', d: deps, c: [] })
    : devBinding(cx, { k: 'for', f: cx.fn(code, { el: host, attr: 'data-sn-with', shift: 0 }), d: deps, x: def.tid })] };
  if (choice) choice.group.node = node;
  // for the first pass's decisions: which case the choice renders, from `use` alone (a recursion point: no `pick`)
  cx.pointOf.set(node, { el: host, group: choice?.group ?? null, top: ctx.tid < 0, pick: choice && pick?.ok ? { code: `($) => (${pick.inner})`, deps: pick.deps } : null });
  if (ctx.scope.component?.late || lateTag(cx, host)) cx.lateNodes.add(node);
  // the tag becomes an empty template in place, which `anchors()` turns into the anchor's comments:
  // the anchor instantiates the definition's head template
  const t = host as unknown as P5Template;
  host.tagName = host.nodeName = 'template';
  host.attrs = [];
  t.content = parse5.defaultTreeAdapter.createDocumentFragment();
  host.childNodes = [];
  cx.anchorEls.set(node, host);
  if (ctx.tid < 0) {
    node.id = cx.nextId++;
    setAttr(host, 'data-sn', String(node.id));
  } else node.path = [...ctx.path, index];
  if (cx.opts.dev) (node as NodeDef & { src?: string }).src = position(cx, host);
  ctx.list.push(node);
  return null;
}

/**
 * `<template data-sn-text>`: a text node, with no element of its own. It always occupies one node, a
 * `Text` or an empty comment while its value is empty, so the paths of its siblings do not move. A
 * write finds it from the node before it: outside rows, the start of an anchor pair around it
 * (`<!--sn 7--><!----><!--/sn-->`, a root node by id); in a row, the element right before it, or an
 * empty comment the compiler puts there, so a row never starts with a text node. A literal folds into
 * the HTML as text.
 */
export function textNode(cx: Compiler, el: P5Element, ctx: Ctx, index: number): null {
  const parent = el.parentNode!;
  const ad = parse5.defaultTreeAdapter;
  const others = el.attrs.filter((a) => a.name !== 'data-sn-text');
  const bad = others.find((a) => /^data-sn-(if|for|else)$/.test(a.name)) ?? others[0];
  if (bad) {
    report(cx, el, bad.name, 'SN333', /^data-sn-(if|for|else)$/.test(bad.name)
      ? `\`data-sn-text\` and \`${bad.name}\` on one \`<template>\`: a text node is one binding; the condition or the loop goes on a template around it`
      : `\`${bad.name}\` on a \`<template data-sn-text>\`: a text node has no element to carry it`, 0,
    /^data-sn-(if|for|else)$/.test(bad.name) ? `\`<template ${bad.name}="…"><template data-sn-text="…"></template></template>\`` : 'put it on an element around the text');
  }
  if (hasSnDeep((el as P5Template).content) || (el as P5Template).content.childNodes.some(realNode)) report(cx, el, null, 'SN333', 'a `<template data-sn-text>` renders its text and nothing else: its content is dropped', 0);
  const r = expr(cx, el, 'data-sn-text', ctx.scope, { mode: 'value' });
  if (r.usesEl) report(cx, el, 'data-sn-text', 'SN213', '`$el` in a text without an element: there is no element to read', 0, 'put the text in an element to read it');
  const at = parent.childNodes.indexOf(el as never);
  const put = (nodes: P5Node[]) => {
    for (const n of nodes) (n as { parentNode: P5Parent }).parentNode = parent;
    parent.childNodes.splice(at, 1, ...(nodes as never[]));
  };
  // a literal: plain text
  const lit = /^\s*(?:'([^'\\]*)'|"([^"\\]*)"|(-?\d+(?:\.\d+)?))\s*$/.exec(attr(el, 'data-sn-text') ?? '');
  if (lit && r.ok) {
    const v = lit[1] ?? lit[2] ?? lit[3]!;
    put(v ? [{ nodeName: '#text', value: v, parentNode: parent } as unknown as P5Node] : []);
    mergeText(parent);
    return null;
  }
  const slot = ad.createCommentNode('');
  const b = r.ok ? devBinding(cx, { k: 'text', n: '+', f: cx.fn(r.code), d: r.deps, ...usesEl(r) }) : null;
  let node: NodeDef;
  if (ctx.tid < 0) {
    node = { tag: '#', id: cx.nextId++, p: ctx.stateIdx, b: b ? [b] : [] };
    const pair = [ad.createCommentNode(`sn ${node.id}`), slot, ad.createCommentNode('/sn')];
    put(pair);
    if (b) cx.textRoots.push({ node, b, parent, nodes: pair });
  } else {
    // the element right before it marks it; otherwise an empty comment does
    const prev = at > 0 ? parent.childNodes[at - 1] : undefined;
    const mark = prev && isElement(prev) && prev.tagName !== 'template' && !prev.tagName.startsWith('sn-') && !cx.points.has(prev) ? prev : null;
    if (mark) {
      node = { tag: mark.tagName, path: [...ctx.path, at - 1], p: ctx.stateIdx, b: b ? [b] : [] };
      put([slot]);
      cx.textAt.set(node, mark);
    } else {
      node = { tag: '#', path: [...ctx.path, index], p: ctx.stateIdx, b: b ? [b] : [] };
      const own = ad.createCommentNode('');
      put([own, slot]);
      cx.textAt.set(node, own);
    }
  }
  if (ctx.scope.component?.late) cx.lateNodes.add(node);
  if (cx.opts.dev) (node as NodeDef & { src?: string }).src = position(cx, el);
  if (b) ctx.list.push(node);
  cx.textMarks.set(node, el);
  return null;
}

/**
 * A tree placement in a shared definition (section 4, how it compiles): a choice anchor between its default
 * (case 0) and the fills that roots pass down the definition (`$f` of its item), one case template per fill,
 * added after the walk. The case's item is the placement's data: the fill reads it as `$slot`.
 */
export function runtimePlacement(cx: Compiler, el: P5Element, ctx: Ctx, index: number): null {
  const k = attr(el, 'name')!;
  const ad = parse5.defaultTreeAdapter;
  // (a copy of the default as written: the walk below strips what it compiles, and each fill's `<slot>` takes the children again)
  const pristine = { ...el, childNodes: el.childNodes.map((c) => cloneTree(cx, c, el)) } as P5Element;
  const shape = defaultShape(cx, { el: pristine, use: cx.useById.get(ctx.scope.component?.id ?? -1) ?? ({ name: ctx.scope.component?.name ?? '' } as Use), name: k, member: { name: k, optional: false, offset: 0 } });
  // the data, in the definition's scope at the placement
  const r = expr(cx, el, 'data-sn-with', ctx.scope, { mode: 'value', object: 'literal-keys' });
  const src = attr(el, 'data-sn-with') ?? '{}';
  const members = new Map<string, LetEntry>();
  for (const e of r.entries ?? []) {
    if (members.has(e.key)) continue;
    const v = entryValue(r, e);
    const q = v ? analyze(src.slice(v.start, v.end), ctx.scope, cx.page, { mode: 'value', report: () => {} }) : null;
    members.set(e.key, { name: `$slot.${e.key}`, code: q?.ok ? q.inner : 'undefined', deps: q?.deps ?? [], usesEl: false, usesIndex: false, resource: q?.resource ?? null, src: q?.itemOf ?? null, list: q?.listOf ?? null, ...(q?.pieces ? { pieces: q.pieces } : {}) });
  }
  const data = `{ ${[...members].map(([key, l]) => `${JSON.stringify(key)}: (${l.code})`).join(', ')} }`;
  // case 0: the default, the component's markup
  const tid = newTemplate(cx), t = cx.templates[tid]!;
  t.item = `$sl${tid}`;
  const tpl = ad.createElement('template', parse5.html.NS.HTML, [{ name: 'id', value: `sn-t-${tid}` }]) as P5Template;
  tpl.content = ad.createDocumentFragment();
  for (const c of [...el.childNodes]) { (c as { parentNode: P5Parent }).parentNode = tpl.content; tpl.content.childNodes.push(c as never); }
  cx.origins.set(tpl, cx.origins.get(el)!);
  cx.headTemplates.set(tid, tpl);
  const d0 = cx.diagnostics.length;
  walkChildren(cx, tpl.content, { scope: ctx.scope, list: t.nodes, tid, path: [], stateIdx: -1 });
  if (cx.diagnostics.length > d0) cx.tplDiags.set(tid, cx.diagnostics.length - d0);
  const node: NodeDef = { tag: 'template', p: ctx.stateIdx, b: [devBinding(cx, { k: 'ch', d: [...new Set([...members.values()].flatMap((l) => l.deps))].sort(), c: [tid] })] };
  if (ctx.scope.component?.late) cx.lateNodes.add(node);
  // the `<slot>` becomes an empty template in place, which `anchors()` turns into the anchor's comments
  const host = el as unknown as P5Template;
  el.tagName = el.nodeName = 'template';
  el.attrs = [];
  host.content = ad.createDocumentFragment();
  el.childNodes = [];
  cx.anchorEls.set(node, el);
  if (ctx.tid < 0) { node.id = cx.nextId++; setAttr(el, 'data-sn', String(node.id)); } else node.path = [...ctx.path, index];
  ctx.list.push(node);
  cx.runtimePlacements.push({ el, node, k, at: ctx.scope, data, deps: node.b[0]!.d as string[], members, shape, cases: [tid], map: {} });
  return null;
}

/**
 * After the walk: each tree placement in a definition gets a case template per fill of its name from the
 * roots that reach it, compiled in that root's caller's scope (`$slot` the case's item, read through the
 * run-time scope chain), with the placement's default's children for its `<slot>`s in the definition's
 * scope; then its choice. Walking a fill can reach more definitions and fills: repeated until none is new.
 */
export function finishTreeFills(cx: Compiler) {
  const ad = parse5.defaultTreeAdapter;
  for (let round = 0, changed = true; changed && round < 50; round++) {
    changed = false;
    for (let i = 0; i < cx.runtimePlacements.length; i++) {
      const P = cx.runtimePlacements[i]!;
      const owner = P.at.component?.name ?? '';
      for (const F of cx.fillDefs) {
        if (F.k !== P.k || F.id in P.map || !F.use.caller || !reach(cx, F.use.name).has(owner)) continue;
        changed = true;
        const tid = newTemplate(cx), t = cx.templates[tid]!, rt = `$sl${tid}`;
        t.item = rt;
        const tpl = ad.createElement('template', parse5.html.NS.HTML, [{ name: 'id', value: `sn-t-${tid}` }]) as P5Template;
        tpl.content = ad.createDocumentFragment();
        const nodes = F.nodes.map((c) => cloneTree(cx, c, tpl.content));
        tpl.content.childNodes = nodes as never[];
        freshChoices(cx, nodes);
        cx.origins.set(tpl, cx.origins.get(P.el) ?? { file: cx.opts.file, src: '', chain: [] });
        // the fill's own `<slot>`s: the children of the element the placement's default renders
        const accepted: Array<{ path: unknown }> = [];
        for (const s of placements(cx, tpl.content).filter((x) => attr(x.el, 'name') === undefined)) {
          // (the rule the build applies when it expands the fill: one place for the children)
          if (accepted.some((a) => !exclusive(a.path as never, s.path))) {
            once(cx, s.el, null, 'SN312', `this fill of \`${P.k}\` places the children twice: two \`<slot>\`s in it can render together`, 0, 'one `<slot>` per branch of one `data-sn-if`/`data-sn-else` chain');
            detach(s.el);
            continue;
          }
          accepted.push(s);
          const kids = P.shape ? shapeChildren(cx, P.shape, true) : null;
          if (!kids) { report(cx, s.el, null, 'SN331', `the default of \`${P.k}\` renders ${P.shape?.what ? `a component (\`<${P.shape.what}>\`)` : 'no element'}, so this \`<slot>\` has no children to place`, 0); detach(s.el); continue; }
          for (const kid of kids) if (isElement(kid)) cx.caseScopes.set(kid, P.at);
          freshChoices(cx, kids);
          const parent = s.el.parentNode!, at = parent.childNodes.indexOf(s.el as never);
          for (const kid of kids) (kid as { parentNode: P5Parent }).parentNode = parent;
          parent.childNodes.splice(at, 1, ...(kids as never[]));
        }
        // its own instance for what the walk keeps per instance (a component's markup scope, a fill's): the
        // case is a copy of markup compiled already (the placement's default children, a fill's components)
        // (every element: a loop's rows are template content, which does not lead back to the case)
        const mark = (ns: readonly P5Node[]) => { for (const c of ns) if (isElement(c)) { cx.caseInst.set(c, `#case${tid}/`); mark(c.childNodes); if (c.tagName === 'template') mark((c as P5Template).content.childNodes); } };
        mark(tpl.content.childNodes);
        const slot: SlotScope = { name: P.k, component: F.use.name, members: new Map([...P.members].map(([key, l]) => [key, { ...l, code: `$.${rt}.${key}`, deps: [] }])), whole: { name: '$slot', code: `$.${rt}`, deps: [], usesEl: false, usesIndex: false, resource: null } };
        if (cx.checking) {
          const m = F.use.slots!.get(F.k)!;
          cx.frameOf.set(slot, cx.checkFrames.length);
          cx.checkFrames.push({ kind: 'slot', type: { kind: 'ts', text: m.slot!, loc: locOf(cx, F.use.template, 'data-sn-component', m.offset) }, name: P.k, component: F.use.name });
        }
        const scope: Scope = { ...F.use.caller, slot };
        // (a fill forwarded from further out compiles its placements' data from here, as the walk does for any fill)
        for (const c of nodes) if (isElement(c) && !cx.fillOf.has(c)) cx.caseScopes.set(c, scope);
        cx.headTemplates.set(tid, tpl);
        // (the fill's copy a placement in a definition renders, beside the one at the root's use: `CheckExpr.def`)
        cx.defWalk++;
        try { walkChildren(cx, tpl.content, { scope, list: t.nodes, tid, path: [], stateIdx: -1 }); } finally { cx.defWalk--; }
        // `data-sn-early="off"` on the root's tag covers its fills
        if (F.use.late) for (const n of t.nodes) cx.lateNodes.add(n);
        touch(cx, P.cases); touch(cx, P.map);
        P.cases.push(tid);
        P.map[F.id] = P.cases.length - 1;
        cx.caseFill.set(tid, F);
      }
    }
  }
  for (const P of cx.runtimePlacements) {
    const b = P.node.b[0]!;
    const f = P.at.component?.fills ? fillsCode(cx, P.at) : null;
    touch(cx, b);
    b.c = P.cases;
    b.f = cx.fn(`($) => { const f = (${f ?? 'undefined'})?.[${JSON.stringify(P.k)}]; return [f == null ? 0 : (${JSON.stringify(P.map)})[f] ?? 0, ${P.data}]; }`, { el: P.el, attr: null, shift: 0 });
  }
}

/** Copies that are walked again on their own (a fill's case template): each `<sn-component use>` in them is a choice of its own. */
export function freshChoices(cx: Compiler, nodes: P5Node[]) {
  const groups = new Map<ChoiceGroup, ChoiceGroup>();
  const walk = (ns: P5Node[]) => {
    for (const n of ns) {
      if (!isElement(n)) continue;
      const c = cx.choices.get(n);
      if (c) {
        if (!groups.has(c.group)) groups.set(c.group, { node: null, cases: [], pick: null, warn: '', site: null });
        cx.choices.set(n, { ...c, group: groups.get(c.group)! });
      }
      walk(n.childNodes);
      if (n.tagName === 'template') walk((n as P5Template).content.childNodes);
    }
  };
  walk(nodes);
}

/** Rule 5: every slot a component declares is placed somewhere inside it, directly or by a component of its package it reaches. */
export function slotsPlaced(cx: Compiler) {
  for (const [name, list] of cx.uses) {
    const u = list[0]!;
    if (!u.slots?.size) continue;
    const g = fileGraph(cx, name);
    for (const [k, m] of u.slots) {
      // within its package: a component of another package places its own package's slots
      const pkg = componentFile(cx, name)?.lib ?? null;
      if (g.places.has(k) || [...reach(cx, name)].some((n) => n !== name && (componentFile(cx, n)?.lib ?? null) === pkg && fileGraph(cx, n).data.has(k) && !fileGraph(cx, n).declares.has(k))) continue;
      once(cx, u.template, 'data-sn-component', 'SN331', `\`<${name}>\` declares the slot \`${k}\`, and nothing inside it places \`${k}\`: a fill for it would never render`, m.offset,
        `place it: \`<slot name="${k}" data-sn-with="{ … }">\` in \`<${name}>\` or in a component it uses, or remove it`);
    }
  }
}

/** The fill choice a scope passes into a shared definition (`$f` of its item): the definition's own, nearer roots' ids over it; null for none. */
export function fillsCode(cx: Compiler, scope: Scope): string | null {
  const f = scope.component?.fills;
  if (!f) return null;
  if (!f.own.size) return f.expr;
  const own = [...f.own].map(([k, id]) => `${JSON.stringify(k)}: ${id}`).join(', ');
  return f.expr ? `{ ...${f.expr}, ${own} }` : `{ ${own} }`;
}

/** A component file's markup, read for the graph of what uses what: its tags, its choices' candidates, the slots it declares and places. */
export function fileGraph(cx: Compiler, name: string): { uses: Set<string>; declares: Set<string>; places: Set<string>; data: Set<string>; helperChoice: boolean; reach?: Set<string>; tree?: boolean } {
  const cache = (cx.graphs ??= new Map());
  const known = cache.get(name);
  if (known) return known;
  const out: { uses: Set<string>; declares: Set<string>; places: Set<string>; data: Set<string>; helperChoice: boolean; reach?: Set<string>; tree?: boolean } = { uses: new Set<string>(), declares: new Set<string>(), places: new Set<string>(), data: new Set<string>(), helperChoice: false };
  cache.set(name, out);
  const f = componentFile(cx, name);
  if (!f || f.head) return out;
  let frag: P5Parent;
  try { frag = parsedText(f.text); } catch { return out; }
  const all = () => [...new Set([...(cx.opts.componentNames ?? []), ...cx.componentFiles.keys()])].filter((n) => componentFile(cx, n) && !componentFile(cx, n)!.head);
  const walk = (n: P5Parent) => {
    for (const c of n.childNodes) {
      if (!isElement(c)) continue;
      if (c.tagName === 'template' && propsDecl(c) !== undefined) {
        for (const m of typeMembers(propsDecl(c)!.trim() || '{}') ?? []) if (m.slot !== undefined) out.declares.add(m.name);
      }
      if (c.tagName === 'slot' && attr(c, 'name')) {
        out.places.add(attr(c, 'name')!);
        if (attr(c, 'data-sn-with') !== undefined) out.data.add(attr(c, 'name')!);
      }
      if (c.tagName === 'sn-component') {
        const u = attr(c, 'use') ?? '';
        let ast: acorn.Expression | null = null;
        try { ast = parseExpression(u) as acorn.Expression; } catch { ast = null; }
        if (ast?.type === 'TemplateLiteral' && ast.quasis.length === 2) {
          const pre = ast.quasis[0]!.value.cooked ?? '', post = ast.quasis[1]!.value.cooked ?? '';
          for (const n2 of all()) if (n2.startsWith(pre) && n2.endsWith(post)) out.uses.add(n2);
        } else if (ast?.type === 'MemberExpression' && ast.object.type === 'ObjectExpression') {
          for (const p of ast.object.properties) if (p.type === 'Property' && p.value.type === 'Literal' && typeof p.value.value === 'string') out.uses.add(p.value.value);
        } else { out.helperChoice = true; for (const n2 of all()) out.uses.add(n2); }
      } else if (componentFile(cx, c.tagName)) out.uses.add(c.tagName);
      walk(c);
      if (c.tagName === 'template') walk((c as P5Template).content);
    }
  };
  walk(frag);
  return out;
}

/** The components a component reaches, itself included: what its markup uses, at any depth. */
export function reach(cx: Compiler, name: string): Set<string> {
  // kept on the component's graph: every graph it walks is cached once read, so the walk gives the same set each time
  // (a recursion point asks for each candidate of each `<sn-component use>`: a library's node dispatch, in every definition)
  const g = fileGraph(cx, name);
  if (g.reach) return g.reach;
  const out = new Set<string>([name]);
  const todo = [name];
  while (todo.length) for (const u of fileGraph(cx, todo.pop()!).uses) if (!out.has(u)) { out.add(u); todo.push(u); }
  return (g.reach = out);
}

/**
 * Whether a recursion point adds nothing to a description (`CompileResult.prefetch`, `loadEffect`, `permanent`,
 * `keptSource`, `keptBound`, `swapOff`, `prefetchOff`, `path`): every component it can render (each candidate of a
 * `<sn-component use>`, and all they reach) is quiet markup (`quietElement`: no resource or other `sn-` element, no
 * script, no handler or action trigger of an event no visitor causes, no `data-sn-import`, `data-sn-ref`,
 * `data-sn-permanent` or `data-sn-signed-in`), uses no custom element that is not a component, and has no script;
 * the point's tag is quiet; each fill passed down to it is (`inertFill`: a fill compiles where the definition places
 * it); and no helper loads a lazy package. What a description keeps of the page is then the same without the definition.
 */
export function describesNothing(cx: Compiler, host: P5Element, name: string, ctx: Ctx): boolean {
  // a fill passed down: compiled where the definition places it, so it must add nothing either (`inertFill`); one from
  // further out (in the item, inside a definition) is not looked at. `{ link: null }` passes none
  const fills = ctx.scope.component?.fills;
  if (cx.lazyMods.length || fills && (fills.expr || [...fills.own.values()].some((id) => id !== null && !inertFill(cx, id)))) return false;
  if (host.attrs.some((a) => describedAttr(a.name, a.value))) return false;
  const choice = cx.choices.get(host);
  return (choice ? choice.names : [name]).every((n) => inertComponent(cx, n));
}

/**
 * A root's fill (`fillDefs`, its markup with the components in it expanded) that adds nothing to a description: each
 * element quiet (`quietElement`), in its templates' content too, no custom element left, and each component expanded
 * in it inert.
 */
export function inertFill(cx: Compiler, id: number): boolean {
  const fd = cx.fillDefs[id];
  if (!fd) return false;
  const known = INERT_FILLS.get(fd);
  if (known !== undefined) return known;
  const ok = (nodes: readonly P5Node[]): boolean => nodes.every((c) => {
    if (!isElement(c)) return true;
    if (!quietElement(c) || c.tagName.includes('-') && c.tagName !== 'sn-component') return false;
    const u = cx.useOf.get(c) ?? cx.hostUse.get(c);
    if (u && !inertComponent(cx, u.name)) return false;
    const t = (c as P5Element & { content?: P5Parent }).content;
    return ok(c.childNodes) && (!t || ok(t.childNodes));
  });
  const r = ok(fd.nodes);
  INERT_FILLS.set(fd, r);
  return r;
}

/** A component that, with all it reaches, adds nothing to a description (`describesNothing`); kept on its graph. */
export function inertComponent(cx: Compiler, name: string): boolean {
  const g = fileGraph(cx, name) as ReturnType<typeof fileGraph> & { inert?: boolean };
  return (g.inert ??= [...reach(cx, name)].every((n) => {
    const f = componentFile(cx, n);
    if (!f || f.bad || f.head || f.script) return false;
    const tags = quietMarkup(f.text);
    return !!tags && [...tags].every((t) => !!componentFile(cx, t));
  }));
}

/** Whether a component, or one it reaches, has a tree placement: a placement of a name its own component does not declare. */
export function reachesTree(cx: Compiler, name: string): boolean {
  const g = fileGraph(cx, name);
  return (g.tree ??= [...reach(cx, name)].some((n) => { const h = fileGraph(cx, n); return [...h.data].some((k) => !h.declares.has(k)); }));
}

/**
 * The tag's attributes on a shared definition's use (a recursion point; for `<sn-component use>`, the
 * attributes of the outer components whose root it is): compiled where the tag is written, in its
 * caller's scope, into the row's item as `$a` (values, and handlers as functions over the caller's
 * scope). The definition's root reads them (`$.$p<tid>.$a`): the bindings for every key its uses
 * pass are added after the walk (`defRootBindings`). Null when there are none.
 */
export function pointAttrs(cx: Compiler, host: P5Element, ctx: Ctx, rt: string): { code: string; deps: string[] } | null {
  const sources: Array<{ el: P5Element; scope: Scope }> = [];
  if (!cx.choices.has(host)) sources.push({ el: host, scope: ctx.scope });
  for (const u of cx.passOn.get(host) ?? []) if (u.caller) sources.push({ el: u.host, scope: u.caller });
  const entries: string[] = [], deps: string[] = [];
  const keys = cx.defAttrs.get(rt) ?? new Map<string, Binding>();
  cx.defAttrs.set(rt, keys);
  // (a unit's definition: the page's uses add to its keys, given back after the page, `units.ts`)
  touch(cx, keys);
  const read = (key: string) => cx.fn(`($) => $.${rt}.$a?.[${JSON.stringify(key)}]`);
  for (const { el, scope } of sources) {
    // plain attributes: each a literal; classes one by one, joined with the root's own
    for (const a of el.attrs) {
      if (a.name.startsWith('data-sn-') || a.name === 'use' || a.name === 'slot') continue;
      if (a.name === 'class') {
        for (const c of a.value.split(/\s+/).filter(Boolean)) {
          entries.push(`${JSON.stringify(`c:${c}`)}: true`);
          if (!keys.has(`c:${c}`)) keys.set(`c:${c}`, devBinding(cx, { k: 'class', n: c, f: read(`c:${c}`) }));
        }
        continue;
      }
      entries.push(`${JSON.stringify(`a:${a.name}`)}: ${JSON.stringify(a.value)}`);
      if (!keys.has(`a:${a.name}`)) keys.set(`a:${a.name}`, devBinding(cx, { k: 'attr', n: a.name, f: read(`a:${a.name}`) }));
    }
    // sinter's: compiled as on an element, then moved into the item
    const sn = el.attrs.filter((a) => a.name.startsWith('data-sn-') && !['data-sn-with', 'data-sn-early'].includes(a.name));
    if (!sn.length) continue;
    const bad = sn.find((a) => !/^data-sn-(class|attr|href|style|show|on-.+)$/.test(a.name));
    if (bad) {
      report(cx, el, bad.name, 'SN102', `\`${bad.name}\` cannot be on the tag of a component used inside itself or chosen by \`<sn-component>\`: its root is a shared definition, which takes plain attributes, \`data-sn-class\`, \`-attr\`, \`-style\`, \`-show\` and handlers`, 0,
        'wrap the tag in an element that carries it, or move it inside the component');
      continue;
    }
    const tmp: NodeDef = { tag: el.tagName, b: [] };
    const copy: P5Element = { ...el, attrs: sn };
    cx.origins.set(copy, cx.origins.get(el)!);
    bindings(cx, copy, tmp, scope, { ...ctx, scope });
    for (const b of tmp.b) {
      if (b.f === undefined) continue;
      if (b.e) { report(cx, el, null, 'SN102', '`$el` on the tag of a component used inside itself: the element is the definition\'s root, which the tag\'s scope cannot see', 0); continue; }
      const kind = b.k === 'on' ? 'o' : b.k === 'class' ? 'c' : b.k === 'style' ? 's' : b.k === 'show' ? 'h' : 'a';
      if (b.k !== 'on') for (const d of b.d ?? []) if (typeof d === 'string') deps.push(d);
      const key = `${kind}:${b.n ?? ''}`;
      const code = cx.fns[b.f]!;
      entries.push(b.k === 'on'
        ? `${JSON.stringify(key)}: (($c) => ($r) => (${code})(Object.assign(Object.create($c), { $el: $r.$el, $event: $r.$event, $f: $r.$f })))($)`
        : `${JSON.stringify(key)}: (${code})($)`);
      const known = keys.get(key);
      if (b.k === 'on') {
        if (!known) keys.set(key, devBinding(cx, { k: 'on', n: b.n!, f: cx.fn(`($) => $.${rt}.$a?.[${JSON.stringify(key)}]?.($)`), ...(b.w?.length ? { w: [...b.w] } : {}) }));
        else if (b.w?.length) { touch(cx, known); known.w = [...new Set([...(known.w ?? []), ...b.w])]; }
      } else if (!known) keys.set(key, devBinding(cx, { k: b.k, ...(b.n !== undefined ? { n: b.n } : {}), f: read(key) }));
    }
  }
  return entries.length ? { code: `{ ${entries.join(', ')} }`, deps } : null;
}

/** After the walk: each shared definition's root takes the bindings for the tag attributes its uses pass. */
export function defRootBindings(cx: Compiler, roots: Iterable<[P5Element, { rt: string; node?: NodeDef }]> = cx.defRoots) {
  for (const [, r] of roots) {
    const keys = cx.defAttrs.get(r.rt);
    if (!keys?.size || !r.node) continue;
    touch(cx, r.node.b); touch(cx, r.node);
    r.node.b.push(...keys.values());
    if ([...keys.values()].some((b) => b.k === 'class')) r.node.cl = 1;
  }
}

/**
 * `<sn-component use>`: each choice node's function, once the walk reached all its candidates. It
 * evaluates `use` once and returns the case it names with that candidate's props (`[i, props]`), or
 * null for a value outside the candidates; the anchor instantiates case `i`'s definition.
 */
export function finishChoices(cx: Compiler, groups: ChoiceGroup[] = cx.choiceGroups) {
  for (const g of groups) {
    const b = g.node!.b[0]!;
    touch(cx, b);
    // Many candidates that take a few distinct props (a library's dispatch: one prop, `{ node }`, the
    // same for every candidate but those that also carry fills) are a lookup, not a chain: one entry per
    // name, the first candidate of a name winning as in the chain, and each distinct props object written
    // once. The table has no prototype and is read only for a string, so `use` matches exactly the names
    // the chain would. A component used in many places repeats this per place, so it must stay small.
    const variants = [...new Set(g.cases.map((c) => c.props))];
    if (g.cases.length >= CHOICE_TABLE && variants.length <= 3) {
      // a map with no dev warning (which reads the name) is one table keyed by the map's own keys: the map's values
      // are the names, so the table it would be read through is folded into it. `$k` guards the key as the map's
      // computed access did, and the table, with no prototype, holds the map's own keys only
      const byKey = !g.warn && g.key != null && g.cases.every((c) => c.keys);
      const entries = new Map<string, string>();
      g.cases.forEach((c, i) => {
        for (const n of byKey ? c.keys! : [c.name]) if (!entries.has(n)) entries.set(n, variants.length > 1 ? `[${i}, ${variants.indexOf(c.props)}]` : String(i));
      });
      const table = `{ __proto__: null, ${[...entries].map(([n, e]) => `${JSON.stringify(n)}: ${e}`).join(', ')} }`;
      const read = byKey ? `${table}[$k(${g.key})]` : `typeof v === 'string' ? ${table}[v] : undefined`;
      const pick = variants.length > 1
        ? `const e = ${read}; return e === undefined ? null : [e[0], ${variants.map((p, k) => (k < variants.length - 1 ? `e[1] === ${k} ? ${p} : ` : p)).join('')}];`
        : `const i = ${read}; return i === undefined ? null : [i, ${variants[0]}];`;
      b.f = cx.fn(byKey ? `($) => { ${pick} }` : `($) => { const v = (${g.pick}); ${g.warn}${pick} }`, g.site);
    } else {
      const cases = g.cases.map((c, i) => `v === ${JSON.stringify(c.name)} ? [${i}, ${c.props}]`).join(' : ');
      b.f = cx.fn(`($) => { const v = (${g.pick}); ${g.warn}return ${cases} : null; }`, g.site);
    }
    b.c = g.cases.map((c) => c.tid);
    const d = [...new Set(g.cases.flatMap((c) => c.deps))].sort();
    if (d.length) b.d = d;
    if (cx.opts.dev) devAt(cx, b, [b.f]);
  }
}

/** The shared definition of a component used inside itself: linked from the build's definitions, else compiled. */
export function definition(cx: Compiler, name: string): { tid: number; id: string; use: Use } | null {
  if (cx.placedUnit?.finished) cx.defsAsked.add(name);
  if (cx.placedUnit?.check) unitCheck(cx, name);
  const known = cx.defs.get(name);
  if (known !== undefined) return known;
  const L = cx.defLink;
  const cache = cx.opts.definitions as Map<string, (Plan | Refused) & { slot?: number } | { seen: number }> | undefined;
  // compiled in place unless the build links (a unit compiles only to be recorded); in a unit, its definitions are its own
  if (!cache || L.depth > 0 || L.off || cx.opts.dev) return compileDefinition(cx, name);
  const stats = (globalThis as { __snLink?: { hits: number; recorded: number; refused: string[]; missed?: number } }).__snLink;
  // (the chain: the ids of the units before it on this page, short whatever their keys; and how the page is numbered
  // before it, which a plan is not renumbered for: a page numbered otherwise has a plan of its own)
  // (and the type check's frames and expressions, which a definition's refer to by number)
  const numbered = [cx.templates.length, cx.nextSid, cx.useIds, cx.nextId, cx.fns.length, cx.actions.length,
    ...(cx.checking ? [cx.checkFrames.length, cx.checkExprs.length, cx.checkResources.length] : [])].join(',');
  const key = [isSecondPass(cx.opts) ? 2 : 1, L.chain.join(','), name, [...cx.defs.keys()].join(','), numbered].join('\u0002');
  const u = cache.get(key);
  if (u && 'ops' in u) {
    if (replayUnit(cx, u, L.maps)) { L.chain.push(`${u.slot}`); if (stats) stats.hits++; return cx.defs.get(name) ?? null; }
    // (what it read differs here: compiled in place, and so is the rest of the page, whose objects the plans after it name)
    if (stats) stats.missed = (stats.missed ?? 0) + 1;
    L.off = true;
    return compileDefinition(cx, name);
  }
  if (u && !('seen' in u)) { L.off = true; return compileDefinition(cx, name); }
  // recorded the second time a build needs it (recording logs what the unit reads and writes): a definition only one
  // page needs, as a `<html data-sn-for>` template's first entry, is compiled in place once. The chain goes on from either
  if (u === undefined) {
    const id = cache.size;
    cache.set(key, { seen: id });
    L.chain.push(`${id}`);
    L.depth++;
    try { return compileDefinition(cx, name); } finally { L.depth--; }
  }
  const r = recordChild(cx, name, (child: Compiler) => compileDefinition(child, name), L.prior);
  cache.set(key, Object.assign(r.unit, { slot: u.seen }));
  if ('refused' in r.unit) { L.off = true; if (stats) stats.refused.push(`${name}: ${r.unit.refused}`); }
  else { L.chain.push(`${u.seen}`); if (stats) stats.recorded++; }
  return r.result;
}

/** The shared definition of a component used inside itself, compiled on its first such use. */
/** an element of the page's unit that the page marks for scoped styles (`data-sn-c`, `-r`, `-s`): its attributes as they are, to be put back (`touch`) */
export function touchMark(cx: Compiler, el: P5Element) {
  if (!cx.placedUnit) return;
  touch(cx, el.attrs);
  for (const a of el.attrs ?? []) touch(cx, a);
}

/** an element of the page's unit that the first pass writes into (its paint): as it is, to be put back (`touch`) */
export function touchEl(cx: Compiler, el: P5Element) {
  if (!cx.placedUnit) return;
  touch(cx, el);
  touch(cx, el.attrs);
  for (const a of el.attrs ?? []) touch(cx, a);
  touch(cx, el.childNodes);
  for (const c of el.childNodes ?? []) touch(cx, c);
}

/** whether this page compiled a shared definition (the shift audit) */
export function hasDefinitions(cx: Compiler): boolean { return cx.defs.size > 0; }

/** (the shift audit) how deep `compileDefinition` is: only a top-level definition is numbered otherwise */
let shiftDepth = 0;

export function compileDefinition(cx: Compiler, name: string): { tid: number; id: string; use: Use } | null {
  const known = cx.defs.get(name);
  if (known !== undefined) return known;
  if (!isSecondPass(cx.opts)) {
    SHIFT_STATS.defs++;
    // (the shift audit: a top-level definition of a first pass, numbered otherwise)
    const unitShift = unitShiftBy();
    if (unitShift && shiftDepth === 0) {
      for (let i = 0; i < unitShift; i++) { newTemplate(cx); cx.fn(`() => "sn-shift ${i}"`); }
      cx.nextSid += unitShift;
      cx.useIds += unitShift;
    }
  }
  shiftDepth++;
  try { return compileDefinitionIn(cx, name); } finally { shiftDepth--; }
}

export function compileDefinitionIn(cx: Compiler, name: string): { tid: number; id: string; use: Use } | null {
  const file = componentFile(cx, name);
  if (!file || file.bad) { cx.defs.set(name, null); return null; }
  const tid = newTemplate(cx), t = cx.templates[tid]!, rt = `$p${tid}`, d0 = cx.diagnostics.length;
  t.item = rt;
  t.index = null;
  // one row: kept across renders, its item (the props) updated
  t.key = cx.fn('() => 0');
  t.keyFields = null;
  const ad = parse5.defaultTreeAdapter;
  const tpl = ad.createElement('template', parse5.html.NS.HTML, [{ name: 'id', value: `sn-t-${tid}` }]) as P5Template;
  tpl.content = ad.createDocumentFragment();
  const host = ad.createElement(name, parse5.html.NS.HTML, []);
  ad.appendChild(tpl.content, host);
  cx.origins.set(host, { file: cx.opts.file, src: '', chain: [] });
  cx.defHosts.set(host, { rt });
  cx.inDef++;
  try { expandComponents(cx, tpl.content, []); } finally { cx.inDef--; }
  const root = tpl.content.childNodes.find(isElement);
  const use = root ? cx.useOf.get(root) ?? cx.hostUse.get(host) : undefined;
  if (!root || !use) { cx.defs.set(name, null); return null; }
  const entry = { tid, id: `sn-t-${tid}`, use };
  cx.defs.set(name, entry);
  if (!use.props) report(cx, use.template, 'data-sn-component', 'SN312', `\`<${name}>\` uses itself, so its props must be a type literal the compiler can list (\`{ comment: Comment }\`), not a named type`, 0);
  // the elements it renders as its root: the tag attributes of its uses land there, through the row's item
  for (const el of use.shape ? landingOf(use.shape).filter((e) => !cx.slotOf.has(e)) : [use.root]) cx.defRoots.set(el, { rt });
  // a head template like any other (`placeTemplates`): anchors instantiate it, the early script while the body arrives
  cx.headTemplates.set(tid, tpl);
  if (cx.opts.dev) setAttr(tpl, 'data-sn-name', name);
  cx.templateAt.set(tid, { el: root, attr: null, shift: 0 });
  cx.defWalk++;
  try { walkChildren(cx, tpl.content, { scope: { loops: [], states: [] }, list: t.nodes, tid, path: [], stateIdx: -1 }); } finally { cx.defWalk--; }
  if (cx.diagnostics.length > d0) cx.tplDiags.set(tid, cx.diagnostics.length - d0);
  return entry;
}
