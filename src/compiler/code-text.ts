// Compiled code as text: the names and state fields it reads, and the row templates' generated lookup and creation code.
import type { NodeDef } from '../ir.js';

// ---- helpers

/**
 * For each state object (`$s3`) and field (`$s3.k`) the functions read, the distinct function sources
 * that read it; the object itself only where it is not followed by `.`, `$` or a word character, a
 * field only where it is not followed by `$` or a word character. Functions that are `'0'` are gone.
 */
export function stateReaders(fns: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (key: string, c: string) => { let r = out.get(key); if (!r) out.set(key, (r = new Set())); r.add(c); };
  const word = /[\w$]/, re = /\$s(\d+)/g, field = /^\.([\w$]+)/;
  for (const c of new Set(fns)) {
    if (c === '0') continue;
    for (const m of c.matchAll(re)) {
      const end = m.index + m[0].length, next = c[end];
      if (next !== undefined && word.test(next)) continue;
      if (next !== '.') { add(`$s${m[1]}`, c); continue; }
      const f = field.exec(c.slice(end, end + 200));
      if (f) add(`$s${m[1]}.${f[1]}`, c);
    }
  }
  return out;
}

/**
 * What comes before a name that the code uses, as a pattern: not more of an identifier, and not a `.` that makes it a
 * member's property (`x.pick`, `x?.pick`). A spread's `...` is not a member access: `[...pick(x)]` calls `pick`.
 */
export const NAME_START = String.raw`(?<![\w$])(?<!(?<!\.)\.)`;

/** a call of a built-in formatter (`date(`, `number(`, …), by `NAME_START`: its name is in group 1 */
export const BUILTIN_CALL = () => new RegExp(String.raw`${NAME_START}(date|relative|number|bytes)\(`, 'g');

/**
 * Whether `code` names an identifier, as `NAME_START` + `name(?![\w$])` finds it: a run of `[\w$]` not after more of
 * one or a member's `.` (a member's property is not the helper). The `names` to be asked are looked for in one pass, one pattern of them all
 * (a match is a whole run, so it is the one name equal to it), where a pattern per name was a pass per name; a name
 * asked that is not among them, or not such a run, is tested as its own pattern.
 */
export function namesIn(code: string, names: Iterable<string>): (name: string) => boolean {
  const pattern = (n: string) => `${NAME_START}${n.replace(/\$/g, '\\$')}(?![\\w$])`;
  const asked = new Set([...names].filter((n) => /^[\w$]+$/.test(n))), found = new Set<string>();
  if (asked.size) for (const m of code.matchAll(new RegExp(pattern(`(?:${[...asked].join('|')})`), 'g'))) found.add(m[0]);
  return (name) => (asked.has(name) ? found.has(name) : new RegExp(pattern(name)).test(code));
}

/** each member of the helper modules' namespaces as the compiled code names it, `ns$member` */
export const memberNames = (namespaces: Record<string, { members: string[] }>) => Object.entries(namespaces).flatMap(([ns, { members }]) => members.map((m) => `${ns}$${m}`));

/**
 * A row template's element lookup as straight-line code: each path prefix is walked once
 * (`firstChild` / `nextSibling`), and an element whose tag does not match comes out null.
 * The argument is the clone's first content node (the row element itself for a one-element row).
 */
export function findCode(nodes: NodeDef[]): string {
  const { decls, els } = lookup(nodes);
  return `(c) => { const ${decls.join(', ')}; return [${els.join(', ')}]; }`;
}

/** Declarations walking from `c` to each bound node, and per node the expression giving its element (null if the tag differs). */
function lookup(nodes: NodeDef[]): { decls: string[]; els: string[] } {
  const names = new Map<string, string>(), decls: string[] = [];
  const node = (p: number[]): string => {
    const key = p.join('.');
    let name = names.get(key);
    if (name) return name;
    const last = p[p.length - 1]!;
    const expr = last > 0 ? `${node([...p.slice(0, -1), last - 1])}?.nextSibling`
      : p.length > 1 ? `${node(p.slice(0, -1))}?.firstChild` : 'c';
    name = 'n' + names.size;
    names.set(key, name);
    decls.push(`${name} = ${expr}`);
    return name;
  };
  const els = nodes.map((nd) => {
    const x = node(nd.path!);
    return nd.tag === '#' ? `${x}?.nodeType == 8 ? ${x} : null` : `${x}?.localName == ${JSON.stringify(nd.tag)} ? ${x} : null`;
  });
  return { decls, els };
}

const SIMPLE_KINDS = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'on']);
const WRITER: Record<string, string> = { text: 't', attr: 'a', class: 'c', style: 's', show: 'h', prop: 'p' };

/** A value function's expression, as `makeCode` inlines it (`($) => (x)` → `x`). */
export function bodyOf(code: string): string {
  return code.startsWith('($) => (') && code.endsWith(')') ? code.slice('($) => ('.length, -1) : code;
}

/**
 * The creation function of a simple row template (see `TemplateDef.make`): the lookup of the elements
 * with value bindings (handlers bind on an element's first event), then every
 * value binding evaluated inline (`$` is the row scope) and written with the runtime's writer of its
 * kind (`w.t(el, name, value)`, …; a class binding tells whether the source element has a `class`
 * attribute, so a false first value has nothing to remove otherwise). Null when the template is not
 * simple, a binding reads `$el`, or an expression is not of the value form.
 */
export function makeCode(nodes: NodeDef[], fns: string[]): string | null {
  if (!nodes.every((nd) => !nd.dl && nd.state == null && nd.b.every((b) => SIMPLE_KINDS.has(b.k) && !b.e))) return null;
  // only elements with value bindings: a handler binds on its element's first event
  const valued = nodes.filter((nd) => nd.b.some((b) => b.k !== 'on'));
  const { decls, els } = lookup(valued);
  const vals: string[] = [], writes: string[] = [], names: string[] = [];
  for (let k = 0; k < valued.length; k++) {
    const e = 'e' + k;
    decls.push(`${e} = ${els[k]}`);
    for (const b of valued[k]!.b) {
      if (b.k === 'on') continue;
      const code = fns[b.f!]!;
      if (!code.startsWith('($) => (') || !code.endsWith(')')) return null;
      const v = 'v' + names.length;
      names.push(v);
      vals.push(`${v} = ${e} ? (${code.slice('($) => ('.length, -1)}) : w.U`);
      // a style group: its values in the order of its names (`groupStyles`)
      if (b.g !== undefined) { writes.push(`${e} && w.g(${e}, ${b.g}, ${v})`); continue; }
      writes.push(`${e} && w.${b.k === 'text' && b.n ? 'x' : WRITER[b.k]}(${e}, ${JSON.stringify(b.n ?? '')}, ${v}${b.k === 'class' ? `, ${valued[k]!.cl ? 1 : 0}` : ''})`);
    }
  }
  if (!names.length) return null;
  return `(c, $, w) => { const ${decls.join(', ')}; const ${vals.join(', ')}; ${writes.join('; ')}; return [${names.join(', ')}]; }`;
}

/** whether compiled code reads `$url.<name>` */
export const readsParam = (code: string, name: string) => new RegExp(`\\$\\.\\$url\\.${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(code);

/** a compiled function that is one `$url` read: `($) => ($.$url.page)` */
export const URL_READ = /^\(\$\) => \(\$\.\$url\.([A-Za-z_$][\w$]*)\)$/;
/** a case's props as the code the evaluation's table compiles, one string per case for as long as its props are the same (a unit's cases are every page's) */
const CASE_CODE = new WeakMap<object, { props: string; code: string }>();
export function caseCode(c: { props: string }): string {
  const k = CASE_CODE.get(c);
  if (k && k.props === c.props) return k.code;
  const code = `($) => (${c.props})`;
  CASE_CODE.set(c, { props: c.props, code });
  return code;
}
