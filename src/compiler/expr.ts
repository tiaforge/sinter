// Expression analysis: parses one attribute value, resolves every identifier
// against the lexical scope, enforces the sandbox, extracts dependency paths
// (value expressions) and written paths (handlers), and emits a function.
import type * as acorn from 'acorn';
import { parseExpression, parseProgram } from './parse.js';
import { type Code, didYouMean, suggest } from './diagnostics.js';

type Node = acorn.AnyNode & { start: number; end: number };

export type Mode = 'value' | 'handler' | 'optimistic';

export interface LoopEntry {
  name: string;
  kind: 'item' | 'index';
  /** item over a state path: its path with the instance index (`$s1.draft.emails.{$i3}`) */
  alias: string[] | null;
  /** item rooted at a resource */
  resource: string | null;
  /** item rooted at one of several resources (`cond ? feed : articles`): provenance names each */
  resources?: string[];
  /** index: the item's alias, so `list[i]` over the same list becomes the row's own element */
  of?: string[] | null;
  /** the name the runtime gives it, when not `name`: loops inside a component, so a prop read in them cannot be shadowed */
  rt?: string;
  /** item: the resources its list is (see `Sources`): where `merge(item, …)` and `remove(item)` act */
  src?: string[] | null;
  /** item of a list that is no state path (`x in visible(xs)`): what an element of the list may hold (`Piece`) */
  pieces?: Piece[];
}

/**
 * Where an item or a list comes from, for `merge(item, …)` and `remove(item)`: resource names, and
 * references the compiler resolves once the page is compiled: `@$s3.sel` (what handlers assign to
 * a state path) and `@ev:<use>:<event>` (what a component emits). `!<helper>`: a helper that takes
 * more than one resource, whose rows have no single source.
 */
export type Sources = string[];

export interface StateEntry { sid: number; names: Set<string> }

/**
 * A dev build's mark before an app helper's call in a value expression: the page module's functions call it through
 * the dev module's count of repeated calls (`repeatCalls` in compile.ts, `$.$hv`, warning 38). A comment, so every pass
 * over the compiled code, the build's own evaluation and the early file read the call as it is. A `data-sn-let` adds
 * its name and place: `/*h:…*\/`.
 */
export const HELPER_MARK = '/*h*/';

/** A `data-sn-let` name: a value expression inlined wherever the name is read. */
export interface LetEntry {
  name: string;
  /** which of the page's objects its value may hold (`Piece`): a write through an alias of it reaches them */
  pieces?: Piece[];
  /** the compiled expression (without the `($) =>` wrapper) */
  code: string;
  deps: string[];
  usesEl: boolean;
  usesIndex: boolean;
  resource: string | null;
  /** the resources the value can be (through `?:`, `||`, `??` and lets), by name, or null when they cannot be listed */
  names?: string[] | null;
  /** with `names`: the value as names, where a store function or `$meta[…]` takes it (`s ? "a" : "b"`), and what that reads */
  nameCode?: string;
  nameDeps?: string[];
  /** the same as source text, for `sinter check` */
  nameSrc?: string;
  /** the lets those names come from */
  from?: LetEntry[];
  /** a component's prop: the caller's expression */
  prop?: true;
  /** a `data-sn-let` entry's value as written (a list's empty state follows a choice in it: `emptyCondition`) */
  text?: string;
  /** the item it is (see `Sources`), or the list */
  src?: Sources | null;
  list?: Sources | null;
}

export interface ResourceInfo {
  name: string; key: string[] | null; paginate: string | null; used: boolean;
  /** keyset with `jump`: `page(name, n)` and `$meta.<name>.page` are available */
  jumps?: boolean;
  /** its `src` as written (`axisUrl(tenants, …)` names an axis by its list's) */
  src?: string;
}

export interface Scope {
  loops: LoopEntry[];
  states: StateEntry[];
  /** `data-sn-let` names, outer to inner */
  lets?: LetEntry[];
  /** inside a component's markup (not its slot content): the component, its declared events and props */
  component?: ComponentScope;
  /** in a fill of a slot that passes data (`Slot<T>`): `$slot`, the values its placement passes */
  slot?: SlotScope;
  /** `sinter check` only: the branch conditions around (a `data-sn-if`, a `data-sn-else`'s negation), outer to inner, so the types narrow */
  guards?: Array<{ cond: string }>;
}

/** `$slot` in a fill: the placement's `data-sn-with`, each value inlined where it is read, as props are. */
export interface SlotScope {
  /** the slot's name and its component, for messages */
  name: string;
  component: string;
  /** `$slot` as a whole: the object the placement passes */
  whole: LetEntry;
  /** `$slot.<key>`: each value, with its sources, so `merge($slot.row, …)` acts on the caller's resource */
  members: Map<string, LetEntry>;
}

/** What expressions in a component's markup see of the component. */
export interface ComponentScope {
  name: string;
  /** `data-sn-early="off"` on it or a component around it: its markup renders when the page module runs, not in the early script */
  late?: boolean;
  /**
   * the loop names the runtime scope has around the component (the caller's, outer components'), or
   * `all` inside a shared definition (instantiated anywhere): a loop of the component with one of them
   * gets its own runtime name, so a prop read in its rows cannot resolve to the component's row
   */
  runtime?: Set<string> | 'all';
  /** the use, for the sources of its events (`@ev:<id>:<event>`) */
  id?: number;
  /** the events `data-sn-emits` declares; null: it declares none; absent: a type the compiler cannot list */
  emits?: string[] | null;
  /**
   * how many components its markup is in, itself included: the level its `emit()` marks an event with (`emitAt`; the
   * page's and a layout's markup: 0), so a component its slot content is placed in does not take the event as its own
   * (compile.ts `callerEmit`)
   */
  level?: number;
  /** names the caller's scope has at the use: reading one is an error that names the prop to add */
  outer: Set<string>;
  /**
   * tree slots (section 4): the fills its markup's tree placements take. `expr`: the run-time choice passed
   * down a shared definition (`$.$p<tid>.$f`), or null; `own`: the fill id of each slot a root in scope
   * declares (null: declared, left unfilled, so its default), nearer ones over `expr`
   */
  fills?: { expr: string | null; own: Map<string, number | null> };
}

export interface PageInfo {
  resources: Map<string, ResourceInfo>;
  /**
   * `$site` and `$canonical` (docs/static-pages.md#canonical-urls), from `sinter({ site })`: `site` the site's
   * root URL, `canonical` the page's URL (null: a page whose path is a pattern, computed in the browser from
   * `origin` and its path); absent without `site`
   */
  urls?: { site: string; canonical: string | null; origin: string };
  /**
   * `localePrefix`: the page is built in one language (docs/static-pages.md#languages): `$locale` is `name`, the
   * built-in messages (namespace `messages`) are that language's text, and `localeUrl` compiles to `localeUrl`
   */
  locale?: { name: string; messages: string | null; localeUrl: string; ownUrls?: boolean; prefix?: false };
  /** content namespaces (docs/proposals/messages.md §1): entries in the page's language, so a call reads no `$locale` */
  contentNs?: Set<string>;
  /**
   * Set when an expression compiled the page's own URL into its code: `$canonical` of a page at a fixed path, or
   * `localeUrl()` from the page's translations (`ownUrls`). A `<html data-sn-for>` template doing so has a program per entry
   */
  readsUrl?: boolean;
  /** the parameters each helper's module writes into (SN214), by the name compiled code calls; `place` is `file:line:col` */
  helperWrites?: ReadonlyMap<string, ReadonlyArray<{ what: string; place: string } | null>>;
  /** a dev build: a helper call in a handler goes through the dev module's check that it changed no argument (`$.$hc`) */
  dev?: boolean;
  /**
   * `axisUrl(list, key)`: this page's URL at another value of one of its axes (docs/proposals/axes.md §5), by the list's
   * `src` and the value's key; the call's list argument compiles to its `src`
   */
  axisUrl?: string;
  /**
   * A second pass's build-time constants (`Compiler.foldValues`): the `file:`, `content:` and entry resources nothing
   * can write, by name, with their values as the browser would read them. A read of one down to a small primitive
   * (`post.slug`) is that value's literal in the code, pasted as a let's is (`foldOf`), and reads nothing at run time.
   */
  folds?: { values: Map<string, unknown>; literal: (v: unknown) => string };
  helpers: Set<string>;
  /** action functions and namespaces: only `data-sn-call` and `<sn-resource call>` may name them */
  actions?: Set<string>;
  namespaces: Map<string, Set<string>>;
  /** imports used by emitted code */
  usedHelpers: Set<string>;
  usedNs: Map<string, Set<string>>;
  usesNow: boolean;
  /** a handler calls `closePopover()` (the core's `POPOVER` part) */
  popover?: boolean;
  /** a handler or model writes `$url` (the `location` feature) */
  writesUrl?: boolean;
  /**
   * Aliases (docs/spec.md, Aliases): the object at path `t` may be the one at `s` (null: one the compiler
   * cannot trace), from every handler and state initializer of the page; `*` stands for any key or row
   */
  aliases?: Array<{ t: string[]; s: string[] | null; why?: string; call?: string; at?: AliasSite }>;
  /** the events the page's `emit()`s send, by name (`*`: one named by a value) */
  emitted: Set<string>;
  /** written paths that change the object at the path (a method, `Object.assign`), not the field holding it */
  mutated?: Set<string>;
  /** state fields (`$s0.x`) that may hold an object: one assigned or initialized with something not surely a primitive, or written below */
  objectFields?: Set<string>;
  /**
   * uses of a `$url` parameter checked once every array parameter is known: a list literal written
   * to it (`list`), or the bare parameter tested as a condition (`test`)
   */
  urlWrites?: Array<{ name: string; list?: true; test?: true; report: (code: Code, message: string) => void }>;
  /**
   * `upsert`, `patch` and `remove` of a resource without `key`, checked once every resource's type is known: one
   * typed as a list is one object holding it, which the change replaces (SN542)
   */
  listWrites?: Array<{ name: string; fn: string; report: (code: Code, message: string, hint?: string) => void }>;
  /** `:name` segments of the page's `data-sn-path` patterns */
  pathParams: Set<string>;
  /**
   * helpers declared in a module that reaches a lazy package (docs/lazy.md), by the name compiled code
   * calls (`parse`, `ns$parse`): the module's index among the page's lazy helper modules and the
   * export's name in it. Only a `data-sn-let` or a prop may call one (SN324)
   */
  lazy?: Map<string, { i: number; name: string }>;
  /** literal `id`s of the page's `<dialog>` elements, for `openDialog()` and `closeDialog()` */
  dialogs: Set<string>;
  /** literal `id`s of the page's elements with `popover`, for `closePopover()` */
  popovers: Set<string>;
  /** an API of the app has a `token` (`signOut()` has something to remove, SN347) */
  tokens?: boolean;
  /** the resources an `<sn-event resource>` on the page names: the ones a stream feeds (`$meta.<name>.live`, SN516) */
  fed: Set<string>;
  /** literal `id`s of the page's elements, for `run()`: whether one carries an action, sits in a `data-sn-for` row, how many share it */
  ids?: Map<string, { action: boolean; row: boolean; n: number }>;
}

export interface ExprOptions {
  /**
   * a handler on a component's tag (the caller's), with that use's depth (the components it is inside): its `emit()`
   * marks the event as emitted on the tag at that depth (`emitAt`), so the component's root does not take it as its own
   */
  onTag?: number;
  mode: Mode;
  /** magic names allowed here besides the everywhere ones */
  magic?: string[];
  /** the expression reads a payload, `$.$p`, by a magic name: an `<sn-event>`'s (`$event`) or the cursor's item (`$item`) */
  payload?: boolean;
  /** the payload's name: `$event` (default) or `$item` */
  payloadAs?: '$event' | '$item';
  /** with `payload`: the state and lets around the `<sn-sync>` are in scope (`<sn-event>`) */
  payloadState?: boolean;
  /** a handler with no element (`<sn-event>`, `<sn-resource>` `then`): `closeDialog()` names its dialog, no `emit()` */
  noElement?: string;
  /** parse as `{...}` object literal; returns its entries */
  object?: 'literal-keys' | 'any-keys' | 'state';
  /** the whole expression is a condition (`data-sn-if`, `data-sn-show`, `when`) */
  cond?: boolean;
  /** the history entry a `$url` write asks for, fixed at build time: a model's setter (2 typing, 3 a number field's burst, 4 push), a choice's `input` handler (4); location.ts */
  urlKind?: number;
  /** `$event.detail` is one sinter made (`sn-error`): it holds none of the page's objects (docs/spec.md, Aliases) */
  freshDetail?: boolean;
  /**
   * a handler of a DOM event (`click`, `keydown`): the browser's event holds none of the page's objects, unless a
   * component or an `emit()` of the page sends an event of that name, which only the end of the walk knows. Its
   * pieces name the event (`@dom:click`), and `applyAliases` drops them or makes them untraceable.
   */
  domEvent?: string;
  /** a handler of an event that is neither a DOM event nor sinter's (`compose`): its detail names the event (`@evn:compose`) */
  eventName?: string;
  /** where `$event.detail` comes from (a component's event: `@ev:<use>:<event>`) */
  detailSource?: string;
  /** a `data-sn-let` entry or a prop: it may call a helper of a module that reaches a lazy package (else SN324) */
  waits?: boolean;
  report: (code: Code, message: string, offset: number, hint?: string) => void;
}

export interface ObjectEntry {
  key: string; code: string; deps: string[]; offset: number; literal: boolean; pieces?: Piece[]; prim?: boolean;
  /** a state field's initial value: the object literals in it (`literalShape`), as a type literal; none when it has none */
  nested?: string;
}

/**
 * Where the objects in a value may come from: the object under `sub` of the value (`[]` the value itself,
 * `['*']` any element or key) may be the one at path `src`, or one the compiler cannot trace (null). A value
 * with no pieces holds no object of the page's (a primitive, a fresh copy).
 */
export interface Piece {
  sub: string[];
  src: string[] | null;
  /**
   * for SN548. With no `src`: what the compiler could not follow (`` `reduce(…)` is the result of `reduce()` ``); with
   * one that a helper's result reached (`**`): the helper call (`pick(ys, 0)`)
   */
  why?: string;
}
/** A piece's note on its alias record: why it is untraceable, or the helper call it came through. */
export const aliasNote = (p: Piece): { why?: string; call?: string } => (!p.why ? {} : p.src ? { call: p.why } : { why: p.why });

export interface ExprResult {
  ok: boolean;
  code: string;
  /** `code` without its `($) =>` wrapper (value expressions) */
  inner: string;
  deps: string[];
  writes: string[];
  usesEl: boolean;
  /** reads a loop index variable */
  usesIndex: boolean;
  entries?: ObjectEntry[];
  /** the expression is a plain member path */
  path: string[] | null;
  /** resource the expression is rooted at */
  resource: string | null;
  /** a `?:` (or `||`, `??`) between expressions rooted at resources: each of them */
  resources?: string[];
  ast: Node | null;
  /** handlers: the action elements `run('id')` starts and the resources `refresh(name)` reloads, with offsets (for `SN509`) */
  runs?: Array<{ id: string; offset: number }>;
  refreshes?: Array<{ name: string; offset: number }>;
  /** lets read as a resource name (store calls, `$meta[…]`), with the lets their names come from: `sinter check` types them as those names */
  nameLets?: LetEntry[];
  /** where the source names resources by value, the same text with their names (`refresh(people)` as `refresh('people')`), for `sinter check` */
  nameEdits?: Edit[];
  /** member chains rooted at a resource or at a row of one (`article.author.username`, `a.slug`): what the expression is about */
  reads?: Read[];
  /** a value expression: the item it is, or the list, by source (see `Sources`) */
  itemOf?: Sources | null;
  listOf?: Sources | null;
  /** handlers: state paths assigned an item (`sel = p`), with its sources */
  assigns?: Array<{ path: string; src: Sources }>;
  /** a value expression: which of the page's objects its value may hold (`Piece`) */
  pieces?: Piece[];
  /** handlers: the events `emit()` sends, by name (`*`: one named by a value) */
  emits?: string[];
  /** handlers: what each `emit(event, detail)` passes (`Piece`), by the event's name */
  emitPieces?: Array<{ event: string; pieces: Piece[] }>;
  /** `emit(event, item)`: the item's sources, by event */
  emitted?: Array<{ event: string; src: Sources }>;
  /** every `merge()`/`remove()` call, at its start, with its item's sources */
  itemCalls?: Array<{ start: number; src: Sources }>;
  /** `merge()`/`remove()` calls whose item has sources the compiler resolves later (references), at `offset` */
  srcRefs?: Array<{ fn: string; offset: number; src: Sources; text: string }>;
}

/** A member chain rooted at a resource (`row` null) or at a loop variable over one (`row`: its name), with the members after the root. */
export interface Read {
  resource: string;
  /** the row's name in the runtime scope (a loop variable, `$p3.comment` for a shared definition's prop), or null for the resource itself */
  row: string | null;
  path: string[];
  /** the row's sources, when it is not simply a row of `resource`: nested (`comments>replies`) or references the compiler resolves later */
  src?: Sources;
}

/**
 * The resource names an expression can take, each with where it is written: a string literal, `?:`
 * between such expressions (any test), `||` and `??` between them, and a `data-sn-let` name whose
 * value is one (`letOf` finds it; it is written at the name). Null when they cannot be listed.
 */
export function literalNames(n: acorn.AnyNode, letOf: (name: string) => LetEntry | null, lets?: LetEntry[]): Array<{ name: string; at: number }> | null {
  const both = (a: acorn.AnyNode, b: acorn.AnyNode) => {
    const x = literalNames(a, letOf, lets), y = x && literalNames(b, letOf, lets);
    return y && [...x!, ...y];
  };
  switch (n.type) {
    case 'Literal': return typeof n.value == 'string' ? [{ name: n.value, at: n.start }] : null;
    case 'TemplateLiteral': return n.expressions.length ? null : [{ name: n.quasis[0]!.value.cooked ?? '', at: n.start }];
    case 'ConditionalExpression': return both(n.consequent, n.alternate);
    case 'LogicalExpression': return n.operator == '&&' ? null : both(n.left, n.right);
    case 'Identifier': {
      const l = letOf(n.name);
      if (!l?.names) return null;
      lets?.push(l, ...(l.from ?? []));
      return l.names.map((name) => ({ name, at: n.start }));
    }
    default: return null;
  }
}

/**
 * A reference to resources, where a store function or `$meta[…]` takes one (`refresh(people)`,
 * `page(shown, 'next')`): a resource, `?:`, `||` or `??` between references, or a let that is one. Each
 * leaf is the identifier the compiler turns into the resource's name. `'string'`: a name written as a
 * string, the form before 2026-11-20. Null when the names cannot be listed.
 */
export type NameLeaf = { name: string; at: number; node: acorn.Identifier; let?: LetEntry };
export function refNames(n: acorn.AnyNode, look: (name: string) => 'resource' | LetEntry | null, lets?: LetEntry[]): NameLeaf[] | 'string' | null {
  const both = (a: acorn.AnyNode, b: acorn.AnyNode) => {
    const x = refNames(a, look, lets);
    if (x === 'string' || x === null) return x;
    const y = refNames(b, look, lets);
    return y === 'string' || y === null ? y : [...x, ...y];
  };
  switch (n.type) {
    case 'Literal': return typeof n.value == 'string' ? 'string' : null;
    case 'TemplateLiteral': return n.expressions.length ? null : 'string';
    case 'ConditionalExpression': return both(n.consequent, n.alternate);
    case 'LogicalExpression': return n.operator == '&&' ? null : both(n.left, n.right);
    case 'Identifier': {
      const l = look(n.name);
      if (l === 'resource') return [{ name: n.name, at: n.start, node: n }];
      if (!l?.names || l.nameCode == null) return null;
      lets?.push(l, ...(l.from ?? []));
      return l.names.map((name) => ({ name, at: n.start, node: n, let: l }));
    }
    default: return null;
  }
}

/** what a resource argument may be, for `SN301` */
const NAME_FORMS = 'a resource (`refresh(people)`), `?:`, `||` or `??` between resources, or a `data-sn-let` name that is one';

const EVERYWHERE_MAGIC = ['$el', '$url', '$now', '$locale', '$meta'];
export const ALL_MAGIC = ['$event', '$el', '$url', '$now', '$locale', '$result', '$error', '$meta'];
/** names the build fills in, where they apply: the site's URLs (`sinter({ site })`) and a fill's slot values */
export const BUILD_NAMES = ['$site', '$canonical', '$slot'];
export const STORE_FNS = ['refresh', 'upsert', 'merge', 'remove', 'page', 'openDialog', 'closeDialog', 'closePopover', 'emit', 'run', 'navigate', 'signOut'];
/** store functions that are gone or renamed (docs/proposals/vocabulary.md): what to write instead. Removed at 1.0 */
const RETIRED_FNS: Record<string, string> = {
  showModal: '`showModal()` is renamed to `openDialog()`, the pair of `closeDialog()`: `openDialog(\'edit\')`',
  close: '`close()` is renamed to `closeDialog()`, the pair of `openDialog()`: `closeDialog()` closes the nearest dialog, `closeDialog(\'edit\')` that one',
  patch: '`patch()` is renamed to `merge()`, which says what it does (fields left out stay) and is not the HTTP method: `merge(item, {…})`',
  reset: '`reset()` is gone: a form\'s fields follow their `data-sn-model` state, so clear the state (`data-sn-then="draft = { title: \'\' }"`); `<button type="reset">` restores the fields and their models',
};
export const BUILTIN_HELPERS = ['date', 'relative', 'number', 'bytes'];
export const META_FIELDS = ['loading', 'error', 'loadedAt', 'total', 'live', 'page', 'pages', 'from', 'to', 'hasPrev', 'hasNext'];
const PAGE_FIELDS = ['page', 'pages', 'from', 'to', 'hasPrev', 'hasNext'];

export const GLOBALS = new Set([
  'undefined', 'NaN', 'Infinity', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'Array', 'ArrayBuffer', 'BigInt', 'BigInt64Array', 'BigUint64Array', 'Boolean', 'DataView', 'Date',
  'Error', 'EvalError', 'AggregateError', 'Float32Array', 'Float64Array', 'Int8Array', 'Int16Array',
  'Int32Array', 'Intl', 'Iterator', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'RangeError',
  'ReferenceError', 'RegExp', 'Set', 'String', 'Symbol', 'SyntaxError', 'TypeError', 'URIError',
  'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'WeakMap', 'WeakSet',
  'URL', 'URLSearchParams', 'structuredClone',
]);
const META_TOOLS = new Set(['eval', 'Function', 'Proxy', 'Reflect', 'globalThis', 'WeakRef', 'FinalizationRegistry', 'Atomics']);
const BROWSER = new Set([
  'window', 'document', 'fetch', 'localStorage', 'sessionStorage', 'navigator', 'location', 'history',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'queueMicrotask',
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'alert', 'confirm', 'prompt', 'console', 'self', 'top',
  'parent', 'frames', 'opener', 'indexedDB', 'crypto', 'performance', 'SharedArrayBuffer', 'importScripts',
  'customElements', 'Worker', 'Notification', 'caches',
]);
const FORBIDDEN_KEYS = new Set(['constructor', '__proto__', 'prototype']);
/**
 * The longest string a read of a build-time constant pastes into the code (`foldOf`): a slug, a title, a date. A
 * longer one (a post's body) is read from the embedded value instead, so that a long text read in several places is
 * not written into the module once per read.
 */
export const FOLD_STRING = 120;
/** whether a build-time constant's value at a read is one `foldOf` pastes into the code: a primitive, a short string */
export const foldsInto = (v: unknown): boolean => (typeof v === 'string' ? v.length <= FOLD_STRING : typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean' || v === null);

export const READ_ONLY = new Set([
  'includes', 'indexOf', 'lastIndexOf', 'map', 'filter', 'slice', 'find', 'findIndex', 'findLast',
  'findLastIndex', 'some', 'every', 'reduce', 'reduceRight', 'join', 'concat', 'flat', 'flatMap', 'at',
  'entries', 'keys', 'values', 'forEach', 'toString', 'toLocaleString', 'toSorted', 'toReversed',
  'toSpliced', 'with', 'has', 'get', 'startsWith', 'endsWith', 'trim', 'trimStart', 'trimEnd',
  'toLowerCase', 'toUpperCase', 'toLocaleLowerCase', 'toLocaleUpperCase', 'split', 'substring',
  'charAt', 'charCodeAt', 'codePointAt', 'padStart', 'padEnd', 'repeat', 'replace', 'replaceAll',
  'match', 'matchAll', 'search', 'localeCompare', 'normalize', 'toFixed', 'toPrecision', 'valueOf',
  'getTime', 'toISOString', 'toJSON', 'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours',
  'getMinutes', 'getSeconds', 'test', 'exec',
]);
/** A source through one more nested list: `comments` and `replies` give `comments>replies`; a list's fields join (`comments>replies,children`). */
export function throughField(src: string, field: string): string {
  if (src.startsWith('@')) return `${src}>${field}`;
  const at = src.indexOf('>');
  if (at < 0) return `${src}>${field}`;
  const fields = new Set(src.slice(at + 1).split(','));
  fields.add(field);
  return `${src.slice(0, at)}>${[...fields].join(',')}`;
}

/** methods whose result is a primitive or a fresh value, whatever the receiver */
const FRESH_METHODS = new Set(['includes', 'indexOf', 'lastIndexOf', 'findIndex', 'findLastIndex', 'some', 'every', 'join', 'keys',
  'toString', 'toLocaleString', 'has', 'startsWith', 'endsWith', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase',
  'toLocaleLowerCase', 'toLocaleUpperCase', 'split', 'substring', 'substr', 'charAt', 'charCodeAt', 'codePointAt', 'padStart', 'padEnd',
  'repeat', 'replace', 'replaceAll', 'match', 'matchAll', 'search', 'localeCompare', 'normalize', 'toFixed', 'toPrecision', 'getTime',
  'toISOString', 'toJSON', 'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'test', 'exec']);
/** methods whose result is the receiver itself */
const SELF_METHODS = new Set(['sort', 'reverse', 'fill', 'copyWithin']);
/** methods whose result is one of the receiver's elements, or a list of them */
const ELEMENT_METHODS = new Set(['find', 'findLast', 'at', 'pop', 'shift', 'get']);
const ELEMENTS_METHODS = new Set(['filter', 'slice', 'toSorted', 'toReversed', 'splice', 'values', 'entries', 'toSpliced', 'with', 'concat']);
/** globals whose result is a primitive or a fresh value */
const FRESH_CALLS = new Set(['String', 'Number', 'Boolean', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent',
  'encodeURI', 'decodeURI', 'structuredClone', 'BigInt', 'Symbol']);
const FRESH_STATICS = new Set(['Math', 'Number', 'Date', 'JSON', 'Array.isArray', 'Object.keys', 'Intl']);
/** `$event` members a handler reads from a native event: a primitive or a DOM node, never the page's state */
const EVENT_NATIVE = new Set(['target', 'currentTarget', 'key', 'code', 'type', 'button', 'buttons', 'clientX', 'clientY', 'pageX', 'pageY',
  'offsetX', 'offsetY', 'deltaX', 'deltaY', 'altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'repeat', 'isComposing', 'data', 'inputType',
  'timeStamp', 'submitter', 'newState', 'oldState', 'relatedTarget', 'dataTransfer', 'clipboardData', 'touches', 'changedTouches', 'state', 'origin']);
/** the pieces of a value spread or copied into another (`[...x]`, `{ ...x }`, `Object.assign(t, x)`): the value's own contents */
const contentsOf = (ps: Piece[]): Piece[] => ps.map((p) => (p.sub.length ? p : { sub: ['*'], src: p.src && [...p.src, '*'], ...(p.why ? { why: p.why } : {}) }));
/**
 * The pieces of a member chain (`props`) read from a value with pieces `ps`: a piece of the value itself becomes the
 * object at its source's member, one under a key the member's, one at any depth (`**`) stays.
 */
export const memberPieces = (ps: Piece[], props: string[]): Piece[] => props.reduce((acc, prop) => acc.flatMap((p): Piece[] => (!p.sub.length ? [{ ...p, src: p.src && [...p.src, prop] }]
  : p.sub[0] === '**' ? [p] : p.sub[0] === '*' || prop === '*' || p.sub[0] === prop ? [{ ...p, sub: p.sub.slice(1) }] : [])), ps);
/** the pieces of an element of a list whose value has pieces `ps` */
export const elementPieces = (ps: Piece[]): Piece[] => ps.map((p) => (!p.sub.length ? { ...p, src: p.src && [...p.src, '*'] } : p.sub[0] === '**' ? p : { ...p, sub: p.sub.slice(1) }));
/** a path with its row segments (`{$i3}`, `{i}`, `~`) as `*`: an alias holds whichever row it was */
export const wild = (segs: string[]): string[] => segs.map((x) => (x[0] === '{' || x === '~' ? '*' : x));

/** list methods whose result holds the list's own items */
const LIST_KEEP = new Set(['filter', 'slice', 'toSorted', 'toReversed']);
/** list methods that return one of its items */
const ITEM_OF = new Set(['find', 'findLast', 'at']);
export const MUTATORS = new Set(['push', 'pop', 'splice', 'sort', 'reverse', 'shift', 'unshift', 'fill', 'copyWithin', 'add', 'delete', 'clear', 'set']);
/** `Object.<static>(target, …)` calls that change their first argument */
const OBJECT_MUTATORS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);
/** callbacks of these methods receive elements of the receiver as first parameter */
const ELEMENT_CALLBACKS = new Set(['forEach', 'map', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'flatMap', 'toSorted', 'sort']);

type Resolved =
  | { kind: 'local'; info: LocalInfo }
  | { kind: 'loop'; entry: LoopEntry }
  | { kind: 'let'; entry: LetEntry }
  | { kind: 'state'; sid: number }
  | { kind: 'resource' }
  | { kind: 'magic' }
  | { kind: 'const'; code: string }
  | { kind: 'store' }
  | { kind: 'helper' }
  | { kind: 'ns' }
  | { kind: 'global' }
  | { kind: 'payload' };

/** a callback's parameter: the path of the element it stands for; `prim`: an index, never an object */
interface LocalInfo { alias: string[] | null; resource: string | null; prim?: true; pieces?: Piece[] }
type Locals = Map<string, LocalInfo>;

interface Edit { start: number; end: number; text: string }

/** Where an alias the compiler cannot trace, or one through a helper's result, was made (SN548): the expression, and its place in the markup. */
export interface AliasSite { text: string; file: string; line: number; col: number }

/** The root and static segments of a member chain. */
interface ChainPath {
  root: string;
  res: Resolved;
  /** dependency/write path, or null if not trackable (row-local, local, global) */
  segs: string[] | null;
  /** resource the value is rooted at */
  resource: string | null;
  /** the member names after the root identifier (`*` for a computed one) */
  props: string[];
}

/** The object literals in a value (`keys`, those of its fields that hold one) or the merged ones of an array literal's elements (`of`). */
type Shape = { keys: Map<string, Shape> } | { of: Shape };
function mergeShape(a: Shape, b: Shape): Shape {
  if ('keys' in a && 'keys' in b) {
    const keys = new Map(a.keys);
    for (const [k, s] of b.keys) keys.set(k, keys.has(k) ? mergeShape(keys.get(k)!, s) : s);
    return { keys };
  }
  if ('of' in a && 'of' in b) return { of: mergeShape(a.of, b.of) };
  return a;
}
/** a shape as the mask of the check's `State<T, M>`: `{ "form": { "rows": [{}] } }` */
function shapeText(s: Shape): string {
  return 'of' in s ? `[${shapeText(s.of)}]` : `{ ${[...s.keys].map(([k, v]) => `${JSON.stringify(k)}: ${shapeText(v)}`).join('; ')} }`;
}

export function analyze(src: string, scope: Scope, page: PageInfo, opts: ExprOptions): ExprResult {
  const edits: Edit[] = [];
  const reads: Read[] = [];
  const deps = new Set<string>();
  const writes = new Set<string>();
  let usesEl = false;
  let usesIndex = false;
  let ok = true;
  const runs: NonNullable<ExprResult['runs']> = [];
  const refreshes: NonNullable<ExprResult['refreshes']> = [];
  const nameLets: LetEntry[] = [];
  // the identifiers that name resources where a store function or `$meta[…]` takes them: compiled to the names
  const nameNodes = new Map<acorn.Identifier, NameLeaf>();
  const nameEdits: Edit[] = [];
  /** registers a reference's leaves (`refNames`): the compiled code and the checked source get the names */
  const nameLeaves = (leaves: NameLeaf[]) => {
    for (const l of leaves) {
      if (nameNodes.has(l.node)) continue;
      nameNodes.set(l.node, l);
      nameEdits.push({ start: l.node.start, end: l.node.end, text: l.let ? `(${l.let.nameSrc})` : `'${l.name}'` });
    }
  };
  const assigns: NonNullable<ExprResult['assigns']> = [];
  const emitted: NonNullable<ExprResult['emitted']> = [];
  const emits: string[] = [];
  const emitPieces: NonNullable<ExprResult['emitPieces']> = [];
  const srcRefs: NonNullable<ExprResult['srcRefs']> = [];
  const itemCalls: NonNullable<ExprResult['itemCalls']> = [];
  const mode = opts.mode;
  const magicAllowed = new Set([...EVERYWHERE_MAGIC, ...(opts.magic ?? [])]);

  const report = (code: Code, message: string, offset: number, hint?: string) => {
    if (code < 'SN500') ok = false;
    opts.report(code, message, offset, hint);
  };

  // ---- parsing
  let ast: Node | null = null;
  let body: Node[] = [];
  const parseOpts: acorn.Options = { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: false };
  try {
    if (mode === 'value' || opts.object) {
      ast = parseExpression(src, parseOpts) as Node;
      // without preserveParens, `(a ? b : c)` ends inside its parentheses; find the real end. Only when more than
      // white space follows that end: the real one is at or after it (the same tokens, only closing parentheses
      // past it), so a blank rest there is blank from the real end too, and the parse with parentheses kept is skipped
      const end = src.slice(ast.end).trim() ? (parseExpression(src, { ...parseOpts, preserveParens: true }) as Node).end : src.length;
      const rest = src.slice(end).trim();
      if (rest) {
        const at = src.indexOf(rest, end);
        report('SN401', `unexpected \`${rest.slice(0, 20)}\` after the expression`, at);
        return fail();
      }
      body = [ast];
    } else {
      const prog = parseProgram(src, parseOpts) as acorn.Program;
      ast = prog as Node;
      for (const st of prog.body) {
        if (st.type === 'EmptyStatement') continue;
        if (st.type !== 'ExpressionStatement') {
          const what = st.type.endsWith('Declaration') ? 'declarations' : st.type.replace(/Statement$/, '').toLowerCase() + ' statements';
          report('SN203', `handlers cannot contain ${what}; use expressions separated by \`;\``, st.start);
          continue;
        }
        body.push(st.expression as Node);
      }
    }
  } catch (e) {
    const err = e as SyntaxError & { pos?: number };
    report('SN401', err.message.replace(/ \(\d+:\d+\)$/, ''), err.pos ?? 0);
    return fail();
  }

  function fail(): ExprResult {
    return { ok: false, code: '() => undefined', inner: 'undefined', deps: [], writes: [], usesEl: false, usesIndex: false, path: null, resource: null, ast: null };
  }

  // ---- resolution
  function resolve(name: string, locals: Locals, offset: number, member?: string): Resolved | null {
    const local = locals.get(name);
    if (local) return { kind: 'local', info: local };
    if (page.locale && name === '$locale') return { kind: 'const', code: JSON.stringify(page.locale.name) };
    // (the page's own URLs: a `<html data-sn-for>` template that reads them has a program per entry)
    if (page.axisUrl && name === 'axisUrl') { page.readsUrl = true; return { kind: 'const', code: page.axisUrl }; }
    if (page.locale && page.locale.prefix !== false && name === 'localeUrl') { if (page.locale.ownUrls) page.readsUrl = true; return { kind: 'const', code: page.locale.localeUrl }; }
    if (name === '$site' || name === '$canonical') {
      const u = page.urls;
      if (!u) {
        report('SN323', `\`${name}\` is the ${name === '$site' ? 'site\'s root URL' : 'page\'s absolute URL'}, and the build does not know the site's origin: set \`sinter({ site: 'https://…' })\` in vite.config`, offset);
        return null;
      }
      if (name === '$site') return { kind: 'const', code: JSON.stringify(u.site) };
      // a page whose path is a pattern: the origin and the browser's path, without a trailing slash (the early script renders it)
      if (u.canonical !== null) page.readsUrl = true;
      return { kind: 'const', code: u.canonical !== null ? JSON.stringify(u.canonical) : `(${JSON.stringify(u.origin)} + location.pathname.replace(/\\/+$/, ''))` };
    }
    // `$build`: true where the build evaluates (an expression whose inputs are build-time constants), undefined in the
    // browser; only in `data-sn-if` (compile.ts `buildOnlyInIfs`). `$slots`: which slots of the component this use fills,
    // by name, as constants; not in a component used inside itself, whose markup is one definition for every use
    if (name === '$build') return { kind: 'const', code: '$.$build' };
    if (name === '$slots') {
      const f = scope.component?.fills;
      if (!scope.component || (f && f.expr)) { report('SN201', '`$slots` is not available here: it is which slots a use of the component fills, in its markup, and not in a component used inside itself', offset); return null; }
      return { kind: 'const', code: `({ ${[...(f?.own ?? new Map<string, number | null>())].map(([k, id]) => `${JSON.stringify(k)}: ${id !== null}`).join(', ')} })` };
    }
    if (name === '$slot') {
      if (scope.slot) return { kind: 'let', entry: scope.slot.whole };
      report('SN201', '`$slot` is not available here: it is the values a placement passes, in a fill of a slot declared `Slot<T>` (`<span slot="cell" data-sn-text="$slot.row.name">`)', offset);
      return null;
    }
    if (opts.payload && name === (opts.payloadAs ?? '$event')) return { kind: 'payload' };
    if (name.startsWith('$')) {
      if (ALL_MAGIC.includes(name)) {
        // outside `catch`, `$error` is the form's: a state field the compiler gives a form that reads it
        if (name === '$error' && !magicAllowed.has(name)) {
          for (let i = scope.states.length - 1; i >= 0; i--) {
            if (scope.states[i]!.names.has(name)) return { kind: 'state', sid: scope.states[i]!.sid };
          }
          report('SN201', '`$error` is not available here: it is the action\'s error in `data-sn-catch`, and inside a `<form>` the form\'s last failed send', offset);
          return null;
        }
        if (!magicAllowed.has(name)) {
          report('SN201', `\`${name}\` is not available here`, offset);
          return null;
        }
        if (name === '$el') usesEl = true;
        if (name === '$now') page.usesNow = true;
        return { kind: 'magic' };
      }
      report('SN201', `\`${name}\` is not defined.${didYouMean(name, [...ALL_MAGIC, ...BUILD_NAMES])}`, offset);
      return null;
    }
    if (opts.payload && opts.payloadState) {
      // the lets and state around the <sn-sync>, as anywhere (the payload is `$event`)
      const lets = scope.lets ?? [];
      for (let i = lets.length - 1; i >= 0; i--) {
        if (lets[i]!.name !== name) continue;
        // an element-less handler has no element for a let that reads `$el`
        if (lets[i]!.usesEl) { report('SN201', `\`${name}\` (\`data-sn-let\`) reads \`$el\`, and \`<sn-event>\` has no element`, offset); return null; }
        return { kind: 'let', entry: lets[i]! };
      }
      for (let i = scope.states.length - 1; i >= 0; i--) {
        if (scope.states[i]!.names.has(name)) return { kind: 'state', sid: scope.states[i]!.sid };
      }
    }
    if (!opts.payload) {
      // a let cannot share a name with a loop or state in its scope (SN209), so lets resolve first
      const lets = scope.lets ?? [];
      for (let i = lets.length - 1; i >= 0; i--) {
        if (lets[i]!.name === name) return { kind: 'let', entry: lets[i]! };
      }
      for (let i = scope.loops.length - 1; i >= 0; i--) {
        if (scope.loops[i]!.name === name) return { kind: 'loop', entry: scope.loops[i]! };
      }
      for (let i = scope.states.length - 1; i >= 0; i--) {
        if (scope.states[i]!.names.has(name)) return { kind: 'state', sid: scope.states[i]!.sid };
      }
      const r = page.resources.get(name);
      if (r) { r.used = true; return { kind: 'resource' }; }
    }
    // an <sn-event> `then` calls store functions; its value expressions do not
    // store functions are callable where they are in scope: handlers, not an <sn-event>'s value expressions
    const storeHere = !opts.payload || mode === 'handler';
    if (STORE_FNS.includes(name) && page.helpers.has(name) && storeHere) {
      report('SN201', `\`${name}\` is both a store function and a helper; rename the helper, which expressions cannot reach`, offset);
      return null;
    }
    if (STORE_FNS.includes(name) && storeHere) return { kind: 'store' };
    // an old store function called where store functions are (an <sn-event> `then` too, where other unknown names are payload fields);
    // a helper of that name is the app's own, and wins as everywhere else
    if (Object.hasOwn(RETIRED_FNS, name) && storeHere && !page.helpers.has(name) && /^\s*\(/.test(src.slice(offset + name.length))) {
      report('SN201', RETIRED_FNS[name]!, offset);
      return null;
    }
    if (page.namespaces.has(name)) return { kind: 'ns' };
    if (page.helpers.has(name) || BUILTIN_HELPERS.includes(name)) return { kind: 'helper' };
    if (GLOBALS.has(name)) return { kind: 'global' };
    if (META_TOOLS.has(name)) {
      report('SN202', `\`${name}\` is not allowed in expressions`, offset);
      return null;
    }
    if (page.actions?.has(name)) {
      if (mode === 'value') report('SN203', `\`${name}\` is an action: actions run through \`data-sn-call\` or \`<sn-resource call>\`, not inside expressions`, offset);
      else {
        // `mail.markRead(…)`: the member, read from the source, names the example
        member ??= /^\s*\.\s*([A-Za-z_$][\w$]*)/.exec(src.slice(offset + name.length))?.[1];
        const id = (member ?? name).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        report('SN203', `\`${name}\` is an action, and a handler cannot call it: put the call on an element with an \`id\` and start it with \`run('id')\``, offset,
          `<span hidden id="${id}" data-sn-call="${name}${member ? '.' + member : ''}(…)"></span>, then run('${id}') in the handler; the element's busy state, concurrency, optimistic layer and then/catch apply`);
      }
      return null;
    }
    if (BROWSER.has(name)) {
      report('SN202', `\`${name}\` is a browser API; expressions may use JavaScript, not the browser. Use a component's script`, offset);
      return null;
    }
    // a payload field read bare, the form before 2026-11-20: it is a field of the payload's name
    if (opts.payload) {
      const as = opts.payloadAs ?? '$event';
      report('SN201', `\`${name}\` is renamed to \`${as}.${name}\`: ${as === '$event' ? 'an `<sn-event>`\'s payload is `$event`' : 'the cursor reads the item at the page\'s edge as `$item`'}`, offset);
      return null;
    }
    if (Object.hasOwn(RETIRED_FNS, name)) {
      report('SN201', RETIRED_FNS[name]!, offset);
      return null;
    }
    const candidates = [
      ...(scope.lets ?? []).map((l) => l.name), ...scope.loops.map((l) => l.name), ...scope.states.flatMap((s) => [...s.names]),
      ...page.resources.keys(), ...page.helpers, ...page.namespaces.keys(), ...STORE_FNS, ...BUILTIN_HELPERS,
    ];
    // the formatters before one `date()` (2026-11-20)
    if (name === 'time' || name === 'datetime') {
      report('SN201', name === 'time' ? '`time(v)` is `date(v, null, \'short\')`: one formatter for dates and times' : '`datetime(v)` is `date(v, \'medium\', \'short\')`: one formatter for dates and times', offset);
      return null;
    }
    if (scope.component?.outer.has(name)) {
      report('SN201', `\`${name}\` is not defined in component \`<${scope.component.name}>\`, which sees only its props, its own state and the page's resources and helpers`, offset,
        `add \`${name}\` to \`data-sn-props\` and pass it from the caller: \`data-sn-with="{ ${name}: ${name} }"\``);
      return null;
    }
    // the two slips this message meets most: a row's field without its loop variable, and a fixed name written bare
    const row = scope.loops.length ? scope.loops[scope.loops.length - 1]!.name : null;
    const parts = [
      ...(row ? [`a row's field is read through its loop variable: \`${row}.${name}\``] : []),
      ...(mode === 'value' && !suggest(name, candidates) ? [`a fixed name is a string: \`'${name}'\``] : []),
    ];
    const hint = parts.length ? parts.join('; ') : undefined;
    report('SN201', `\`${name}\` is not defined here.${didYouMean(name, candidates)}`, offset, hint);
    void member;
    return null;
  }

  function emitName(name: string, res: Resolved, sid?: number): string {
    switch (res.kind) {
      case 'local': case 'global': case 'helper': return name;
      case 'loop': return `$.${res.entry.rt ?? name}`;
      // a plain path needs no parentheses: the same expression is then the same function, wherever a prop inlines it
      // (`pasted` adds them where the text after it would join it: a number before a `.`)
      case 'let': return /^[\w$]+(\.[\w$]+)*$/.test(res.entry.code) ? res.entry.code : `(${res.entry.code})`;
      case 'state': return `$.$s${sid}.${name}`;
      case 'resource': return `$.$r.${name}`;
      case 'magic': return `$.${name}`;
      case 'const': return res.code;
      case 'store': {
        // `emit()` is marked with the level of the markup it is written in (the page's, a layout's: 0)
        return name === 'emit' ? `$.$f.emitAt(${opts.onTag ?? scope.component?.level ?? 0})` : `$.$f.${name}`;
      }
      case 'payload': return '$.$p';
      case 'ns': return name;
    }
  }

  /**
   * A let's code put where the source has a name (`end`: the name's end). A plain path or a literal goes in bare, so
   * that precedence never matters; the one place where the text after it changes how it reads is a `.` right after
   * an integer (`n.toFixed()` with `n: 1` is not `1.toFixed()`, which does not parse): there it is in parentheses.
   */
  function pasted(text: string, end: number): string {
    return src[end] === '.' && /^\d[\d_]*$/.test(text) ? `(${text})` : text;
  }

  function basePath(name: string, res: Resolved): { segs: string[] | null; resource: string | null } {
    switch (res.kind) {
      case 'state': return { segs: [`$s${res.sid}`, name], resource: null };
      case 'resource': return { segs: ['$r', name], resource: name };
      case 'magic':
        return name === '$el' || name === '$event' || name === '$result' || name === '$error'
          ? { segs: null, resource: null } : { segs: [name], resource: null };
      case 'loop':
        return { segs: res.entry.alias ? [...res.entry.alias] : null, resource: res.entry.resource };
      case 'local':
        return { segs: res.info.alias ? [...res.info.alias] : null, resource: res.info.resource };
      case 'let': return { segs: null, resource: res.entry.resource };
      default: return { segs: null, resource: null };
    }
  }

  /** `$slot.<key>` in a fill: the value the placement passes for `key`, or null for anything else. */
  function slotMember(n: Node, locals: Locals): LetEntry | null {
    if (n.type !== 'MemberExpression' || !scope.slot) return null;
    const m = n as acorn.MemberExpression & Node;
    if (m.object.type !== 'Identifier' || m.object.name !== '$slot' || locals.has('$slot')) return null;
    const key = !m.computed && m.property.type === 'Identifier' ? m.property.name : m.computed && m.property.type === 'Literal' ? String((m.property as acorn.Literal).value) : null;
    return key === null ? null : scope.slot.members.get(key) ?? null;
  }

  /** Static path of an Identifier/MemberExpression chain; null if the leftmost object is not an identifier. */
  function chainPath(n: Node, locals: Locals): ChainPath | null {
    const props: Array<string> = [];
    let cur: Node = n;
    while (cur.type === 'MemberExpression' && !slotMember(cur, locals)) {
      const m = cur as acorn.MemberExpression & Node;
      if (!m.computed && m.property.type === 'Identifier') props.unshift(m.property.name);
      else if (m.computed && m.property.type === 'Literal') props.unshift(String((m.property as acorn.Literal).value));
      else if (m.computed && m.property.type === 'Identifier') {
        const pn = m.property.name;
        const loop = !locals.has(pn) && !opts.payload ? [...scope.loops].reverse().find((l) => l.name === pn) : undefined;
        props.unshift(loop && loop.kind === 'index' ? `{${pn}}` : '*');
      } else props.unshift('*');
      cur = m.object as Node;
    }
    if (cur.type === 'ChainExpression') return chainPath((cur as acorn.ChainExpression).expression as Node, locals);
    const member = slotMember(cur, locals);
    if (member) return { root: '$slot', res: { kind: 'let', entry: member }, segs: null, resource: member.resource, props };
    if (cur.type !== 'Identifier') return null;
    const name = (cur as acorn.Identifier).name;
    const res = resolveQuiet(name, locals);
    if (!res) return null;
    const base = basePath(name, res);
    const segs = base.segs ? [...base.segs, ...props] : null;
    // `list[i]` where `i` indexes that same list is the row's own element: use its row placeholder,
    // which the runtime may skip on structure changes (reconcile handles index moves)
    segs?.forEach((seg, k) => {
      const loop = seg[0] == '{' ? [...scope.loops].reverse().find((l) => l.kind == 'index' && `{${l.name}}` == seg) : undefined;
      if (loop?.of && loop.of.length == k + 1 && loop.of.slice(0, k).join('.') == segs.slice(0, k).join('.')) segs[k] = loop.of[k]!;
    });
    return { root: name, res, segs, resource: base.resource, props };
  }

  /** what a name is in a resource reference: a resource, a let that names resources, or neither */
  function lookRef(nm: string, locals: Locals): 'resource' | LetEntry | null {
    const res = resolveQuiet(nm, locals);
    // a name nothing defines: taken as a resource, so it is reported as an undeclared one, with the suggestion;
    // in an `<sn-event>` handler, where bare names are payload fields, a resource's name is the resource here
    if (!res || res.kind === 'resource' || (res.kind === 'payload' && page.resources.has(nm))) return 'resource';
    return res.kind === 'let' ? res.entry : null;
  }

  /**
   * The pieces of a value (`Piece`): which of the page's objects it may hold, and where. Primitives, fresh values
   * and DOM nodes hold none; a path holds the object there; anything the compiler cannot follow (a helper's result,
   * a let, a component event's detail, a function) holds an untraceable one.
   */
  function classify(e: Node, locals: Locals): Piece[] {
    /** a value the compiler cannot follow, with what it is: a page object, any of them */
    const opaque = (what: string, n: Node = e): Piece[] => [{ sub: [], src: null, why: `\`${src.slice(n.start, n.end).replace(/\s+/g, ' ').slice(0, 60)}\` is ${what}` }];
    const union = (...xs: Node[]) => xs.flatMap((x) => classify(x, locals));
    // a helper's result holds fresh values, or objects found in its arguments, at any depth (docs/spec.md, Aliases)
    const helperResult = (args: Node[]): Piece[] => args.flatMap((a) => (a.type === 'SpreadElement' ? contentsOf(classify(a.argument as Node, locals)) : a.type === 'ArrowFunctionExpression' ? returned(a, opaque('a callback\'s argument', a)) : classify(a, locals))
      .map((p) => ({ sub: ['**'], src: p.src && [...p.src, '**'], ...(p.src ? { why: src.slice(e.start, e.end).replace(/\s+/g, ' ').slice(0, 80) } : p.why ? { why: p.why } : {}) })));
    /** what a callback returns, its first parameter standing for an element of `recv`, the second for its index */
    const returned = (fn: Node | undefined, recv: Piece[]): Piece[] => {
      if (!fn || fn.type !== 'ArrowFunctionExpression' || fn.body.type === 'BlockStatement') return opaque('what a callback with a block body returns', fn ?? e);
      const one = recv.length === 1 && !recv[0]!.sub.length ? recv[0]!.src : null;
      const inner = new Map(locals);
      for (const [i, x] of (fn.params as Node[]).entries()) {
        if (x.type !== 'Identifier') return opaque('a destructured callback parameter', x);
        // over a list that is no path (`visible(xs).map((x) => …)`): what an element of it, or it, may hold
        inner.set(x.name, i === 0 ? { alias: one && [...one, '*'], resource: null, ...(!one ? { pieces: elementPieces(recv) } : {}) } : i === 1 ? { alias: null, resource: null, prim: true } : { alias: one, resource: null, ...(!one ? { pieces: recv } : {}) });
      }
      return classify(fn.body as Node, inner);
    };
    switch (e.type) {
      case 'Literal': case 'TemplateLiteral': case 'BinaryExpression': case 'UnaryExpression': case 'UpdateExpression': return [];
      case 'ParenthesizedExpression': return classify(e.expression as Node, locals);
      case 'ChainExpression': return classify(e.expression as Node, locals);
      case 'SequenceExpression': return classify((e.expressions as Node[]).at(-1)!, locals);
      case 'AssignmentExpression': return classify(e.right as Node, locals);
      case 'ConditionalExpression': return union(e.consequent as Node, e.alternate as Node);
      case 'LogicalExpression': return union(e.left as Node, e.right as Node);
      case 'ArrayExpression': return (e.elements as Array<Node | null>).flatMap((x) => (!x ? [] : x.type === 'SpreadElement'
        ? contentsOf(classify(x.argument as Node, locals)).map((p) => ({ sub: ['*', ...p.sub.slice(1)], src: p.src, ...(p.why ? { why: p.why } : {}) }))
        : classify(x, locals).map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) }))));
      case 'ObjectExpression': return (e.properties as any[]).flatMap((x): Piece[] => {
        if (x.type === 'SpreadElement') return contentsOf(classify(x.argument as Node, locals));
        const key = !x.computed && x.key.type === 'Identifier' ? x.key.name : !x.computed && x.key.type === 'Literal' ? String(x.key.value) : '*';
        return x.kind !== 'init' || x.method ? opaque('a method or accessor', x).map((p) => ({ sub: [key], src: p.src, ...(p.why ? { why: p.why } : {}) })) : classify(x.value as Node, locals).map((p) => ({ sub: [key, ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) }));
      });
      case 'NewExpression': return e.callee.type === 'Identifier' && /^(Date|URL|URLSearchParams|RegExp|Error|TypeError|RangeError)$/.test(e.callee.name) ? [] : opaque('a new object of a class the compiler does not know');
      case 'Identifier': case 'MemberExpression': {
        const cp = chainPath(e, locals);
        if (cp?.segs && (cp.res.kind === 'state' || cp.res.kind === 'loop' || cp.res.kind === 'local' || cp.res.kind === 'resource' || cp.res.kind === 'magic')) return [{ sub: [], src: cp.segs }];
        if (cp?.res.kind === 'magic') {
          if (cp.root === '$event') {
            if (cp.props[0] && (EVENT_NATIVE.has(cp.props[0]) || (cp.props[0] === 'detail' && opts.freshDetail))) return [];
            if (opts.domEvent) return [{ sub: [], src: [`@dom:${opts.domEvent}`, ...cp.props] }];
            if (opts.eventName && cp.props[0] === 'detail') return [{ sub: [], src: [`@evn:${opts.eventName}`, ...cp.props.slice(1)] }];
            return opaque(cp.props[0] === 'detail' ? 'an event\'s detail' : 'the event');
          }
          // the action's response, an error, the element: never the page's state
          return [];
        }
        if (e.type === 'Identifier' && /^(undefined|NaN|Infinity)$/.test(e.name) && !locals.has(e.name)) return [];
        if (cp?.res.kind === 'local' && cp.res.info.prim) return [];
        // a let, a loop's index or item over a list that is no state path, a callback's parameter over one: what its value
        // may hold, read through the member chain
        if (cp?.res.kind === 'loop' && cp.res.entry.kind === 'index') return [];
        if (cp && !cp.segs) {
          const ps = cp.res.kind === 'let' ? cp.res.entry.pieces : cp.res.kind === 'loop' ? cp.res.entry.pieces : cp.res.kind === 'local' ? cp.res.info.pieces : undefined;
          if (ps) return memberPieces(ps, cp.props);
        }
        // a global, a constant (inlined, a new value at each evaluation), the server's payload: none of the page's objects
        if (cp && (cp.res.kind === 'global' || cp.res.kind === 'const' || cp.res.kind === 'payload')) return [];
        if (e.type === 'MemberExpression' && !cp) {
          // a member of a value that is no path (`find(xs, id).items`): the pieces under that member. A piece anywhere
          // below the value (`**`: what a helper returns of its argument, `pick(ys)`) may be the member or below it: it stays
          const prop = !e.computed && e.property.type === 'Identifier' ? e.property.name : e.computed && e.property.type === 'Literal' ? String(e.property.value) : '*';
          return classify(e.object as Node, locals).flatMap((p) => (!p.sub.length ? [{ sub: [], src: p.src && [...p.src, prop], ...(p.why ? { why: p.why } : {}) }]
            : p.sub[0] === '**' ? [p] : p.sub[0] === '*' || prop === '*' || p.sub[0] === prop ? [{ sub: p.sub.slice(1), src: p.src, ...(p.why ? { why: p.why } : {}) }] : []));
        }
        return opaque(cp?.res.kind === 'let' ? 'a `data-sn-let`' : cp?.res.kind === 'loop' ? (cp.res.entry.kind === 'index' ? 'a loop index' : 'an item of a list that is no state path') : cp?.res.kind === 'local' ? 'a callback\'s parameter over a list that is no path' : 'a value the compiler cannot follow');
      }
      case 'CallExpression': {
        const callee = (e.callee.type === 'ChainExpression' ? e.callee.expression : e.callee) as Node;
        const args = e.arguments as Node[];
        if (callee.type === 'Identifier' && !locals.has(callee.name)) {
          if (FRESH_CALLS.has(callee.name) || BUILTIN_HELPERS.includes(callee.name) || STORE_FNS.includes(callee.name)) return [];
          return resolveQuiet(callee.name, locals)?.kind === 'helper' ? helperResult(args) : opaque(`the result of \`${callee.name}()\``);
        }
        if (callee.type === 'MemberExpression') {
          const m = callee as acorn.MemberExpression & Node;
          const method = !m.computed && m.property.type === 'Identifier' ? m.property.name : null;
          if (m.object.type === 'Identifier' && page.namespaces.has(m.object.name) && !locals.has(m.object.name)) return helperResult(args);
          if (m.object.type === 'Identifier' && !locals.has(m.object.name) && (resolveQuiet(m.object.name, locals)?.kind ?? 'global') === 'global') {
            const o = m.object.name;
            if (FRESH_STATICS.has(o) && !(o === 'JSON' && method !== 'parse' && method !== 'stringify') || FRESH_STATICS.has(`${o}.${method}`)) return o === 'Number' || o === 'Math' || o === 'JSON' || o === 'Date' || o === 'Intl' || method === 'isArray' || method === 'keys' ? [] : opaque(`the result of \`${o}.${method}()\``);
            if (o === 'Object' && (method === 'values' || method === 'entries') && args[0]) return contentsOf(classify(args[0], locals)).map((p) => ({ sub: method === 'entries' ? ['*', '*', ...p.sub.slice(1)] : p.sub, src: p.src, ...(p.why ? { why: p.why } : {}) }));
            if (o === 'Array' && method === 'from' && args[0] && args.length === 1) return contentsOf(classify(args[0], locals));
            if (o === 'Array' && method === 'from' && args[0] && args.length === 2) return returned(args[1], classify(args[0], locals)).map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) }));
            if (o === 'Array' && method === 'of') return args.flatMap((a) => classify(a, locals).map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) })));
            return opaque(`the result of \`${o}.${method}()\``);
          }
          if (method && FRESH_METHODS.has(method)) return [];
          const recv = method ? classify(m.object as Node, locals) : opaque('a computed member');
          if (method && SELF_METHODS.has(method)) return recv;
          if (method && ELEMENT_METHODS.has(method)) return recv.flatMap((p) => (!p.sub.length ? [{ sub: [], src: p.src && [...p.src, '*'], ...(p.why ? { why: p.why } : {}) }] : [{ sub: p.sub.slice(1), src: p.src, ...(p.why ? { why: p.why } : {}) }]));
          if (method && ELEMENTS_METHODS.has(method)) {
            const extra = method === 'concat' ? args.flatMap((a) => contentsOf(classify(a, locals)).concat(classify(a, locals).map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) }))))
              : method === 'with' && args[1] ? classify(args[1], locals).map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) })) : [];
            return [...contentsOf(recv), ...extra];
          }
          if (method === 'map' || method === 'flatMap') {
            const out = returned(args[0], recv);
            return [...out.map((p) => ({ sub: ['*', ...p.sub], src: p.src, ...(p.why ? { why: p.why } : {}) })), ...(method === 'flatMap' ? out : [])];
          }
          // `reduce`, an unknown method: anything
          return opaque(`the result of \`${method ?? 'a computed method'}()\``);
        }
        return opaque('the result of a call');
      }
      default: return opaque('a value the compiler cannot follow');
    }
  }

  /**
   * The object literals in a state field's initial value, at any depth, and those in its array literals (merged, for
   * the array's element type): the check's `State<T, M>` widens a field of them that starts as `null`, `undefined`
   * or `[]`, as at the top. A value cast with a JSDoc type (`/** @type {T} *\/ ({ … })`) is not one: it keeps its type.
   */
  function literalShape(e: Node): Shape | null {
    if (/\*\/\s*\(\s*$/.test(src.slice(0, e.start))) return null;
    if (e.type === 'ObjectExpression') {
      const keys = new Map<string, Shape>();
      for (const p of e.properties) {
        if (p.type !== 'Property' || p.computed) continue;
        const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null;
        const s = key === null ? null : literalShape(p.value as Node);
        if (s && !keys.has(key!)) keys.set(key!, s);
      }
      return { keys };
    }
    if (e.type === 'ArrayExpression') {
      let of: Shape | null = null;
      for (const x of e.elements) {
        const s = x && x.type !== 'SpreadElement' ? literalShape(x as Node) : null;
        if (s) of = of ? mergeShape(of, s) : s;
      }
      return of && { of };
    }
    return null;
  }
  function nestedOf(e: Node): { nested?: string } {
    const s = literalShape(e);
    return s ? { nested: shapeText(s) } : {};
  }

  /** whether a value is surely a primitive (a number, a string, a boolean, null): a field only ever given those holds no object */
  function isPrim(e: Node): boolean {
    switch (e.type) {
      case 'Literal': return !('regex' in e && e.regex);
      case 'TemplateLiteral': case 'BinaryExpression': case 'UnaryExpression': case 'UpdateExpression': return true;
      case 'ParenthesizedExpression': case 'ChainExpression': return isPrim(e.expression as Node);
      case 'SequenceExpression': return isPrim((e.expressions as Node[]).at(-1)!);
      case 'AssignmentExpression': return e.operator === '=' || e.operator === '||=' || e.operator === '&&=' || e.operator === '??=' ? isPrim(e.right as Node) : true;
      case 'ConditionalExpression': return isPrim(e.consequent as Node) && isPrim(e.alternate as Node);
      case 'LogicalExpression': return isPrim(e.left as Node) && isPrim(e.right as Node);
      case 'Identifier': return /^(undefined|NaN|Infinity)$/.test(e.name);
      case 'MemberExpression': {
        const prop = !e.computed && e.property.type === 'Identifier' ? e.property.name : null;
        if (prop === 'length') return true;
        const cp = chainPath(e, new Map());
        return cp?.root === '$event' && cp.res.kind === 'magic' && /^(value|checked|valueAsNumber|selectedIndex|key|code|type|clientX|clientY|pageX|pageY|deltaX|deltaY|altKey|ctrlKey|metaKey|shiftKey)$/.test(cp.props.at(-1) ?? '');
      }
      case 'CallExpression': {
        const c = (e.callee.type === 'ChainExpression' ? e.callee.expression : e.callee) as Node;
        if (c.type === 'Identifier') return /^(String|Number|Boolean|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|decodeURIComponent|encodeURI|decodeURI)$/.test(c.name) || BUILTIN_HELPERS.includes(c.name);
        if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier') return false;
        const m = c.property.name, o = c.object.type === 'Identifier' ? c.object.name : null;
        if (o === 'Math' || (o === 'Date' && m === 'now') || (o === 'JSON' && m === 'stringify') || (o === 'Number' && m !== 'prototype') || (o === 'Array' && m === 'isArray')) return true;
        return FRESH_METHODS.has(m) && !/^(split|match|matchAll|keys|exec)$/.test(m);
      }
      default: return false;
    }
  }
  /** the state field a path is in (`$s0.x`), when it is in one */
  const fieldOf = (segs: string[] | null) => (segs && /^\$s\d+$/.test(segs[0]!) && segs.length >= 2 ? `${segs[0]}.${segs[1]}` : null);
  const holdsObject = (segs: string[] | null) => { const f = fieldOf(segs); if (f) (page.objectFields ??= new Set()).add(f); };

  /** records that the object at each of `t`'s pieces may be the one at its source (docs/spec.md, Aliases) */
  function alias(t: string[] | null, ps: Piece[]) {
    if (!t || !ps.length) return;
    const list = (page.aliases ??= []);
    for (const p of ps) list.push({ t: wild([...t, ...p.sub]), s: p.src && wild(p.src), ...aliasNote(p) });
  }
  const mutation = (w: string) => { (page.mutated ??= new Set()).add(w); return w; };

  /** Resolution without diagnostics, for chains already resolved by the walker. */
  function resolveQuiet(name: string, locals: Locals): Resolved | null {
    const saved = opts.report;
    const savedOk = ok;
    const savedEl = usesEl;
    opts.report = () => {};
    try { return resolve(name, locals, 0); } finally { opts.report = saved; ok = savedOk; usesEl = savedEl || usesEl; }
  }

  function addDep(segs: string[] | null) {
    if (!segs) return;
    // `$meta.<name>.<field>`: validate resource and field
    if (segs[0] === '$meta') {
      if (segs.length < 2 || segs[1] === '*') { deps.add('$meta'); return; }
      deps.add(segs.slice(0, 3).join('.'));
      return;
    }
    deps.add(segs.join('.'));
  }

  const metaSeen = new Map<Node, Array<{ name: string; at: number }> | null>();
  /** `$meta[key]` with a key whose resource names can be listed: those names (null otherwise) */
  function metaNames(n: Node, locals: Locals): Array<{ name: string; at: number }> | null {
    let cur: Node = n;
    for (;;) {
      if (cur.type === 'ChainExpression') cur = cur.expression as Node;
      else if (cur.type === 'MemberExpression' && !(cur.object.type === 'Identifier' && cur.object.name === '$meta')) cur = cur.object as Node;
      else break;
    }
    if (cur.type !== 'MemberExpression' || !cur.computed || cur.property.type === 'Literal') return null;
    // asked once per member of the chain and for its dependencies: worked out (and reported) once
    if (metaSeen.has(cur)) return metaSeen.get(cur)!;
    const names = metaKey(cur, locals);
    metaSeen.set(cur, names);
    return names;
  }

  function metaKey(cur: acorn.MemberExpression & Node, locals: Locals): Array<{ name: string; at: number }> | null {
    const lets: LetEntry[] = [];
    const names = refNames(cur.property, (nm) => lookRef(nm, locals), lets);
    if (names === 'string') {
      const text = src.slice(cur.property.start, cur.property.end);
      report('SN301', `\`$meta[…]\` takes the resource, not its name: \`$meta[${text}]\` is \`$meta[${text.replace(/(['"`])([A-Za-z_$][\w$]*)\1/g, '$2')}]\``, cur.property.start);
      return null;
    }
    if (names) { nameLets.push(...lets); nameLeaves(names); }
    return names;
  }

  function checkMeta(n: acorn.MemberExpression & Node, locals: Locals) {
    const cp = chainPath(n, locals);
    // `checkMeta` runs for each member of the chain: the key is checked by the member on `$meta`, the field by the
    // member that names it, and the members after it (`.loadedAt.getTime`) have nothing to check
    if (!cp || cp.root !== '$meta' || cp.res.kind !== 'magic' || !cp.segs || cp.segs.length > 3) return;
    const [, key, field] = cp.segs;
    // a computed key is checked for each name it can take, when they can be listed
    const names = key === '*' ? metaNames(n, locals) : key ? [{ name: key, at: n.start }] : null;
    for (const { name: rname, at } of names ?? []) {
      const r = page.resources.get(rname);
      if (!r) {
        // reported once, by the member right on `$meta` (`checkMeta` runs for each member of the chain)
        if (!field) report('SN301', `resource \`${rname}\` is not declared on this page.${didYouMean(rname, page.resources.keys())}`, at);
        continue;
      }
      r.used = true;
      if (field && field !== '*') {
        if (field === 'pending') {
          report('SN303', `\`$meta.${rname}.pending\` is gone: an element shows its own request with \`aria-busy\` (\`[aria-busy=true]\` in CSS), optimistic or not`, n.start);
        } else if (!META_FIELDS.includes(field)) {
          report('SN303', `\`$meta.${rname}.${field}\` is not a status field.${didYouMean(field, META_FIELDS)}`, n.start);
        } else if (PAGE_FIELDS.includes(field) && !r.paginate) {
          report('SN303', `\`$meta.${rname}.${field}\` is a pagination field, but \`${rname}\` has no \`paginate\``, n.start);
        } else if (field === 'live' && !page.fed.has(rname)) {
          report('SN516', `\`$meta.${rname}.live\` is always \`null\`: no \`<sn-event resource="${rname}">\` on this page feeds \`${rname}\``, n.start, `add an \`<sn-event>\` for \`${rname}\` to the \`<sn-sync>\`, or remove this`);
        } else if (field === 'page' && r.paginate !== 'numbered' && !r.jumps) {
          report('SN303', `\`$meta.${rname}.page\` exists only on a numbered list (\`paginate="{ numbered: true, … }"\`), or a keyset list with \`jump: true\``, n.start);
        }
      }
    }
  }

  // ---- walking
  function ident(n: acorn.Identifier & Node, locals: Locals, shorthand = false) {
    const leaf = nameNodes.get(n);
    if (leaf) {
      if (leaf.let) for (const d of leaf.let.nameDeps ?? []) deps.add(d);
      edits.push({ start: n.start, end: n.end, text: leaf.let ? `(${leaf.let.nameCode})` : JSON.stringify(leaf.name) });
      return;
    }
    const res = resolve(n.name, locals, n.start);
    if (!res) return;
    if (res.kind === 'ns') {
      report('SN206', `namespace \`${n.name}\` must be used as \`${n.name}.<member>()\``, n.start);
      return;
    }
    if (res.kind === 'helper' && BUILTIN_HELPERS.includes(n.name) && !page.helpers.has(n.name)) page.usedHelpers.add(n.name);
    else if (res.kind === 'helper') { page.usedHelpers.add(n.name); lazyUse(n.name, n.name, n.start); }
    let sid: number | undefined;
    if (res.kind === 'state') sid = res.sid;
    if (res.kind === 'loop' && res.entry.kind === 'index') usesIndex = true;
    if (res.kind === 'let') {
      // the inlined expression reads what the let reads
      for (const d of res.entry.deps) deps.add(d);
      if (res.entry.usesEl) usesEl = true;
      if (res.entry.usesIndex) usesIndex = true;
    }
    const text = res.kind === 'let' ? pasted(emitName(n.name, res, sid), n.end) : emitName(n.name, res, sid);
    if (text !== n.name || shorthand) edits.push({ start: n.start, end: n.end, text: shorthand ? `${n.name}: ${text}` : text });
  }

  function declareParams(params: acorn.Pattern[], locals: Locals, info: LocalInfo | null): Locals {
    const next = new Map(locals);
    params.forEach((p, i) => {
      const names: string[] = [];
      collectPattern(p as Node, names, next);
      for (const nm of names) next.set(nm, i === 0 && p.type === 'Identifier' && info ? info : { alias: null, resource: info?.resource ?? null });
    });
    return next;
  }

  function collectPattern(p: Node, out: string[], locals: Locals) {
    switch (p.type) {
      case 'Identifier': out.push(p.name); break;
      case 'ObjectPattern':
        for (const prop of p.properties) {
          if (prop.type === 'RestElement') collectPattern(prop.argument as Node, out, locals);
          else { if (prop.computed) visit(prop.key as Node, locals); collectPattern(prop.value as Node, out, locals); }
        }
        break;
      case 'ArrayPattern': for (const el of p.elements) if (el) collectPattern(el as Node, out, locals); break;
      case 'RestElement': collectPattern(p.argument as Node, out, locals); break;
      case 'AssignmentPattern': collectPattern(p.left as Node, out, locals); visit(p.right as Node, locals); break;
      default: report('SN401', `unsupported parameter pattern`, p.start);
    }
  }

  function visitFunction(fn: acorn.ArrowFunctionExpression & Node, locals: Locals, elementInfo: LocalInfo | null) {
    if (fn.async) report('SN203', '`async` functions are not allowed in expressions', fn.start);
    const inner = declareParams(fn.params, locals, elementInfo);
    visit(fn.body as Node, inner);
  }

  /**
   * A read of a build-time constant (`page.folds`) down to a primitive: the member that ends there (`post.slug` of
   * `post.slug.length`), its value's literal pasted in its place as a let's code is (`emitName`). Not the method of a
   * call (its receiver is the value), a computed key that is not a literal, a field the value does not have, a list's
   * element, or a string longer than `FOLD_STRING` (read at run time, from the embedded value, `fileJson`).
   */
  function foldOf(n: Node, locals: Locals, isCallee: boolean): { node: Node; entry: LetEntry } | null {
    const folds = page.folds;
    // (no `size` check first: a unit's recorder reads a size as every key of the map, `has` as one, stage5-a1.md)
    if (!folds) return null;
    const chain: Array<acorn.MemberExpression & Node> = [];
    let cur: Node = n;
    for (;;) {
      if (cur.type === 'ChainExpression') cur = (cur as acorn.ChainExpression).expression as Node;
      else if (cur.type === 'MemberExpression') { chain.unshift(cur as acorn.MemberExpression & Node); cur = (cur as acorn.MemberExpression).object as Node; }
      else break;
    }
    if (cur.type !== 'Identifier' || !chain.length || !folds.values.has(cur.name)) return null;
    if (resolveQuiet(cur.name, locals)?.kind !== 'resource') return null;
    let v = folds.values.get(cur.name);
    for (const m of chain) {
      if (isCallee && m === chain[chain.length - 1]) return null;
      const key = !m.computed && m.property.type === 'Identifier' ? m.property.name
        : m.computed && m.property.type === 'Literal' && (typeof m.property.value === 'string' || typeof m.property.value === 'number') ? String(m.property.value) : null;
      if (key === null || FORBIDDEN_KEYS.has(key) || !v || typeof v !== 'object' || Array.isArray(v) || !Object.prototype.hasOwnProperty.call(v, key)) return null;
      v = (v as Record<string, unknown>)[key];
      if (v !== null && typeof v === 'object') continue;
      if (!foldsInto(v)) return null;
      return { node: m, entry: { name: cur.name, code: `(${folds.literal(v)})`, deps: [], usesEl: false, usesIndex: false, resource: null } };
    }
    return null;
  }
  /** the members `foldOf` chose in this expression: `visitMemberParts` pastes the value there */
  const folded = new Map<Node, LetEntry>();

  function visitChain(n: Node, locals: Locals, isCallee: boolean) {
    const fold = foldOf(n, locals, isCallee);
    if (fold) {
      // the value is in the code: nothing to read, or to depend on; what the chain reads after it reads the literal
      folded.set(fold.node, fold.entry);
      visitMemberParts(n, locals);
      return;
    }
    // dependency of the whole chain (minus the method name when it is called)
    if (mode !== 'optimistic' || true) {
      const cp = chainPath(n, locals);
      const path = cp ? (isCallee && n.type === 'MemberExpression' ? cp.props.slice(0, -1) : cp.props) : [];
      const nestedSrc = (src: Sources | null | undefined) => src?.some((x) => x.includes('>') || x.startsWith('@')) ? src : null;
      if (cp && (cp.res.kind === 'resource' || (cp.res.kind === 'loop' && cp.res.entry.kind === 'item'))) {
        const row = cp.res.kind === 'loop' ? cp.res.entry.rt ?? cp.root : null;
        // a row of a nested list (`r in comment.replies`): about the item at its path, not a row of the resource
        const src = cp.res.kind === 'loop' ? nestedSrc(cp.res.entry.src) : null;
        if (src) {
          if (!reads.some((x) => x.row === row && x.path.join('.') === path.join('.'))) reads.push({ resource: '', row, path, src });
        } else for (const resource of cp.resource ? [cp.resource] : cp.res.kind === 'loop' ? cp.res.entry.resources ?? [] : []) {
          if (!reads.some((x) => x.resource === resource && x.row === row && x.path.join('.') === path.join('.'))) reads.push({ resource, row, path });
        }
      } else if (cp && cp.res.kind === 'let' && cp.res.entry.src?.length && /^\$\.[\w$]+(\.[\w$]+)*$/.test(cp.res.entry.code)) {
        // a prop that is a value of the scope (a caller's row, a shared definition's prop): about that item
        const row = cp.res.entry.code.slice(2), src = cp.res.entry.src;
        if (!src.some((x) => x.startsWith('!')) && !reads.some((x) => x.row === row && x.path.join('.') === path.join('.'))) reads.push({ resource: '', row, path, src });
      }
      if (cp && cp.segs) {
        const segs = isCallee && n.type === 'MemberExpression' ? cp.segs.slice(0, -1) : cp.segs;
        // `$meta[shown].hasNext` with listable names depends on `$meta.<name>.hasNext` for each
        const names = segs[0] === '$meta' && segs[1] === '*' && cp.res.kind === 'magic' ? metaNames(n, locals) : null;
        if (names) for (const c of names) addDep(['$meta', c.name, ...segs.slice(2)]);
        else addDep(segs.length ? segs : null);
      }
    }
    visitMemberParts(n, locals);
  }

  function visitMemberParts(n: Node, locals: Locals) {
    const fold = folded.get(n);
    if (fold) { edits.push({ start: n.start, end: n.end, text: emitName(fold.name, { kind: 'let', entry: fold }) }); return; }
    if (n.type === 'Identifier') return ident(n as acorn.Identifier & Node, locals);
    const member = slotMember(n, locals);
    if (member) {
      // `$slot.row`: the placement's value for `row`, inlined as a let is
      for (const d of member.deps) deps.add(d);
      if (member.usesEl) usesEl = true;
      if (member.usesIndex) usesIndex = true;
      edits.push({ start: n.start, end: n.end, text: pasted(emitName('$slot', { kind: 'let', entry: member }), n.end) });
      return;
    }
    if (n.type === 'MemberExpression' && scope.slot && !locals.has('$slot')) {
      const m = n as acorn.MemberExpression & Node;
      if (m.object.type === 'Identifier' && m.object.name === '$slot' && !m.computed && m.property.type === 'Identifier') {
        const keys = [...scope.slot.members.keys()];
        report('SN201', `\`$slot.${m.property.name}\` is not passed: the placement of \`${scope.slot.name}\` in \`<${scope.slot.component}>\` passes ${keys.length ? keys.map((k) => `\`${k}\``).join(', ') : 'nothing'}.${didYouMean(m.property.name, keys)}`, m.property.start);
        return;
      }
    }
    if (n.type === 'ChainExpression') return visitMemberParts((n as acorn.ChainExpression).expression as Node, locals);
    if (n.type !== 'MemberExpression') return visit(n, locals);
    const m = n as acorn.MemberExpression & Node;
    // a content namespace's nested id (`m.inbox.title`): the whole chain names one entry
    if (m.object.type === 'MemberExpression' && nestedMember(m, locals)) return;
    if (m.object.type === 'Identifier' && page.namespaces.has(m.object.name) && !locals.has(m.object.name)) {
      nsMember(m, locals);
      return;
    }
    if (m.object.type === 'Identifier' && m.object.name === '$meta') checkMeta(m, locals);
    else if (m.object.type === 'MemberExpression') {
      const root = leftmost(m);
      if (root?.type === 'Identifier' && root.name === '$meta') checkMeta(m, locals);
    }
    if (m.object.type === 'MemberExpression' || m.object.type === 'Identifier' || m.object.type === 'ChainExpression') visitMemberParts(m.object as Node, locals);
    else visit(m.object as Node, locals);
    if (!m.computed) {
      const pn = (m.property as acorn.Identifier).name;
      if (FORBIDDEN_KEYS.has(pn)) report('SN207', `access to \`.${pn}\` is not allowed`, m.property.start);
    } else if (m.property.type === 'Literal') {
      if (FORBIDDEN_KEYS.has(String((m.property as acorn.Literal).value))) report('SN207', `access to \`[${(m.property as acorn.Literal).raw}]\` is not allowed`, m.property.start);
    } else {
      edits.push({ start: m.property.start, end: m.property.start, text: '$k(' });
      edits.push({ start: m.property.end, end: m.property.end, text: ')' });
      visit(m.property as Node, locals);
    }
  }

  function leftmost(n: Node): Node | null {
    let cur: Node = n;
    while (cur.type === 'MemberExpression' || cur.type === 'CallExpression' || cur.type === 'ChainExpression') {
      if (cur.type === 'MemberExpression') cur = cur.object as Node;
      else if (cur.type === 'CallExpression') cur = cur.callee as Node;
      else cur = cur.expression as Node;
    }
    return cur;
  }

  /** `ns.a.b`: the entry `a.b` of a namespace that has it (a content namespace's nested ids); false when it is not one */
  function nestedMember(m: acorn.MemberExpression & Node, locals: Locals): boolean {
    const parts: string[] = [];
    let cur: Node = m;
    while (cur.type === 'MemberExpression') {
      const x = cur as acorn.MemberExpression & Node;
      if (x.computed || x.property.type !== 'Identifier') return false;
      parts.unshift((x.property as acorn.Identifier).name);
      cur = x.object as Node;
    }
    if (cur.type !== 'Identifier' || locals.has((cur as acorn.Identifier).name)) return false;
    const ns = (cur as acorn.Identifier).name, members = page.namespaces.get(ns);
    if (!members) return false;
    const id = parts.join('.');
    if (!members.has(id)) {
      // a group of ids (`m.inbox` of `m.inbox.title`) or a typo in one: named with the ids that start like it
      if ([...members].some((k) => k.includes('.'))) {
        report('SN206', `\`${ns}.${id}\` is not an entry of namespace \`${ns}\`.${didYouMean(id, [...members])}`, m.start);
        return true;
      }
      return false;
    }
    if (!page.usedNs.has(ns)) page.usedNs.set(ns, new Set());
    page.usedNs.get(ns)!.add(id);
    if (!(page.locale && ns === page.locale.messages) && !page.contentNs?.has(ns)) addDep(['$locale']);
    edits.push({ start: m.start, end: m.end, text: nsLocal(ns, id) });
    return true;
  }

  function nsMember(m: acorn.MemberExpression & Node, _locals: Locals) {
    const ns = (m.object as acorn.Identifier).name;
    if (m.computed) {
      report('SN206', `namespace members must be named literally; \`${ns}[…]\` is refused. Put a dynamic choice in a helper`, m.start);
      return;
    }
    const member = (m.property as acorn.Identifier).name;
    const members = page.namespaces.get(ns)!;
    if (!members.has(member)) {
      report('SN206', `\`${ns}.${member}\` is not exported by namespace \`${ns}\`.${didYouMean(member, members)}`, m.start);
      return;
    }
    if (!page.usedNs.has(ns)) page.usedNs.set(ns, new Set());
    page.usedNs.get(ns)!.add(member);
    lazyUse(`${ns}$${member}`, `${ns}.${member}`, m.start);
    // a message in a page built in one language is that language's text: no dependency
    if (!(page.locale && ns === page.locale.messages) && !page.contentNs?.has(ns)) addDep(['$locale']);
    edits.push({ start: m.start, end: m.end, text: nsLocal(ns, member) });
  }

  /** a helper of a module that reaches a lazy package, outside a let or a prop: SN324 */
  function lazyUse(key: string, text: string, at: number) {
    if (opts.waits || !page.lazy?.has(key)) return;
    report('SN324', `\`${text}\` is declared in a module that reaches a lazy package, which loads when first needed: only a \`data-sn-let\` entry or a prop can wait for it`, at,
      `name the value in a \`data-sn-let\` (\`data-sn-let="{ doc: ${text}(…) }"\`) and read the name: it is \`undefined\` until the module has loaded`);
  }

  /**
   * A write through a callback parameter that stands for "any element" (`data.forEach(row => row.x = 1)`)
   * records the element at runtime: the expression is wrapped in `$.$m(row, …)` and its `*` becomes `~`,
   * so only rows holding a marked element re-evaluate.
   */
  function track(cp: ChainPath, segs: string[], expr: Node): string[] {
    const alias = cp.res.kind === 'local' ? cp.res.info.alias : null;
    if (!alias || alias[alias.length - 1] !== '*' || segs[alias.length - 1] !== '*') return segs;
    edits.push({ start: expr.start, end: expr.start, text: `$.$m(${cp.root}, ` }, { start: expr.end, end: expr.end, text: ')' });
    return segs.map((x, i) => (i === alias.length - 1 ? '~' : x));
  }

  /**
   * A write to `$url.<name>` (an assignment, `++`, `delete`, a method that changes it): wrapped in
   * `$.$u(name, …)` (location.ts), which normalizes the value as a reload would read it and records
   * the write for the history
   */
  function urlWrite(name: string, expr: Node) {
    page.writesUrl = true;
    edits.push({ start: expr.start, end: expr.start, text: `$.$u(${JSON.stringify(name)}, ` }, { start: expr.end, end: expr.end, text: opts.urlKind ? `, ${opts.urlKind})` : ')' });
  }

  /** `$url.<name>` tested as a condition: an error once it turns out to be a list (always truthy) */
  function urlTest(e: Node, locals: Locals) {
    if (e.type !== 'MemberExpression') return;
    const cp = chainPath(e, locals);
    if (cp?.res.kind === 'magic' && cp.root === '$url' && cp.segs?.length === 2) (page.urlWrites ??= []).push({ name: cp.segs[1]!, test: true, report: (c, m) => report(c, m, e.start) });
  }

  function writePath(target: Node, locals: Locals, at: number, expr: Node) {
    if (target.type === 'Identifier' && target.name === '$locale') {
      if (page.locale?.prefix === false) { report('SN203', `\`$locale\` is this page's language (\`${page.locale.name}\`, the messages' base): a page has one language, chosen at build. For a page in each language, turn on \`sinter({ localePrefix: true })\` and link to it: \`<a data-sn-attr="{ href: localeUrl('…') }">\``, target.start); return; }
      if (page.locale) { report('SN203', `\`$locale\` is this page's language (\`${page.locale.name}\`): with \`localePrefix\` each language is its own page. Link to it: \`<a data-sn-attr="{ href: localeUrl('…') }">\``, target.start); return; }
      writes.add('$locale');
      return;
    }
    if (target.type !== 'Identifier' && target.type !== 'MemberExpression') {
      report('SN203', 'only state variables and their properties can be assigned', at);
      return;
    }
    const cp = chainPath(target, locals);
    if (!cp) { report('SN203', 'only state variables and their properties can be assigned', at); return; }
    if (cp.res.kind === 'let' && cp.root === '$slot') {
      report('SN203', '`$slot` is what the placement passes, and cannot be assigned; change it with `merge()` on its item, or in the component', at);
      return;
    }
    if (cp.res.kind === 'let') {
      report('SN203', `\`${cp.root}\` is derived (\`data-sn-let\`) and cannot be assigned; assign the state it is computed from`, at);
      return;
    }
    if (cp.resource) {
      report('SN205', `\`${src.slice(target.start, target.end)}\` mutates a resource. Use \`merge(${src.slice(target.start, target.end).replace(/\.[^.]*$/, '')}, {…})\``, at,
        'resources are read-only in expressions; copy with structuredClone() to edit');
      return;
    }
    if (cp.res.kind === 'magic' && cp.root === '$url') {
      if (!cp.segs || cp.segs.length !== 2) { report('SN203', 'assign a parameter: `$url.<param> = …`', at); return; }
      if (page.pathParams.has(cp.segs[1]!)) { report('SN203', `\`$url.${cp.segs[1]}\` is a path parameter (\`data-sn-path\`) and read-only; link to the other URL instead`, at); return; }
      writes.add(cp.segs.join('.'));
      urlWrite(cp.segs[1]!, expr);
      return;
    }
    if (cp.res.kind === 'state' || ((cp.res.kind === 'loop' || cp.res.kind === 'local') && cp.segs)) {
      if (cp.res.kind === 'loop' && cp.segs!.length === (cp.res.entry.alias?.length ?? 0)) {
        report('SN203', `loop variable \`${cp.root}\` cannot be reassigned`, at);
        return;
      }
      writes.add(track(cp, cp.segs!, expr).join('.'));
      return;
    }
    report('SN203', `\`${src.slice(target.start, target.end)}\` cannot be assigned; only state variables, \`$url.<param>\` and \`$locale\` can`, at);
  }

  function visitCall(n: acorn.CallExpression & Node, locals: Locals) {
    const callee = (n.callee.type === 'ChainExpression' ? n.callee.expression : n.callee) as Node;
    // `axisUrl(tenants, key)`: the list names the axis, by its `src`; it is not read
    if (callee.type === 'Identifier' && (callee as acorn.Identifier).name === 'axisUrl' && page.axisUrl && !locals.has('axisUrl')) {
      const a0 = n.arguments[0] as Node | undefined, r = a0?.type === 'Identifier' && !locals.has((a0 as acorn.Identifier & Node).name) ? page.resources.get((a0 as acorn.Identifier & Node).name) : undefined;
      if (!r?.src) report('SN301', `\`axisUrl()\` takes the list of one of this page's axes (\`axisUrl(tenants, 'acme')\`, a \`<sn-resource>\` its \`data-sn-for\` on \`<html>\` is over)`, a0?.start ?? n.start);
      else { r.used = true; edits.push({ start: a0!.start, end: a0!.end, text: JSON.stringify(r.src) }); }
      ident(callee as acorn.Identifier & Node, locals);
      for (const a of n.arguments.slice(1)) visit(a as Node, locals);
      return;
    }
    pureCall(callee, n, locals);
    let elementInfo: LocalInfo | null = null;
    if (callee.type === 'MemberExpression') {
      const m = callee as acorn.MemberExpression & Node;
      const method = !m.computed && m.property.type === 'Identifier' ? m.property.name : null;
      const isNs = m.object.type === 'Identifier' && page.namespaces.has(m.object.name) && !locals.has(m.object.name);
      // (a namespace's helper, not a message of the content's: see the helper's call below)
      if (isNs && mode === 'value' && page.dev && !page.contentNs?.has((m.object as acorn.Identifier).name)) edits.push({ start: callee.start, end: callee.start, text: HELPER_MARK });
      if (!isNs) {
        const recv = chainPath(m.object as Node, locals);
        if (method && recv) {
          if (ELEMENT_CALLBACKS.has(method)) {
            elementInfo = { alias: recv.segs ? [...recv.segs, '*'] : null, resource: recv.resource };
          }
          if (!READ_ONLY.has(method)) {
            if (recv.resource && MUTATORS.has(method)) {
              report('SN205', `\`${src.slice(m.start, m.end)}()\` mutates a resource. Use \`merge(item, …)\` or copy with structuredClone()`, n.start);
            } else if (mode === 'value' && MUTATORS.has(method) && recv.segs && recv.res.kind === 'state') {
              report('SN203', `value expressions cannot change state; move \`${method}()\` to \`data-sn-on-*\``, n.start);
            } else if (mode === 'handler' && recv.segs && recv.res.kind !== 'magic' && !recv.resource) {
              // a known mutator changes the list structure (`#`), not the elements; unknown methods may change anything
              writes.add(mutation(track(recv, recv.segs, n).join('.') + (MUTATORS.has(method) ? '.#' : '')));
              holdsObject(recv.segs);
              // what it stores becomes one of the receiver's elements: an unknown method may keep it anywhere in it
              const stored = method === 'push' || method === 'unshift' || method === 'fill' || method === 'add' ? n.arguments
                : method === 'splice' ? n.arguments.slice(2) : method === 'set' ? n.arguments.slice(1) : MUTATORS.has(method) ? [] : n.arguments;
              for (const a of stored as Node[]) {
                const ps = a.type === 'SpreadElement' ? contentsOf(classify(a.argument as Node, locals)) : classify(a, locals);
                alias([...recv.segs, '*'], MUTATORS.has(method) ? ps : ps.map(() => ({ sub: [], src: null, why: `what \`${method}()\`, a method the compiler does not know, keeps of its argument` })));
              }
            } else if (mode === 'handler' && recv.segs && recv.root === '$url') {
              writes.add(recv.segs.slice(0, 2).join('.'));
              if (recv.segs[1]) urlWrite(recv.segs[1], n);
            }
          }
        }
        // `Object.assign(target, …)` and friends write to their first argument like `target.x = …` would;
        // a forbidden key named literally in an `Object.*` call reaches what `.constructor` is refused for
        if (m.object.type === 'Identifier' && m.object.name === 'Object' && !locals.has('Object') && method) {
          for (const a of n.arguments) {
            if (a.type === 'Literal' && FORBIDDEN_KEYS.has(String((a as acorn.Literal).value))) report('SN207', `\`${(a as acorn.Literal).raw}\` is not allowed as an argument of \`Object.${method}()\``, a.start);
          }
          const target = n.arguments[0];
          const cp = OBJECT_MUTATORS.has(method) && target && (target.type === 'Identifier' || target.type === 'MemberExpression') ? chainPath(target as Node, locals) : null;
          if (cp) {
            if (cp.resource) report('SN205', `\`Object.${method}(${src.slice(target!.start, target!.end)}, …)\` mutates a resource. Use \`merge(item, …)\` or copy with structuredClone()`, n.start);
            else if (cp.segs && cp.res.kind === 'state') {
              if (mode === 'value') report('SN203', `value expressions cannot change state; move \`Object.${method}()\` to \`data-sn-on-*\``, n.start);
              else if (mode === 'handler') {
                writes.add(mutation(track(cp, cp.segs, n).join('.')));
                holdsObject(cp.segs);
                if (method === 'assign') for (const a of n.arguments.slice(1) as Node[]) alias(cp.segs, contentsOf(classify(a, locals)));
                else for (const a of n.arguments.slice(1) as Node[]) alias([...cp.segs, '*'], classify(a, locals).map(() => ({ sub: [], src: null, why: `what \`Object.${method}()\` stores` })));
              }
            }
          }
        }
        // time and randomness
        if (mode === 'value' && m.object.type === 'Identifier' && !m.computed) {
          const o = m.object.name, p = (m.property as acorn.Identifier).name;
          if ((o === 'Date' && p === 'now') || (o === 'Math' && p === 'random')) {
            report('SN502', `\`${o}.${p}()\` in a binding never updates. Use \`$now\``, n.start);
          }
        }
      }
      visitChain(callee, locals, true);
    } else if (callee.type === 'Identifier') {
      const res = resolveQuiet(callee.name, locals);
      ident(callee as acorn.Identifier & Node, locals);
      if (res?.kind === 'store') storeCall(callee.name, n, locals);
      else if (res?.kind === 'helper') {
        // (a page built in one language: the locale never changes)
        if (BUILTIN_HELPERS.includes(callee.name)) {
          if (!page.locale) addDep(['$locale']);
          // `relative(v)` reads the clock: it follows `$now`, so "3 minutes ago" moves on
          if (callee.name === 'relative' && n.arguments.length < 2 && mode === 'value') { addDep(['$now']); page.usesNow = true; }
        }
        // a helper changes none of its arguments, in a handler as in a binding (docs/spec.md, Method classes; changed
        // 2026-11-27): its call writes nothing. A dev build checks it in handlers: the call goes through `$.$hc`
        // (dev.ts), which reports a change to an argument, by the argument's text
        else if (mode === 'handler' && page.dev && n.arguments.length && !edits.some((e) => e.start === callee.start)) {
          const texts = n.arguments.map((a) => src.slice(a.start, a.end));
          edits.push({ start: callee.start, end: callee.end, text: `$.$hc(${callee.name}, ${JSON.stringify(callee.name)}, ${JSON.stringify(texts)})` });
        }
        // a let or a prop is its expression at every read, so a helper in one runs again for every binding and row
        // that reads it. A dev build counts a helper's calls in values to say so (warning 38): the call is marked
        else if (mode === 'value' && page.dev) edits.push({ start: callee.start, end: callee.start, text: HELPER_MARK });
      }
    } else {
      visit(callee, locals);
    }
    for (const a of n.arguments) {
      if (a.type === 'ArrowFunctionExpression') visitFunction(a as acorn.ArrowFunctionExpression & Node, locals, elementInfo);
      else visit(a as Node, locals);
    }
  }

  /**
   * A helper changes none of its arguments (docs/spec.md, Method classes): a call that gives page data to a parameter
   * the helper's module writes into is SN214, in a binding as in a handler (helper-writes.ts finds the writes).
   */
  function pureCall(callee: Node, n: acorn.CallExpression & Node, locals: Locals) {
    if (!page.helperWrites?.size) return;
    let key: string | null = null, name = '';
    if (callee.type === 'Identifier') {
      const nm = (callee as acorn.Identifier).name;
      if (resolveQuiet(nm, locals)?.kind === 'helper' && !BUILTIN_HELPERS.includes(nm)) { key = nm; name = nm; }
    } else if (callee.type === 'MemberExpression') {
      const parts: string[] = [];
      let cur: Node = callee;
      while (cur.type === 'MemberExpression' && !(cur as acorn.MemberExpression).computed && (cur as acorn.MemberExpression).property.type === 'Identifier') {
        parts.unshift(((cur as acorn.MemberExpression).property as acorn.Identifier).name);
        cur = (cur as acorn.MemberExpression).object as Node;
      }
      if (cur.type === 'Identifier' && page.namespaces.has((cur as acorn.Identifier).name) && !locals.has((cur as acorn.Identifier).name) && parts.length) {
        key = `${(cur as acorn.Identifier).name}$${parts.join('.')}`; name = `${(cur as acorn.Identifier).name}.${parts.join('.')}`;
      }
    }
    const ws = key ? page.helperWrites.get(key) : undefined;
    if (!ws) return;
    n.arguments.forEach((a, i) => {
      const w = ws[i];
      if (!w || !pageData(a as Node, locals)) return;
      const arg = src.slice(a.start, a.end);
      report('SN214', `\`${name}()\` changes its argument \`${arg}\` (${w.what} at ${w.place}), and a helper changes none of its arguments: what the page shows of \`${arg}\` would not follow`, a.start,
        mode === 'handler'
          ? `change it in the handler with the method itself, which the compiler sees (\`tasks.sort(cmp)\`, \`ys[0].n++\`), or make \`${name}()\` return a new value and assign it (\`${arg} = ${name}(…)\`)`
          : `make \`${name}()\` return a new value (a copy: \`[...xs].sort()\`, \`{ ...o, n: 1 }\`) and change nothing it is given`);
    });
  }
  /** page data: state, a resource, a let or prop that does not read `$el`, a row's item, a callback's element of such */
  function pageData(a: Node, locals: Locals): boolean {
    if (a.type !== 'Identifier' && a.type !== 'MemberExpression' && a.type !== 'ChainExpression') return false;
    const cp = chainPath(a, locals);
    if (!cp) return false;
    const r = cp.res;
    return r.kind === 'state' || r.kind === 'resource' || (r.kind === 'loop' && r.entry.kind === 'item') || (r.kind === 'let' && !r.entry.usesEl)
      || (r.kind === 'local' && !!(r.info.alias || r.info.resource));
  }

  function storeCall(name: string, n: acorn.CallExpression & Node, locals: Locals) {
    if (mode === 'value') {
      report('SN203', `value expressions cannot call \`${name}()\`; move it to a handler`, n.start);
      return;
    }
    const first = n.arguments[0];
    if (name === 'closePopover') page.popover = true;
    // an element-less handler has no nearest dialog or form, nothing to dispatch from
    if (opts.noElement && (name === 'emit' || ((name === 'closeDialog' || name === 'closePopover') && !first))) {
      const what = name === 'closeDialog' ? 'dialog' : 'popover';
      report('SN203', `\`${name}()\` needs an element; an \`<${opts.noElement}>\` handler has none${name !== 'emit' ? `: name the ${what}, \`${name}('id')\`` : ''}`, n.start);
      return;
    }
    if (name === 'run') {
      runCall(first, n);
      return;
    }
    if (name === 'signOut' && !page.tokens) {
      report('SN347', '`signOut()` removes the tokens of the APIs that have one (`sinter({ apis: { main: { token } } })`), and no API of this app has one', n.start);
      return;
    }
    // what a merge or an upsert keeps of its argument: the item's fields may be the page's objects (docs/spec.md, Aliases)
    const value = n.arguments[1] as Node | undefined;
    if ((name === 'merge' || name === 'upsert') && first && value && value.type !== 'SpreadElement') {
      const at = first.type === 'Literal' ? ['$r', String((first as acorn.Literal).value), '*'] : chainPath(first as Node, locals)?.segs;
      const t = at ? (name === 'upsert' && first.type !== 'Literal' ? [...at, '*'] : at) : ['$r', '*', '*'];
      alias(t, name === 'merge' ? contentsOf(classify(value, locals)) : classify(value, locals));
    }
    if (name === 'merge' || name === 'remove') {
      itemCall(name, n, locals);
      return;
    }
    // what a component emits keeps the item's source: the caller's `remove($event.detail)` acts on it
    if (name === 'emit') {
      const ev = first?.type === 'Literal' && typeof first.value === 'string' ? first.value : '*';
      emits.push(ev);
      const d = n.arguments[1] as Node | undefined;
      if (d && ev !== '*') emitPieces.push({ event: ev, pieces: d.type === 'SpreadElement' ? [{ sub: [], src: null, why: 'a spread argument of `emit()`' }] : classify(d, locals) });
    }
    if (name === 'emit' && scope.component && first?.type === 'Literal' && typeof first.value === 'string' && n.arguments[1]) {
      const src = itemSource(n.arguments[1] as Node, locals);
      if (src?.length) emitted.push({ event: first.value, src });
    }
    // in a component, the events it emits are the ones `data-sn-emits` declares
    if (name === 'emit' && scope.component && scope.component.emits !== undefined) {
      const c = scope.component;
      if (!first || first.type !== 'Literal' || typeof first.value !== 'string') report('SN315', `\`emit()\` in component \`<${c.name}>\` takes the event's name as a string literal`, n.start);
      else if (!c.emits?.includes(first.value)) {
        report('SN315', c.emits ? `\`<${c.name}>\` does not declare the event \`${first.value}\`; \`data-sn-emits\` declares ${c.emits.map((e) => `\`${e}\``).join(', ') || 'none'}.${didYouMean(first.value, c.emits)}`
          : `\`<${c.name}>\` declares no events; add \`data-sn-emits="{ ${first.value}: … }"\` to its \`<template data-sn-props>\``, (first as Node).start);
      }
      return;
    }
    if (name === 'openDialog' || (name === 'closeDialog' && first)) {
      if (!first || first.type !== 'Literal' || typeof first.value !== 'string') {
        report('SN309', `\`${name}()\` takes the dialog's \`id\` as a string literal`, n.start);
      } else if (!page.dialogs.has(first.value)) {
        report('SN309', `no \`<dialog id="${first.value}">\` on this page.${didYouMean(first.value, page.dialogs)}`, first.start);
      }
      return;
    }
    if (name === 'closePopover' && first) {
      if (first.type !== 'Literal' || typeof first.value !== 'string') {
        report('SN309', '`closePopover()` takes the popover\'s `id` as a string literal', n.start);
      } else if (!page.popovers.has(first.value)) {
        report('SN309', `no element with \`popover\` and \`id="${first.value}"\` on this page.${didYouMean(first.value, page.popovers)}`, first.start);
      }
      return;
    }
    if (name === 'refresh') {
      // `refresh(a, b)`: every argument names resources
      if (!first) report('SN301', `\`refresh()\` takes resources: ${NAME_FORMS}`, n.start);
      for (const a of n.arguments) for (const c of resourcesOf(a as Node, name, locals) ?? []) refreshes.push({ name: c.name, offset: c.at });
      return;
    }
    // `upsert(c.replies, x)`: into a nested list, which the item that holds it gets as a patch
    if (name === 'upsert' && first && first.type === 'MemberExpression' && !first.computed && first.property.type === 'Identifier') {
      const owner = itemSource(first.object as Node, locals);
      if (owner?.length) {
        if (owner.some((x) => x.startsWith('!'))) { report('SN317', `\`${src.slice(first.start, first.end)}\` is a list of rows with no single source`, first.start); return; }
        for (const r of owner) if (!r.startsWith('@')) { const info = page.resources.get(r.split('>')[0]!); if (info) info.used = true; }
        const text = JSON.stringify(owner);
        if (owner.some((x) => x.startsWith('@'))) {
          srcRefs.push({ fn: 'upsert', offset: first.start, src: owner, text: src.slice(first.start, first.end) });
          edits.push({ start: first.start, end: first.start, text: `/*src*/${text}/*end*/, ` });
        } else edits.push({ start: first.start, end: first.start, text: `${text}, ` });
        edits.push({ start: (first.object as Node).end, end: first.end, text: `, ${JSON.stringify(first.property.name)}` });
        return;
      }
    }
    if (['upsert', 'page'].includes(name)) {
      const cands = first ? resourcesOf(first as Node, name, locals) : (report('SN301', `\`${name}()\` takes a resource: ${NAME_FORMS}`, n.start), null);
      if (name === 'upsert') for (const c of cands ?? []) if (!c.r.key) (page.listWrites ??= []).push({ name: c.name, fn: name, report: (code, m, h) => report(code, m, c.at, h) });
      if (!cands || name !== 'page') return;
      const target = n.arguments[1];
      const named = target?.type === 'Literal' && typeof target.value === 'string' ? target.value : null;
      // a computed target may be a direction: `sinter check` types it, the runtime refuses a number
      const computed = !!target && !named && !(target.type === 'Literal' || (target.type === 'UnaryExpression' && target.argument.type === 'Literal'));
      // each name the call may take gets the checks a literal gets; one message once
      const seen = new Set<string>();
      const once = (code: Code, message: string, at: number) => { if (!seen.has(code + message)) { seen.add(code + message); report(code, message, at); } };
      for (const { r } of cands) {
        if (!r.paginate) once('SN303', `\`${r.name}\` has no \`paginate\`; \`page()\` needs a paginated resource`, n.start);
        else if (r.paginate === 'append' && named !== 'next') once('SN304', '`append` pagination only supports `page(…, \'next\')`', target?.start ?? n.start);
        else if (r.paginate === 'keyset' && !named && !computed && !r.jumps) {
          once('SN304', 'keyset pagination cannot jump to a page number. Add `jump: true` to `paginate` if the server also accepts an offset, or use `numbered: true`', target?.start ?? n.start);
        }
      }
      if (named && !['first', 'prev', 'next', 'last'].includes(named) && !cands.some((c) => c.r.paginate === 'append')) {
        report('SN401', `\`page()\` targets are 'first', 'prev', 'next', 'last' or a page number`, target!.start);
      }
    }
  }

  /**
   * `merge(item, …)`, `remove(item)`: act on the item in the resource it came from, found by its key.
   * The compiler passes the item's sources as a first argument the runtime reads (resource names;
   * references are resolved once the page is compiled). The forms with a resource name are removed.
   */
  function itemCall(name: 'merge' | 'remove', n: acorn.CallExpression & Node, locals: Locals) {
    const args = n.arguments as Node[];
    const first = args[0];
    const literal = (a: Node | undefined) => !!a && ((a.type === 'Literal' && typeof (a as acorn.Literal).value === 'string') || (a.type === 'TemplateLiteral' && !(a as acorn.TemplateLiteral).expressions.length));
    if (literal(first) && args.length === (name === 'merge' ? 3 : 2)) {
      const rest = args.slice(1).map((a) => src.slice(a.start, a.end)).join(', ');
      report('SN317', `\`${name}()\` takes the item, not a resource name: \`${name}(${rest})\` acts on the resource the item came from`, first!.start,
        'drop the first argument; to change an item in a list other than its own, use refresh(\'name\') or leave it to write-through and server events');
      return;
    }
    if (!first) { report('SN317', `\`${name}()\` takes the item it ${name === 'merge' ? 'changes, then the fields to set' : 'removes'}`, n.start); return; }
    const sources = itemSource(first, locals);
    const text = src.slice(first.start, first.end);
    if (!sources?.length) {
      const why = first.type === 'Identifier' && (first as acorn.Identifier).name === '$result'
        ? 'with a spec, write-through already applies the response; else merge into the row `$result`\'s fields'
        : opts.payload ? 'a server event\'s payload has no source: use `<sn-event resource op>`, which names its resource'
        : /\$event\b/.test(text) ? 'an island\'s event detail has no source: change the resource in the island through the instance API, which holds its handle'
        : 'pass a row of a `data-sn-for` over a resource, an element of one (`list[0]`), a single resource, a prop that is one, or state assigned from one of those';
      report('SN317', `\`${text}\` has no source: \`${name}()\` acts on an item where it came from, and nothing says which resource \`${text}\` is an item of`, first.start, why);
      return;
    }
    const bad = sources.find((x) => x.startsWith('!'));
    if (bad) {
      report('SN317', `\`${text}\` comes from \`${bad.slice(1)}()\`, which takes more than one resource, so its rows have no single source`, first.start, 'pass one resource to the helper, or patch the item through a row of that resource');
      return;
    }
    for (const r of sources) if (!r.startsWith('@')) {
      const info = page.resources.get(r);
      if (info) info.used = true;
      // an item of a resource without `key`: the change applies to the whole value
      if (info && !info.key) (page.listWrites ??= []).push({ name: r, fn: name, report: (code, m, h) => report(code, m, first.start, h) });
    }
    itemCalls.push({ start: n.start, src: sources });
    if (sources.some((x) => x.startsWith('@'))) {
      srcRefs.push({ fn: name, offset: first.start, src: sources, text });
      edits.push({ start: first.start, end: first.start, text: `/*src*/${JSON.stringify(sources)}/*end*/, ` });
    } else edits.push({ start: first.start, end: first.start, text: `${JSON.stringify(sources)}, ` });
  }

  /** two branches' sources: both known, joined (an empty list literal has none and joins any) */
  function joined(a: Sources | null, b: Sources | null): Sources | null {
    return a && b ? [...new Set([...a, ...b])] : null;
  }

  /** The resources a list expression is: a resource, a list `data-sn-let` name, `filter`/`slice`/`toSorted` of one, a helper given one, `?:` between them. */
  function listSource(e: Node, locals: Locals): Sources | null {
    const n = e.type === 'ChainExpression' ? (e as acorn.ChainExpression).expression as Node : e;
    switch (n.type) {
      case 'Identifier': {
        const res = resolveQuiet(n.name, locals);
        if (res?.kind === 'resource') return [n.name];
        if (res?.kind === 'let') return res.entry.list ?? null;
        return null;
      }
      case 'ArrayExpression': return (n as acorn.ArrayExpression).elements.length ? null : [];
      // a nested list of an item with a source: `comment.replies`, its items found under that item at any depth
      case 'MemberExpression': {
        const member = slotMember(n, locals);
        if (member) return member.list ?? null;
        const m = n as acorn.MemberExpression & Node;
        if (m.computed || m.property.type !== 'Identifier') return null;
        const owner = itemSource(m.object as Node, locals);
        return owner?.length && !owner.some((x) => x.startsWith('!')) ? owner.map((x) => throughField(x, (m.property as acorn.Identifier).name)) : null;
      }
      case 'ConditionalExpression': return joined(listSource(n.consequent as Node, locals), listSource(n.alternate as Node, locals));
      case 'LogicalExpression': return n.operator === '&&' ? null : joined(listSource(n.left as Node, locals), listSource(n.right as Node, locals));
      case 'CallExpression': {
        const c = n.callee as Node;
        if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier' && LIST_KEEP.has(c.property.name)) return listSource(c.object as Node, locals);
        return helperSource(n as acorn.CallExpression & Node, locals);
      }
      default: return null;
    }
  }

  /** A helper's result keeps the source of the one resource (or list with a source) it takes; with more, `!<helper>`. */
  function helperSource(n: acorn.CallExpression & Node, locals: Locals): Sources | null {
    const c = n.callee as Node;
    const fn = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' && c.property.type === 'Identifier' && page.namespaces.has(c.object.name) ? `${c.object.name}.${c.property.name}` : null;
    if (!fn || (c.type === 'Identifier' && resolveQuiet(fn, locals)?.kind !== 'helper')) return null;
    const given = (n.arguments as Node[]).map((a) => listSource(a, locals)).filter((x): x is Sources => !!x && x.length > 0);
    if (given.length === 1) return given[0]!;
    return given.length > 1 ? [`!${fn}`] : null;
  }

  /** The resources an item expression is an item of (see `Sources`), or null when it has no source. */
  function itemSource(e: Node, locals: Locals): Sources | null {
    const n = e.type === 'ChainExpression' ? (e as acorn.ChainExpression).expression as Node : e;
    switch (n.type) {
      case 'Identifier': {
        const res = resolveQuiet(n.name, locals);
        if (!res) return null;
        if (res.kind === 'resource') return [n.name];
        if (res.kind === 'loop') return res.entry.kind === 'item' ? res.entry.src ?? null : null;
        if (res.kind === 'let') return res.entry.src ?? null;
        if (res.kind === 'state') return [`@$s${res.sid}.${n.name}`];
        return null;
      }
      case 'MemberExpression': {
        const member = slotMember(n, locals);
        if (member) return member.src ?? null;
        const m = n as acorn.MemberExpression & Node;
        if (m.computed) { const l = listSource(m.object as Node, locals); if (l?.length) return l; }
        if (!m.computed && m.object.type === 'Identifier' && m.object.name === '$event' && m.property.type === 'Identifier' && m.property.name === 'detail' && opts.detailSource) return [opts.detailSource];
        const cp = chainPath(m, locals);
        return cp?.res.kind === 'state' && cp.segs ? [`@${cp.segs.join('.')}`] : null;
      }
      case 'ConditionalExpression': return joined(itemSource(n.consequent as Node, locals), itemSource(n.alternate as Node, locals));
      case 'LogicalExpression': {
        if (n.operator === '&&') return itemSource(n.right as Node, locals);
        const r = n.right as Node;
        const none = r.type === 'Literal' && (r as acorn.Literal).value === null;
        return none ? itemSource(n.left as Node, locals) : joined(itemSource(n.left as Node, locals), itemSource(r, locals));
      }
      case 'CallExpression': {
        const c = n.callee as Node;
        const args = (n as acorn.CallExpression).arguments as Node[];
        // a copy keeps its key: `draft = structuredClone(c)`
        if (c.type === 'Identifier' && c.name === 'structuredClone' && args[0]) return itemSource(args[0], locals);
        if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier' && ITEM_OF.has(c.property.name)) return listSource(c.object as Node, locals);
        return helperSource(n as acorn.CallExpression & Node, locals);
      }
      default: return null;
    }
  }

  /**
   * The resources a name argument can name (`SN301` for each one not declared, and for an
   * expression whose names cannot be listed); each counts as used. Null when none.
   */
  function resourcesOf(a: Node, fn: string, locals: Locals): Array<{ name: string; at: number; r: ResourceInfo }> | null {
    const lets: LetEntry[] = [];
    const names = refNames(a, (nm) => lookRef(nm, locals), lets);
    if (names === 'string') {
      const text = src.slice(a.start, a.end), fixed = text.replace(/(['"`])([A-Za-z_$][\w$]*)\1/g, '$2');
      report('SN301', `\`${fn}()\` takes the resource, not its name: \`${text}\` is \`${fixed}\``, a.start);
      return null;
    }
    if (!names) {
      report('SN301', fn === 'refresh' ? `\`refresh()\` takes resources: ${NAME_FORMS}` : `\`${fn}()\` takes a resource: ${NAME_FORMS}`, a.start);
      return null;
    }
    nameLets.push(...lets);
    nameLeaves(names);
    const out: Array<{ name: string; at: number; r: ResourceInfo }> = [];
    for (const c of names) {
      const r = page.resources.get(c.name);
      if (!r) report('SN301', `resource \`${c.name}\` is not declared on this page.${didYouMean(c.name, page.resources.keys())}`, c.at);
      else if (!out.some((o) => o.name === c.name)) { r.used = true; out.push({ ...c, r }); }
    }
    return out.length ? out : null;
  }

  /** `run('id')`: a literal id of one element outside `data-sn-for` rows that carries an action (`SN309`) */
  function runCall(first: acorn.CallExpression['arguments'][number] | undefined, n: acorn.CallExpression & Node) {
    if (!first || first.type !== 'Literal' || typeof first.value !== 'string') {
      report('SN309', "`run()` takes the action element's `id` as a string literal", n.start);
      return;
    }
    const id = first.value, at = (first as Node).start, t = page.ids?.get(id);
    const actionIds = [...(page.ids ?? [])].filter(([, v]) => v.action).map(([k]) => k);
    if (!t) report('SN309', `no element \`id="${id}"\` on this page.${didYouMean(id, actionIds)}`, at);
    else if (!t.action) report('SN309', `\`#${id}\` has no action (\`data-sn-post\`, \`-put\`, \`-patch\`, \`-delete\` or \`data-sn-call\`); \`run()\` starts actions, not handlers`, at);
    else if (t.row) report('SN309', `\`#${id}\` is inside a \`data-sn-for\` row, so every row has it; put the action outside the list and pass the row through state`, at);
    else if (t.n > 1) report('SN309', `${t.n} elements have \`id="${id}"\`; \`run()\` needs one`, at);
    else runs.push({ id, offset: at });
  }

  function visit(n: Node, locals: Locals): void {
    // tested as a condition: a `$url` list there is always truthy (SN211)
    if (n.type === 'ConditionalExpression' || n.type === 'IfStatement') urlTest(n.test as Node, locals);
    else if (n.type === 'LogicalExpression' && n.operator !== '??') urlTest(n.left as Node, locals);
    else if (n.type === 'UnaryExpression' && n.operator === '!') urlTest(n.argument as Node, locals);
    switch (n.type) {
      case 'Identifier': {
        const res = resolveQuiet(n.name, locals);
        if (res) { const b = basePath(n.name, res); addDep(b.segs); }
        ident(n, locals);
        return;
      }
      case 'MemberExpression':
      case 'ChainExpression':
        visitChain(n, locals, false);
        return;
      case 'CallExpression':
        visitCall(n, locals);
        return;
      case 'NewExpression':
        if (mode === 'value' && n.callee.type === 'Identifier' && n.callee.name === 'Date' && n.arguments.length === 0) {
          report('SN502', '`new Date()` in a binding never updates. Use `$now`', n.start);
        }
        visit(n.callee as Node, locals);
        for (const a of n.arguments) visit(a as Node, locals);
        return;
      case 'ArrowFunctionExpression':
        visitFunction(n, locals, null);
        return;
      case 'FunctionExpression':
        report('SN203', 'use an arrow function instead of `function`', n.start);
        return;
      case 'ClassExpression':
        report('SN203', 'classes are not allowed in expressions', n.start);
        return;
      case 'AssignmentExpression': {
        if (mode !== 'handler') {
          report('SN203', mode === 'optimistic' ? '`data-sn-optimistic` may only call `merge`, `upsert`, `remove`' : 'value expressions cannot assign; move this to `data-sn-on-*`', n.start);
          return;
        }
        if (n.left.type === 'ObjectPattern' || n.left.type === 'ArrayPattern') {
          report('SN203', 'destructuring assignment is not supported in handlers', n.start);
          return;
        }
        writePath(n.left as Node, locals, n.start, n);
        // the object assigned may be one of the page's: the target is an alias of it from now on
        if (n.operator === '=' || n.operator === '||=' || n.operator === '&&=' || n.operator === '??=') {
          const cp = n.left.type === 'Identifier' || n.left.type === 'MemberExpression' ? chainPath(n.left as Node, locals) : null;
          if (cp?.segs && !cp.resource && (cp.res.kind === 'state' || cp.res.kind === 'loop' || cp.res.kind === 'local')) alias(cp.segs, classify(n.right as Node, locals));
        }
        {
          // a field given something that may be an object, or written below, holds one
          const cp = n.left.type === 'Identifier' || n.left.type === 'MemberExpression' ? chainPath(n.left as Node, locals) : null;
          if (cp?.segs && (cp.segs.length > 2 || ((n.operator === '=' || n.operator === '||=' || n.operator === '&&=' || n.operator === '??=') && !isPrim(n.right as Node)))) holdsObject(cp.segs);
        }
        visitMemberParts(n.left as Node, locals);
        visit(n.right as Node, locals);
        // a list literal written to a `$url` parameter: an error unless it is an array parameter; an
        // object, a function or an instance never: the URL holds strings
        if (n.left.type === 'MemberExpression' && /^(Array|Object|Function|ArrowFunction|Class|New)Expression$/.test(n.right.type)) {
          const cp = chainPath(n.left as Node, locals);
          if (cp?.res.kind === 'magic' && cp.root === '$url' && cp.segs?.length === 2) {
            if (n.right.type === 'ArrayExpression') (page.urlWrites ??= []).push({ name: cp.segs[1]!, list: true, report: (c, m) => report(c, m, n.start) });
            else report('SN212', `\`$url.${cp.segs[1]}\` holds a string (or a list of strings); an object cannot be written to it. Write the field you mean, such as \`$url.${cp.segs[1]} = x.id\``, n.start);
          }
        }
        // state that holds an item keeps where it came from: `sel = p` with `p` a row of `messages`
        if (n.operator === '=' && (n.left.type === 'Identifier' || n.left.type === 'MemberExpression')) {
          const cp = chainPath(n.left as Node, locals);
          const src = cp?.res.kind === 'state' && cp.segs ? itemSource(n.right as Node, locals) : null;
          if (src?.length) assigns.push({ path: cp!.segs!.join('.'), src });
        }
        return;
      }
      case 'UpdateExpression':
        if (mode !== 'handler') { report('SN203', 'value expressions cannot use `++`/`--`; move this to `data-sn-on-*`', n.start); return; }
        writePath(n.argument as Node, locals, n.start, n);
        if (n.argument.type === 'MemberExpression') holdsObject(chainPath(n.argument as Node, locals)?.segs ?? null);
        visitMemberParts(n.argument as Node, locals);
        return;
      case 'UnaryExpression':
        if (n.operator === 'delete') {
          if (mode !== 'handler') { report('SN203', 'value expressions cannot use `delete`', n.start); return; }
          writePath(n.argument as Node, locals, n.start, n);
          if (n.argument.type === 'MemberExpression') holdsObject(chainPath(n.argument as Node, locals)?.segs ?? null);
          visitMemberParts(n.argument as Node, locals);
          return;
        }
        visit(n.argument as Node, locals);
        return;
      case 'AwaitExpression':
        report('SN203', '`await` is not allowed in expressions', n.start);
        return;
      case 'ImportExpression':
        report('SN203', '`import()` is not allowed in expressions', n.start);
        return;
      case 'YieldExpression':
        report('SN203', '`yield` is not allowed in expressions', n.start);
        return;
      case 'ThisExpression':
        report('SN202', '`this` is not available in expressions; use `$el`', n.start);
        return;
      case 'MetaProperty':
        report('SN202', `\`${src.slice(n.start, n.end)}\` is not available in expressions`, n.start);
        return;
      case 'ObjectExpression':
        for (const p of n.properties) {
          if (p.type === 'SpreadElement') { visit(p.argument as Node, locals); continue; }
          if (p.computed) visit(p.key as Node, locals);
          if (p.shorthand && p.value.type === 'Identifier') {
            const res = resolveQuiet(p.value.name, locals);
            if (res) addDep(basePath(p.value.name, res).segs);
            ident(p.value as acorn.Identifier & Node, locals, true);
          } else if (p.kind !== 'init' || p.method) {
            report('SN203', 'methods and accessors are not allowed in object literals', p.start);
          } else visit(p.value as Node, locals);
        }
        return;
      case 'TaggedTemplateExpression':
        visit(n.tag as Node, locals);
        visit(n.quasi as Node, locals);
        return;
      case 'SequenceExpression':
        for (const e of n.expressions) visit(e as Node, locals);
        return;
      default:
        for (const key of Object.keys(n) as Array<keyof typeof n>) {
          if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
          const v = n[key] as unknown;
          if (Array.isArray(v)) { for (const c of v) if (c && typeof c === 'object' && 'type' in c) visit(c as Node, locals); }
          else if (v && typeof v === 'object' && 'type' in (v as object)) visit(v as Node, locals);
        }
    }
  }

  // ---- optimistic: only merge/upsert/remove calls
  function checkOptimistic(e: Node) {
    if (e.type !== 'CallExpression' || e.callee.type !== 'Identifier' || !['merge', 'upsert', 'remove'].includes(e.callee.name)) {
      report('SN204', '`data-sn-optimistic` may only call `merge`, `upsert`, `remove`', e.start, 'local state and side effects cannot be rolled back; put them in `data-sn-then`');
      return false;
    }
    return true;
  }

  // ---- objects
  let entries: ObjectEntry[] | undefined;
  const root = new Map<string, LocalInfo>();
  if (opts.object) {
    if (ast!.type !== 'ObjectExpression') {
      report('SN401', 'expected an object literal `{ … }`', 0);
      return fail();
    }
    entries = [];
    for (const p of (ast as acorn.ObjectExpression).properties) {
      if (p.type === 'SpreadElement') {
        report(opts.object === 'state' ? 'SN401' : 'SN207', 'spread (`...`) is not allowed here; list each key literally', p.start);
        continue;
      }
      let key: string;
      if (!p.computed && p.key.type === 'Identifier') key = p.key.name;
      else if (p.key.type === 'Literal' && !p.computed) key = String(p.key.value);
      else if (opts.object === 'any-keys') key = '';
      else {
        report(opts.object === 'state' ? 'SN401' : 'SN207', 'keys must be literal; computed keys are not allowed here', p.start);
        continue;
      }
      if (p.kind !== 'init' || p.method) { report('SN203', 'methods and accessors are not allowed in object literals', p.start); continue; }
      const depsBefore = new Set(deps);
      deps.clear();
      if (p.computed) visit(p.key as Node, root);
      if (p.shorthand && p.value.type === 'Identifier') {
        const res = resolveQuiet(p.value.name, root);
        if (res) addDep(basePath(p.value.name, res).segs);
        ident(p.value as acorn.Identifier & Node, root, true);
      } else visit(p.value as Node, root);
      const own = [...deps];
      for (const d of depsBefore) deps.add(d);
      entries.push({ key, code: '', deps: own, offset: p.start, literal: p.value.type === 'Literal', ...(opts.object === 'state' ? { pieces: classify(p.value as Node, root), prim: isPrim(p.value as Node), ...nestedOf(p.value as Node) } : {}) });
    }
  } else {
    if (opts.cond && body.length === 1) urlTest(body[0]!, root);
    for (const e of body) {
      if (mode === 'optimistic' && !checkOptimistic(e)) continue;
      if (mode === 'optimistic') {
        // arguments are read like values; only the call itself is allowed
        const c = e as acorn.CallExpression & Node;
        ident(c.callee as acorn.Identifier & Node, root);
        storeCall((c.callee as acorn.Identifier).name, c, root);
        for (const a of c.arguments) visit(a as Node, root);
      } else visit(e, root);
    }
  }

  // ---- codegen
  const out = applyEdits(src, edits);
  let code: string;
  if (mode === 'value' || opts.object) code = `($) => (${out})`;
  else code = `($) => {${out}\n}`;

  if (entries && opts.object) {
    // per-entry code for object literals, so bindings can write key by key
    const slice = (start: number, end: number) => applyEdits(
      src.slice(start, end),
      edits.filter((e) => e.start >= start && e.end <= end).map((e) => ({ ...e, start: e.start - start, end: e.end - start })),
    );
    let i = 0;
    for (const p of (ast as acorn.ObjectExpression).properties) {
      if (p.type === 'SpreadElement') continue;
      const entry = entries[i];
      if (!entry || entry.offset !== p.start) continue;
      let value = slice(p.value.start, p.value.end);
      if (p.shorthand) value = value.slice(value.indexOf(': ') + 2);
      entry.code = p.computed ? `($) => [${slice(p.key.start, p.key.end)}, ${value}]` : `($) => (${value})`;
      i++;
    }
  }

  let path: string[] | null = null;
  let resource: string | null = null;
  let resources: string[] | undefined;
  /** the resource an expression is rooted at (its leftmost identifier) */
  const rootResource = (e: Node): string | null => {
    const l = leftmost(e);
    if (l?.type !== 'Identifier') return null;
    const res = resolveQuiet(l.name, root);
    return res ? basePath(l.name, res).resource : null;
  };
  /** the resources a `?:`/`||`/`??` chooses between, when every branch is rooted at one */
  const choices = (e: Node): string[] | null => {
    const n = e.type === 'ParenthesizedExpression' ? (e as acorn.ParenthesizedExpression).expression as Node : e;
    if (n.type === 'ConditionalExpression') { const a = choices(n.consequent as Node), b = choices(n.alternate as Node); return a && b ? [...a, ...b] : null; }
    if (n.type === 'LogicalExpression' && (n.operator === '||' || n.operator === '??')) { const a = choices(n.left as Node), b = choices(n.right as Node); return a && b ? [...a, ...b] : null; }
    const r = n.type === 'Identifier' || n.type === 'MemberExpression' || n.type === 'ChainExpression' || n.type === 'CallExpression' ? rootResource(n) : null;
    return r ? [r] : null;
  };
  if (body.length === 1 && !opts.object) {
    const e = body[0]!;
    if (e.type === 'Identifier' || e.type === 'MemberExpression') {
      const cp = chainPath(e, root);
      if (cp) { path = cp.segs; resource = cp.resource; }
    }
    if (!resource) resource = rootResource(e);
    if (!resource) { const c = choices(e); if (c && c.length > 1) resources = [...new Set(c)]; }
  }

  // what the value is an item or a list of, for `merge()` and `remove()` through rows, lets and props
  const value = body.length === 1 && !opts.object && mode === 'value' && ok ? body[0]! : null;
  const sources = value ? { itemOf: itemSource(value, root), listOf: listSource(value, root) } : {};
  return { ok, code, inner: out, deps: [...deps].sort(), writes: [...writes].sort(), usesEl, usesIndex, entries, path, resource, ast, ...sources, ...(value ? { pieces: classify(value, root) } : {}), ...(emits.length ? { emits } : {}), ...(emitPieces.length ? { emitPieces } : {}),
    ...(nameEdits.length ? { nameEdits } : {}), ...(assigns.length ? { assigns } : {}), ...(emitted.length ? { emitted } : {}), ...(srcRefs.length ? { srcRefs } : {}), ...(itemCalls.length ? { itemCalls } : {}), ...(runs.length ? { runs } : {}), ...(refreshes.length ? { refreshes } : {}), ...(nameLets.length ? { nameLets: [...new Set(nameLets)] } : {}), ...(reads.length ? { reads } : {}), ...(resources ? { resources } : {}) };
}

export function applyEdits(src: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || (b.end - b.start) - (a.end - a.start));
  let out = src;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** the name compiled code calls a namespace's member by: `m$title`, and a nested id's parts joined by `$$` (`m$inbox$$title`) */
export const nsLocal = (ns: string, member: string) => `${ns}$${member.split('.').join('$$')}`;
