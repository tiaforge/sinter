// App modules once per document in a swap build (phase 4, narrow: CONTRACT.md "Swaps"). Each page's first-render file
// bundles the app's modules, so a swap runs them again for the page it swaps in. A module that exports nothing (the
// config module, an island) is imported for what its top level does, never for a value: its body runs once per
// document, the first page's (`once`). That is exact only when what it imports keeps no state each page has a copy of
// (the island would act on the first page's copy, the page shown on its own): the build decides at the chunk
// (`decide`), with the bundle's import graph, and leaves the module per page otherwise. A module with exports stays per
// page; one whose top level does something is reported (SN549). Packages are never touched.
//
// Node only (plugin.ts's nested builds and dev server). The code read is a module's after the app's transforms (plain
// JavaScript: TypeScript is stripped by then).
import { createHash } from 'node:crypto';
import { parse } from 'acorn';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = { type: string; start: number; end: number; [k: string]: any };

/** What a module's top level is, for the once rule and SN549. */
export interface Scan {
  /** the names it exports (`export * from`: `*`) */
  exports: string[];
  /** its top-level statements that do something (a call, a listener, an assignment, a loop), as written */
  effects: string[];
  /** what of it keeps state each copy has its own of (a `let`, a class, an object, a call's result), as written; null: none */
  state: string | null;
}

/** A const's initializer that keeps nothing of its own: a function, a primitive, a template of none, a name. */
const plain = (n: N | null | undefined): boolean => !n || n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'Identifier'
  || (n.type === 'Literal' && !(n.regex && /[gy]/.test(n.regex.flags))) || (n.type === 'TemplateLiteral' && !n.expressions.length)
  || (n.type === 'UnaryExpression' && plain(n.argument)) || (n.type === 'BinaryExpression' && plain(n.left) && plain(n.right))
  // (a name's property: a global's, the document's, or one of a binding read as state where it is declared)
  || (n.type === 'MemberExpression' && (!n.computed || n.property.type === 'Literal') && plain(n.object) && n.object.type !== 'ArrowFunctionExpression' && n.object.type !== 'FunctionExpression');

/** `globalThis.x ??= …` (also `self`, `window`; parenthesized or not): state the document holds, one for every copy. */
const docHeld = (n: N | null | undefined): boolean => !!n && n.type === 'AssignmentExpression' && n.operator === '??=' && n.left.type === 'MemberExpression'
  && n.left.object.type === 'Identifier' && /^(globalThis|self|window)$/.test(n.left.object.name);

/**
 * What the build adds to an app module, each page's own: `sn$heard([...])` (plugin.ts `writesHook`: the names are the
 * document's) and the messages' registration in the page's language (vite.ts: `{const s=globalThis[Symbol.for("sinter.i18n")]…}`).
 */
const heard = (s: N, code: string): boolean => (s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression' && s.expression.callee.type === 'Identifier' && s.expression.callee.name === 'sn$heard')
  || (s.type === 'BlockStatement' && /^\{\s*const s\s*=\s*globalThis\[Symbol\.for\((["'`])sinter\.i18n\1\)\]/.test(code.slice(s.start, s.end)));

/** The local names `configure` is imported as from sinter. */
function configureNames(body: N[]): Set<string> {
  const out = new Set<string>();
  for (const s of body) if (s.type === 'ImportDeclaration' && /^@tiaforge-ui\/sinter$/.test(String(s.source.value))) {
    for (const x of s.specifiers) if (x.type === 'ImportSpecifier' && (x.imported.name ?? x.imported.value) === 'configure') out.add(x.local.name);
  }
  return out;
}

/** Whether statement `s` is a call of `configure()` (one of `names`), as a statement. */
const configures = (s: N, names: Set<string>): boolean => s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression'
  && s.expression.callee.type === 'Identifier' && names.has(s.expression.callee.name);

const parsed = (code: string): N | null => { try { return parse(code, { ecmaVersion: 'latest', sourceType: 'module' }) as unknown as N; } catch { return null; } };

const short = (code: string, s: N): string => { const t = code.slice(s.start, s.end).replace(/\s+/g, ' '); return t.length > 60 ? t.slice(0, 57) + '…' : t; };

/** The top level of module `code` (null: not one acorn reads). A call of sinter's `configure()` is no effect: it is the page's own setup. */
export function scan(code: string): Scan | null {
  const ast = parsed(code);
  if (!ast) return null;
  const body = ast.body as N[], conf = configureNames(body);
  const exports: string[] = [], effects: string[] = [];
  let state: string | null = null;
  const keep = (s: N) => { state ??= short(code, s); };
  for (const s of body) {
    if (s.type === 'ImportDeclaration' || s.type === 'EmptyStatement' || heard(s, code)) continue;
    if (s.type === 'ExportAllDeclaration') { exports.push(s.exported ? (s.exported.name ?? s.exported.value) : '*'); continue; }
    const d: N = (s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') && s.declaration ? s.declaration : s;
    if (s.type === 'ExportNamedDeclaration') {
      for (const x of s.specifiers ?? []) exports.push(x.exported.name ?? x.exported.value);
      if (!s.declaration) continue;
    }
    if (s.type === 'ExportDefaultDeclaration') {
      exports.push('default');
      if (d.type !== 'FunctionDeclaration' && d.type !== 'ClassDeclaration' && !plain(d)) keep(s);
    }
    if (d.type === 'FunctionDeclaration') { if (d.id && s.type === 'ExportNamedDeclaration') exports.push(d.id.name); continue; }
    // (a class: its identity is each copy's own, `instanceof` and its statics)
    if (d.type === 'ClassDeclaration') { if (d.id && s.type === 'ExportNamedDeclaration') exports.push(d.id.name); keep(s); continue; }
    if (d.type === 'VariableDeclaration') {
      if (s !== d) for (const x of d.declarations) exports.push(...bound(x.id));
      if (d.kind !== 'const' || d.declarations.some((x: N) => x.id.type !== 'Identifier' || !(plain(x.init) || docHeld(x.init) || (x.init?.type === 'ParenthesizedExpression' && docHeld(x.init.expression))))) keep(s);
      continue;
    }
    if (s.type === 'ExportDefaultDeclaration') continue;
    if (s.type === 'ExpressionStatement' && s.directive) continue;
    if (configures(s, conf)) { keep(s); continue; }
    effects.push(short(code, s));
    keep(s);
  }
  return { exports, effects, state };
}

/** The names a binding pattern declares. */
function bound(p: N | null, out: string[] = []): string[] {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p.name);
  else if (p.type === 'ObjectPattern') for (const x of p.properties) bound(x.type === 'RestElement' ? x.argument : x.value, out);
  else if (p.type === 'ArrayPattern') for (const x of p.elements) bound(x, out);
  else if (p.type === 'RestElement') bound(p.argument, out);
  else if (p.type === 'AssignmentPattern') bound(p.left, out);
  return out;
}

/** A module's key in the document (`self.sn$o<key>`): from its path in the app, the same in every page and build. */
export const onceKey = (rel: string): string => createHash('sha256').update(rel).digest('hex').slice(0, 6);

/** What runs the body once: false the first time (and marks it run), true after (parenthesized: the chunk may have made the guard any expression around it). */
const test = (k: string) => `(self.sn$o${k}||!(self.sn$o${k}=1))`;
/** The guard's placeholder in the module, as long as `test(k)`: the chunk puts `test(k)`, or `0` (per page), in its place. */
export const placeholder = (k: string): string => `__SN_ONCE_${k}_`.padEnd(test(k).length, '_');
/** The placeholders of a chunk's code, by key. */
export const PLACEHOLDER = /__SN_ONCE_([0-9a-f]{6})_+/g;

/**
 * The placeholder of key `k` in a chunk: `once`, the module's body runs once per document; else per page (`0`, the same
 * length: the chunk's source map stays right).
 */
export const decided = (k: string, once: boolean): string => (once ? test(k) : '0'.padEnd(test(k).length, ' '));

/**
 * Module `code`, which exports nothing and does something (`scan`), with its body behind its guard of key `k` (decided
 * at the chunk: `decided`); its imports stay at the top level. A `configure()` call in it, run once, would configure
 * the first page's runtime only: its options are kept on the document (`self.sn$c<k>`), and every later copy configures
 * its own page with them. Null: not such a module.
 */
export function once(code: string, k: string): string | null {
  const ast = parsed(code);
  if (!ast) return null;
  const body = ast.body as N[], conf = configureNames(body);
  // edits in place, so the module's lines stay where they were (its transform's map is the one before)
  const edits: Array<[number, number, string]> = [], moved: string[] = [];
  let first: N | null = null, calls = 0;
  for (const s of body) {
    const top = s.type === 'ImportDeclaration' || heard(s, code);
    if (s.type.startsWith('Export')) {
      if (s.type === 'ExportNamedDeclaration' && !s.declaration && !s.specifiers.length && !s.source) { edits.push([s.start, s.end, '']); continue; }
      return null;
    }
    if (!top) { first ??= s; }
    else if (first) { moved.push(code.slice(s.start, s.end)); edits.push([s.start, s.end, code.slice(s.start, s.end).replace(/[^\n]/g, ' ')]); }
    if (configures(s, conf)) {
      const c = s.expression;
      calls++;
      edits.push([c.start, c.end, `${c.callee.name}(self.sn$c${k}[self.sn$c${k}.push(${c.arguments.map((a: N) => code.slice(a.start, a.end)).join(', ')}) - 1])`]);
    }
  }
  if (!first) return null;
  edits.push([first.start, first.start, `if (!${placeholder(k)}) { ${calls ? `self.sn$c${k} = []; ` : ''}`]);
  const f = [...conf][0];
  let out = code;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return (moved.length ? moved.join(' ') + ' ' : '') + out.replace(/\s*$/, '') + `\n}${calls ? ` else for (const o of self.sn$c${k}) ${f}(o);` : ''}\n`;
}
