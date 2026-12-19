// The early code of a page (docs/proposals/next-backend.md §3.1): its function in the build's head file (a classic
// `<script src>` in <head>, before the stylesheets, which the parser waits for; CONTRACT.md "Draw pass" 12), that
// starts the page's requests whose URL only the visitor's browser knows (it reads `location`, the `data-sn-path`
// patterns, `$url`, the stored token) as the parser reaches it, instead of when the first-render code runs. Each goes out with `priority: 'high'` and is handed to the page through
// `globalThis[Symbol.for('sinter.er')]` (rt/handover.ts: a Map of absolute URL -> { p, c, s }); what the page does not
// take is aborted at `load`. A request whose URL is a constant and that a link can make as the page will (no token, no
// headers: main's `preloaded`) is a `<link rel="preload" as="fetch">` instead. `data-sn-signed-in` (rt/signed-in.ts
// `guard`, `EarlyConfig.guard`): signed out (and its condition over `$url` true), the code sends the visitor to sign
// in first, before anything is requested or painted (main's head script did so too), and sets `self.sn$si`: the page's
// own guard then does not navigate again (CONTRACT.md "The early code").
// It opens the page's streams too (`<sn-sync>`, `EarlyConfig.streams`: the app sets no `transport`), first, and keeps their
// events for the page (rt/sync.ts takes them over; CONTRACT.md "Streams").
//
// Source: `parts.prefetch` with the next back end's fields (§1.8: the resource's name, its API's settings, whether it
// needs the token, preloaded, or waits for the page's code): the same list next-page data reads. Each request's URL is
// the page's own compiled URL function (`ResourceDef.u`, what res.ts calls), printed again with `$.$url.<name>` read
// from `location` as url.ts reads it, and with the page parameters a pager adds (res-pager.ts: the URL, `?` or `&`, then
// its parameters in its order), so the early request and the page's are one string. The headers and credentials are
// those req.ts and req-token.ts send, so handover.ts's signature matches. Code of any other shape (a helper, state, a
// template literal) keeps its resource out of the script: it loads when the page's code runs.
//
// The script is written compact by hand (short names, no minifier): specialised per page, with only the parts it uses.
// Node only (build time).
import type * as acorn from 'acorn';
import { parseExpression } from '../../compiler/parse.js';
import type { CompiledParts, PrefetchParts } from '../../compiler/types.js';
import type { IR, ResourceDef } from '../../ir.js';
import { BAD_KEY } from '../../shared/keys.js';
import type { Fact } from './branches.js';
import { urlStart } from './emit-res.js';

/** `configure({ early })` as the build read it from the app's config module (§3.1, middleware qualification). */
export interface EarlyConfig {
  /** the constant headers the app's middleware adds to each request: the early requests send them too */
  headers?: Record<string, string>;
  /** the script sends a signed-out visitor to sign in (`data-sn-signed-in`): a build's head file, which runs before
   *  the first frame (the runtime's own guard runs after it) */
  guard?: boolean;
  /** the script opens the page's streams (`<sn-sync>`): the app's config sets no `transport` (EventSource, as sync.ts) */
  streams?: boolean;
}

/** What a page's head gets. */
export interface EarlyHead {
  /** the early code (for the head file), or null when nothing pays for it */
  script: string | null;
  /** `<link rel="preconnect">` and `<link rel="preload" as="fetch">` tags */
  links: string[];
  /** the resources the script requests: the page imports rt/handover.ts when there is any */
  early: string[];
  /** the resources a `<link rel="preload" as="fetch">` requests */
  linked?: string[];
  /** the resources that could go early and do not, each with why (the build's info line) */
  left: string[];
  /** the CSS branches' facts are set by `script` (the page needs no facts script of its own) */
  facts?: true;
  /** `script` sends a signed-out visitor to sign in (`data-sn-signed-in`) */
  si?: true;
  /** the stream URLs' code the script opens (sync.ts adopts them) */
  streams?: number;
}

type Settings = NonNullable<PrefetchParts['as']>[number];
type Parts = Pick<CompiledParts, 'ir' | 'fns' | 'prefetch'>;

/** Why code cannot be printed for the script. */
class No extends Error {}

const S = JSON.stringify;
/** A property name as an object literal writes it. */
const key = (k: string) => (/^[a-z_$][\w$]*$/i.test(k) ? k : S(k));

/** A request as the script makes it: its fetch function, its URL's code, the conditions before it. */
interface Req { f: string; url: string; conds: string[] }
const DEFAULT_CREDENTIALS = 'same-origin';

/**
 * The head of a page: its early code (null when it has nothing to do), its preconnect and preload links.
 * `cfg`: what the app declared its middleware does to the early requests; `facts`: the CSS branches' facts
 * (gen/branches.ts), which the script sets on <html> too, first, with the names it reads anyway (null: it does not
 * set them).
 */
export function earlyHead(parts: Parts, cfg: EarlyConfig = {}, facts: Fact[] = []): EarlyHead {
  const ir = parts.ir as IR, pf = parts.prefetch;
  // (a fact over a name the script does not read as url.ts does (a list): the page keeps its own facts script)
  if (facts.some((f) => f.k != 'token' && (BAD_KEY.test(f.p) || !!ir.urlArrays?.includes(f.p)))) facts = [];
  const out: EarlyHead = { script: null, links: [], early: [], left: [] };
  const extra = Object.keys(cfg.headers ?? {}).length > 0;
  const cands: Array<{ def: ResourceDef; set: Settings; needs: boolean }> = [];
  for (const x of pf?.res ?? []) {
    if (x.n == null || x.l) continue;
    const def = ir.resources.find((r) => r.name == x.n);
    if (!def || def.u == null) continue;
    const set: Settings = (x.a != null ? pf!.as?.[x.a] : undefined) ?? {};
    // a constant a link can request as the page will (no header of the middleware's either)
    const fixed = constant(parts.fns[def.u]!);
    if (x.p && !extra && fixed != null && !def.paginate?.model) {
      out.links.push(`<link rel="preload" as="fetch" ${set.c == 'include' ? 'crossorigin="use-credentials"' : 'crossorigin'} href="${attr(pagerFixed(fixed, def))}">`);
      (out.linked ??= []).push(def.name);
      continue;
    }
    cands.push({ def, set, needs: !!x.r });
  }
  // the script of some of them: what it requests, what it cannot
  const make = (cs: typeof cands, guarded: boolean) => {
    const w = new Writer(ir), reqs: Req[] = [], early: string[] = [], left: string[] = [];
    const si = guarded && ir.si ? w.guard(ir.si, parts.fns) : null;
    for (const c of cs) {
      try { reqs.push(w.request(c.def, parts.fns, c.set, c.needs, cfg.headers)); early.push(c.def.name); } catch (e) {
        if (!(e instanceof No)) throw e;
        left.push(`${c.def.name}: ${e.message}`);
      }
    }
    const ss = cfg.streams ? w.streams(ir, parts.fns) : [];
    return { script: reqs.length || facts.length || si || ss.length ? w.script(reqs, facts, si, ss) : null, early, left, ss: ss.length };
  };
  // the sign-in guard only where it costs no request (else the page's own guards)
  const bare = make(cands, false), guarded = ir.si && cfg.guard ? make(cands, true) : null;
  const best = guarded && guarded.early.length == bare.early.length ? guarded : bare;
  if (ir.si && cfg.guard && best == bare) bare.left.push(`the sign-in guard: ${guarded?.script?.includes('sn$si') ? 'it would leave a request to the page' : 'a condition the script cannot print'}`);
  out.early = best.early;
  out.left = [...best.left, ...make(cands, false).left.filter((l) => !best.left.includes(l))];
  // (an origin a URL starts with; the page module's IR has the URL as code only)
  const origins = new Set<string>();
  for (const r of [...ir.resources, ...(ir.syncs ?? [])]) {
    const start = r.src ? (typeof r.src[0] == 'string' ? r.src[0] : null) : r.u != null ? urlStart(parts.fns[r.u]!) : null;
    const m = start && /^https?:\/\/[^/?#]+/i.exec(start);
    if (m) origins.add(m[0]);
  }
  out.links.unshift(...[...origins].map((o) => `<link rel="preconnect" href="${attr(o)}" crossorigin>`));
  out.script = best.script;
  if (best.ss) out.streams = best.ss;
  if (facts.length) out.facts = true;
  if (out.script?.includes('sn$si')) out.si = true;
  return out;
}

const attr = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Whether a request's URL code (`start` + `code`: string literals and `H(name)` joined with `+`) is a URL the parser
 * keeps as it is: the literals only of characters a URL path keeps (no `?`, `#`, `%`, `'`, `\`, space; no `.` but in an
 * absolute start's host, so no dot segment), each `H` value a path segment `encodeURIComponent` wrote (never `.` or
 * `..`, which `H` refuses), never in a query (no `?` before it), where the parser would encode its `'`.
 */
export function stableUrl(code: string, start: string): boolean {
  const ok = (t: string) => /^[\w\-~!$&()*+,;=:@/]*$/.test(t);
  const m = /^(https?:\/\/[^/]*)(.*)$/i.exec(start);
  if (m && (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(m[1]!) || new URL(m[1]! + '/').href != m[1]! + '/')) return false;
  if (!ok(m ? m[2]! : start)) return false;
  const terms: string[] = [];
  let depth = 0, at = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (c == '"') { for (i++; code[i] != '"'; i++) if (code[i] == '\\') i++; continue; }
    if (c == '(') depth++;
    else if (c == ')') depth--;
    else if (c == '+' && !depth) { terms.push(code.slice(at, i)); at = i + 1; }
  }
  terms.push(code.slice(at));
  return terms.every((t, i) => {
    if (/^H\([\w$]+\)$/.test(t)) return true;
    if (!/^"(?:[^"\\]|\\.)*"$/.test(t)) return false;
    const v = JSON.parse(t) as string, a = i == 0 && !start ? /^(https?:\/\/[a-z0-9.-]+(:\d+)?)(.*)$/i.exec(v) : null;
    if (a && new URL(a[1]! + '/').href != a[1]! + '/') return false;
    return ok(a ? a[3]! : v);
  });
}

/** The value of a URL function that is a string literal (`($) => "/api/tags"`), else null. */
function constant(fn: string): string | null {
  const f = arrow(fn);
  return f.body.type == 'Literal' && typeof f.body.value == 'string' ? f.body.value : null;
}

/** A URL with the first page's parameters a pager adds to it (res-pager.ts), for a resource without `model`. */
function pagerFixed(url: string, def: ResourceDef): string {
  const q = pagerQuery(def, null);
  return q == null ? url : url + (url.includes('?') ? '&' : '?') + q;
}

/**
 * The page parameters of a paginated resource's first load, as res-pager.ts writes them (URLSearchParams of its
 * object, in its order): the text, or with `page` (the page number's code, `model`) the code that makes it. Null for
 * no pager; No for one the script does not compute.
 */
function pagerQuery(def: ResourceDef, page: string | null): string | null {
  const p = def.paginate;
  if (!p) return null;
  const k = (n: string) => new URLSearchParams({ [n]: '' }).toString().slice(0, -1);
  // append and keyset (res-keyset.ts): the size and the `first` direction (a keyset jump's skip is not the first page's)
  if (p.mode != 'numbered') {
    const d = p.directionValues?.first ?? 'first';
    return `${k(p.sizeParam)}=${p.size}&${new URLSearchParams({ [p.directionParam]: d })}`;
  }
  const n = p.skipParam ?? p.pageParam;
  if (n == p.sizeParam) throw new No('its page and size parameters are one');
  if (page == null) return `${k(n)}=${p.skipParam ? 0 : 1}&${k(p.sizeParam)}=${p.size}`;
  // (`page`: the page's index from 0)
  return `${S(k(n) + '=')}+${p.skipParam ? `${page}*${p.size}` : `(${page}+1)`}+${S(`&${k(p.sizeParam)}=${p.size}`)}`;
}

function arrow(fn: string): acorn.ArrowFunctionExpression {
  const f = parseExpression(fn) as acorn.Expression;
  if (f.type != 'ArrowFunctionExpression' || f.body.type == 'BlockStatement' || f.params.length != 1 || f.params[0]!.type != 'Identifier') throw new No('a function the script cannot read');
  return f;
}

/** The literal text of a URL made of literals and `$hv(…)` values joined with `+`, or null for any other shape. */
function literalsOf(n: acorn.Node): string | null {
  const x = n as acorn.AnyNode;
  if (x.type == 'Literal') return typeof x.value == 'string' ? x.value : null;
  if (x.type == 'CallExpression') return x.callee.type == 'Identifier' && x.callee.name == '$hv' ? '' : null;
  if (x.type == 'BinaryExpression' && x.operator == '+') { const a = literalsOf(x.left), b = literalsOf(x.right); return a == null || b == null ? null : a + b; }
  return null;
}

/**
 * Code with adjacent string literals joined: `"/a"+"?"+x` is `"/a?"+x`. Only where both are whole operands of `+` at
 * the top level (strings join left to right, so `x+"a"+"b"` is `x+"ab"`); the code holds no template or regexp.
 */
export function fold(code: string): string {
  const ops: string[] = [];
  let depth = 0, at = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (c == '"') { for (i++; code[i] != '"'; i++) if (code[i] == '\\') i++; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c == '+' && !depth) { ops.push(code.slice(at, i)); at = i + 1; }
  }
  ops.push(code.slice(at));
  const lit = /^"(?:[^"\\]|\\.)*"$/;
  const out: string[] = [];
  for (const o of ops) {
    const last = out[out.length - 1];
    if (last != null && lit.test(last) && lit.test(o)) out[out.length - 1] = S(JSON.parse(last) + JSON.parse(o));
    else out.push(o);
  }
  return out.join('+');
}

/** The binary operators printed as they are (no `in`, `instanceof`: words), with their precedence (`??`'s is `||`'s). */
const PREC: Record<string, number> = { '??': 3, '||': 3, '&&': 4, '==': 8, '!=': 8, '===': 8, '!==': 8, '<': 9, '<=': 9, '>': 9, '>=': 9, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12 };
const OPS = new Set(Object.keys(PREC));

/** Writes the script: the names it reads once, each request a statement. */
class Writer {
  /** `$url` names read, by name: their variable */
  private vars = new Map<string, string>();
  /** tokens read, by storage and key: their variable */
  private tokens = new Map<string, string>();
  /** the fetch functions, by settings: name and code */
  private fetchers = new Map<string, [string, string]>();
  /** the page variables of pagers' `model`s, by parameter */
  private pages = new Map<string, string>();
  /** helpers used: E (encode a value), H (`$hv`), J (`$hq`), P (page parameters after a URL) */
  private used = new Set<string>();
  private n = 0;
  /** the token variable an unconditional sign-in guard leaves set (non-empty) for everything after it */
  private held: string | null = null;

  constructor(private ir: IR) {}

  private fresh(): string {
    // (names of one or two letters: none of the fixed ones (L M S q E H J P F…), none a helper's parameter (u h c p
    // x v d n o s), which would hide it there)
    const i = this.n++, a = 'abgijklmrtwyzABCGIKNORTUVWXYZ';
    return i < a.length ? a[i]! : a[Math.floor(i / a.length) - 1]! + a[i % a.length]!;
  }

  /** The variable of a token (`req-token.ts` `read`: the stored value, or null). */
  private token(t: { s: 'l' | 's'; k: string }): string {
    const k = t.s + t.k;
    let v = this.tokens.get(k);
    if (!v) this.tokens.set(k, (v = this.fresh()));
    return v;
  }

  /** The variable of `$url.<name>`, as url.ts reads it: the segment of the first pattern that matches, else the query's last. */
  private url(name: string): string {
    if (BAD_KEY.test(name)) throw new No(`\`$url.${name}\``);
    if (this.ir.urlArrays?.includes(name)) throw new No(`\`$url.${name}\` is a list`);
    let v = this.vars.get(name);
    if (!v) this.vars.set(name, (v = this.fresh()));
    return v;
  }

  /** `$url`'s reads, in order: each variable's code; then the pagers' pages. */
  private urlCode(): string[] {
    const pats = (this.ir.path ?? []).map((p) => p.split('/').filter(Boolean));
    // a name no pattern has is the query's; a pattern's falls back to the query only where the script reads the query
    // anyway (else none: a request over it is not sent early, `H`, and the page sends its own)
    const query = [...this.vars.keys()].some((n) => !pats.some((p) => p.includes(':' + n)));
    // the patterns that decide a name: up to the last that has it; one without it matters only where it could match a
    // path one with it matches
    const chainOf = (name: string) => {
      const has = pats.filter((p) => p.includes(':' + name));
      return has.length ? pats.slice(0, pats.indexOf(has[has.length - 1]!) + 1).filter((p) => p.includes(':' + name) || has.some((h) => h.length == p.length)) : [];
    };
    const chains = [...this.vars.keys()].map(chainOf).filter((c) => c.length);
    return [...[...this.vars].map(([name, v]) => {
      const chain = chainOf(name);
      const q = query ? `q(${S(name)})` : 'void 0';
      if (query) this.used.add('q');
      if (!chain.length) return `${v}=${q}`;
      // one name from one pattern: a regular expression over the path (segments between any `/`s, as url.ts splits it)
      if (chains.length == 1 && chain.length == 1) {
        const p = chain[0]!, k = p.slice(0, p.indexOf(':' + name) + 1).filter((x) => x[0] == ':').length;
        const re = `/^\\/*${p.map((x) => (x[0] == ':' ? '([^/]+)' : x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))).join('\\/+')}\\/*$/`;
        const m = this.fresh();
        return `${m}=${re}.exec(L.pathname),${v}=${m}${query ? `?decodeURIComponent(${m}[${k}]):${q}` : `&&decodeURIComponent(${m}[${k}])`}`;
      }
      this.used.add('S');
      const test = (p: string[]) => [p.length ? `S.length==${p.length}` : '!S.length', ...p.flatMap((x, i) => (x[0] == ':' ? [] : [`S[${i}]==${S(x)}`]))].join('&&');
      return `${v}=${chain.map((p) => `${test(p)}?${p.includes(':' + name) ? `decodeURIComponent(S[${p.indexOf(':' + name)}])` : q}:`).join('')}${q}`;
    }), ...[...this.pages].map(([m, v]) => `${v}=Math.max(~-parseInt(${this.vars.get(m)}),0)`)];
  }

  /** `code` with each `$url` variable only a pager's page reads written in its place. */
  private inlineOnce(head: string[], rest: string): string[] {
    const all = head.join(',') + rest;
    for (const [m, pv] of this.pages) {
      const v = this.vars.get(m)!, def = head.findIndex((h) => h.startsWith(v + '='));
      const uses = [...all.matchAll(new RegExp(`(?<![\\w$."])${v}(?![\\w$"])`, 'g'))].length;
      const pi = head.findIndex((h) => h.startsWith(pv + '='));
      // (its definition and the page's one read)
      if (def < 0 || pi < 0 || uses != 2) continue;
      head[pi] = head[pi]!.replace(`parseInt(${v})`, `parseInt(${head[def]!.slice(v.length + 1)})`);
      head.splice(def, 1);
    }
    return head;
  }

  /**
   * `body` with each `$url` variable that is only compared with one string (`j=="following"`, `j!="following"`) read as
   * that comparison once: `j=q("feed")=="following"`, then `j`, `!j`. (Each use an operand of `&&`, `||`, `?:`, a list
   * or a call: the places a bare name or `!name` stands for the comparison.)
   */
  private flags(head: string[], body: string): string {
    for (const v of this.vars.values()) {
      const def = head.findIndex((h) => h.startsWith(v + '='));
      if (def < 0) continue;
      const rest = head.filter((_, i) => i != def).join(',') + ';' + body;
      const any = new RegExp(`(?<![\\w$."])${v}(?![\\w$"])`, 'g');
      const cmp = new RegExp(`(?<=^|[;,&|?:(\\[])${v}(==|!=)("(?:[^"\\\\]|\\\\.)*")(?=$|[;,&|?:)\\]])`, 'g');
      const uses = [...rest.matchAll(any)].length, cmps = [...rest.matchAll(cmp)];
      if (!cmps.length || cmps.length != uses || new Set(cmps.map((m) => m[2])).size != 1) continue;
      const lit = cmps[0]![2]!, code = head[def]!.slice(v.length + 1);
      head[def] = `${v}=${/^[\w$.]+(\([^()]*\))?$/.test(code) ? code : `(${code})`}==${lit}`;
      const fix = (x: string) => x.replace(cmp, (_, op: string) => (op == '==' ? v : '!' + v));
      for (let i = 0; i < head.length; i++) if (i != def) head[i] = fix(head[i]!);
      body = fix(body);
    }
    return body;
  }

  /**
   * An expression of a compiled function over `$url` (its body), printed with the variables; No for any other shape.
   * `cond`: an operand of `&&` (parenthesized unless it binds tighter).
   */
  private expr(fn: string, cond = false): string {
    const f = arrow(fn), b = f.body as acorn.AnyNode, out = this.print(b, (f.params[0] as acorn.Identifier).name);
    return cond && (b.type == 'LogicalExpression' || b.type == 'ConditionalExpression') ? `(${out})` : out;
  }

  /** Code over `$url` (`$`: the function's parameter) as the script writes it. */
  private print(n0: acorn.Node, $: string): string {
    // (parentheses where the child binds less tightly than its place needs; `??` never beside `&&` / `||` without them)
    const prec = (n: acorn.Node): number => {
      const x = n as acorn.AnyNode;
      if (x.type == 'ConditionalExpression') return 1;
      if (x.type == 'LogicalExpression' || x.type == 'BinaryExpression') return PREC[x.operator]!;
      return x.type == 'UnaryExpression' ? 15 : 20;
    };
    const w = (n: acorn.Node, at = 20, right = false): string => {
      const x = n as acorn.AnyNode, c = prec(n);
      const mixed = at <= 4 && x.type == 'LogicalExpression' && (x.operator == '??') != (at == 3);
      return c < at || (right && c == at) || mixed ? `(${p(n)})` : p(n);
    };
    const p = (n0: acorn.Node): string => {
      const n = n0 as acorn.AnyNode;
      switch (n.type) {
        case 'Literal':
          if (('regex' in n && n.regex) || typeof n.value == 'bigint') throw new No('a literal the script does not write');
          return n.value === null ? 'null' : S(n.value);
        case 'Identifier':
          if (n.name == 'undefined') return 'void 0';
          throw new No(`\`${n.name}\``);
        case 'MemberExpression': {
          const o = n.object;
          if (!n.computed && n.property.type == 'Identifier' && o.type == 'MemberExpression' && !o.computed && o.object.type == 'Identifier' && o.object.name == $ && o.property.type == 'Identifier' && o.property.name == '$url') return this.url(n.property.name);
          throw new No('a read of something but `$url`');
        }
        case 'UnaryExpression':
          if (!['!', '-', '+'].includes(n.operator)) throw new No(`\`${n.operator}\``);
          // (`-(-x)`, `+(+x)`: a child unary always in parentheses)
          return n.operator + (n.argument.type == 'UnaryExpression' ? `(${p(n.argument)})` : w(n.argument, 15));
        case 'BinaryExpression':
        case 'LogicalExpression':
          if (!OPS.has(n.operator)) throw new No(`\`${n.operator}\``);
          return w(n.left, PREC[n.operator]) + n.operator + (n.right.type == 'UnaryExpression' && n.operator.endsWith(n.right.operator) ? `(${p(n.right)})` : w(n.right, PREC[n.operator], true));
        case 'ConditionalExpression':
          return `${w(n.test, 2)}?${w(n.consequent, 1)}:${w(n.alternate, 1)}`;
        case 'CallExpression': {
          const c = n.callee, a = n.arguments;
          if (c.type != 'Identifier' || a.some((x) => x.type == 'SpreadElement')) throw new No('a call');
          // `$hv(v)`: a path value (a dot segment refused); `$hv(v, 1)`: in the query
          // (`E` of a value that may be null writes nothing for it)
          if (c.name == '$hv' && a.length) { const h = a.length > 1 ? 'E' : 'H'; this.used.add(h); if (h == 'E') this.used.add('E?'); return `${h}(${p(a[0]!)})`; }
          if (c.name != '$hq' || a.length != 1 || a[0]!.type != 'ArrayExpression') throw new No('a call');
          const parts = this.hqParts(a[0] as acorn.ArrayExpression, $);
          // one whole value: `?key=value`, or nothing
          if (parts?.length == 1 && parts[0]!.v != null) return `(${parts[0]!.v}!=null?${S('?' + parts[0]!.k + '=')}+E(${parts[0]!.v}):"")`;
          this.used.add('J').add('E').add('E?');
          return `J([${(a[0] as acorn.ArrayExpression).elements.map((e) => {
            if (e?.type == 'Literal') return p(e);
            if (e?.type != 'ArrayExpression' || e.elements.length != 2 || e.elements.some((x) => !x || x.type == 'SpreadElement')) throw new No('a query the script does not write');
            return `[${p(e.elements[0]!)},${p(e.elements[1]!)}]`;
          }).join(',')}])`;
        }
        default:
          throw new No(`code the script does not write (${n.type})`);
      }
    };
    return p(n0);
  }

  /**
   * `data-sn-signed-in` (rt/signed-in.ts `guard`, api.ts `signInTarget`): with no token stored and the condition true,
   * the return URL stored (sessionStorage `sn:return`, api.ts `RETURN`) where the options allow it, the visitor sent to
   * `signIn` in the current history entry, the document hidden and `self.sn$si` set; then the script stops (`throw`:
   * no fact, no request). A condition the script cannot print: no guard here (null), the page's own guards.
   */
  guard(si: NonNullable<IR['si']>, fns: string[]): string | null {
    let cond: string | null = null;
    if (si.f != null) {
      try { cond = this.expr(fns[si.f]!, true); } catch (e) { if (e instanceof No) return null; throw e; }
    }
    const to = typeof si.i == 'string' ? si.i : si.i.to, r = typeof si.i == 'string' ? { allow: ['/'] } as { allow: string[]; param?: string } : si.i.returnUrl;
    const path = 'L.pathname+L.search+L.hash';
    let go = `L.replace(${S(to)})`;
    if (r) {
      // (a parameter: the URL `to` with the return path, when it stays on this origin; a path `to` always does, so the
      // build leaves the origin test out)
      const local = /^\/(?![/\\])/.test(to);
      const target = r.param ? `(u=>(u.searchParams.set(${S(r.param)},${path}),${local ? '' : 'u.origin==L.origin?'}u.pathname+u.search+u.hash${local ? '' : `:${S(to)}`}))(new URL(${S(to)},L))` : S(to);
      // (storage that refuses ends the script before the flag: the page's own guard sends the visitor then)
      const keep = `sessionStorage.setItem("sn:return",${path});`;
      // (`/` allows every path)
      go = r.allow.includes('/') ? `${keep}L.replace(${target})` : `${r.allow.map((p) => `L.pathname.startsWith(${S(p)})`).join('||')}?(${keep.slice(0, -1)},L.replace(${target})):${go}`;
    }
    // (with no condition, nothing after the guard runs without the token: the build leaves out the tests of it there)
    if (!cond) this.held = this.token(si.t);
    return `if(!${this.token(si.t)}${cond ? '&&' + cond : ''}){${go};document.documentElement.hidden=self.sn$si=!0;throw 0}`;
  }

  /**
   * The page's streams the script opens (`<sn-sync>` whose URL it can print): each URL's code with the
   * names its events map, and `heartbeat` when one declares it, as sync.ts subscribes them at its first connect. One per
   * URL code (sync.ts: one connection per URL).
   */
  streams(ir: IR, fns: string[]): Array<{ url: string; n: string[] }> {
    const by = new Map<string, Set<string>>();
    for (const x of ir.syncs ?? []) {
      // (in a state's scope too: a URL the script prints reads only `$url`, which is the page's)
      if (x.u == null) continue;
      let url: string;
      try { url = fold(this.expr(fns[x.u]!)); } catch (e) { if (e instanceof No) continue; throw e; }
      const n = by.get(url) ?? by.set(url, new Set()).get(url)!;
      for (const e of x.events) n.add(e.name);
      if (x.heartbeat) n.add('heartbeat');
    }
    return [...by].map(([url, n]) => ({ url, n: [...n] }));
  }

  /** One request: its `when`, the token it needs, its URL with the pager's parameters, its fetch. */
  request(def: ResourceDef, fns: string[], set: Settings, needs: boolean, headers: Record<string, string> | undefined): Req {
    if (def.call || def.each || def.body != null || def.data != null) throw new No('not a GET of its URL');
    const model = def.paginate?.model;
    const q = pagerQuery(def, model ? this.page(model) : null);
    const url = fold(this.urlExpr(fns[def.u!]!, q == null ? null : model ? q : S(q)));
    const f = this.fetcher(set, headers);
    const conds = [...(needs && set.t && this.token(set.t) != this.held ? [this.token(set.t)] : []), ...(def.when != null ? [this.expr(fns[def.when]!, true)] : [])];
    return { f, url, conds };
  }

  /** The page a pager's `model` names (res-pager.ts: `?page=abc` is page 1), once per page. */
  private page(model: string): string {
    let v = this.pages.get(model);
    if (!v) this.pages.set(model, (v = this.fresh()));
    this.url(model);
    return v;
  }

  /**
   * A request's URL: the compiled URL function printed again, then a pager's parameters after `?`, or `&` when the URL
   * has a query (res-pager.ts). Known at build when the URL is literals and path or query values (`$hv` encodes a `?`);
   * the usual list URL, a literal and `$hq([…])`, gets the parameters as `$hq`'s last part; else decided at run time.
   */
  private urlExpr(fn: string, text: string | null): string {
    const f = arrow(fn), body = f.body as acorn.Expression, $ = (f.params[0] as acorn.Identifier).name;
    if (text == null) return this.expr(fn);
    const lits = literalsOf(body);
    if (lits != null) return `${this.expr(fn)}+${S(lits.includes('?') ? '&' : '?')}+${text}`;
    const hq = body.type == 'BinaryExpression' && body.operator == '+' && body.right.type == 'CallExpression' && body.right.callee.type == 'Identifier' && body.right.callee.name == '$hq'
      && body.right.arguments.length == 1 && body.right.arguments[0]!.type == 'ArrayExpression' ? body.right : null;
    const pre = hq && literalsOf((body as acorn.BinaryExpression).left);
    if (hq && pre != null && !pre.includes('?')) {
      const parts = this.hqParts(hq.arguments[0] as acorn.ArrayExpression, $);
      if (parts) return `${this.print((body as acorn.BinaryExpression).left, $)}+"?"+${parts.map((x) => (x.v == null ? S(x.k + '&') : `(${x.v}!=null?${S(x.k + '=')}+E(${x.v})+"&":"")`)).join('+')}+${text}`;
    }
    this.used.add('P');
    return `P(${this.expr(fn)},${text})`;
  }

  /** `$hq`'s parts: a written parameter (`k` its text) or a whole value (`k` its key, `v` the value's code, a name); null for others. */
  private hqParts(a: acorn.ArrayExpression, $: string): Array<{ k: string; v?: string }> | null {
    const out: Array<{ k: string; v?: string }> = [];
    for (const e of a.elements) {
      if (e?.type == 'Literal' && typeof e.value == 'string') { out.push({ k: e.value }); continue; }
      if (e?.type != 'ArrayExpression' || e.elements.length != 2 || e.elements[0]?.type != 'Literal' || typeof e.elements[0].value != 'string') return null;
      const v = this.print(e.elements[1]!, $);
      // (the value read twice: a name only)
      if (!/^[A-Za-z]+$/.test(v)) return null;
      this.used.add('E');
      out.push({ k: e.elements[0].value, v });
    }
    return out;
  }

  /**
   * The fetch function of an API's settings: req.ts's headers (`Accept`, the API's own, what the app's middleware adds)
   * and credentials, the token as req-token.ts sends it; the headers object in Headers' order (lowercase names, sorted,
   * the token's in its place), which handover.ts compares with the page's request, with the credentials (`k`) when
   * they are not fetch's default.
   */
  private fetcher(set: Settings, extra: Record<string, string> | undefined): string {
    const h = new Headers();
    h.set('Accept', 'application/json');
    for (const k in set.h ?? {}) if (!h.has(k)) h.set(k, set.h![k]!);
    for (const k in extra ?? {}) h.set(k, extra![k]!);
    // (a header of the token's name the request has already is kept, req-token.ts)
    const c = set.c ?? DEFAULT_CREDENTIALS, t = set.t && !h.has(set.t.h) ? set.t : undefined;
    const id = S([[...h], c, t ?? null]);
    let e = this.fetchers.get(id);
    if (!e) {
      const name = this.fetchers.size ? `F${this.fetchers.size}` : 'F';
      // (Headers' order: lowercase names, sorted)
      const pairs = [...h].map(([k, v]) => [k.toLowerCase(), v] as [string, string]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), tv = t && this.token(t), th = t?.h.toLowerCase();
      // (the token's header in its place: an object's entries keep the order written)
      const fields = pairs.map(([k, v]) => [k, `${key(k)}:${S(v)}`]);
      if (t) fields.push([th!, tv == this.held ? `${key(th!)}:${S(t.p)}+${tv}` : `...${tv}&&{${key(th!)}:${S(t.p)}+${tv}}`]);
      const headers = `{${fields.sort((a, b) => (a[0]! < b[0]! ? -1 : 1)).map((f) => f[1]).join(',')}}`;
      // (same-origin: fetch's default; `p.catch(Date)`: a handler that never throws, so a failed or aborted early request
      // does not reject unhandled)
      e = [name, `${name}=u=>{u=new URL(\u0001+u,L).href;let c=new AbortController,h=${headers},p=fetch(u,{headers:h,${c == 'same-origin' ? '' : `credentials:${S(c)},`}signal:c.signal,priority:"high"});M.set(u,{p,c,h${c == DEFAULT_CREDENTIALS ? '' : `,k:${S(c)}`}},p.catch(Date))}`];
      this.fetchers.set(id, e);
    }
    return e[0];
  }

  /**
   * The whole script: its names, the tokens, the `$url` reads, the helpers it uses, then the sign-in guard (`si`,
   * `guard`), the facts (branches.ts
   * `headScript`'s: `data-sn-f<i>` on <html> for each true one, as the page computes it), then the requests.
   */
  script(reqs: Req[], facts: Fact[] = [], si: string | null = null, ss: Array<{ url: string; n: string[] }> = []): string {
    const fs = facts.map((f) => f.k == 'token' ? this.token({ s: f.storage == 'local' ? 'l' : 's', k: f.key }) : f.k == 'eq' ? `${this.url(f.p)}==${S(f.v)}` : this.url(f.p));
    const head: string[] = ['L=location'];
    if (reqs.length) head.push('M=self[Symbol.for("sinter.er")]=new Map');
    // the streams (sync.ts adopts them, `self[Symbol.for("sinter.es")]`: absolute URL -> { s: the EventSource, b: the
    // events so far, [name, data] in order, n: the names listened to, f: set by sync.ts, then each event's, e: it
    // failed }): opened before the requests, so a load the page makes is in flight as the stream connected. Not while
    // prerendered (sync.ts connects once shown). Closed if the page has not taken it at `pagehide` or after a minute.
    if (ss.length) head.push('Z=self[Symbol.for("sinter.es")]=new Map',
      'Y=(u,n)=>{u=new URL(u,L).href;if(Z.has(u))return;let s=new EventSource(u,{withCredentials:!0}),o={s,b:[],n},c=()=>{Z.get(u)==o&&(s.close(),Z.delete(u))};Z.set(u,o);for(let x of n)s.addEventListener(x,e=>o.f?o.f(x,e.data):o.b.push([x,e.data]));s.onerror=()=>o.e=1;addEventListener("pagehide",c);setTimeout(c,6e4)}');
    const urls = this.urlCode();
    if (this.used.has('S')) head.push('S=L.pathname.split("/").filter(Boolean)');
    if (this.used.has('q')) head.push('q=n=>new URLSearchParams(L.search).getAll(n).pop()');
    // src/shared/url.ts `encodeSegment`, `$hv` (no list reaches it: `$url`'s lists are left out), `$hq`
    // (a value as a path segment or in the query: a dot segment refused in the path, written `%2E` in the query)
    if (this.used.has('E')) head.push(`E=v=>v=="."?"%2E":v==".."?"%2E%2E":encodeURIComponent(v${this.used.has('E?') ? '??""' : ''})`);
    if (this.used.has('H')) head.push('H=v=>{if(v==null||v=="."||v=="..")throw 0;return encodeURIComponent(v)}');
    if (this.used.has('J')) head.push('J=p=>{let o=[];for(let x of p)typeof x=="string"?o.push(x):x[1]!=null&&o.push(x[0]+"="+E(x[1]));return o.length?"?"+o.join("&"):""}');
    if (this.used.has('P')) head.push('P=(u,s)=>u+(u.includes("?")?"&":"?")+s');
    // each fetch function takes its requests' common literal start (an API's base): they pass the rest
    const calls = reqs.map((r) => ({ ...r }));
    head.push(...[...this.fetchers.values()].map(([name, code]) => {
      // (also inside `P(…)`, when the start has no `?`: the parameters' separator stays the URL's)
      const lead = /^(P\()?("(?:[^"\\]|\\.)*")/;
      const mine = calls.filter((r) => r.f == name), heads = mine.map((r) => lead.exec(r.url)?.[2] ?? '""');
      let pre = mine.length > 1 ? (JSON.parse(heads[0]!) as string) : '';
      for (const h of heads) { const t = JSON.parse(h) as string; while (!t.startsWith(pre)) pre = pre.slice(0, -1); }
      if (mine.some((r) => r.url.startsWith('P('))) pre = pre.split('?')[0]!;
      for (const r of mine) {
        const m = lead.exec(r.url);
        if (!m || !pre) continue;
        const p = m[1] ?? '', rest = (JSON.parse(m[2]!) as string).slice(pre.length), tail = r.url.slice(m[0].length);
        r.url = p + (rest ? S(rest) + tail : tail.replace(/^\+/, '') || '""');
      }
      // (an absolute start needs no base)
      const out = code.replace('\u0001+', pre ? S(pre) + '+' : '').replace(/new URL\(("https?:\/\/[^"]*"\+u),L\)/, 'new URL($1)');
      // a URL the parser would not change (its key is then the text itself, as `Request.url` writes it): the build
      // leaves out `new URL(…).href`; an absolute start as it is, a path from the page's origin
      const start = JSON.stringify(pre).slice(1, -1) == pre ? pre : null;
      if (start != null && mine.every((r) => stableUrl(r.url, pre))) {
        const abs = /^https?:\/\//i.test(pre) || (!pre && mine.every((r) => /^"https?:\/\//i.test(r.url)));
        if (abs || /^\/(?![/\\])/.test(pre) || (!pre && mine.every((r) => /^"\/(?![/\\])/.test(r.url)))) return out.replace(/u=new URL\(([^;]*?)(?:,L)?\)\.href;/, (_, x: string) => (abs && x == 'u' ? '' : `u=${abs ? '' : 'L.origin+'}${x};`));
      }
      return out;
      // (req-token.ts `read`: none for an empty value too; storage that throws ends the script, below)
    }), ...[...this.tokens].map(([k, v]) => `${v}=${k[0] == 's' ? 'sessionStorage' : 'localStorage'}.getItem(${S(k.slice(1))})`), ...urls);
    // (a path value `$hv` refuses throws: that request is not made, as the page makes none; one before others has its
    // own `try`, so theirs still go)
    // (no `try` where every later request reads the same refused values: it would throw too, so none of them goes)
    const hs = (u: string) => new Set(u.match(/(?<![\w$])H\([\w$]+\)/g) ?? []);
    // (a path value `H` refuses: no early stream, the requests still go)
    const open = ss.length ? ((o) => (o.includes('H(') ? `try{${o}}catch{}` : o))(`document.prerendering||(${ss.map((x) => `Y(${x.url},${S(x.n)})`).join(',')});`) : '';
    let body = (si ?? '') + (fs.length ? `[${fs.join(',')}].map((v,n)=>v&&document.documentElement.setAttribute("data-sn-f"+n,""));` : '') + open + calls.map((r, i) => {
      const c = (r.conds.length ? `${r.conds.join('&&')}&&` : '') + `${r.f}(${r.url});`, mine = hs(r.url);
      // (each `H(…)` of it on a plain name, each in every later request)
      const later = calls.slice(i + 1), same = mine.size > 0 && (r.url.match(/(?<![\w$])H\(/g) ?? []).length == (r.url.match(/(?<![\w$])H\([\w$]+\)/g) ?? []).length && later.every((l) => [...mine].every((h) => l.url.includes(h)));
      return later.length && c.includes('H(') && !same ? `try{${c}}catch{}` : c;
    }).join('');
    this.inlineOnce(head, body);
    body = this.flags(head, body);
    // (`E` used once, on a name: written in its place)
    const e = head.findIndex((h) => h.startsWith('E=v=>')), calls1 = [...(head.join(',') + body).matchAll(/(?<![\w$])E\(/g)];
    const one = /(?<![\w$])E\(([\w$]+)\)/.exec(body);
    if (e >= 0 && calls1.length == 1 && one) {
      const v = one[1]!;
      body = body.replace(one[0], `(${head[e]!.slice(5).replace(/(?<![\w$])v(?![\w$])/g, v)})`);
      head.splice(e, 1);
    }
    // (one `try` around it all: what else throws (a segment that does not decode, which the page reads otherwise,
    // storage that refuses) sends nothing more early; the page sends its own)
    // (`self`: the window, handover.ts's `globalThis`; the last statement's `;` left out)
    return `try{let ${head.join(',')};${body.replace(/;$/, '')}}catch{}`;
  }
}
