// Aliases and writes: writes through aliases applied to the compiled code, and what a dev build says about state a
// helper or a write changed.
import type { PathRef, Binding } from '../ir.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import { attr, isElement, type P5Node, type P5Element } from './dom.js';
import { dirname, resolvePath } from './file-paths.js';
import { lineCol } from '../line-col.js';
import { parseModule } from './helper-manifest.js';
import { freshState } from '../script-values.js';
import { valueOffset, lineColOf, report } from './positions.js';
import type { AliasSite, PageInfo } from './expr.js';
import type { Compiler } from './compile.js';
import { strs } from './ir-pieces.js';
import { SCRIPT_STATE } from './parse-caches.js';

/**
 * Writes through an alias (docs/spec.md, Aliases): a compiled write also marks the paths whose objects it may
 * change through an alias the page's handlers and state initializers made (`sel = y`, `box.a = y`,
 * `list.push(y)`), in both directions and through chains of them; one the compiler cannot trace (a helper's
 * result, a let, an event's detail) marks every state scope and resource, and any change inside an object
 * marks everything under it. Before anything reads the writes (`writtenState`, folding, the IR).
 */
export function applyAliases(cx: Compiler, doc?: DefaultTreeAdapterMap['document']) {
  // a component's script assigns its state's fields anything, a prop's object included
  // (unless the build reads it and finds it gives them only values that hold none of the page's objects: script-values.ts)
  for (const us of cx.uses.values()) for (const u of us) if (u.sid !== undefined && cx.componentFiles.get(u.name)?.script) {
    const why = scriptState(cx, u.name);
    if (!why) continue;
    (cx.page.aliases ??= []).push({ t: [`$s${u.sid}`, '*'], s: null, why: `\`<${u.name}>\`'s script may give its state's fields any object: ${why}` });
    (cx.page.objectFields ??= new Set()).add(`$s${u.sid}.*`);
  }
  // what a handler's `$event` holds: a DOM event's (`@dom:<event>`), none of the page's objects; another event's detail
  // (`@evn:<event>`), what the page's `emit()`s of it pass (aliases of `@evn:<event>`). Each only when the build read
  // every event of that name the page's modules can make (src/event-senders.ts) and none carries a detail it cannot
  // follow, and for a DOM event's name, when no `emit()` and no component of the page sends one too; else untraceable
  if (cx.page.aliases?.some((a) => /^@(dom|evn):/.test(a.s?.[0] ?? ''))) {
    const senders = cx.opts.eventSenders ? cx.opts.eventSenders(...pageModules(cx, doc)) : null;
    const sent = new Set(cx.page.emitted);
    for (const us of cx.uses.values()) for (const u of us) for (const m of u.emits ?? []) sent.add(m.name);
    const blocked = (ev: string): string | null => (!senders ? 'the build did not read the page\'s modules (`compile()` without `eventSenders`)'
      : senders.unknown ?? senders.risky.get(ev) ?? (sent.has('*') ? 'an `emit()` of the page names its event by a value' : null));
    cx.page.aliases = cx.page.aliases.flatMap((a) => {
      const m = /^@(dom|evn):(.*)$/.exec(a.s?.[0] ?? '');
      if (!m) return [a];
      const ev = m[2]!, why = blocked(ev);
      if (why) return [{ ...a, s: null, why: `\`$event\` of \`${ev}\` may be any object: ${why}` }];
      if (m[1] === 'evn') return [a];
      // a DOM event's name the page sends too: its detail is what the page's `emit()`s of it pass, the browser's holds none
      if (!sent.has(ev)) return [];
      const props = a.s!.slice(1);
      return [{ ...a, s: [`@evn:${ev}`, ...(props[0] === 'detail' ? props.slice(1) : ['**'])] }];
    });
  }
  // a field only ever given primitives (its initializer and every assignment) holds none of the page's objects
  const objects = cx.page.objectFields ?? new Set<string>();
  const fields = new Set(cx.stateInits.flatMap((x) => x.fields.map((f) => `$s${x.sid}.${f.key}`)));
  const prim = (p: string[] | null) => !!p && p.length >= 2 && fields.has(`${p[0]}.${p[1]}`) && !objects.has(`${p[0]}.${p[1]}`) && !objects.has(`${p[0]}.*`);
  const seen = new Set<string>();
  const list = (cx.page.aliases ?? []).filter((a) => {
    const k = `${a.t.join('.')}\0${a.s?.join('.') ?? '?'}`;
    if (seen.has(k) || (a.s && a.s.join('.') === a.t.join('.')) || prim(a.t) || prim(a.s)) return false;
    seen.add(k);
    return true;
  });
  if (!list.length) return;
  const mutated = cx.page.mutated ?? new Set<string>();
  const sids = [...new Set(cx.stateInits.map((x) => x.sid))].sort((a, b) => a - b);
  const ALL = [...sids.map((x) => `$s${x}.**`), ...cx.resources.map((r) => `$r.${r.name}.**`)];
  // resource data is read-only (SN205; dev builds freeze it): a write through state never changes an object of a
  // resource's, so what it may change through an alias is state only (store functions name the resource they change)
  const STATE = ALL.filter((a) => a.startsWith('$s'));
  // a segment of `p` stands for one of `x`: equal, or either is any key or row; a list's structure (`#`) only for itself
  const seg = (a: string, b: string) => a === b || (a !== '#' && b !== '#' && (a === '*' || b === '*' || b[0] === '{' || b === '~' || a[0] === '{' || a === '~'));
  // `**`: anything below, at any depth
  const under = (p: string[], x: string[]) => { const k = p.indexOf('**'), q = k < 0 ? p : p.slice(0, k); return q.length <= x.length && q.every((y, i) => seg(y, x[i]!)); };
  const deep = (p: string[]) => { const k = p.indexOf('**'); return k < 0 ? p : p.slice(0, k + 1); };
  resourceWrites(cx, list, seg);
  /** what a write of `w` reaches through each alias, in their order: a path (`k`), or null for everything of `every` */
  type Reached = { every: string[]; via: Array<{ i: number; k: string | null }> };
  // the same for every handler that writes or reaches `w`: a page's handlers share most of their paths
  const reached = new Map<string, Reached>();
  const reach = (w: string): Reached => {
    const hit = reached.get(w);
    if (hit) return hit;
    const W = w.split('.'), end = W[W.length - 1]!;
    // the object the write changes: the one holding the field it assigns, or the one a method changes
    const whole = (mutated.has(w) && end !== '#') || end === '**', O = end === '#' || end === '**' ? W.slice(0, -1) : whole ? W : W.slice(0, -1);
    const fromState = W[0] !== '$r', r: Reached = { every: fromState ? STATE : ALL, via: [] };
    const changes = (i: number, t: string[], s: string[] | null) => {
      if (fromState && s?.[0] === '$r') return;
      if (under(t, O)) {
        if (!s) return void r.via.push({ i, k: null });
        const out = t.includes('**') ? [...s, '**'] : [...s, ...W.slice(t.length)];
        // the object written is a marked row element (`~`, by identity): the rows that hold it, not all of them
        if (!t.includes('**') && O[t.length - 1] === '~' && out[s.length - 1] === '*') out[s.length - 1] = '~';
        r.via.push({ i, k: deep(out).join('.') });
      } else if (whole && O.length < t.length && under(O, t)) {
        // a change of everything inside an object that holds the alias (a list's order, `#`, changes no object in it)
        r.via.push({ i, k: s ? deep([...s, '**']).join('.') : null });
      }
    };
    for (const [i, a] of list.entries()) {
      changes(i, a.t, a.s);
      if (a.s) changes(i, a.s, a.t);
      // an untraceable object may be any of the page's: a change inside one may be inside it
      else if (O.length >= 2) r.via.push({ i, k: [...a.t, '**'].join('.') });
    }
    reached.set(w, r);
    return r;
  };
  /**
   * `ws` with what it reaches through aliases; with `causes`, the untraceable aliases that would make it everything (-1: its
   * size), instead; with `roots`, without the aliases through a helper's result (`call`), those that would add to it instead
   */
  const extend = (ws: string[], causes?: Set<number>, roots?: Set<number>): string[] => {
    // each path with the alias it came through, which it does not go back through
    const out = new Set(ws), queue: Array<[string, number]> = ws.map((w) => [w, -1]);
    for (let q = 0; q < queue.length; q++) {
      if (out.size > 400) { if (causes) causes.add(-1); else for (const a of ALL) out.add(a); break; }
      const [w, from] = queue[q]!, { every, via } = reach(w);
      for (const { i, k } of via) {
        if (i === from) continue;
        const add = (p: string) => { if (roots && list[i]!.call) roots.add(i); else if (!out.has(p)) { out.add(p); queue.push([p, i]); } };
        if (k !== null) add(k); else if (causes) causes.add(i); else every.forEach(add);
      }
    }
    return [...out];
  };
  const done = new WeakSet<PathRef[]>();
  // SN548: for each alias the compiler cannot trace, the handlers whose writes reach it (and so everything)
  const blamed = cx.opts.explainWrites ? new Map<number, string[]>() : null;
  // and for each alias through a helper's result that adds to a handler's writes: those handlers, and the fields added
  const helped = blamed && new Map<number, { owners: string[]; also: Set<string> }>();
  /** the state field, resource or page value a written path is in (`$s0.sel`, `$r.rows`, `$now`); none for an event's detail */
  const field = (p: string) => { const x = p.split('.'); return x[0]![0] === '@' ? '' : /^\$(s\d+|r)$/.test(x[0]!) ? `${x[0]}.${x[1] === '**' ? '*' : x[1]}` : x[0]!; };
  let owner = '';
  const fix = (ws: PathRef[] | undefined) => {
    if (!ws?.length || done.has(ws)) return;
    done.add(ws);
    if (blamed) {
      const causes = new Set<number>();
      extend(strs(ws), causes);
      for (const i of causes) { const l = blamed.get(i) ?? []; l.push(owner); blamed.set(i, l); }
    }
    const next = extend(strs(ws)).filter((p) => !p.startsWith('@evn:'));
    if (helped && next.length !== ws.length) {
      // the list as it would be without the helpers' results (`roots`: those that add to it), against the whole one
      const roots = new Set<number>(), had = new Set(extend(strs(ws), undefined, roots).map(field));
      const also = [...new Set(next.map(field))].filter((f) => f && !had.has(f));
      if (also.length) for (const i of roots) {
        const h = helped.get(i) ?? { owners: [], also: new Set<string>() };
        h.owners.push(owner);
        for (const f of also) h.also.add(f);
        helped.set(i, h);
      }
    }
    if (next.length !== ws.length) ws.splice(0, ws.length, ...next);
  };
  for (const n of [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)]) for (const b of n.b) { if (blamed) owner = ownerOf(cx, b); fix(b.w); }
  for (const a of cx.actions) { if (blamed) owner = 'an action\'s `then`'; fix(a.w); }
  for (const r of cx.resources) { if (blamed) owner = `\`<sn-resource name="${r.name}">\``; fix(r.w); }
  for (const x of cx.syncs) for (const e of x.events) { if (blamed) owner = `\`<sn-event name="${e.name}">\``; fix(e.w); }
  if (blamed) explainWrites(cx, blamed, list);
  if (helped) explainHelpers(cx, helped, list);
}

/**
 * The modules a page loads beyond the project's: the scripts of the components it uses (an inline one by its text) and
 * its own `<script>`s; one from another origin, or an import map, is out of the build's sight (`unknown`, an entry the
 * scan cannot find).
 */
function pageModules(cx: Compiler, doc?: DefaultTreeAdapterMap['document']): [string[], Array<{ name: string; text: string }>] {
  const files: string[] = [], inline: Array<{ name: string; text: string }> = [];
  const file = (p: string) => (p.startsWith('/') && !p.startsWith(cx.opts.root) ? cx.opts.root + p : p);
  for (const name of cx.uses.keys()) {
    const c = cx.componentFiles.get(name);
    if (!c?.script) continue;
    // an inline one: the file's top-level scripts, by their text (each, whichever is the script)
    if (/\.html\.script\.[jt]s$/.test(c.script)) for (const x of c.inline ?? []) inline.push({ name: c.file, text: x.code });
    else files.push(file(c.script));
  }
  const visit = (n: P5Node) => {
    if (isElement(n) && n.tagName === 'script') {
      const type = attr(n, 'type') ?? '';
      const src = attr(n, 'src');
      if (type === 'importmap') files.push('importmap:');
      else if (type === '' || type === 'module' || /javascript/.test(type)) {
        if (src) files.push(/^[a-z]+:|^\/\//i.test(src) ? src : file(src.startsWith('/') ? src : resolvePath(dirname(cx.opts.file), src)));
        else inline.push({ name: `${cx.opts.file}#script`, text: (n.childNodes as P5Node[]).map((x) => (x as { value?: string }).value ?? '').join('') });
      }
    }
    for (const c of ((n as { childNodes?: P5Node[] }).childNodes ?? [])) visit(c);
    const content = (n as { content?: P5Node }).content;
    if (content) visit(content);
  };
  if (doc) visit(doc as unknown as P5Node);
  return [files, inline];
}

/** Why the script of component `name` may keep one of the page's objects in its state (`freshState`), or null when it surely does not. */
function scriptState(cx: Compiler, name: string): string | null {
  const c = cx.componentFiles.get(name);
  if (!c?.script) return null;
  const inline = /\.html\.script\.[jt]s$/.test(c.script);
  const file = inline ? c.file : c.script.startsWith('/') && !c.script.startsWith(cx.opts.root) ? cx.opts.root + c.script : c.script;
  let texts: string[];
  try { texts = inline ? (c.inline ?? []).map((x) => x.code) : [cx.opts.readFile(file)]; } catch { return `the build could not read \`${c.script}\``; }
  for (const text of texts) {
    const key = `${file}\0${text}`;
    let why = SCRIPT_STATE.get(key);
    if (why === undefined) {
      try { why = freshState(parseModule(text, inline ? `${file}.ts` : file) as never, (n) => { const { line, col } = lineCol(text, n.start); return `${relFile(cx, file)}:${line}:${col}`; }); } catch (e) { why = `the build could not parse \`${c.script}\`: ${(e as Error).message}`; }
      SCRIPT_STATE.set(key, why);
    }
    if (why) return why;
  }
  return null;
}

/** where a handler is, for SN548: its attribute, file and line */
function ownerOf(cx: Compiler, b: Binding): string {
  const at = b.f === undefined ? null : cx.fnAt[b.f];
  if (!at) return `a \`${b.k}\` binding`;
  const o = cx.origins.get(at.el) ?? { file: cx.opts.file, src: '', chain: [] };
  const { line } = at.el.sourceCodeLocation ? lineColOf(cx, o.src, valueOffset(cx, at.el, at.attr) + at.shift) : { line: 1 };
  return `\`${at.attr ?? at.el.tagName}\` (${relFile(cx, o.file)}:${line})`;
}

function relFile(cx: Compiler, f: string): string {
  return f.startsWith(cx.opts.root) ? f.slice(cx.opts.root.length).replace(/^\//, '') : f;
}

/**
 * The untraceable aliases an expression made (from `a0` on), those of a resource's data and those through a helper's
 * result (`calls`: only these): their place, kept with them (a linked definition's aliases keep theirs).
 */
export function aliasSites(cx: Compiler, a0: number, el: P5Element, attrName: string, src: string, shift: number, calls = false) {
  const list = cx.page.aliases ?? [];
  if (list.length <= a0) return;
  const o = cx.origins.get(el) ?? { file: cx.opts.file, src: '', chain: [] };
  const { line, col } = el.sourceCodeLocation ? lineColOf(cx, o.src, valueOffset(cx, el, attrName) + shift) : { line: 1, col: 1 };
  const at: AliasSite = { text: src.replace(/\s+/g, ' ').trim(), file: o.file, line, col };
  for (let i = a0; i < list.length; i++) if ((list[i]!.call || (!calls && (!list[i]!.s || /^@(dom|evn):/.test(list[i]!.s![0]!) || list[i]!.s![0] === '$r' || list[i]!.t[0]!.startsWith('@evn:')))) && !list[i]!.at) list[i]!.at = at;
}

/**
 * SN205 through state: a write in place (an assignment below it, a mutating method, a model) into state that may hold
 * resource data changes the resource's own object, which production does not freeze: what reads the resource keeps
 * the old value, and the next `merge()` of the item takes the change in. Resource data reaches state through the alias
 * records (`list`), followed from a resource through state and events' details. A helper's result (a source ending
 * in `**`) is not followed: the build does not read what it returns, and a draft a helper builds from a resource's
 * fields would be reported (`newDraft(addressbooks)`); that and an untraceable alias are left to the dev freeze.
 * Reported once per handler and field, before the write lists are extended.
 */
function resourceWrites(cx: Compiler, list: NonNullable<PageInfo['aliases']>, seg: (a: string, b: string) => boolean) {
  type Held = { p: string[]; r: string; by: NonNullable<PageInfo['aliases']>[number] };
  const cut = (p: string[]) => { const k = p.indexOf('**'); return k < 0 ? p : p.slice(0, k); };
  const pre = (a: string[], b: string[]) => a.length <= b.length && a.every((x, i) => seg(x, b[i]!));
  const held: Held[] = [];
  // a path under one already held adds nothing (and would grow without end through `xs.* <- xs`)
  const hold = (p: string[], r: string, by: Held['by']) => { if (held.length < 1000 && !held.some((x) => pre(x.p, p))) held.push({ p, r, by }); };
  const followed = list.filter((a) => a.s && a.s.at(-1) !== '**');
  for (const a of followed) if (a.s![0] === '$r' && a.s![1]) hold(cut(a.t), a.s![1]!, a);
  for (let i = 0; i < held.length; i++) {
    const h = held[i]!;
    for (const a of followed) {
      if (a.s![0] === '$r') continue;
      const s = cut(a.s!), t = cut(a.t);
      // the source holds the held object inside it, or is inside it
      if (pre(s, h.p)) hold([...t, ...h.p.slice(s.length)], h.r, a.at ? a : h.by);
      else if (pre(h.p, s)) hold(t, h.r, a.at ? a : h.by);
    }
  }
  const inState = held.filter((h) => h.p[0]!.startsWith('$s') && h.p.length >= 2);
  if (!inState.length) return;
  const told = new Set<string>();
  const check = (ws: PathRef[] | undefined, f: number | null | undefined) => {
    const site = f == null ? null : cx.fnAt[f];
    if (!ws?.length || !site) return;
    const mutated = cx.mutatedAt.get(site.el)?.get(site.attr);
    for (const w of strs(ws)) {
      const W = w.split('.');
      const h = inState.find((x) => pre(x.p, W) && (W.length > x.p.length || !!mutated?.has(w)));
      const k = `${f}\0${h?.p.join('.')}`;
      if (!h || told.has(k)) continue;
      told.add(k);
      const name = h.p.slice(1).join('.').replace(/\{[^}]*\}|~/g, '*'), wrote = W.slice(1).join('.').replace(/\{[^}]*\}|~/g, '*');
      const from = h.by.at ? ` (from \`${h.by.at.text.length > 60 ? h.by.at.text.slice(0, 57) + '…' : h.by.at.text}\`, ${relFile(cx, h.by.at.file)}:${h.by.at.line})` : '';
      report(cx, site.el, site.attr, 'SN205', `\`${wrote}\` is written in place, and \`${name}\` may hold \`${h.r}\`'s data${from}: the write would change the resource's own object, which the page's reads of \`${h.r}\` do not see`, site.shift, `copy it when storing (\`structuredClone(…)\`, or a spread where one level is enough) if the page edits a draft; use \`merge(…)\` or write-through if the server should see the change`);
    }
  };
  for (const n of [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)]) for (const b of n.b) check(b.w, b.f);
  for (const a of cx.actions) check(a.w, a.then ?? a.catch);
  for (const r of cx.resources) check(r.w, r.then);
  for (const x of cx.syncs) for (const e of x.events) check(e.w, e.then);
}

/**
 * SN548, once per alias the compiler cannot trace that makes some handler's writes everything: where it was made, what
 * it holds, and the handlers it reaches (the first few). One alias of these marks all of a page's state from any handler
 * that writes inside an object, so the page's lists of them are short: removing each makes those handlers precise.
 */
function explainWrites(cx: Compiler, blamed: Map<number, string[]>, list: NonNullable<PageInfo['aliases']>) {
  for (const [i, owners] of blamed) {
    const a = i >= 0 ? list[i] : undefined;
    const n = new Set(owners).size, shown = [...new Set(owners)].slice(0, 3).join(', ') + (n > 3 ? `, and ${n - 3} more` : '');
    const what = a?.why ?? (i < 0 ? 'a write reaches more than 400 paths through aliases' : 'it holds a value the compiler cannot follow');
    const message = i < 0
      ? `the writes of ${n === 1 ? 'a handler' : `${n} handlers`} cannot be followed (${what}), so ${n === 1 ? 'it re-renders' : 'they re-render'} everything that reads state: ${shown}`
      : `\`${a?.t.join('.').replace(/^\$s\d+\./, '')}\` may hold any of the page's objects (${what}), so the writes of ${n === 1 ? 'a handler' : `${n} handlers`} cannot be followed and re-render everything that reads state: ${shown}`;
    const at = a?.at;
    cx.diagnostics.push({ severity: 'warning', code: 'SN548', message: at ? `${message}. It was made by \`${at.text.length > 80 ? at.text.slice(0, 77) + '…' : at.text}\`` : message, file: at?.file ?? cx.opts.file, line: at?.line ?? 1, col: at?.col ?? 1,
      hint: 'give the alias a value the compiler can follow: a state path, a list\'s element, `structuredClone(…)` of the value, or a primitive (`String(…)`, `Number(…)`) (docs/diagnostics.md#sn548-untraceable-writes)' });
  }
}

/**
 * SN548 for aliases through a helper's result (`draft = newDraft(item)`: `draft` may hold objects of `item`), once per
 * helper call and place: the state or event detail that holds the result, the handlers whose writes it adds to (those
 * inside what holds it), and the fields those writes mark besides what they would without it. It marks nothing itself.
 */
function explainHelpers(cx: Compiler, helped: Map<number, { owners: string[]; also: Set<string> }>, list: NonNullable<PageInfo['aliases']>) {
  const name = (f: string) => (f.endsWith('.*') ? 'every field of a state scope' : `\`${f.replace(/^\$s\d+\./, '').replace(/^\$r\./, 'resource ')}\``);
  // one per call and place: a call's arguments are an alias each
  const sites = new Map<string, { a: NonNullable<PageInfo['aliases']>[number]; owners: Set<string>; also: Set<string> }>();
  for (const [i, h] of helped) {
    const a = list[i]!, k = `${a.at?.file}:${a.at?.line}:${a.at?.col}\0${a.call}\0${a.t[0]}.${a.t[1]}`;
    const x = sites.get(k) ?? { a, owners: new Set<string>(), also: new Set<string>() };
    for (const o of h.owners) x.owners.add(o);
    for (const f of h.also) x.also.add(f);
    sites.set(k, x);
  }
  for (const { a, owners, also } of sites.values()) {
    const m = /^@evn:(.*)$/.exec(a.t[0]!), holds = m ? `the detail of \`${m[1]}\`` : `\`${a.t.slice(1).filter((x) => x !== '**').join('.').replace(/\{[^}]*\}|~/g, '*')}\``;
    const n = owners.size, shown = [...owners].slice(0, 3).join(', ') + (n > 3 ? `, and ${n - 3} more` : '');
    const fs = [...also].map(name).sort(), fields = fs.slice(0, 3).join(', ') + (fs.length > 3 ? `, and ${fs.length - 3} more` : '');
    const message = `${holds} comes from \`${a.call}\`, whose result may hold objects found in its arguments, so the writes of ${n === 1 ? 'a handler' : `${n} handlers`} inside ${m ? 'the state that takes it' : 'it'} also mark ${fs.length === 1 ? 'a field' : `${fs.length} fields`} ${n === 1 ? 'it does' : 'they do'} not write (${fields}), and what reads ${fs.length === 1 ? 'it' : 'them'} renders again: ${shown}`;
    const at = a.at;
    cx.diagnostics.push({ severity: 'warning', code: 'SN548', message: at ? `${message}. It was made by \`${at.text.length > 80 ? at.text.slice(0, 77) + '…' : at.text}\`` : message, file: at?.file ?? cx.opts.file, line: at?.line ?? 1, col: at?.col ?? 1,
      hint: `store a copy, which holds none of the page's objects (\`structuredClone(…)\` of the helper's result${m ? ', or of `$event.detail` where the state takes it' : ''}), or give the helper values that are surely primitives (\`String(id)\`, \`Number(n)\`); leave it where the state is meant to hold one of those objects (docs/diagnostics.md#sn548-untraceable-writes)` });
  }
}

export function writtenState(cx: Compiler): Set<string> {
  const out = new Set<string>();
  const add = (ws: PathRef[] | undefined) => {
    for (const w of strs(ws)) {
      const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(w);
      if (!m) continue;
      out.add(m[2] === undefined || m[2] === '*' || m[2] === '**' ? `$s${m[1]}` : `$s${m[1]}.${m[2]}`);
    }
  };
  for (const n of [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)]) for (const b of n.b) add(b.w);
  for (const a of cx.actions) add(a.w);
  for (const r of cx.resources) add(r.w);
  for (const x of cx.syncs) for (const e of x.events) add(e.w);
  for (const st of cx.stateInits) {
    if (st.persist) out.add(`$s${st.sid}`);
    if (st.fields.some((f) => f.key === '$error')) out.add(`$s${st.sid}.$error`);
  }
  for (const p of cx.persisted) add([p]);
  return out;
}
