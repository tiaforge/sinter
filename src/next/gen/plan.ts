// The split's plan (docs/proposals/next-backend.md §2.1, task 1.12): which of a page's templates go into its rest
// module, the code that runs after the first render. The rest module always has the page's handler code (the handler
// table, `handlers()`, models' readers, actions, forms, field errors, typing: emit-act.ts puts them there); this
// decides the templates. A template goes there when the only anchors that render it are `data-sn-if` branches the
// first render cannot open:
// - an **error branch**: its condition is false whatever the page's resources hold while none has failed (each
//   `$meta.<r>.error` null; the rest of `$meta`, `$r` and `$url` tried over a few values each);
// - a branch on **state only handlers write**: every path its condition depends on is one a handler, a model or an
//   action writes (none a resource's `then` writes, none persisted), and the condition is false with the state's
//   initial values.
// Templates that only such templates render go with them. What the plan gets wrong costs time, not correctness: an
// anchor whose template is not there yet keeps what it shows and asks for the rest module (if.ts, split.ts).
//
// Node only (build time): it runs the page's compiled expressions in a sandboxed scope, never the app's helpers.
import type { Binding, IR } from '../../ir.js';
import { persistedModels } from './kept.js';
import { reachable } from './emit-dom.js';

type Ir = IR & { ps: NonNullable<IR['ps']> };

/** Thrown while evaluating when the code reads what the plan does not try. */
class Unknown extends Error {}

const STR = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;

/** A value whose every property read is `Unknown` (state, rows, helpers' results). */
const unknown = (): any => new Proxy({}, { get() { throw new Unknown(); }, has() { throw new Unknown(); } });

/** A persisted value (not known at build time): any use of it but passing it on is `Unknown`. */
const AS_IS: unknown = new Proxy({}, { get() { throw new Unknown(); }, has() { throw new Unknown(); } });

/** An object of `get(name)` values, every name allowed. */
const names = (get: (n: string) => unknown) => new Proxy({}, {
  get: (_, p) => (typeof p == 'string' ? get(p) : undefined),
  has: () => true,
});

/**
 * The templates of page `ir` that go into its rest module (task 1.12): the `then` templates of root and template `if`
 * anchors the first render cannot open, and what only they render. `fns`: the page's functions.
 */
export function plan(ir: Ir, fns: string[]): Set<number> {
  const compiled = new Map<number, (s: unknown) => unknown>();
  const fn = (i: number) => {
    let f = compiled.get(i);
    // eslint-disable-next-line no-new-func -- build time: the page's compiled expressions, in a sandboxed scope
    if (!f) compiled.set(i, (f = new Function('"use strict"; return (' + fns[i] + ')')() as (s: unknown) => unknown));
    return f;
  };
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)];

  // the paths handlers, models and actions write; those a resource's `then` writes (the first render runs it)
  const writes = new Set<number>(), first = new Set<number>();
  for (const nd of nodes) for (const b of nd.b) if (b.k == 'on' || b.k == 'model') for (const w of b.w ?? []) writes.add(w as number);
  for (const a of ir.actions) for (const w of a.w ?? []) writes.add(w as number);
  // a `then` that only sets state fields to literals (`open = -1`): a branch on them is tried with those values too
  const lits: Array<[string, string, unknown]> = [];
  for (const r of ir.resources) {
    const w = (r as { w?: number[] }).w ?? [], vs = w.length && r.then != null ? assigned(fns[r.then]!) : null;
    if (vs) lits.push(...vs);
    else for (const n of w) first.add(n);
  }
  // state that is persisted (restored at mount) is not known at build time
  const persisted = new Set<number>();
  for (const nd of nodes) if (nd.persist != null && nd.sid != null) persisted.add(nd.sid);
  for (const nd of nodes) for (const b of nd.b) if (b.k == 'model' && b.p != null) for (const w of b.w ?? []) first.add(w as number);
  // a persisted model writes its stored value at mount (persist.ts `keepModel`): its state is not known either (and
  // a state that copies one of its fields, `{ shown: pinned }`, reads it so); one that writes into an object (`mine.open`)
  // may write into another state's object, which a state copied (`{ mine: prefs }`): no object a state holds is known
  const deep = persistedModels(nodes, fns, persisted);
  const stateOf = new Map<number, number>();
  for (const nd of nodes) if (nd.sid != null && nd.state != null) stateOf.set(nd.sid, nd.state);

  /** Whether `f` is falsy in every scope `scopes` gives (false: some scope gave truthy, or it read what is not tried). */
  const never = (f: number, scopes: Iterable<object>): boolean => {
    try {
      for (const $ of scopes) if (fn(f)($)) return false;
      return true;
    } catch { return false; }
  };

  // error branches: `$meta.<r>` with no error (loading or not, loaded or not, a count or none), `$r.<r>` a few shapes,
  // `$url.<p>` unset, empty, each literal the condition compares with, another value
  const errorOnly = (f: number): boolean => {
    const code = fns[f]!;
    if (!/\$\.\$meta\b/.test(code) || !/\.error\b/.test(code)) return false;
    const lits = [...new Set([...code.matchAll(STR)].map((m) => { try { return m[0][0] == '"' ? JSON.parse(m[0]) : m[0].slice(1, -1); } catch { return ''; } }))];
    const scopes = function* () {
      for (const loading of [true, false]) for (const at of [null, new Date(0)]) for (const n of [null, 0, 3]) for (const data of [null, [], [{}], {}]) for (const u of [undefined, '', 'x', ...lits]) {
        const meta = { loading, error: null, loadedAt: at, total: n, pages: n, from: n, to: n, hasPrev: !!n, hasNext: !!n };
        yield names((k) => (k == '$meta' ? names(() => meta) : k == '$r' ? names(() => data) : k == '$url' ? names(() => u) : unknown()));
      }
    };
    return never(f, scopes());
  };

  // branches on state only handlers write, false with the state's initial values
  const stateOnly = (f: number, d: number[] | undefined): boolean => {
    if (!d?.length || !d.every((n) => writes.has(n) && !first.has(n))) return false;
    // (and with each value a `then` sets, a field at a time)
    const over = [null, ...lits];
    const sids = [...new Set([...fns[f]!.matchAll(/\$\.\$s(\d+)\b/g)].map((m) => +m[1]!))];
    if (!sids.length || sids.some((s) => persisted.has(s) || !stateOf.has(s))) return false;
    // the states' initial values (an outer state's too, as an initializer reads it), each made once; a persisted
    // state's fields are `AS_IS` (restored at mount: not known), and so is a field that holds one, as it is
    const init = new Map<string, unknown>();
    let o: (typeof over)[number] = null;
    const $: object = names((k) => {
      const m = /^\$s(\d+)$/.exec(k), sid = m ? +m[1]! : -1;
      if (!stateOf.has(sid)) return unknown();
      if (persisted.has(sid)) return names(() => AS_IS);
      if (!init.has(k)) {
        init.set(k, unknown());
        const v = fn(stateOf.get(sid)!)($) as Record<string, unknown>;
        init.set(k, names((f) => {
          if (o && o[0] == k && o[1] == f) return o[2];
          if (v[f] === AS_IS || (deep && v[f] !== null && typeof v[f] == 'object')) throw new Unknown();
          return v[f];
        }));
      }
      return init.get(k);
    });
    return never(f, (function* () { for (o of over) yield $; })());
  };

  // the `if` anchors whose branch the first render cannot open: their `then` templates start the rest's
  const starts = new Set<Binding>();
  for (const nd of nodes) for (const b of nd.b) {
    if (b.k != 'if' || b.f == null || b.x == null) continue;
    if (errorOnly(b.f) || stateOnly(b.f, b.d as number[] | undefined)) starts.add(b);
  }
  if (!starts.size) return new Set();
  // what the first render can reach without entering them; the rest is the rest module's
  const all = reachable(ir), firstReach = new Set<number>(), todo = ir.roots.flatMap((n) => n.b.flatMap((b) => opened(b, starts)));
  while (todo.length) {
    const t = todo.pop()!;
    if (firstReach.has(t)) continue;
    firstReach.add(t);
    for (const n of ir.templates[t]!.nodes) todo.push(...n.b.flatMap((b) => opened(b, starts)));
  }
  return new Set(all.filter((t) => !firstReach.has(t)));
}

/** The templates binding `b` renders that the first render can open (an `if`'s `then` only if it is not a rest start). */
function opened(b: Binding, starts: Set<Binding>): number[] {
  if (b.k == 'ch') return b.c!;
  if (b.k == 'for') return [b.x!];
  if (b.k == 'if') return [...(starts.has(b) ? [] : [b.x!]), ...(b.z != null ? [b.z] : [])];
  return [];
}

/**
 * `[state, field, value]` for each write of code `c` when every one is `$.$sN.field = <literal>` (a number, string,
 * `null`, `true`, `false`); null when one is anything else (another value, `+=`, `++`, a call on it, …).
 */
function assigned(c: string): Array<[string, string, unknown]> | null {
  const vs: Array<[string, string, unknown]> = [];
  for (const m of c.matchAll(/\$\.(\$s\d+)\.(\w+)(?=([^\n]*))/g)) {
    const a = m[3]!;
    if (/^\s*[.[(]/.test(a)) return null;
    if (!/^\s*([-+*/%&|^?]|<<|>>)*=(?!=)|^\s*(\+\+|--)/.test(a)) continue;
    const l = /^\s*=\s*(-?\d+(?:\.\d+)?|null|true|false|'[^'\\]*'|"[^"\\]*")\s*(?:[;})]|$)/.exec(a);
    if (!l) return null;
    vs.push([m[1]!, m[2]!, l[1]![0] == "'" ? l[1]!.slice(1, -1) : JSON.parse(l[1]!)]);
  }
  return vs.length ? vs : null;
}
