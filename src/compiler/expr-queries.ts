// What the compiler reads off an expression or its AST without evaluating it: literal starts, local images, names read.
import type * as acorn from 'acorn';
import type { Node } from 'acorn';
import type { ExprResult } from './expr.js';
import { parseExpression, freeRefs, parseProgram } from './parse.js';
import { isElement, attr, type P5Template, type P5Node, type P5Element } from './dom.js';
import type { EmbedCond } from './types.js';
import { NAME_START } from './code-text.js';

/** What the build can see of where a link goes: a literal start, and whether it is the whole `href`. */
export interface HrefPrefix { s: string; whole: boolean }
/**
 * The literal starts an `href` expression can have, followed through `+`, template literals, both
 * branches of `?:` and both sides of `||`/`??`; a branch the build cannot see adds nothing.
 */
export function hrefPrefixes(n: Node | undefined): HrefPrefix[] {
  if (!n) return [];
  const v = n as any;
  if (v.type === 'Literal') return typeof v.value === 'string' ? [{ s: v.value, whole: true }] : [];
  if (v.type === 'TemplateLiteral') return [{ s: v.quasis[0].value.cooked ?? '', whole: v.quasis.length === 1 }];
  if (v.type === 'ConditionalExpression') return [...hrefPrefixes(v.consequent), ...hrefPrefixes(v.alternate)];
  if (v.type === 'LogicalExpression') return [...hrefPrefixes(v.left), ...hrefPrefixes(v.right)];
  if (v.type === 'BinaryExpression' && v.operator === '+') {
    const right = hrefPrefixes(v.right);
    return hrefPrefixes(v.left).flatMap((l) => (!l.whole ? [l] : right.length ? right.map((r) => ({ s: l.s + r.s, whole: r.whole })) : [{ s: l.s, whole: false }]));
  }
  return [];
}
/** Whether a link starting with `p` can go to a page served at one of `patterns` (`/tag/:tag`). */
export function samePage(p: HrefPrefix, patterns: string[]): boolean {
  if (p.s[0] === '?') return true;
  if (p.s[0] !== '/' || p.s[1] === '/') return false;
  const cut = p.s.search(/[?#]/), path = cut < 0 ? p.s : p.s.slice(0, cut), known = cut >= 0 || p.whole;
  const parts = path.split('/').slice(1);
  return patterns.some((pattern) => {
    const want = pattern.split('/').filter(Boolean), fits = (w: string | undefined, x: string) => w !== undefined && (w[0] === ':' || w === x);
    if (known) { const segs = parts.filter(Boolean); return segs.length === want.length && segs.every((x, i) => fits(want[i], x)); }
    // a path the build sees only the start of: its whole segments fit, and the last one starts one
    const whole = parts.slice(0, -1), last = parts[parts.length - 1] ?? '';
    if (!whole.every((x, i) => fits(want[i], x))) return false;
    return last === '' || (want[whole.length] !== undefined && (want[whole.length]![0] === ':' || want[whole.length]!.startsWith(last)));
  });
}

/** The AST of an object-literal entry's value (by its offset), for the selection pattern. */
export const entryValue = (r: ExprResult, e: { offset: number }): Node | undefined => {
  const props = (r.ast as import('acorn').ObjectExpression | null)?.properties;
  const p = props?.find((x) => x.start === e.offset);
  return p && p.type === 'Property' ? (p.value as Node) : undefined;
};
/**
 * Whether a value starts with a literal, non-empty string (`'contact-' + c.id`, `` `contact-${c.id}` ``):
 * data then cannot name a global another script reads, so `id`/`name` from it is not reported. A choice
 * (`c.id ? 'contact-' + c.id : null`) is when each of its branches is, or sets no attribute (`null`,
 * `false`, `undefined`): every value it can give still starts with the literal.
 */
export const literalPrefix = (n: Node | undefined): boolean => {
  if (n?.type === 'ConditionalExpression') {
    const c = n as import('acorn').ConditionalExpression;
    return [c.consequent, c.alternate].every((b) => noAttribute(b as Node) || literalPrefix(b as Node));
  }
  while (n?.type === 'BinaryExpression' && (n as import('acorn').BinaryExpression).operator === '+') n = (n as import('acorn').BinaryExpression).left as Node;
  if (n?.type === 'Literal') { const v = (n as import('acorn').Literal).value; return typeof v === 'string' && v !== ''; }
  if (n?.type === 'TemplateLiteral') return ((n as import('acorn').TemplateLiteral).quasis[0].value.cooked ?? '') !== '';
  return false;
};
/** `null`, `false` or `undefined`: a value that removes the attribute */
const noAttribute = (n: Node): boolean =>
  (n.type === 'Literal' && ((n as import('acorn').Literal).value === null || (n as import('acorn').Literal).value === false))
  || (n.type === 'Identifier' && (n as import('acorn').Identifier).name === 'undefined');
/**
 * The local image files an expression can only evaluate to (a literal path, or a choice between
 * literals: `dark ? './logo-dark.png' : './logo.png'`), or null when it can be anything else.
 */
export function localImages(n: Node | undefined): string[] | null {
  const out: string[] = [];
  const visit = (x: unknown): boolean => {
    const v = x as { type: string; value?: unknown; consequent?: unknown; alternate?: unknown; quasis?: Array<{ value: { cooked: string } }>; expressions?: unknown[] };
    if (v.type === 'Literal') {
      if (v.value === null || v.value === false) return true;
      if (typeof v.value !== 'string' || /^[a-z][a-z\d+.-]*:|^\/\/|[?#]/i.test(v.value) || !/\.(jpe?g|png|webp|avif)$/i.test(v.value)) return false;
      out.push(v.value);
      return true;
    }
    if (v.type === 'TemplateLiteral' && !v.expressions?.length) return visit({ type: 'Literal', value: v.quasis![0]!.value.cooked });
    if (v.type === 'ConditionalExpression') return visit(v.consequent) && visit(v.alternate);
    return false;
  };
  return n && visit(n) && out.length ? [...new Set(out)] : null;
}

/** Whether an expression names one of `names` (object keys of literals count, conservatively). */
export function mentions(n: unknown, names: Set<string>): boolean {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some((x) => mentions(x, names));
  const node = n as Node & Record<string, unknown>;
  if (node.type === 'Identifier') return names.has((node as unknown as import('acorn').Identifier).name);
  if (node.type === 'MemberExpression' && !(node as unknown as import('acorn').MemberExpression).computed) return mentions(node.object, names);
  for (const key in node) if (key !== 'type' && key !== 'start' && key !== 'end' && key !== 'loc' && typeof node[key] === 'object' && mentions(node[key], names)) return true;
  return false;
}

/** The literal keys of a `data-sn-state` object (none when it does not parse). */
export function stateKeys(src: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!src) return out;
  try {
    const o = parseExpression(src);
    if (o.type === 'ObjectExpression') for (const p of o.properties) if (p.type === 'Property' && !p.computed && p.key.type === 'Identifier') out.add(p.key.name);
  } catch { /* reported where the state is compiled */ }
  return out;
}

/**
 * Whether markup's expressions read `name` (in any `data-sn-*` value): a free reference, not an object
 * literal's key, a member's property name or a function's own parameter (`{ node: … }`, `x.node`,
 * `(node) => …`). A value that does not parse
 * counts when the name appears in it.
 */
export function reads(nodes: P5Node[], name: string): boolean {
  const re = new RegExp(`${NAME_START}${name.replace(/\$/g, '\\$')}(?![\\w$])`);
  const inValue = (v: string): boolean => {
    if (!re.test(v)) return false;
    let ast: acorn.Node;
    try { ast = parseExpression(v); } catch {
      try { ast = parseProgram(v); } catch { return true; }
    }
    let found = false;
    freeRefs(ast, (id) => { if (id.name === name) found = true; });
    return found;
  };
  const walk = (ns: P5Node[]): boolean => ns.some((c) => isElement(c) && (c.attrs.some((a) => a.name.startsWith('data-sn-') && inValue(a.value)) || walk(c.childNodes) || (c.tagName === 'template' && walk((c as P5Template).content.childNodes))));
  return walk(nodes);
}

/**
 * `<html lang>` as written, when no binding may set it and `Intl` takes it as a language tag; else undefined. A
 * `data-sn-attr` that is no object literal, or has a `lang` key (`{ lang }`, `'lang': …`, a computed or spread one), may.
 */
export function literalLang(html: P5Element): string | undefined {
  const lang = attr(html, 'lang')?.trim();
  if (!lang || bindsLang(attr(html, 'data-sn-attr'))) return undefined;
  try { Intl.getCanonicalLocales(lang); } catch { return undefined; }
  return lang;
}

/** whether a `data-sn-attr` value may set `lang`: no object literal, or a `lang` key, a computed key or a spread */
export function bindsLang(value: string | undefined): boolean {
  if (!value?.trim()) return false;
  let e: acorn.Expression;
  try { e = parseExpression(value); } catch { return true; }
  return e.type !== 'ObjectExpression' || e.properties.some((p) => p.type !== 'Property' || p.computed
    || (p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : '').toLowerCase() === 'lang');
}

/** a compiled `when` as a condition a server can evaluate (see EmbedCond), or null */
export function condOf(code: string): EmbedCond | null {
  let fn: acorn.Expression;
  try { fn = parseExpression(code) as acorn.Expression; } catch { return null; }
  if (fn.type !== 'ArrowFunctionExpression' || fn.body.type === 'BlockStatement') return null;
  const urlName = (n: acorn.Node): string | null => {
    const m = n as acorn.MemberExpression;
    if (m.type !== 'MemberExpression' || m.computed || m.property.type !== 'Identifier') return null;
    const o = m.object as acorn.MemberExpression;
    return o.type === 'MemberExpression' && !o.computed && o.object.type === 'Identifier' && o.object.name === '$' && o.property.type === 'Identifier' && o.property.name === '$url' ? m.property.name : null;
  };
  const str = (n: acorn.Node) => (n.type === 'Literal' && typeof (n as acorn.Literal).value === 'string' ? (n as acorn.Literal).value as string : null);
  const walk = (n: acorn.Node): EmbedCond | null => {
    const u = urlName(n);
    if (u) return { url: u };
    if (n.type === 'UnaryExpression' && (n as acorn.UnaryExpression).operator === '!') { const c = walk((n as acorn.UnaryExpression).argument); return c && { not: c }; }
    if (n.type === 'LogicalExpression') {
      const l = n as acorn.LogicalExpression;
      if (l.operator === '??') return null;
      const a = walk(l.left), b = walk(l.right);
      return a && b ? (l.operator === '&&' ? { and: [a, b] } : { or: [a, b] }) : null;
    }
    if (n.type === 'BinaryExpression') {
      const b = n as acorn.BinaryExpression;
      if (!['==', '===', '!=', '!=='].includes(b.operator)) return null;
      const [name, value] = urlName(b.left) ? [urlName(b.left), str(b.right)] : [urlName(b.right), str(b.left)];
      if (name == null || value == null) return null;
      return b.operator.startsWith('=') ? { url: name, eq: value } : { url: name, ne: value };
    }
    return null;
  };
  return walk(fn.body);
}
/** the names the build-time evaluator's scope answers (`prerender`'s `scope`), besides a state `$s<n>` */
const SCOPE_NAMES = new Set(['$r', '$meta', '$w', '$build', '$z', '$q']);
/** a compiled expression whose first step is a read of a name off its scope (`($) => ($.name…`) */
const FIRST_READ = /^\(\$\) => \(\$\.([A-Za-z_$][\w$]*)/;
/**
 * Whether evaluating `code` against `prerender`'s own scope throws `NOT` before it does anything else: its first step
 * reads a name the scope never answers (not a state, not one of `SCOPE_NAMES`). The leftmost operand of an expression
 * is evaluated first, whatever the expression: a member chain, a call, an operator, a condition. A state's name is
 * left to the evaluation (whether the scope answers it depends on the page's states).
 */
export function failsFirst(code: string): boolean {
  const m = FIRST_READ.exec(code);
  return !!m && !SCOPE_NAMES.has(m[1]!) && !/^\$s\d+$/.test(m[1]!);
}

/**
 * The state fields (`$s<n>.<field>`) a compiled expression (`($) => (…)`) reads, when it is made of nothing but whole
 * fields of states, literals and operators. Null for anything else: a member of what a field holds, a call, a function,
 * an array or an object, a global, the URL, the clock, a resource, an item, `$el`. An allow-list: over primitive
 * values, what such code evaluates to is the same at build time and in the browser, whatever the machine.
 */
export function fieldsOnly(code: string): string[] | null {
  let ast: any;
  try { ast = parseExpression(code); } catch { return null; }
  if (ast?.type !== 'ArrowFunctionExpression' || ast.params.length !== 1 || ast.params[0].type !== 'Identifier' || ast.params[0].name !== '$' || ast.body.type === 'BlockStatement') return null;
  const fields = new Set<string>();
  const ok = (n: any): boolean => {
    switch (n?.type) {
      case 'Literal': return !n.regex;
      case 'TemplateLiteral': return n.expressions.every(ok);
      case 'Identifier': return n.name === 'undefined' || n.name === 'NaN' || n.name === 'Infinity';
      case 'UnaryExpression': return n.operator !== 'delete' && ok(n.argument);
      case 'BinaryExpression': case 'LogicalExpression': return ok(n.left) && ok(n.right);
      case 'ConditionalExpression': return ok(n.test) && ok(n.consequent) && ok(n.alternate);
      case 'MemberExpression': {
        // `$.$s<n>.<field>`, the field itself: the one read there is (nothing is read off a value)
        const o = n.object;
        if (o.type !== 'MemberExpression' || o.object.type !== 'Identifier' || o.object.name !== '$' || o.computed || n.computed || o.property.type !== 'Identifier' || n.property.type !== 'Identifier' || !/^\$s\d+$/.test(o.property.name)) return false;
        fields.add(`${o.property.name}.${n.property.name}`);
        return true;
      }
    }
    return false;
  };
  return ok(ast.body) ? [...fields] : null;
}
