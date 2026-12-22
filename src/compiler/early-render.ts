// The early file's renderer, compiled per page: what `@tiaforge-ui/sinter/runtime/early` used to interpret
// from the early IR (the state scopes with persisted values, then each binding's first write, and
// each early `data-sn-if` branch with its bindings) as straight-line code over the early table `f`.
// It calls only the writers the page's bindings use, so the early file bundles only those (a page
// with no attribute binding carries no URL check). Same order and same failures as the interpreter
// had: every scope (persisted values applied) before any write; a binding that throws is left to the
// page module; an element that is missing is skipped.
import { parseExpression } from './parse.js';
import type { EarlyIR, NodeDef } from '../ir.js';
import { URL_ATTR } from '../runtime/security.js';

/**
 * A literal start that fixes the URL's scheme, which is what the browser's check (`urlAllowed`)
 * enforces: a relative path, query or fragment on the page's own origin (`/a`, `./`, `../`, `?`,
 * `#`; the parser reads `\` as `/`), or an allowed scheme (`http(s)://`, `mailto:`, `tel:`, whose
 * origin is the literal's). A `/` counts only with a next character that is no `/` or `\`: `'/' + v`
 * is `//host` (protocol-relative, another origin) when `v` starts with either.
 */
const SAFE_START = /^(\/[^/\\]|\.\.?[/\\]|\?|#|https?:\/\/|mailto:|tel:)/i;

/**
 * Whether the value of `code` (a value function `($) => (…)`) can only be a URL whose scheme is
 * fixed by its own literal start, or no value: then its attribute needs no check in the browser.
 */
export function fixedScheme(code: string): boolean {
  // (a value whose scheme the literal fixes; the origin is the page's, or the literal's own absolute URL)
  let e: any;
  try { e = (parseExpression(code) as any).body; } catch { return false; }
  const str = (x: any): string | null => x.type == 'Literal' && typeof x.value == 'string' ? x.value
    : x.type == 'TemplateLiteral' ? x.quasis[0].value.cooked ?? null
    // a link's URL template's value after its `/` (`"/" + $hv(v)`): encoded, so it never starts another `/` or `\`
    : x.type == 'BinaryExpression' && x.operator == '+' ? (str(x.left) == '/' && x.right.type == 'CallExpression' && x.right.callee.name == '$hv' ? '/%' : str(x.left))
    : null;
  const safe = (x: any): boolean => {
    if (x.type == 'Literal' && (x.value === null || x.value === false)) return true;
    if (x.type == 'Identifier' && x.name == 'undefined') return false;
    // a link's URL template (`data-sn-href`): the compiler checked its literal start (SN207), and its values are encoded
    // and a query of the page's own path (`$hq`): empty, or a `?` and encoded values
    if (x.type == 'CallExpression' && x.callee.type == 'Identifier' && (x.callee.name == '$href' || x.callee.name == '$hq')) return true;
    if (x.type == 'ConditionalExpression') return safe(x.consequent) && safe(x.alternate);
    if (x.type == 'LogicalExpression') return x.operator == '&&' ? safe(x.right) : safe(x.left) && safe(x.right);
    // tabs and line breaks are removed by the URL parser before anything else: `'/\t' + v` is `'/' + v`
    const s = str(x);
    return s != null && SAFE_START.test(s.replace(/[\t\n\r]/g, ''));
  };
  return safe(e);
}

/** The early module's exports the renderer calls, by binding kind (`class` without a name: a `[name, on]` pair). */
const WRITER: Record<string, string> = { text: 'text', show: 'show', style: 'style', model: 'model' };

interface EarlyRender {
  /** `($) => scopes`: the root nodes' scopes over the base scope `$` (the early requests read them too) */
  scopes: string;
  /** `(d, s, $) => void`: renders over the document `d`, `s` the root scopes, `$` the base scope */
  render: string;
  /** the early module's exports both call */
  uses: string[];
  /** by root node: the index of the node whose scope it has in `scopes` (-1: the base scope) */
  owner: number[];
}

export function earlyRender(ir: EarlyIR, fns: string[] = []): EarlyRender {
  const uses = new Set<string>();
  const use = (n: string) => (uses.add(n), n);
  const str = JSON.stringify;

  /**
   * each node's scope over `base`: a node that opens a state gets `s[i]` (persisted values applied),
   * any other node is its nearest such ancestor's (or `base`); `owner`: that node's index, -1 for `base`
   */
  const scopeOf = (defs: NodeDef[], base: string) => {
    const lines: string[] = [], expr: string[] = [], owner: number[] = [];
    defs.forEach((nd, i) => {
      const p = nd.p ?? -1, up = p >= 0 ? expr[p]! : base;
      owner[i] = nd.state != null ? i : p >= 0 ? owner[p]! : -1;
      expr[i] = nd.state != null ? `s[${i}]` : up;
      if (nd.state != null) lines.push(`s[${i}] = ${nd.persist ? `${use('sp')}(${up}, f[${nd.state}], ${nd.sid}, ${str(nd.persist)})` : `${use('st')}(${up}, f[${nd.state}], ${nd.sid})`};`);
      for (const b of nd.b) if (b.k == 'model' && b.p != null) lines.push(`${use('pm')}(${expr[i]}, ${str(b.p)}, f[${b.a}]);`);
    });
    if (lines.length) lines.unshift('const s = [];');
    return { lines, expr, owner };
  };

  /** the writes of one node list; `n`: its elements (an array expression), in `defs` order */
  const writeLines = (defs: NodeDef[], sc: string[]): string[] => {
    const out: string[] = [];
    defs.forEach((nd, i) => {
      for (const b of nd.b) {
        // (a stored model whose control is not written, `scopeOf` reads its value)
        if (b.f == null) continue;
        const call = (wr: string, name?: string) => `${use('w')}(n[${i}], f[${b.f}], ${sc[i]}, ${wr}${name !== undefined ? `, ${str(name)}` : ''});`;
        if (b.k == 'if') out.push(call(`(t, v) => ${use('iff')}(t, v, ${tid(b.x!)}, ${b.z != null ? tid(b.z) : 'null'}, ${branch(b.x!)}, ${b.z != null ? branch(b.z) : '0'}, ${sc[i]})`));
        // a `data-sn-for` over embedded data: a row per item, its bindings over the row's scope
        else if (b.k == 'for') { const t = ir.templates[b.x!]; out.push(call(`(t, v) => ${use('each')}(t, v, ${tid(b.x!)}, ${branch(b.x!)}, ${str(t?.item ?? 'item')}, ${str(t?.index ?? null)}, ${sc[i]})`)); }
        // a choice over embedded data: the case's definition, its props as the definition's item
        else if (b.k == 'ch') out.push(call(`(t, v) => ${use('ch')}(t, v, [${b.c!.map(tid).join(', ')}], ${str(b.c!.map((x) => ir.templates[x]?.item ?? 'item'))}, [${b.c!.map(branch).join(', ')}], ${sc[i]})`));
        // a component's early renderer (`n`: its local name in the early file), over the use's props
        else if (b.k == 'cmp') out.push(call(`${use('cr')}(${b.n})`));
        else if (b.k == 'class') out.push(b.n ? call(use('cls'), b.n) : call(use('pair')));
        // an attribute needs the browser's URL check only if it is a URL attribute and its scheme is not fixed by the expression
        else if (b.k == 'attr') out.push(call(use(URL_ATTR.test(b.n!.toLowerCase()) || b.n!.toLowerCase().endsWith('srcset') ? (fns[b.f!] != null && fixedScheme(fns[b.f!]!) ? 'set' : 'attr') : 'set'), b.n));
        // a text without an element: the text node after its marker
        else if (b.k == 'text' && b.n == '+') out.push(call(use('slot')));
        else if (WRITER[b.k]) out.push(call(use(WRITER[b.k]!), b.n));
      }
    });
    return out;
  };

  /** a template's id as the writers take it: `-1 - id` for one inside `<svg>` or `<math>` (its head template holds that element) */
  const tid = (x: number) => (ir.templates[x]?.w ? -1 - x : x);
  /**
   * the renderer of a template's branch: `(ns, b) => …` over its cloned nodes and the branch's base
   * scope, written once into the table `B` and referenced from there wherever the template is used
   * (shared definitions used inside one another, as `<sn-component use>` candidates are, included)
   */
  const table = new Map<number, string>();
  const branch = (x: number): string => {
    const def = ir.templates[x];
    if (!def || !def.nodes.length) return '0';
    if (table.has(x)) return `B[${x}]`;
    table.set(x, '');
    const els = def.nodes.map((nd) => `${use('at')}(ns, ${str(nd.path)}, ${str(nd.tag)})`);
    const sc = scopeOf(def.nodes, 'b');
    table.set(x, `(ns, b) => { const n = [${els.join(', ')}]; ${[...sc.lines, ...writeLines(def.nodes, sc.expr)].join(' ')} }`);
    return `B[${x}]`;
  };

  // the roots' state scopes, made before the early requests (which read them, by `owner`) and the render
  const root = scopeOf(ir.roots, '$');
  const scopes = root.lines.length ? `($) => { ${root.lines.join(' ')} return s; }` : '() => []';
  const ids = ir.roots.map((nd) => nd.id);
  const writes = writeLines(ir.roots, root.expr);
  const B = table.size ? `const B = []; ${[...table].map(([x, f]) => `B[${x}] = ${f};`).join(' ')} ` : '';
  const render = writes.length ? `(d, s, $) => { ${B}const n = ${use('byId')}(d, ${str(ids)}); ${writes.join(' ')} }` : '() => {}';
  return { scopes, render, uses: [...uses].sort(), owner: root.owner };
}
