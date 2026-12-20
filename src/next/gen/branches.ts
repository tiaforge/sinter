// CSS branches for early client state (docs/proposals/next-backend.md §3.2, task 1.16). The page's first render runs at
// the end of <body>, but a browser may paint the page's HTML before it (the HTML arrives in parts; the end of the body
// last): a branch the mount then draws (the signed-out navbar, the home banner, "Loading…") moves what follows it. So the
// HTML carries, at each root `if` anchor whose condition the build can decide from early client state alone, every
// variant the mount can draw there, each top-level element marked `data-sn-v="<fact expression>"`; a head script sets
// one attribute on <html> per fact (`data-sn-f<i>`) before the body parses; the page's stylesheet hides the variants
// whose expression is false; the mount removes them all in the task that renders the anchors (dom.ts `unvary`), so no
// frame shows both or neither.
//
// Facts (at most 3 per page): a token stored (per API with one), a `$url` parameter equal to a literal the page's code
// compares it with, a `$url` parameter present (truthy). A condition is decided by running it at build time (main's
// compiled function, as the runtime runs it) in the scope the mount sees, for every combination of facts and several
// values of each parameter per combination (they must agree): `$url` as the facts give it; each resource as res.ts
// makes it at mount (loading; loaded and empty when its GET needs the API's token and none is stored, req-token.ts
// `R.so`; off, not loaded, while its `when` is false). Anything else it reads (state, helpers, a row, a resource the build
// cannot place) leaves it undecided, and the anchor is drawn by the mount alone, as before. The mount's own first state
// is what is matched (a stored token: the user is loading), not a guess of what comes later: the app's own
// placeholders (RealWorld's hidden navbar items) are then what the HTML shows too.
//
// This is compiler addition 2 of §1.8 (`facts`), made here from the compiler's output as it is (the IR's bindings and
// resources, `fns`): main's output is unchanged. Node only (build time): it runs the page's compiled expressions in a
// sandboxed scope, never the app's helpers.
import * as parse5 from 'parse5';
import type { ApisDef } from '../../compiler/apis.js';
import type { IR, ResourceDef } from '../../ir.js';
import { urlStart } from './emit-res.js';
import { statesOf } from './kept.js';

/** A fact the head script sets as `data-sn-f<i>` on <html>. */
export type Fact =
  | { k: 'token'; api: string; storage: 'local' | 'session'; key: string }
  | { k: 'eq'; p: string; v: string }
  | { k: 'set'; p: string };

export interface Branches {
  /** the page's HTML with the variants written at their anchors */
  html: string;
  /** the rules that hide variants (for the page's stylesheet); '' when every variant always shows */
  css: string;
  /** the head script that sets the facts' attributes (code, no `<script>` tag); null with no facts */
  head: string | null;
  facts: Fact[];
  /** the anchors that got variants, by root id */
  anchors: number[];
  /**
   * placeholders held past the mount (`data-sn-h="<id>"`, invisible): an anchor that a stored token's resource will most
   * likely open once it loads (RealWorld's "Your Feed"), and whose space nothing else holds meanwhile. The mount keeps
   * them until the anchor's condition `f` holds or `res` are no longer loading (dom.ts `hold`)
   */
  holds: Array<{ id: number; f: number; res: string[] }>;
  /** what the build could not decide, or left out, one line each (info) */
  notes: string[];
}

/** At most this many facts per page (§3.2): each one doubles the combinations the build evaluates and the CSS. */
export const MAX_FACTS = 3;

/** What the generator gives: the compacted IR, the functions, template HTML by id (`GeneratedPage.templates`), the page's HTML. */
export interface BranchInput {
  ir: IR;
  fns: string[];
  templates: Array<string | null>;
  html: string;
  apis?: ApisDef | null;
}

/** Thrown while evaluating when the code reads what the build cannot know. */
class Unknown extends Error {}
/** Thrown while evaluating when the code reads a `$url` parameter or token not in the current assignment (found on the way). */
class Need extends Error { constructor(readonly what: string) { super(what); } }

const STR = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/;
const NAME = '[A-Za-z_$][\\w$]*';

/** The string literals the code compares `$.$url.<p>` with, by parameter, and the parameters it reads otherwise (truthiness). */
function urlLiterals(codes: string[]): { eq: Map<string, Set<string>>; raw: Set<string> } {
  const eq = new Map<string, Set<string>>(), raw = new Set<string>();
  const add = (p: string, s: string) => { let l = eq.get(p); if (!l) eq.set(p, (l = new Set())); l.add(s[0] == '"' ? JSON.parse(s) : s.slice(1, -1).replace(/\\(.)/g, '$1')); };
  const right = new RegExp(`\\$\\.\\$url\\.(${NAME})\\s*[!=]==?\\s*(${STR.source})`, 'g');
  const left = new RegExp(`(${STR.source})\\s*[!=]==?\\s*\\$\\.\\$url\\.(${NAME})`, 'g');
  const any = new RegExp(`\\$\\.\\$url\\.(${NAME})`, 'g');
  for (const c of codes) {
    let rest = c;
    for (const m of c.matchAll(right)) { add(m[1]!, m[2]!); rest = rest.replace(m[0], ''); }
    for (const m of c.matchAll(left)) { add(m[2]!, m[1]!); rest = rest.replace(m[0], ''); }
    for (const m of rest.matchAll(any)) raw.add(m[1]!);
  }
  return { eq, raw };
}

/** Whether `path` matches the operation path `op` (`{…}` matching one segment), as req-token.ts `same`. */
const same = (op: string, path: string) => {
  const a = op.split('/'), b = path.split('/');
  return a.length == b.length && a.every((w, j) => w[0] == '{' || w == b[j]);
};

/**
 * What a resource needs of the token at mount: null (no API with a token, or a GET that works without one), the API's
 * fact (a GET that needs it: signed out, it is loaded and empty without a request), or undefined (the build cannot tell).
 */
function tokenOf(r: ResourceDef, fns: string[], apis: ApisDef | null | undefined): Fact | null | undefined {
  const list = apis?.list ?? [];
  if (!list.some((a) => a.token)) return null;
  // an action function's load (`call`) is never skipped signed out (res.ts `so`)
  if (r.call) return null;
  if (r.u == null) return undefined;
  const code = fns[r.u]!, start = urlStart(code);
  if (start == null) return undefined;
  // the API by the longest base the URL starts with (req.ts `apiFor`); a start that leaves the base open: unknown
  let api: (typeof list)[number] | null = null;
  for (const a of list) {
    const b = a.base;
    if (b.length > start.length && b.startsWith(start) && a.token) return undefined;
    if ((b == '' || (start.startsWith(b) && (start.length == b.length || /[/?#]/.test(start[b.length]!)))) && b.length >= (api?.base.length ?? -1)) api = a;
  }
  const t = api?.token;
  if (!t) return null;
  const fact: Fact = { k: 'token', api: api!.name, storage: t.storage, key: t.key };
  const gets = t.required?.filter((k) => k.startsWith('GET ')).map((k) => k.slice(4));
  if (!gets) return fact;
  if (!gets.length) return null;
  // the path: the whole literal when the URL is that literal, or the literal is followed by the query alone
  const rel = start.slice(api!.base.length) || '/';
  const exact = new RegExp(`^\\(\\$\\) => \\(?${STR.source}\\)?$`).test(code) || /[?#]/.test(rel) || code.startsWith(`($) => ${JSON.stringify(start)} + $hq(`);
  const path = rel.split(/[?#]/)[0] || '/';
  if (exact) return gets.some((p) => same(p, path)) ? fact : null;
  // only a start: a needed path it could still become makes it unknown
  return gets.some((p) => (p + '/').startsWith(path.replace(/\/?$/, '/')) || p.startsWith(path)) ? undefined : null;
}

const factKey = (f: Fact) => (f.k == 'token' ? `t:${f.api}` : f.k == 'eq' ? `e:${f.p}=${f.v}` : `s:${f.p}`);

/** A value per class of a parameter: unset, empty, each literal, and several other values (`$url.page > 1` must agree). */
const OTHERS = ['x', '0', '1', '2', '-1', 'a b'];

/**
 * The page's CSS branches: decided root anchors' variants in its HTML, their rules and the facts' head script. Null
 * when no anchor qualifies (the page is generated as before).
 */
export function branches({ ir, fns, templates, html, apis }: BranchInput): Branches | null {
  const notes: string[] = [];
  const compiled = new Map<number, (s: unknown) => unknown>();
  const fn = (i: number) => {
    let f = compiled.get(i);
    // (a page's own compiled expression, with no free name but `$`: anything else it names is undefined here and throws)
    // eslint-disable-next-line no-new-func -- build time: the page's compiled expressions, run in a sandboxed scope
    if (!f) compiled.set(i, (f = new Function('"use strict"; return (' + fns[i] + ')')() as (s: unknown) => unknown));
    return f;
  };
  const byName = new Map(ir.resources.map((r) => [r.name, r]));
  const tokens = new Map<string, Fact | null | undefined>();
  const tokenFor = (r: ResourceDef) => (tokens.has(r.name) ? tokens.get(r.name) : (tokens.set(r.name, tokenOf(r, fns, apis)), tokens.get(r.name)));

  // the candidates: `if` anchors among the page's roots (with their else)
  const cands = ir.roots.filter((nd) => nd.tag == '#' && nd.id != null && nd.b.length == 1 && nd.b[0]!.k == 'if' && nd.b[0]!.f != null);
  if (!cands.length) return null;
  const lits = urlLiterals([...cands.map((nd) => fns[nd.b[0]!.f!]!), ...ir.resources.flatMap((r) => (r.when != null ? [fns[r.when]!] : []))]);

  /** An assignment: each `$url` parameter read so far its value, each token fact whether one is stored. */
  type Assign = Map<string, string | undefined | boolean>;

  /** The scope the mount sees under `a`; reading anything else throws `Unknown`, a parameter or token `a` lacks `Need`. */
  const scope = (a: Assign, loaded?: Set<string>) => {
    const url = new Proxy({}, {
      get(_, p) {
        if (typeof p != 'string') throw new Unknown();
        const k = 'p:' + p;
        if (!a.has(k)) throw new Need(k);
        return a.get(k);
      },
      has() { throw new Unknown(); }, ownKeys() { throw new Unknown(); },
    });
    const state = new Map<string, { data: unknown; meta: object }>();
    const res = (name: string) => {
      let s = state.get(name);
      if (s) return s;
      const r = byName.get(name);
      // (one declared in a state scope reads its URL and `when` there: `$s<sid>` throws below if it reads the state)
      if (!r || r.data != null || r.fx || r.each || r.body != null) throw new Unknown();
      const empty = r.key || r.ls ? [] : null;
      let on = true;
      if (r.when != null) on = !!fn(r.when)($);
      const t = tokenFor(r);
      if (t === undefined) throw new Unknown();
      let signedOut = false;
      if (on && t) {
        const k = factKey(t);
        if (!a.has(k)) throw new Need(k);
        signedOut = !a.get(k);
      }
      const more = { ...(r.paginate ? { pages: null, from: null, to: null, hasPrev: false, hasNext: false } : {}) };
      // `loaded`: as it will most likely be once it has answered with a token stored: some object, not known
      // further (a list's length is not known)
      if (loaded && on && t && !signedOut) {
        if (empty) throw new Unknown();
        loaded.add(name);
        s = { data: opaque(), meta: { loading: false, error: null, total: null, live: null, loadedAt: new Date(0), ...more } };
      } else s = { data: empty, meta: { loading: on && !signedOut, error: null, total: null, live: null, loadedAt: signedOut ? new Date(0) : null, ...more } };
      state.set(name, s);
      return s;
    };
    const named = (f: (n: string) => unknown) => new Proxy({}, {
      get(_, p) { if (typeof p != 'string') throw new Unknown(); return f(p); },
      has() { throw new Unknown(); }, ownKeys() { throw new Unknown(); },
    });
    const $: object = new Proxy({}, {
      get(_, p) {
        if (p == '$url') return url;
        if (p == '$r') return named((n) => res(n).data);
        if (p == '$meta') return named((n) => res(n).meta);
        throw new Unknown();
      },
      has() { throw new Unknown(); }, ownKeys() { throw new Unknown(); },
    });
    return $;
  };

  /** The values a fact key's class takes. */
  const values = (k: string): Array<string | undefined | boolean> => {
    if (k.startsWith('t:')) return [false, true];
    const p = k.slice(2);
    return [undefined, '', ...(lits.eq.get(p) ?? []), ...OTHERS];
  };

  /**
   * Condition `f` under every assignment of what it reads: each result with its assignment, and its value once the
   * resources that need a stored token have loaded (null: not known; the resources it then read), or null when it
   * reads what the build cannot know (or too much).
   */
  const table = (f: number): Array<[Assign, boolean, boolean | null, Set<string>]> | null => {
    const keys: string[] = [];
    for (let round = 0; round < 8; round++) {
      const out: Array<[Assign, boolean, boolean | null, Set<string>]> = [];
      let need: string | null = null;
      const all = keys.reduce<Assign[]>((xs, k) => xs.flatMap((x) => values(k).map((v) => new Map(x).set(k, v))), [new Map()]);
      if (all.length > 4096) return null;
      for (const a of all) {
        try {
          const v = !!fn(f)(scope(a)), names = new Set<string>();
          let l: boolean | null = v;
          if ([...a].some(([k, x]) => k.startsWith('t:') && x)) { try { l = !!fn(f)(scope(a, names)); } catch { l = null; } }
          out.push([a, v, l, names]);
        } catch (e) {
          if (e instanceof Need) { need = e.what; break; }
          return null;
        }
      }
      if (need == null) return out;
      keys.push(need);
    }
    return null;
  };

  /** The facts an assignment sets, by key: a token's, a parameter's equality with each literal, its presence. */
  const factsOf = (a: Assign): Map<string, boolean> => {
    const m = new Map<string, boolean>();
    for (const [k, v] of a) {
      if (k.startsWith('t:')) { m.set(k, !!v); continue; }
      const p = k.slice(2);
      for (const l of lits.eq.get(p) ?? []) m.set(`e:${p}=${l}`, v === l);
      if (lits.raw.has(p) || !lits.eq.get(p)?.size) m.set(`s:${p}`, !!v);
    }
    return m;
  };
  const factOfKey = (k: string): Fact => {
    if (k.startsWith('t:')) {
      for (const r of ir.resources) { const t = tokens.get(r.name); if (t && factKey(t) == k) return t; }
      throw new Error(`sinter: no token fact ${k}`);
    }
    if (k.startsWith('e:')) { const i = k.indexOf('='); return { k: 'eq', p: k.slice(2, i), v: k.slice(i + 1) }; }
    return { k: 'set', p: k.slice(2) };
  };

  // each candidate: its truth table by fact vector (the facts it reads), or undecided
  const chosen: string[] = [];
  const decided: Array<{ nd: (typeof cands)[number]; keys: string[]; by: Map<string, boolean>; all: string[]; lby: Map<string, boolean | null>; res: Set<string> }> = [];
  for (const nd of cands) {
    const b = nd.b[0]!, t = table(b.f!);
    if (!t) { notes.push(`<!--sn ${nd.id}-->: its condition reads what the build cannot know before the page runs: drawn at mount`); continue; }
    const by = new Map<string, boolean>(), lby = new Map<string, boolean | null>(), res = new Set<string>();
    let keys: string[] = [], ok = true;
    for (const [a, v, l, names] of t) {
      const fs = factsOf(a);
      keys = [...fs.keys()].sort();
      const key = keys.map((k) => +fs.get(k)!).join('');
      if (by.has(key) && by.get(key) != v) { ok = false; break; }
      by.set(key, v);
      lby.set(key, lby.has(key) && lby.get(key) != l ? null : l);
      for (const x of names) res.add(x);
    }
    if (!ok) { notes.push(`<!--sn ${nd.id}-->: its condition depends on more of \`$url\` than presence and the literals it is compared with: drawn at mount`); continue; }
    // the facts that change its value (one it reads but does not depend on is not needed)
    const used = keys.filter((k, i) => [...by].some(([v, x]) => { const o = v.slice(0, i) + (v[i] == '1' ? '0' : '1') + v.slice(i + 1); return by.has(o) && by.get(o) != x; }));
    const more = used.filter((k) => !chosen.includes(k));
    if (chosen.length + more.length > MAX_FACTS) { notes.push(`<!--sn ${nd.id}-->: more than ${MAX_FACTS} facts on the page: drawn at mount`); continue; }
    chosen.push(...more);
    // by its own fact vector, reduced to the facts it uses (the others agree)
    let red = new Map<string, boolean>(), on = used;
    for (const [v, x] of by) { const r = used.map((k) => v[keys.indexOf(k)]).join(''); if (red.has(r) && red.get(r) != x) { red = by; on = keys; break; } red.set(r, x); }
    if (on == keys && keys.some((k) => !chosen.includes(k))) {
      const all = keys.filter((k) => !chosen.includes(k));
      if (chosen.length + all.length > MAX_FACTS) { notes.push(`<!--sn ${nd.id}-->: more than ${MAX_FACTS} facts on the page: drawn at mount`); continue; }
      chosen.push(...all);
    }
    decided.push({ nd, keys: on, by: red, all: keys, lby, res });
  }
  if (!decided.length) return notes.length ? { html, css: '', head: null, facts: [], anchors: [], holds: [], notes } : null;

  const n = chosen.length, facts = chosen.map(factOfKey);
  // a binding's value under page fact vector `i` (bit j: fact j); an impossible vector takes either value
  const valueAt = (d: (typeof decided)[number], i: number) => d.by.get(d.keys.map((k) => ((i >> chosen.indexOf(k)) & 1 ? '1' : '0')).join('')) ?? false;
  // its value once the token's resources have loaded (null: not known; a fact it does not read is taken as unset)
  const loadedAt = (d: (typeof decided)[number], i: number) => {
    if (d.all.some((k) => !chosen.includes(k))) return null;
    const v = d.lby.get(d.all.map((k) => ((i >> chosen.indexOf(k)) & 1 ? '1' : '0')).join(''));
    return v === undefined ? null : v;
  };
  // held placeholders: closed at mount, most likely open once the token's resources load; not where an anchor beside it
  // (the same parent) is open at mount and closes then (the app's own placeholder, RealWorld's navbar)
  const parents = parentsOf(html);
  const holdSet = (d: (typeof decided)[number]) => {
    if (d.nd.b[0]!.z != null || !d.res.size) return [];
    const set: number[] = [];
    for (let i = 0; i < 1 << n; i++) if (!valueAt(d, i) && loadedAt(d, i) === true) set.push(i);
    const p = parents.get(d.nd.id!);
    if (!set.length || p == null) return [];
    return decided.some((e) => e != d && parents.get(e.nd.id!) === p && set.some((i) => valueAt(e, i) && loadedAt(e, i) !== true)) ? [] : set;
  };
  let out = html;
  const css = new Map<string, string>(), anchors: number[] = [], holds: Branches['holds'] = [];
  for (const d of decided) {
    const b = d.nd.b[0]!, shown = (t: number | undefined, want: boolean) => {
      if (t == null) return null;
      const set: number[] = [];
      for (let i = 0; i < 1 << n; i++) if (valueAt(d, i) == want) set.push(i);
      return set.length ? { t, set } : null;
    };
    const vs = [shown(b.x!, true), shown(b.z ?? undefined, false)].filter((v): v is { t: number; set: number[] } => v != null);
    let parts = '';
    for (const v of vs) {
      const src = templates[v.t];
      const e = expr(v.set, n);
      const marked = src == null || ir.templates[v.t]?.w ? null : mark(src, e);
      if (marked == null) { notes.push(`<!--sn ${d.nd.id}-->: template ${v.t} has text, an anchor or foreign content at its top level: drawn at mount`); parts = ''; break; }
      parts += marked;
      if (e) css.set(e, rule(e));
    }
    // a held placeholder goes before the anchor (the anchor's first render empties what is between its comments)
    const hs = holdSet(d), he = hs.length ? expr(hs, n) : '', src = templates[b.x!];
    const held = hs.length && src != null && !ir.templates[b.x!]?.w ? mark(src, he, d.nd.id) : null;
    if (!parts && !held) continue;
    const at = `<!--sn ${d.nd.id}-->`;
    const i = out.indexOf(at);
    if (i < 0 || out.indexOf(at, i + 1) >= 0) { notes.push(`${at}: not found once in the page: drawn at mount`); continue; }
    out = out.slice(0, i) + (held ?? '') + at + parts + out.slice(i + at.length);
    if (parts) anchors.push(d.nd.id!);
    if (held) {
      holds.push({ id: d.nd.id!, f: b.f!, res: [...d.res] });
      if (he) css.set(he, rule(he));
      css.set('', '[data-sn-h]{visibility:hidden!important}\n');
    }
  }
  if (!anchors.length && !holds.length) return { html, css: '', head: null, facts: [], anchors, holds, notes };
  const usedFacts = facts.length && [...css.keys()].some((k) => k) ? facts : [];
  return { html: out, css: [...css.values()].join(''), head: usedFacts.length ? headScript(usedFacts, ir.path ?? []) : null, facts: usedFacts, anchors, holds, notes };
}

const lit = (i: number, on: boolean) => (on ? `f${i}` : `!f${i}`);

/**
 * The fact expression of the fact vectors `set` (of 2^n): the smallest sum of products that covers exactly them
 * (`f0`, `!f0&f1`, `f0|f2`), '' when it is every vector.
 */
export function expr(set: number[], n: number): string {
  if (set.length == 1 << n) return '';
  const want = new Set(set);
  // every product of literals (a cube): its vectors; those inside the set, larger cubes first
  const cubes: Array<{ lits: Array<[number, boolean]>; vs: number[] }> = [];
  const walk = (i: number, ls: Array<[number, boolean]>) => {
    if (i == n) {
      const vs = [...Array(1 << n).keys()].filter((v) => ls.every(([j, on]) => !!((v >> j) & 1) == on));
      if (ls.length && vs.every((v) => want.has(v))) cubes.push({ lits: ls, vs });
      return;
    }
    walk(i + 1, ls);
    walk(i + 1, [...ls, [i, true]]);
    walk(i + 1, [...ls, [i, false]]);
  };
  walk(0, []);
  cubes.sort((a, b) => a.lits.length - b.lits.length);
  // the fewest cubes that cover the set (n ≤ 3: at most 26 cubes, a search over small subsets)
  for (let k = 1; k <= set.length; k++) {
    const pick = (from: number, left: number, got: typeof cubes): typeof cubes | null => {
      if (!left) return set.every((v) => got.some((c) => c.vs.includes(v))) ? got : null;
      for (let i = from; i < cubes.length; i++) { const r = pick(i + 1, left - 1, [...got, cubes[i]!]); if (r) return r; }
      return null;
    };
    const r = pick(0, k, []);
    if (r) return r.map((c) => c.lits.sort((a, b) => a[0] - b[0]).map(([j, on]) => lit(j, on)).join('&')).join('|');
  }
  throw new Error('sinter: no cover');
}

/** The selector of one product (`f0&!f1` → `[data-sn-f0]:not([data-sn-f1])`). */
const term = (t: string) => t.split('&').map((l) => (l[0] == '!' ? `:not([data-sn-f${l.slice(2)}])` : `[data-sn-f${l.slice(1)}]`)).join('');

/** The rule that hides the variants of expression `e` while it is false. */
export function rule(e: string): string {
  const terms = e.split('|');
  // one literal: its opposite on <html>; else <html> matching none of the products
  const when = terms.length == 1 && !terms[0]!.includes('&') ? (e[0] == '!' ? `html[data-sn-f${e.slice(2)}]` : `html:not([data-sn-f${e.slice(1)}])`) : `html:not(${terms.map(term).join(',')})`;
  return `${when} [data-sn-v="${e}"]{display:none!important}\n`;
}

/**
 * Template HTML `src` with `data-sn-v="<e>"` on each of its top-level elements; null when its top level holds text or
 * a comment (an anchor: no element to hide), or no element. `hold`: a held placeholder of anchor `hold`
 * (`data-sn-h`, hidden from assistive technology), its top-level white space left out (it stays after the anchor).
 */
export function mark(src: string, e: string, hold?: number): string | null {
  const frag = parse5.parseFragment(src, { sourceCodeLocationInfo: true });
  const at: number[] = [], ws: Array<[number, number]> = [];
  for (const c of frag.childNodes as any[]) {
    if (c.nodeName == '#text') { if (c.value.trim()) return null; if (c.sourceCodeLocation) ws.push([c.sourceCodeLocation.startOffset, c.sourceCodeLocation.endOffset]); continue; }
    if (c.nodeName == '#comment' || !c.sourceCodeLocation?.startTag) return null;
    at.push(c.sourceCodeLocation.startTag.startOffset + 1 + c.tagName.length);
  }
  if (!at.length) return null;
  const add = ` data-sn-v="${e}"${hold != null ? ` data-sn-h="${hold}" aria-hidden="true"` : ''}`;
  // (edits from the end, so the earlier offsets hold)
  const edits: Array<[number, number, string]> = [...at.map((i): [number, number, string] => [i, i, add]), ...(hold != null ? ws.map(([a, b]): [number, number, string] => [a, b, '']) : [])];
  let out = src;
  for (const [a, b, x] of edits.sort((p, q) => q[0] - p[0])) out = out.slice(0, a) + x + out.slice(b);
  return out;
}

/** Each root anchor's parent node in the page (`<!--sn <id>-->`), for telling which anchors are beside each other. */
function parentsOf(html: string): Map<number, object> {
  const out = new Map<number, object>();
  const visit = (n: any) => {
    for (const c of n.childNodes ?? []) {
      const m = c.nodeName == '#comment' ? /^sn (\d+)$/.exec(c.data) : null;
      if (m) out.set(+m[1]!, n);
      visit(c);
    }
    if (n.content) visit(n.content);
  };
  visit(parse5.parse(html));
  return out;
}

/** Data that is some object the build does not know: truthy; reading it is not known. */
const opaque = (): object => new Proxy({}, { get() { throw new Unknown(); }, has() { throw new Unknown(); }, ownKeys() { throw new Unknown(); } });

/**
 * The head script: each fact's value as the page will compute it (req-token.ts `read`: a non-empty stored token;
 * url.ts: the last query value of a name, the first matching path pattern's segment over it), `data-sn-f<i>` set on
 * <html> for each true one. Synchronous, before the body parses; a fact it cannot read (storage refused) is false.
 */
export function headScript(facts: Fact[], pats: string[]): string {
  const paths = facts.some((f) => f.k != 'token' && pats.some((p) => p.split('/').includes(':' + f.p)));
  const one = (f: Fact) => f.k == 'token' ? `g(()=>${f.storage == 'local' ? 'localStorage' : 'sessionStorage'}.getItem(${JSON.stringify(f.key)}))`
    : f.k == 'eq' ? `u(${JSON.stringify(f.p)})==${JSON.stringify(f.v)}` : `u(${JSON.stringify(f.p)})`;
  const url = facts.some((f) => f.k != 'token');
  return '(()=>{let d=document.documentElement,g=f=>{try{return f()}catch{}}'
    + (url ? ',l=location,q=new URLSearchParams(l.search),m={},u=n=>n in m?m[n]:q.getAll(n).pop()' : '')
    + (paths ? `,s=l.pathname.split("/").filter(Boolean);${JSON.stringify(pats)}.some(p=>(p=p.split("/").filter(Boolean)).length==s.length&&p.every((x,i)=>x[0]==":"||x==s[i])&&!p.forEach((x,i)=>x[0]==":"&&(m[x.slice(1)]=g(()=>decodeURIComponent(s[i]))??s[i])))` : '')
    + `;[${facts.map(one).join(',')}].forEach((v,i)=>v&&d.setAttribute("data-sn-f"+i,""))})()`;
}

/**
 * A persisted fact (§3.2, "Draw pass" 12): root `if` anchor `id`'s condition, which reads persisted state, evaluated by
 * the draw module's top level (the build cannot run the app's helpers); `i` its fact's index (`data-sn-f<i>`), `x` the
 * template it shows, `chain` the state nodes around it (indices into the roots, outermost first), `keys` their persist
 * keys (one stored: a returning visit).
 */
export interface PersistedFact { id: number; i: number; x: number; f: number; chain: number[]; keys: string[] }

/**
 * The root `if` anchors whose condition the draw module's top level can evaluate before the body parses, from persisted
 * state: it and every state init around it read only `$url` parameters and those states (no resource, embedded or
 * folded data, row, `$el`, locale or clock), at least one of the states is persisted (`data-sn-persist`) and read by the
 * condition, no persisted model writes into them, and its template is plain (`mark`). Fact indices follow the page's
 * URL and token facts (`used`); past MAX_FACTS the anchor is skipped (those facts are kept).
 */
export function persistedFacts({ ir, fns, templates }: Pick<BranchInput, 'ir' | 'fns' | 'templates'>, taken: Set<number>, used: number, notes: string[]): PersistedFact[] {
  const out: PersistedFact[] = [];
  if (!ir.roots.some((nd) => nd.persist != null)) return out;
  // states a persisted model writes (persist.ts `keepModel`: its stored value goes in after the init)
  const modeled = new Set<number>();
  for (const nd of [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])]) for (const b of nd.b) if (b.k == 'model' && b.p != null && b.a != null) for (const m of fns[b.a]!.matchAll(/\$\.\$s(\d+)\b/g)) modeled.add(+m[1]!);
  /** whether function `i` reads only `$.$url.<p>` and the states `sids` (by `$.$s<sid>`), and which of them */
  const reads = (i: number, sids: Set<number>): Set<number> | null => {
    let s = fns[i]!.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
    if (s.includes('`') || !s.startsWith('($) => ')) return null;
    s = s.slice(7);
    const got = new Set<number>();
    for (const m of s.matchAll(/\$\.\$s(\d+)\b/g)) { if (!sids.has(+m[1]!)) return null; got.add(+m[1]!); }
    s = s.replace(/\$\.\$url\??\.[A-Za-z_$][\w$]*/g, '0').replace(/\$\.\$s\d+\b/g, '0');
    // (any other read of the scope: a resource, a row, `$el`, `$d`, the scope whole)
    return /(?<![\w$.])\$(?![\w$])/.test(s) ? null : got;
  };
  for (let r = 0; r < ir.roots.length; r++) {
    const nd = ir.roots[r]!, b = nd.b[0];
    if (nd.tag != '#' || nd.id == null || nd.dl || nd.b.length != 1 || b?.k != 'if' || b.f == null || b.x == null || taken.has(nd.id)) continue;
    const around = statesOf(ir.roots, r).filter((j) => ir.roots[j]!.sid != null && ir.roots[j]!.state != null);
    const sids = around.map((j) => ir.roots[j]!.sid!);
    // the states the condition reads, and those their inits read (each init reads states around its own only)
    const need = reads(b.f, new Set(sids));
    if (!need) continue;
    let ok = true;
    for (let k = around.length - 1; k >= 0 && ok; k--) {
      const x = ir.roots[around[k]!]!;
      if (!need.has(x.sid!)) continue;
      const got = reads(x.state!, new Set(sids.slice(0, k)));
      if (!got || modeled.has(x.sid!)) ok = false;
      else for (const g of got) need.add(g);
    }
    const chain = around.filter((j) => need.has(ir.roots[j]!.sid!)), states = chain.map((j) => ir.roots[j]!);
    // (read by the condition itself: a persisted state there)
    const keys = states.flatMap((x) => (x.persist != null ? [x.persist] : []));
    if (!ok || !keys.length) continue;
    const src = templates[b.x];
    if (src == null || ir.templates[b.x]?.w || mark(src, 'f0') == null) { notes.push(`<!--sn ${nd.id}-->: over persisted state, its template has text, an anchor or foreign content at its top level: drawn at mount`); continue; }
    // (the same condition over the same states: one fact)
    const same = out.find((p) => fns[p.f] == fns[b.f!] && p.chain.join() == chain.join());
    const n = new Set(out.map((p) => p.i)).size;
    if (!same && used + n >= MAX_FACTS) { notes.push(`<!--sn ${nd.id}-->: over persisted state, more than ${MAX_FACTS} facts on the page (the URL and token facts first): drawn at mount`); continue; }
    out.push({ id: nd.id, i: same ? same.i : used + n, x: b.x, f: b.f, chain, keys });
  }
  return out;
}

/** The page's HTML with each persisted fact's variant after its anchor, and their rules. */
export function persistedVariants(html: string, templates: Array<string | null>, pf: PersistedFact[]): { html: string; css: string } {
  let css = '';
  for (const p of pf) {
    const at = `<!--sn ${p.id}-->`, i = html.indexOf(at);
    if (i < 0 || html.indexOf(at, i + 1) >= 0) continue;
    html = html.slice(0, i + at.length) + mark(templates[p.x]!, `f${p.i}`)! + html.slice(i + at.length);
    if (!css.includes(`"f${p.i}"`)) css += rule(`f${p.i}`);
  }
  return { html, css };
}
