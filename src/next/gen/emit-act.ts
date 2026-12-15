// Handlers, actions and models as page code (docs/proposals/next-backend.md §1.6, src/next/rt/CONTRACT.md "Events and
// actions"): every element with `on` or `model` bindings gets an id in the page's handler table and one
// `on(el, id)` (events.ts) where its node is bound (the mount for a root, the make function of its template, the row
// code's `h` for a simple row); a model also gets `model(el, kind, value, deps)` (model.ts), its value written like any
// binding. The table itself (`const H = [[record, …], …]`, one list per element) and `handlers(pg, H, fx)`
// (handlers.ts) are code the first render does not need: with a split (task 1.12) they are the rest module's, their
// imports its imports (`Cx.ri`). The mount starts with `listen(pg, ev)` (events.ts), the root listeners of the event
// types the compiler listed (`IR.ev`).
//
// A record is the binding's: `e` the event, `f` the code, `w` the paths it writes, `d` a debounce, `k` / `q` / `m` a key
// filter (handlers.ts `keys`), `a` an action (`act({ … })`, act.ts, from `IR.actions`), or for a model `r` (model.ts
// `read`), `n` its kind, `f` its value, `s` its setter. A resource's `then` is the extension `after(f, w)` (act.ts).
//
// Task 1.11: an action's optimistic change is `o: opt(f)` (act.ts, over res-optimistic.ts), its write-through `ap: through(ap, S)`
// (res-write.ts, `S` the page's keyed resources and their schemas); a persisted model is emit-dom.ts's. Not generated
// yet (`Cx.later`): `data-sn-retry` (phase 2).
import type { ActionDef, Binding, NodeDef } from '../../ir.js';
import { reachable, type Cx } from './emit-dom.js';

const lit = (v: unknown) => JSON.stringify(v);

/** What the handler code of a page needs: its table, and the store functions its code calls. */
export interface Acts {
  /** one record list per element with handlers, by id */
  H: string[];
  /** the elements' ids */
  ids: Map<NodeDef, number>;
  /** the code of resources' `then` (emit-res.ts) and of optimistic changes: their `$f` calls count too */
  T: string[];
}

export const acts = (cx: Cx): Acts => (cx.acts ??= { H: [], ids: new Map(), T: [] });

/** Whether a node has handlers or a model. */
export const handles = (nd: NodeDef) => nd.b.some((b) => b.k == 'on' || b.k == 'model');

/**
 * The calls for node `nd`'s handlers and model, its node written as `E` (`on(E, id)`, `model(E, …)`), its records
 * added to the table; none when it has neither. `s`: the scope argument of `on` (row code's `h`).
 */
export function handlerCalls(cx: Cx, nd: NodeDef, E: string, s?: string): string[] {
  if (!handles(nd)) return [];
  const a = acts(cx);
  let id = a.ids.get(nd);
  if (id == null) {
    id = a.H.length;
    a.ids.set(nd, id);
    a.H.push('');
    a.H[id] = `[${nd.b.filter((b) => b.k == 'on' || b.k == 'model').map((b) => record(cx, b)).join(', ')}]`;
  }
  const out = [`${cx.im.rt('events', 'on')}(${E}, ${id}${s ? `, ${s}` : ''});`];
  for (const b of nd.b) if (b.k == 'model') {
    out.push(`${cx.im.rt('model', b.n == 'select' || b.n == 'multi' ? 'select' : 'model')}(${E}, ${lit(b.n)}, ${cx.fn(b.f!)}, ${lit(b.d ?? [])});`);
  }
  return out;
}

/** One binding's record (handlers.ts `Rec`). */
function record(cx: Cx, b: Binding): string {
  const o: string[] = [], im = cx.ri ?? cx.im;
  if (b.k == 'model') {
    o.push(`r: ${im.rt('model', 'read')}`, `n: ${lit(b.n)}`, `f: ${cx.fn(b.f!)}`, `s: ${cx.fn(b.a!)}`);
    // a text field on a `$url` parameter: its `change` ends a typing run (typing.ts)
    if (b.n == 'text' && onUrl(cx, b)) o.push('u: 1');
  } else {
    o.push(`e: ${lit(b.n)}`);
    if (b.x != null) o.push(`a: ${action(cx, cx.ir.actions[b.x]!)}`);
    else o.push(`f: ${cx.fn(b.f!)}`);
    if (b.q != null) o.push(`k: ${im.rt('handlers', 'keys')}`, `q: ${lit(b.q)}`, ...(b.m ? [`m: ${b.m}`] : []));
  }
  if (b.w?.length) o.push(`w: ${lit(b.w)}`);
  if (b.ms) o.push(`d: ${b.ms}`);
  return `{ ${o.join(', ')} }`;
}

/** Whether model `b` writes a parameter of `$url` (the one path it writes is right under it). */
const onUrl = (cx: Cx, b: Binding) => b.w?.[0] != null && cx.ir.ps.p[b.w[0] as number] == cx.ir.ps.x.$url;

/** `act({ … })` (act.ts `ActDef`) for an action. */
function action(cx: Cx, a: ActionDef): string {
  const im = cx.ri ?? cx.im;
  if (a.retry) cx.later('`data-sn-retry`', 'phase 2');
  const o: string[] = [`m: ${lit(a.method)}`];
  if (a.call) o.push(`c: [${cx.fn(a.call.args)}, ${cx.fn(a.call.run)}]`);
  else {
    if (a.u == null) throw new Error('sinter: an action without its compiled URL (`ActionDef.u`)');
    o.push(`u: ${cx.fn(a.u)}`);
  }
  if (a.body != null) o.push(`b: ${cx.fn(a.body)}`);
  if (a.concurrency != 'block') o.push(`q: ${a.concurrency == 'queue' ? 1 : 2}`);
  if (a.then != null) o.push(`t: ${cx.fn(a.then)}`);
  if (a.catch != null) o.push(`x: ${cx.fn(a.catch)}`);
  if (a.w?.length) o.push(`w: ${lit(a.w)}`);
  if (a.form) o.push('f: 1');
  if (a.enc) o.push('en: 1');
  // form.ts: a form's own fields as the body, or form encoding
  if (!a.call && ((a.form && a.body == null && a.method != 'DELETE') || a.enc)) o.push(`fm: ${im.rt('form', 'form')}`);
  // fields.ts: on a page whose forms show server errors on their fields (the compiler's `fields` feature)
  if (!a.call && (cx.features ? cx.features.includes('fields') : a.form && a.catch == null)) o.push(`fe: ${im.rt('fields', 'fields')}`);
  if (a.confirm != null) o.push(`k: ${cx.fn(a.confirm)}`);
  if (a.when != null) o.push(`h: ${cx.fn(a.when)}`);
  if (a.debounce) o.push(`d: ${a.debounce}`);
  if (a.optimistic != null) {
    const f = cx.fn(a.optimistic);
    o.push(`o: ${im.rt('act', 'opt')}(${f})`);
    // (its `$f.merge(…)` calls: the store functions join `$f`, emitHandlers)
    acts(cx).T.push(f);
  }
  // (nested targets: nested.ts's, which runs res-write.ts's first)
  if (a.ap) o.push(`ap: ${a.ap.nt?.length ? im.rt('nested', 'throughNested') : im.rt('res-write', 'through')}(${lit(a.ap)}${writeTargets(cx, a)})`);
  return `${im.rt('act', 'act')}({ ${o.join(', ')} })`;
}

/**
 * The second argument of `through` (res-write.ts): the page's keyed resources by name, with the schema of each ('' for
 * none), when the action needs them (rule 1: response objects of a schema; rule 2: a POST described by a spec).
 */
function writeTargets(cx: Cx, a: ActionDef): string {
  if (!a.ap!.rs?.length && !(a.method == 'POST' && a.ap!.t)) return '';
  return `, ${lit(Object.fromEntries(cx.ir.resources.filter((r) => r.key?.length).map((r) => [r.name, r.sch ?? ''])))}`;
}

/** Whether template `t` or a template it renders has handlers or a model (list.ts `ListDef.h`). */
export function rowHandles(cx: Cx, t: number): boolean {
  const ts = reachable({ ...cx.ir, roots: [{ tag: '#', b: [{ k: 'if', x: t }] }] });
  return ts.some((i) => cx.ir.templates[i]!.nodes.some(handles));
}

/**
 * The page's handler code once every node was emitted: the module-level table (`const H = …`) and the mount's first
 * calls (`listen`, `handlers`), at indent `ind`; nothing for a page without handlers. `pg`: the mount's page parameter.
 * `code`: the page's handler code as written (its `$f.<name>` calls decide what joins `$f`).
 */
export function emitHandlers(cx: Cx, pg: () => string, code: (s: string) => string, ind: string): { top: string[]; listen: string[]; mount: string[] } {
  const a = cx.acts, body = [...a?.H ?? [], ...a?.T ?? []].map(code).join('\n'), im = cx.ri ?? cx.im;
  // store functions other modules have: `signOut` (api.ts), `upsert` / `merge` / `remove` (items.ts, or nested.ts)
  const fx: string[] = [];
  if (/\$f\.signOut\b/.test(body)) fx.push(`signOut: ${im.rt('api', 'signOut')}`);
  // (nested items, nested.ts: `upsert(c.replies, x)`, a source under a row `comments>replies`; they replace items.ts's)
  if (/\$f\.upsert\(\[|\$f\.(?:merge|remove)\(\[[^\]]*>/.test(body)) fx.push(`...${im.rt('nested', 'nested')}(${pg()})`);
  else if (/\$f\.(upsert|merge|remove)\b/.test(body)) fx.push(`...${im.rt('items', 'items')}(${pg()})`);
  if (!a?.H.length && !fx.length) return { top: [], listen: [], mount: [] };
  const H = cx.name('H');
  // typing.ts: a text, number or range model on `$url` waits for a pause (the compiler's `typing` feature)
  const typing = cx.features ? cx.features.includes('typing') : a!.H.some((r) => / u: 1/.test(r));
  return {
    top: [`const ${H} = [${a!.H.join(', ')}];`],
    listen: a!.H.length ? [`${ind}${cx.im.rt('events', 'listen')}(${pg()}, ${lit(cx.ir.ev ?? [])});`] : [],
    mount: [
      `${ind}${im.rt('handlers', 'handlers')}(${pg()}, ${H}${fx.length ? `, { ${fx.join(', ')} }` : ''});`,
      ...(typing ? [`${ind}${im.rt('typing', 'typing')}(${pg()});`] : []),
    ],
  };
}
