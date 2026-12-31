// Shadow files: one checked JavaScript file per page, in which every expression of
// the page appears verbatim, inside nested blocks that declare what it can see.
// TypeScript checks the file (`checkJs`); `mapLine` turns its positions back into
// positions in the HTML.
import { dirname, relative } from 'node:path';
import type { CheckExpr, CheckFrame, CheckLoc, CheckUnit, TypeRef } from '../compiler/check-unit.js';
import type { HelperManifest } from '../compiler/types.js';
import { STORE_FNS, BUILTIN_HELPERS } from '../compiler/expr.js';
import { schemaToTs, typeName } from './openapi-types.js';

export interface ShadowOptions {
  unit: CheckUnit;
  /** absolute path the shadow file is written to */
  file: string;
  /** project root; root-relative module specifiers (`/src/x.js`) resolve against it */
  root: string;
  /** absolute path of the declarations sinter writes next to the shadow files (`sinter.d.ts`) */
  declarations: string;
  /** the types module and the names it exports */
  types: { file: string; names: string[] } | null;
  helpers: HelperManifest;
  /** the actions module, for `data-sn-call` arguments and results */
  actions?: HelperManifest;
  /** absolute paths of the declarations generated per OpenAPI spec, by spec index */
  openapi?: string[];
  /** the type names of each spec's named schemas, by spec index */
  schemas?: string[][];
  /** the component libraries' types modules: a type written in a file of `folder` names theirs */
  libraries?: LibraryTypes[];
  /** the name of expression `i`'s function (default `$e<i>`); a build's shared shadows name them themselves (`checkShared`) */
  name?: (i: number) => string;
  /** the type names declared `any` (an app with neither a types module nor a spec), instead of those the unit's types name */
  unknown?: string[];
  /** what the declarations need of the expressions and frames (`headInfo`), instead of reading the unit's */
  info?: HeadInfo;
  /** frame `i`, instead of the unit's list (a page that holds parts: `checkShared`) */
  frameAt?: (i: number) => CheckFrame;
  /** the expressions to write, in order, instead of every one of the unit's (the broken ones last) */
  only?: Array<readonly [CheckExpr, number]>;
  /**
   * `false`: the broken expressions (the compiler reported them) are left out. An editor keeps them for completion;
   * `tsc` prints no type error at all, in any file, when one file of its program has a syntax error
   */
  broken?: boolean;
}

/**
 * What a shadow's declarations read of its expressions and frames: the OpenAPI specs their types name, whether one
 * names an action (`$A`), and (`names`, for an app without a types module) the capitalised names of the types they
 * write, frames' first, in order.
 */
export interface HeadInfo { specs: number[]; call: boolean; names: string[] | null }

const typeNames = (t: string) => t.replace(/'[^']*'|"[^"]*"/g, '').match(/(?<![\w$.])[A-Z][\w$]*/g) ?? [];
/** the type names a frame writes (a component's props) */
export const frameTypeNames = (f: CheckFrame) => (f.kind === 'props' && f.type.kind === 'ts' ? typeNames(f.type.text) : []);
/** the type names an expression writes (what it returns, an event's detail) */
export const exprTypeNames = (e: CheckExpr) => [e.returns, e.detail].flatMap((t) => (t?.kind === 'ts' ? typeNames(t.text) : []));
/** the specs an expression's types name, and whether one names an action */
export const exprSpecs = (e: CheckExpr) => [e.resultType, e.returns, e.payload?.type].flatMap((t) => (t?.kind === 'openapi' ? [t.spec] : []));
export const exprCalls = (e: CheckExpr) => e.returns?.kind === 'call' || e.resultType?.kind === 'call';

/** `HeadInfo` of a unit's lists (`names` only when asked) */
export function headInfo(frames: readonly CheckFrame[], exprs: readonly CheckExpr[], names: boolean): HeadInfo {
  return { specs: exprs.flatMap(exprSpecs), call: exprs.some(exprCalls), names: names ? [...frames.flatMap(frameTypeNames), ...exprs.flatMap(exprTypeNames)] : null };
}

/** A component library's types module, the names it exports, and the folder of the files it types. */
export interface LibraryTypes { folder: string; file: string; names: string[] }

/** A run of shadow lines that came from the HTML. */
export interface Region {
  /** first shadow line, 1-based */
  start: number;
  lines: number;
  loc: CheckLoc;
  /** every line maps to `loc` itself (a `type` attribute in a JSDoc comment) */
  fixed?: boolean;
  /** generated from markup checked elsewhere (a branch's condition): its errors are not reported again */
  quiet?: boolean;
  /** a `<sn-component>` candidate's guard: TypeScript finding it can never hold is SN538 (`key` the value it compares) */
  candidate?: { name: string; key: string; keySrc: string };
}

export interface Shadow {
  text: string;
  regions: Region[];
  /** first line of the broken expressions (written last); nothing from there on is reported */
  brokenFrom: number | null;
  /** the text's lines */
  lines: string[];
  /**
   * After the declarations (`lines[0 .. prelude)`), one block per expression in the order written: the expression
   * (`i`), its first line (1-based) and its number of lines. A block is its function, and refers to nothing of the
   * file's but the declarations and the functions of the frames it opens.
   */
  blocks: Array<{ i: number; start: number; lines: number }>;
  prelude: number;
  /** the type names the declarations make `any` */
  unknown: string[];
}

/** TypeScript's own types a type the app writes may name (not taken as the app's, unknown without a types module) */
const LIB_TYPES = new Set(['Partial', 'Required', 'Readonly', 'Record', 'Pick', 'Omit', 'Exclude', 'Extract', 'NonNullable', 'ReturnType', 'Parameters',
  'Awaited', 'InstanceType', 'Array', 'ReadonlyArray', 'Promise', 'Map', 'Set', 'ReadonlyMap', 'ReadonlySet', 'Date', 'String', 'Number', 'Boolean',
  'Object', 'Function', 'RegExp', 'Error', 'Element', 'HTMLElement', 'Event', 'CustomEvent', 'Uppercase', 'Lowercase', 'Capitalize', 'Uncapitalize', 'CustomEvent', 'File', 'Blob', 'URL']);

/** A value as a JavaScript literal, keys bare where they can be, so TypeScript names a field as `titel`, not `"titel"`. */
function jsLiteral(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsLiteral).join(', ')}]`;
  if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${jsLiteral(x)}`).join(', ')} }`;
  return JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** `libTyped`'s work, by library (the objects of one check's `Support`): its names, and each text it typed */
const LIB_TYPED = new WeakMap<LibraryTypes, { of: string[]; names: Set<string>; texts: Map<string, string> }>();

export function shadow(o: ShadowOptions): Shadow {
  const { unit } = o;
  const out: string[] = [];
  const regions: Region[] = [];
  const line = (s: string) => out.push(s);
  /** writes `src` from column 1 of the next line, so columns after its first line are the HTML's own */
  const verbatim = (src: string, loc: CheckLoc) => {
    const lines = src.split('\n');
    regions.push({ start: out.length + 1, lines: lines.length, loc });
    out.push(...lines);
  };
  const relSpecs = new Map<string, string>();
  const spec = (target: string) => {
    let s = relSpecs.get(target);
    if (s !== undefined) return s;
    s = relative(dirname(o.file), target).split('\\').join('/');
    if (!s.startsWith('.')) s = './' + s;
    relSpecs.set(target, s);
    return s;
  };
  const moduleSpec = (m: string) => (m.startsWith('/') ? spec(o.root + m) : m);
  const sinter = spec(o.declarations).replace(/\.d\.ts$/, '');
  const decl = (name: string) => `import('${sinter}').${name}`;

  line('// @ts-check');
  line(`// Generated by \`sinter check\` from ${relative(o.root, unit.file).split('\\').join('/')}. Do not edit.`);
  if (o.types?.names.length) line(`/** @import { ${o.types.names.join(', ')} } from '${spec(o.types.file).replace(/\.(d\.)?ts$/, '')}' */`);
  const anyTypes = !o.types && !o.schemas?.some((x) => x.length);
  const info = o.info ?? headInfo(unit.frames, unit.exprs, anyTypes && !o.unknown);
  const specs = new Set([
    ...unit.resources.flatMap((r) => (r.openapi && !r.type ? [r.openapi.spec] : [])),
    ...info.specs,
  ]);
  for (const i of [...specs].sort()) line(`/** @import * as $O${i} from '${spec(o.openapi![i]!).replace(/\.d\.ts$/, '')}' */`);
  // a type the app writes (props, \`type\`) may name sinter's own types and a spec's schemas, unless the types module has the name
  const named = new Set(o.types?.names ?? []);
  const own = ['Err', 'Meta'].filter((n) => !named.has(n));
  for (const n of own) named.add(n);
  line(`/** @import { ${own.join(', ')} } from '${sinter}' */`);
  (o.schemas ?? []).forEach((names, i) => {
    const own = names.filter((n) => !named.has(n));
    for (const n of own) named.add(n);
    if (own.length) line(`/** @import { ${own.join(', ')} } from '${spec(o.openapi![i]!).replace(/\.d\.ts$/, '')}' */`);
  });
  // an app with neither a types module nor a spec: the types its components name are unknown, as its resources are
  let unknownTypes: string[] = [];
  if (anyTypes) {
    unknownTypes = o.unknown ?? [...new Set(info.names!.filter((n) => !named.has(n) && !LIB_TYPES.has(n)))];
    for (const n of unknownTypes) line(`/** @typedef {any} ${n} */`);
  }
  const fn = o.name ?? ((i: number) => `$e${i}`);

  // names a page can see besides its own frames; resources first, as sinter resolves them
  const taken = new Set<string>(unit.resources.map((r) => r.name));
  for (const n of ['$any', '$item', '$waits', '$el', '$event', '$slot', '$result', '$error', '$meta', '$url', '$now', '$locale', '$site', '$canonical', '$build', '$slots', ...STORE_FNS]) taken.add(n);
  const builtin = BUILTIN_HELPERS.filter((h) => !taken.has(h));
  for (const h of builtin) taken.add(h);
  line(`import { ${builtin.join(', ')} } from '${sinter}';`);
  const userHelpers = o.helpers.names.filter((h) => !taken.has(h));
  if (o.helpers.module && userHelpers.length) line(`import { ${userHelpers.join(', ')} } from '${moduleSpec(o.helpers.module)}';`);
  for (const [ns, { module }] of Object.entries(o.helpers.namespaces)) {
    if (taken.has(ns)) continue;
    // a content namespace (docs/proposals/messages.md §1): its entries, each called with what its formatter takes
    if (module.startsWith('sinter:content/')) line(`const ${ns} = /** @type {${o.helpers.namespaces[ns]!.type ?? 'any'}} */ (/** @type {any} */ (null));`);
    else line(`import * as ${ns} from '${moduleSpec(module)}';`);
  }
  if (o.actions?.module && (unit.resources.some((r) => r.call) || info.call)) {
    line(`import * as $A from '${moduleSpec(o.actions.module)}';`);
  }
  line('const $any = /** @type {any} */ (null);');
  /** what a resource fed by `call` holds: the awaited result, at its `select` path */
  const callResult = (c: { name: string; select: string | null }) =>
    `Awaited<ReturnType<typeof $A.${c.name}>>${(c.select ? c.select.split('.') : []).map((k) => `[${JSON.stringify(k)}]`).join('')}`;

  const types: string[] = [];
  let fileTypes = 0;
  for (const r of unit.resources) {
    const t = r.type ?? 'any';
    types.push(`${JSON.stringify(r.name)}: ${t}`);
    if (r.content) {
      // a collection without `type`: what its loader returns
      const t = `Awaited<ReturnType<typeof import('${spec(r.content.module).replace(/\.[cm]?[jt]s$/, '')}')[${JSON.stringify(r.content.name)}]['load']>>`;
      types[types.length - 1] = `${JSON.stringify(r.name)}: ${t}`;
      line(`/** @type {${t}} */`);
      regions.push({ start: out.length + 1, lines: 1, loc: r.nameLoc ?? r.loc, fixed: true });
      line(`const ${r.name} = $any;`);
      continue;
    }
    if (r.item) {
      // a `<html data-sn-for>` entry: one item of the list it names
      const it = `${decl('Item')}<typeof ${r.item}>`;
      types[types.length - 1] = `${JSON.stringify(r.name)}: ${it}`;
      line(`/** @type {${it}} */`);
      regions.push({ start: out.length + 1, lines: 1, loc: r.nameLoc ?? r.loc, fixed: true });
      line(`const ${r.name} = $any;`);
      continue;
    }
    if (r.file) {
      // a `file:` resource: `type` as written (one entry's, for a glob), named, and the fields sinter writes beside it
      let own: string | null = null;
      if (r.type) {
        own = `$F${fileTypes++}`;
        line('/**');
        line(' * @typedef {');
        verbatim(r.type, r.loc);
        regions[regions.length - 1]!.fixed = true;
        line(` * } ${own}`);
        line(' */');
      }
      const entry = [own, r.file.adds].filter(Boolean).join(' & ') || 'any';
      const full = r.file.list ? `(${entry})[]` : entry;
      types[types.length - 1] = `${JSON.stringify(r.name)}: ${full}`;
      // each file's value fits the entry's type: an unknown field (a typo) or a missing one is an error at that file
      for (const [i, v] of r.file.values.entries()) {
        regions.push({ start: out.length + 1, lines: 1, loc: { file: v.file, line: 1, col: 1, chain: [] }, fixed: true });
        out.push(`/** @type {${entry}} */ const $fv${fileTypes}_${i} = ${jsLiteral(JSON.parse(v.json))}; void $fv${fileTypes}_${i};`);
      }
      line(`/** @type {${full}} */`);
      regions.push({ start: out.length + 1, lines: 1, loc: r.nameLoc ?? r.loc, fixed: true });
      line(`const ${r.name} = $any;`);
      continue;
    }
    if (r.type) {
      line('/**');
      line(' * @type {');
      verbatim(r.type, r.loc);
      regions[regions.length - 1]!.fixed = true;
      line(' * }');
      line(' */');
    } else if (r.call) {
      const t = callResult(r.call);
      types[types.length - 1] = `${JSON.stringify(r.name)}: ${t}`;
      line(`/** @type {${t}} */`);
    } else if (r.openapi) {
      const t = schemaToTs(r.openapi.schema, (n) => `$O${r.openapi!.spec}.${typeName(n)}`);
      types[types.length - 1] = `${JSON.stringify(r.name)}: ${t}`;
      regions.push({ start: out.length + 1, lines: 1, loc: r.loc, fixed: true });
      line(`/** @type {${t}} ${r.openapi.label.replace(/\*\//g, '')} */`);
    } else line('/** @type {any} */');
    regions.push({ start: out.length + 1, lines: 1, loc: r.nameLoc ?? r.loc, fixed: true });
    line(`const ${r.name} = $any;`);
    // with `type`, what the action returns (at `select`) must fit it; reported on `type`
    if (r.call && r.type) {
      // own line: TypeScript drops a JSDoc tag that follows `{` on the same line
      line('{');
      regions.push({ start: out.length + 1, lines: 1, loc: r.loc, fixed: true });
      line(`/** @type {${r.type.replace(/\s+/g, ' ')}} */ const $fits = /** @type {${callResult(r.call)}} */ ($any); void $fits;`);
      line('}');
    }
  }
  const names = unit.resources.map((r) => JSON.stringify(r.name)).join(' | ') || 'never';
  line(`/** @type {Record<${names}, ${decl('Meta')}>} */`);
  line('const $meta = $any;');
  line('/** @type {Record<string, any>} */');
  line('const $url = $any;');
  line('/** @type {Date} */');
  line('const $now = $any;');
  // `$build` (true where the build evaluates, in `data-sn-if`) and `$slots` (which slots a component's use fills)
  line('/** @type {boolean | undefined} */');
  line('const $build = $any;');
  line('/** @type {Record<string, boolean>} */');
  line('const $slots = $any;');
  line('/** @type {string} */');
  line('let $locale = $any;');
  // with `localePrefix`, this page's URL in another language; the check does not know whether the build has
  // one, so an app helper of that name (what the compiler resolves without it) wins
  if (!userHelpers.includes('localeUrl') && !taken.has('localeUrl') && !('localeUrl' in o.helpers.namespaces)) {
    line('/** @type {(locale: string) => string} */');
    line('const localeUrl = $any;');
  }
  if (!userHelpers.includes('axisUrl') && !taken.has('axisUrl') && !('axisUrl' in o.helpers.namespaces)) {
    line('/** @type {(list: unknown, key: string) => string} */');
    line('const axisUrl = $any;');
  }
  line('/** @type {string} */');
  line('const $site = $any;');
  line('/** @type {string} */');
  line('const $canonical = $any;');
  const directions = unit.resources.filter((r) => r.directions).map((r) => JSON.stringify(r.name)).join(' | ') || 'never';
  line(`/** @type {${decl('Store')}<{ ${types.join('; ')} }, ${directions}>} */`);
  line(`const { ${STORE_FNS.filter((f) => !unit.resources.some((r) => r.name === f)).join(', ')} } = $any;`);
  line(`/** @template T @param {T} list @returns {${decl('Item')}<T>} */`);
  line('function $item(list) { return $any; }');
  // a let that waits for a lazy helper module: undefined until it has arrived
  line('/** @template T @param {T} v @returns {T | undefined} */');
  line('function $waits(v) { return v; }');

  /** a type written in a library's file: its names are the library's types module's (`Item` → `import('…').Item`) */
  const libTyped = (text: string, loc: CheckLoc): string => {
    const lib = o.libraries?.find((l) => loc.file.startsWith(l.folder.replace(/[\\/]$/, '') + '/'));
    if (!lib?.names.length) return text;
    const at = spec(lib.file).replace(/\.(d\.)?ts$/, '');
    // (a component's props type is written in every function that opens its frame, on every page: once per text)
    let done = LIB_TYPED.get(lib);
    if (!done || done.of !== lib.names) LIB_TYPED.set(lib, done = { of: lib.names, names: new Set(lib.names), texts: new Map() });
    const key = `${at}\0${text}`;
    let typed = done.texts.get(key);
    if (typed === undefined) {
      const names = done.names;
      // not inside a string, not a property (`.Item`, `Item:`)
      typed = text.replace(/'[^']*'|"[^"]*"|(?<![\w$.])[A-Za-z_$][\w$]*(?![\w$]|\s*\??:)/g, (m) => (names.has(m) ? `import('${at}').${m}` : m));
      done.texts.set(key, typed);
    }
    return typed;
  };
  /** a JSDoc tag with a type; a type the app wrote maps its errors to where it was written */
  const tagged = (tag: string, t: TypeRef, after = '') => {
    if (t.kind === 'ts') {
      line(`/** @${tag} {`);
      verbatim(libTyped(t.text, t.loc), t.loc);
      regions[regions.length - 1]!.fixed = true;
      line(`} */${after}`);
      return;
    }
    const text = t.kind === 'decl' ? decl(t.name) : t.kind === 'names' ? t.names.map((n) => JSON.stringify(n)).join(' | ') : t.kind === 'openapi'
      ? schemaToTs(t.schema, (n) => `$O${t.spec}.${typeName(n)}`)
      : t.kind === 'call'
        ? (t.args ? `${decl('CallArgs')}<typeof $A.${t.name}>` : `Awaited<ReturnType<typeof $A.${t.name}>>`)
        : t.kind === 'resource' ? `typeof ${t.resource}`
        : `${t.partial ? 'Partial<' : ''}${decl('Item')}<typeof ${t.resource}>${t.partial ? '>' : ''}`;
    line(`/** @${tag} {${text}} */${after}`);
  };

  /** declarations for the frames of an expression; returns the number of blocks opened */
  const frameAt = o.frameAt ?? ((i: number) => unit.frames[i]!);
  const open = (frames: number[]): number => {
    for (const i of frames) {
      const f = frameAt(i);
      line('{');
      // declarations map to where the HTML writes the names, for go to definition
      const at = (loc: CheckLoc | undefined) => { if (loc) regions.push({ start: out.length + 1, lines: 1, loc, fixed: true }); };
      if (f.kind === 'state') {
        line('let {');
        f.names.forEach((n, k) => { at(f.locs?.[k]); line(`${n},`); });
        // a field that starts as \`null\`, \`undefined\` or \`[]\` takes what is assigned later (\`State\`), at any depth of
        // the object literals in the initial value (\`nested\`)
        line(`} = ${f.init === null ? '$any' : `/** @type {${decl('State')}<ReturnType<typeof ${fn(f.init)}>${f.nested ? `, ${f.nested}` : ''}>} */ (${fn(f.init)}())`};`);
      } else if (f.kind === 'props') {
        tagged('type', f.type, ' const $props = $any;');
        line(`const { ${f.names.join(', ')} } = $props;`);
        // a type the compiler cannot list: a `Slot<T>` in it would be a slot the compiler cannot see
        if (f.alias && f.type.kind === 'ts') {
          regions.push({ start: out.length + 1, lines: 1, loc: f.type.loc, fixed: true });
          line(`/** @type {${decl('NoSlots')}<typeof $props>} */ const $noSlots = true; void $noSlots;`);
        }
      } else if (f.kind === 'slot') {
        // what a hover on `$slot` says, with its type
        line(`/** The values the placement of \`${f.name}\` in \`<${f.component}>\` passes to this fill (\`Slot<T>\` in its props).`);
        if (f.type.kind === 'ts') {
          line(' * @type {');
          verbatim(libTyped(f.type.text, f.type.loc), f.type.loc);
          regions[regions.length - 1]!.fixed = true;
          line(' * } */ const $slot = $any;');
        } else line(' * @type {any} */ const $slot = $any;');
      } else if (f.kind === 'guard') {
        const parts = `if (!(${f.cond}\n)) return $any;`.split('\n');
        regions.push({ start: out.length + 1, lines: parts.length, loc: { file: unit.file, line: 1, col: 1, chain: [] }, quiet: true });
        parts.forEach(line);
      } else if (f.kind === 'formError') {
        line(`/** @type {${decl('Err')} | null} */ let $error = $any;`);
      } else if (f.kind === 'let') {
        at(f.loc);
        line(`const ${f.name} = ${f.init === null ? '$any' : f.waits ? `$waits(${fn(f.init)}())` : `${fn(f.init)}()`};`);
      } else {
        at(f.loc);
        line(`const ${f.item} = ${f.init === null ? '$any' : `$item(${fn(f.init)}())`};`);
        if (f.index) { at(f.indexLoc); line(`const ${f.index} = 0;`); }
      }
    }
    return frames.length;
  };

  // broken expressions last, so their syntax errors cannot spill into checked code
  const order = o.only ?? unit.exprs.map((e, i) => [e, i] as const).sort(([a], [b]) => Number(!!a.broken) - Number(!!b.broken));
  let brokenFrom: number | null = null;
  const prelude = out.length;
  const blocks: Shadow['blocks'] = [];
  order.forEach(([e, i]) => {
    if (e.broken && o.broken === false) return;
    if (e.broken && brokenFrom === null) brokenFrom = out.length + 1;
    const start = out.length + 1;
    line('');
    if (e.returns) tagged('returns', e.returns);
    line(`function ${fn(i)}() {`);
    // the payload's block is outside the frames
    if (e.payload) {
      line('{');
      if (e.payload.type) tagged('type', e.payload.type, ' const $p = $any;');
      else line('const $p = $any;');
      // the payload by its name: `$event` in an `<sn-event>`, `$item` in a cursor
      line(`const ${e.payload.as} = $p;`);
    }
    const opened = open(e.frames) + (e.payload ? 1 : 0);
    line(`/** @type {${decl(`El<${JSON.stringify(e.tag)}>`)}} */ const $el = $any;`);
    if (e.mode === 'value') {
      // action arguments and bodies are taken when the trigger fires
      // run('id') starts the action without an event: unguarded reads are reported
      if (e.payload?.as === '$event') { /* the payload, declared above */ }
      else if (e.detail) tagged('type', { ...e.detail, text: `CustomEvent<${e.detail.kind === 'ts' ? e.detail.text : 'any'}>` } as TypeRef, ' const $event = $any;');
      else if (e.event !== null) line(`/** @type {${decl(e.run ? `RunEvent<${decl(`Ev<${JSON.stringify(e.event)}, ${JSON.stringify(e.tag)}>`)}>` : `Ev<${JSON.stringify(e.event)}, ${JSON.stringify(e.tag)}>`)}} */ const $event = $any;`);
      if (e.guard) {
        if (e.guardAt) regions.push({ start: out.length + 1, lines: 1, loc: e.guardAt.loc, fixed: true, candidate: { name: e.guardAt.name, key: e.guardAt.key, keySrc: e.guard.replace(/^\((.*)\) === .*$/s, '$1') } });
        line(`if (!(${e.guard})) return $any;`);
      }
      // a value of the wrong type as a whole is reported on `return`
      regions.push({ start: out.length + 1, lines: 1, loc: e.loc, fixed: true });
      line('return (');
      verbatim(e.src, e.loc);
      line(');');
    } else {
      // an `<sn-event>` handler's `$event` is its payload, declared above
      if (e.payload?.as === '$event') { /* the payload */ }
      else if (e.detail) tagged('type', { ...e.detail, text: `CustomEvent<${e.detail.kind === 'ts' ? e.detail.text : 'any'}>` } as TypeRef, ' const $event = $any;');
      // an optimistic change is a handler taken when the trigger fires: run('id') gives it no event either
      else line(`/** @type {${decl(e.run ? `RunEvent<${decl(`Ev<${JSON.stringify(e.event ?? '')}, ${JSON.stringify(e.tag)}>`)}>` : `Ev<${JSON.stringify(e.event ?? '')}, ${JSON.stringify(e.tag)}>`)}} */ const $event = $any;`);
      if (e.result) {
        if (e.resultType) tagged('type', e.resultType, ' const $result = $any;');
        else line('/** @type {any} */ const $result = $any;');
      }
      if (e.error) line(`/** @type {${decl('Err')}} */ const $error = $any;`);
      verbatim(e.src, e.loc);
      line(';');
    }
    for (let b = 0; b < opened; b++) line('}');
    line('}');
    blocks.push({ i, start, lines: out.length + 1 - start });
  });
  return { text: out.join('\n') + '\n', regions, brokenFrom, lines: out, blocks, prelude, unknown: unknownTypes };
}

/** A shadow line generated from markup checked elsewhere (a branch's condition): its errors are not reported. */
export function quietLine(regions: Region[], line: number): boolean {
  return regions.some((r) => r.quiet && line >= r.start && line < r.start + r.lines);
}

/** Maps a 1-based shadow position to the HTML, or null for generated lines. */
export function mapPosition(regions: Region[], line: number, col: number): CheckLoc | null {
  for (const r of regions) {
    if (line < r.start || line >= r.start + r.lines) continue;
    if (r.fixed) return r.loc;
    const k = line - r.start;
    return { ...r.loc, line: r.loc.line + k, col: k === 0 ? r.loc.col + col - 1 : col };
  }
  return null;
}

/** `sinter.d.ts`: the types the shadow files refer to. */
export const DECLARATIONS = `// Generated by \`sinter check\`. Do not edit.
export interface Meta {
  loading: boolean;
  error: Err | null;
  loadedAt: Date | null;
  total: number | null;
  /** The server-event stream(s) feeding this resource: 'connecting' until the first open, 'open', 'retrying' after a failure (the worst of them when several feed it); null when no <sn-event> feeds it. */
  live: 'connecting' | 'open' | 'retrying' | null;
  page?: number | null;
  pages?: number | null;
  from?: number | null;
  to?: number | null;
  hasPrev?: boolean;
  hasNext?: boolean;
}
/** $error (SinterError, an Error: name, message, stack); stale: code it loads lazily is gone from the server (docs/lazy.md) */
export interface Err extends Error { status: number | null; body: any; message: string; detail: string | null; stale: boolean }
declare global {
  /**
   * Value types for attributes bound with data-sn-attr. Empty here; a library extends it to type its own
   * attributes, e.g. tinystyle (import type {} from '@tiaforge-ui/tinystyle/sinter' in the types module).
   */
  interface SinterAttributes {}
}
declare global {
  /** a slot that passes T to its fill, as a member of the props type in data-sn-props: \`cell: Slot<{ row: Row }>\` */
  interface Slot<T> { readonly 'sinter.slot': T }
}
/** true when no member of the props P is a Slot<T>: a slot is declared in the props type literal, where the compiler sees it */
export type NoSlots<P> = { [K in keyof P]-?: NonNullable<P[K]> extends Slot<any> ? K : never }[keyof P] extends never ? true
  : 'a Slot<T> member is in a type alias: write the props as a type literal in data-sn-props, where sinter sees the slot';
/** what data-sn-attr accepts: the keys SinterAttributes types, anything else as before */
export type Attrs = { [K in keyof SinterAttributes]?: SinterAttributes[K] } & Record<string, unknown>;
/** what a URL path interpolation accepts: anything but an array (a whole query value may be one, sent as a repeated key) */
export type PathValue = string | number | boolean | bigint | null | undefined | { readonly length?: never };
export interface CallContext { signal: AbortSignal; request(url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }): Promise<any>; el: Element | null }
/** an action's parameters without its trailing context */
export type CallArgs<F> = F extends (...a: infer P) => any ? (P extends [...infer A, infer L] ? ([L] extends [CallContext] ? A : P) : P) : never;
/**
 * A state's fields as its initial value types them, but a field that starts as \`null\`, \`undefined\` or \`[]\` is
 * any (any[]): what an expression assigns it later, as without \`strictNullChecks\` (\`{ error: null }\`, then
 * \`error = $error\`). A field whose initial value has a JSDoc type (\`Contact | null\`) keeps it. M: the fields
 * whose initial value is an object literal, as the compiler read the markup (\`{ form: { error: null } }\` gives
 * \`{ "form": {} }\`), or an array literal of them (\`[{}]\`): their fields are widened the same way, at any depth.
 * Only there, so a value from an expression (a helper's Date, a resource's row) or a JSDoc cast keeps its type.
 */
export type State<T, M = {}> = { [K in keyof T]: StateField<T[K], K extends keyof M ? M[K] : never> };
// (the mapped type is written in the branch, not as a State<V, M>, so a hover shows the fields, not the alias)
type StateField<V, M> = [V] extends [null | undefined] ? any : [V] extends [never[]] ? any[] : [M] extends [never] ? V
  : M extends readonly [infer E] ? (V extends readonly (infer U)[] ? StateField<U, E>[] : V)
  : { [K in keyof V]: StateField<V[K], K extends keyof M ? M[K] : never> };
export type Item<T> = NonNullable<T> extends readonly (infer U)[] ? U : NonNullable<T> extends Iterable<infer U> ? U : any;
export type El<K extends string> = K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement;
declare global {
  /**
   * The events a custom element dispatches, by tag and event name, with their detail types:
   * \`interface SinterElementEvents { 'mail-reader': { 'reader-flag': boolean } }\`. Empty here; the app
   * declares it (\`declare global\`) in the types module or beside the element's class, and components
   * declare theirs with data-sn-emits.
   */
  interface SinterElementEvents {}
}
/** $event of \`data-sn-on-navigate\`: a navigation about to happen; \`preventDefault()\` refuses it */
export interface SinterNavigate extends Event {
  /** where to and where from (absolute URLs) */
  readonly to: string; readonly from: string;
  /** a new entry, the current one replaced, or Back and Forward */
  readonly kind: 'push' | 'replace' | 'traverse';
  /** the link, or the element of the \`navigate()\` handler; null for app code and Back */
  readonly trigger: Element | null;
}
/** $event of a handler for event K on an element with tag T */
export type Ev<K extends string, T extends string = string> = K extends 'sn-navigate' ? SinterNavigate : K extends keyof HTMLElementEventMap ? HTMLElementEventMap[K]
  : T extends keyof SinterElementEvents ? (K extends keyof SinterElementEvents[T] ? CustomEvent<SinterElementEvents[T][K]> : CustomEvent) : CustomEvent;
/**
 * what data-sn-with accepts on a custom element: its own properties when HTMLElementTagNameMap has it, those it gives
 * (G) each of its own type (\`undefined\` only where that has it); anything otherwise
 */
export type Props<K extends string, G extends string = never> = K extends keyof HTMLElementTagNameMap
  ? Given<HTMLElementTagNameMap[K], G> : Record<string, unknown>;
/** the props or properties T, those given (G) required with their own type: the others optional, so a key T has not is an error */
export type Given<T, G> = { [P in keyof T as P extends G ? P : never]: T[P] } & { [P in keyof T]?: T[P] };
/**
 * $event where run('id') can start the action: null then. Checking runs without strictNullChecks, where
 * \`E | null\` is just E, so the missing event is \`void\`: \`$event.shiftKey\` is an error, \`$event && $event.shiftKey\` is not.
 */
export type RunEvent<E> = E | void;
export type Direction = 'first' | 'prev' | 'next' | 'last';
/** what TypeScript names when a keyset resource without jump is given a page number */
export type NoPageNumber = 'a keyset resource takes a direction; add jump: true to paginate for page numbers';
/** R: the resources' types; D: the keyset resources without jump, which page() moves by direction only */
export interface Store<R, D extends string = never> {
  refresh(...names: [keyof R & string, ...(keyof R & string)[]]): void;
  upsert<K extends keyof R & string>(name: K, item: Item<R[K]>): void;
  merge<T>(item: T, set: Partial<NonNullable<T>>): void;
  remove(item: unknown): void;
  page<K extends keyof R & string>(name: K, to: [Extract<K, D>] extends [never] ? Direction | number : Direction | NoPageNumber): void;
  openDialog(id: string): void;
  closeDialog(id?: string): void;
  closePopover(id?: string): void;
  emit(event: string, detail?: unknown): void;
  run(id: string): void;
  navigate(url: string, options?: { replace?: boolean }): void;
  /** removes every API's token (\`sinter({ apis: { … token } })\`), with the page's persisted state and cached data */
  signOut(): void;
}
type Style = 'short' | 'medium' | 'long' | 'full';
export function date(v: unknown, style?: Style | null, timeStyle?: Style): string;
export function date(v: unknown, options: Intl.DateTimeFormatOptions): string;
export function relative(v: unknown, now?: unknown): string;
export function number(v: unknown, opts?: Intl.NumberFormatOptions): string;
export function bytes(v: unknown): string;
`;

/**
 * Maps a 1-based position in an HTML file to the shadow, or null when it is not inside an
 * expression. `lines` are the shadow's lines.
 */
export function shadowPosition(regions: Region[], lines: string[], file: string, line: number, col: number): { line: number; col: number } | null {
  for (const r of regions) {
    if (r.fixed || r.loc.file !== file) continue;
    const k = line - r.loc.line;
    if (k < 0 || k >= r.lines) continue;
    const text = lines[r.start - 1 + k] ?? '';
    const c = k === 0 ? col - r.loc.col + 1 : col;
    if (c < 1 || c > text.length + 1) continue;
    return { line: r.start + k, col: c };
  }
  return null;
}
