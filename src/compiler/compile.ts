
import { freshState } from '../script-values.js';
import { parseModule } from './index.js';
import { lineCol } from '../line-col.js';
/** `freshState` of a component script, by its file and text */
const SCRIPT_STATE = new Map<string, string | null>();
import { rewriteImages, sourceFile } from './images.js';
import { type ReserveTrace, Layout, PLACEHOLDER_BASE, type Reserved } from './layout.js';
import { shows } from './status-eval.js';
import { LINK_FIELDS, UNIT_NUMBERING } from './link.js';
import { holdUnit, holdWhole, placeUnits, touch, unitFallback, units2On, unitsOn, type BuildUnit, type UnitStore } from './units.js';
import { parseDocument } from './head.js';
import { minifyMarkup, type MinifyHooks } from './minify.js';
import { prune, resourceReads } from './embed-reads.js';
import * as parse5 from 'parse5';
import { freeRefs, parseExpression } from './parse.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import { type Code, type Diagnostic } from './diagnostics.js';
import { type AliasSite, nsLocal, type ComponentScope, type ExprResult, type LetEntry, type PageInfo, type Read, type Scope } from './expr.js';
import { type InlineScript, LIBRARY_LAYER, rootCss, type Member } from './components.js';
import type * as acorn from 'acorn';
import { ATTRIBUTES, ELEMENTS } from './vocabulary.js';
import { checkUnitWithParts, type CheckPartRef, type CheckUnit } from './check-unit.js';
import { signInWire, type ApiDef } from './apis.js';
import { deref, type Auth, properties, walk } from './openapi.js';
import { mapFns, templatesOf, type ActionDef, type ApplyDef, type Binding, type EarlyIR, type IR, type NodeDef, type Paginate, type PathRef, type ResourceDef, type SyncDef, type TemplateDef, type UrlTemplate } from '../ir.js';
import { firstParams, pageParams } from '../runtime/pages.js';
import { eachPath } from '../paths.js';
import { inLanguage, inPoint } from '../locales.js';

/** the built-in messages' module, and a content namespace's (as compiler/index.ts names them) */
export const isContentNsModule = (m: string) => m.startsWith('sinter:content/');
import { pagePaths } from '../page-paths.js';
import { proc } from './proc.js';
import { isElement, attr, findHead, setAttr, detach, findBody, hasBase, type P5Element, type P5Node, type P5Template, type P5Parent } from './dom.js';
import { basename, dirname, resolvePath } from './file-paths.js';
import { preconnects, localSignIn, requestUrl } from './url-code.js';
import { condOf, fieldsOnly, failsFirst, reads, literalLang, samePage, type HrefPrefix } from './expr-queries.js';
import { readsParam, URL_READ, memberNames, namesIn, stateReaders, bodyOf, makeCode, findCode } from './code-text.js';
import { jsLiteral, pickFields } from './plain-data.js';
import { writeFirstPaint, FOLDED, type ConstantWrite } from './first-paint.js';
import { type RowRec, type RowLayout } from './row-program.js';
import type { CompileLibrary, CompiledParts, CompileOptions, PageHead, RuntimeReason, EmbedSlot, EarlyParts, PrefetchParts } from './types.js';
import { passAuditing, renderOn, imageConstants, unitShift, UNIT_SHARED } from './passes.js';
import { report, tag, swapScripts, loadEffects, lineColOf, pageSpec, valueOffset } from './positions.js';
import { componentFile, rootRel } from './component-files.js';
import { isLayoutFile, mergeLayout, expandComponents, emptyStates, strayAndRepeated, accessible, canonical, checkHead, coexistingIds, componentIds, duplicateIds, rootMarked, fillStays, expandUse } from './expand.js';
import { slotsPlaced, finishTreeFills, defRootBindings, finishChoices, touchMark } from './instances.js';
import { pathPatterns, declare, newTemplate, walkChildren, resolveSources, runTargets, runCycles, devBinding, sourcesOf, urlFn, repeatCalls, locOf, inline } from './walk.js';
import { scaledWidth, settingsOf, preloaded, loadsLate, unsizedFix, unembedded, signedOut, preloadLinks } from './bindings.js';
import { pagesOf, pageLocale, fileUses, ownLang, contentNs } from './declarations.js';
import { collecting, prerender, embedFolded, dropFiles, foldScriptsOut, collectConstants, constantSources, fileConstant, placeFolded, helperCalls, expansionWarning, headStart } from './prerender.js';

/** the compiler's IR holds paths as strings (the page module's holds node ids) */
export const strs = (x: PathRef[] | undefined) => (x ?? []) as string[];

/**
 * The built-in formatters an early binding may call: each gives, before the first paint, the text the page module
 * writes at mount (the runtime's own functions, bundled into the page's early file beside the messages module that
 * sets their locale). Not `relative`: it reads the clock.
 */
export const EARLY_FORMATTERS = ['date', 'number', 'bytes'];
/** the built-in formatters, which read the locale */
const FORMATTERS = new Set([...EARLY_FORMATTERS, 'relative']);

const ATTRS = ATTRIBUTES.map((a) => a.name);
/** the `data-sn-` attributes `element` knows (the names `declaration()` gives `data-sn-props` for the compiler; the old names are reported there) */
export const KNOWN_SN = new Set<string>([...ATTRS.map((a) => `data-sn-${a}`), 'data-sn-component', 'data-sn-head', 'data-sn-layout']);
/** `data-sn-${n}`, made once for each name an element's attributes are asked about (`get`, `has`) */
const SN_NAMES = new Map<string, string>();
export const snName = (n: string): string => { let x = SN_NAMES.get(n); if (x === undefined) SN_NAMES.set(n, x = `data-sn-${n}`); return x; };
/** the names in what a decided branch or an empty list took out of the page (`foldedText`): a text once, however many rows wrote it */
function foldedNames(texts: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of new Set(texts)) for (const m of t.match(/[A-Za-z_$][\w$]*/g) ?? []) out.add(m);
  return out;
}
export const METHODS = ['post', 'put', 'patch', 'delete'] as const;
/** attributes that are gone or renamed (docs/proposals/vocabulary.md): what to write instead. Removed at 1.0, as SN316 was */
export const RETIRED: Record<string, string> = {
  'data-sn-data': 'is renamed to `data-sn-resource`, which names the resource the embedded JSON is for: `<script type="application/json" data-sn-resource="people">`',
  'data-sn-prop': 'is renamed to `data-sn-with`, so passing values and declaring them (`data-sn-props`) are different words: `<contact-card data-sn-with="{ contact: c }">`',
  'data-sn-component': 'is renamed to `data-sn-props`, the one declaration of a component\'s or a layout\'s props: `<template data-sn-props="{ article: Article }">`',
  'data-sn-head': 'is renamed to `data-sn-props`: a component whose markup is head elements is a head component, `<template data-sn-props="{ title?: string }"><title …></template>`',
  'data-sn-layout': 'is renamed to `data-sn-props` on the layout\'s `<html>`: `<html lang="en" data-sn-props="{ title?: string }">`',
  'data-sn-pages': 'is renamed to `data-sn-for`, on `<html>` (or a layout\'s tag): `<html data-sn-for="post in posts" data-sn-path="/blog/:slug">` builds the page once per entry',
  'data-sn-apply': 'is renamed to `data-sn-write-through`, the name of what it turns off: `data-sn-write-through="off"`',
  'data-sn-listbox': 'is renamed to `data-sn-options`, which also serves menus and lists: on a text field it works as before; on the element that holds the options, that element takes the focus',
  'data-sn-get': 'is gone: data a GET loads is a resource, `<sn-resource name="hits" src="/api/search?q={q}" when="q">`, which reloads when the values its URL reads change (latest wins); a load a click starts sets the state its `when` reads (docs/recipes/click-to-load.html), or is a `data-sn-call`',
};
/** how many components a use is inside: the level of its tag's handlers' `emit()` (`emitAt`) and of its root's `change` mark */
export const useDepth = (u: { chain: string[] }) => u.chain.filter((c) => c !== '#').length;
/**
 * a `change` emitted by markup at this use's depth or outside it (`emitAt`): the caller's, not this component's. A
 * handler on its tag, or the caller's slot content placed inside it (passed on through other slots, too)
 */
export const callerEmit = (depth: number) => `e.snAt <= ${depth}`;
/** `<sn-resource items>` (docs/proposals/vocabulary.md, step 20): reported on every kind of resource (fetched, `file:`, `content:`) */
export const ITEMS_RENAMED = '`items` is renamed to `select`: the path in the response where the data is, a list or one object: `<sn-resource name="people" src="/api/people" select="people" key="id">`';
/** an action's expressions evaluated when it triggers, so they see `$event` */
export const TRIGGER_TIME = new Set(['data-sn-post', 'data-sn-put', 'data-sn-patch', 'data-sn-delete', 'data-sn-call', 'data-sn-body', 'data-sn-confirm', 'data-sn-optimistic', 'data-sn-when']);
/** attributes sinter writes on the page for CSS to style (docs/attributes.md), never written in markup */
export const SET_BY_SINTER: Record<string, string> = {
  'data-sn-marked': 'on the option a `data-sn-options` list marks',
  'data-sn-error': 'on the message it inserts after a field with a server error',
  'data-sn-failed': 'on the `<body>` of a page whose server render failed',
};
/**
 * A duration in markup, one grammar for every attribute that takes one: a number and `ms`, `s`, `m`, `h` or `d`
 * (`300ms`, `2s`, `10m`, `1d`). `bare: 'ms'`: a number alone is milliseconds (the debounces). Null when malformed.
 */
export function duration(v: string, bare: 'ms' | null): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?\s*$/.exec(v);
  if (!m || (!m[2] && bare !== 'ms')) return null;
  return Number(m[1]) * { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[(m[2] ?? 'ms') as 'ms'];
}
export const DURATION = 'a duration such as `300ms`, `2s`, `10m`, `2h` or `1d`';
/** an old cursor (`{uid}`, `{ before: id }`, its fields bare) as the cursor of `$item`: `{ uid: $item.uid }` */
export function itemCursor(text: string): string {
  let ast: acorn.Expression;
  try { ast = parseExpression(text); } catch { return text; }
  const edits: Array<[number, number, string]> = [];
  // the fields are its free names: not a name a function in it binds (`tags.map((id) => id)`)
  freeRefs(ast, (id, shorthand) => {
    if (id.name.startsWith('$')) return;
    if (shorthand) edits.push([shorthand.start, shorthand.end, `${id.name}: $item.${id.name}`]);
    else edits.push([id.start, id.end, `$item.${id.name}`]);
  });
  let out = text;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return out;
}
export const ACTION_ONLY = ['when', 'body', 'trigger', 'debounce', 'concurrency', 'optimistic', 'then', 'catch', 'confirm', 'encoding', 'write-through', 'retry'];
export const UNSAFE_ELEMENTS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'animate', 'set', 'animatemotion', 'animatetransform']);
export const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);
// a build-time source's own attributes (`fields`, `drafts`: BUILD_TIME_ATTRS) are SN332 on a fetched resource
export const RESOURCE_ATTRS = ELEMENTS.find((e) => e.name === 'sn-resource')!.attrs;
/** the attributes `paginate` replaced (docs/proposals/vocabulary.md): reported with the object they become */
export const PAGINATE_OLD = ['page-size', 'size-param', 'cursor', 'direction-param', 'direction-values', 'page-param', 'offset-param', 'page-model'];
export const EVENT_ATTRS = ELEMENTS.find((e) => e.name === 'sn-event')!.attrs;
export const IDENT = /^[A-Za-z_][\w]*$/;
export const BAD_PARAM = /^(constructor|__proto__|prototype)$/;
export const SECRET_AUTOCOMPLETE = /^(cc-|one-time-code$|current-password$|new-password$)/;

/** `use`: the uses this markup is in, by their tags' places (`file:offset<…`): two uses on one line differ; `usedAt`: in a library's file, where the app uses it */
export interface Origin { file: string; src: string; chain: string[]; use?: string; usedAt?: string }

/**
 * Build-time helper calls of the page being compiled, by the helpers module's values: a page's passes share them
 * (a let over `parse()` is evaluated in each pass and by the worklist), the next page starts again.
 */
export const FOLD_MEMO = new WeakMap<object, FoldMemo>();
/** one page's build-time calls: by helper and arguments; the results it handed out, by object, with their call ids */
export interface FoldMemo { file: string; page: unknown; calls: Map<string, { v: unknown } | { what: string }>; refs: WeakMap<object, number>; n: number }
/** a result as `foldLog` reports it: tagged, so `undefined` is a result like any other */
export const resultKey = (v: unknown): string => (v === undefined ? 'u' : 'j' + JSON.stringify(v));
/**
 * Plain data as a key, one to one: every value tagged by its kind and strings by their length, so `undefined`,
 * `NaN`, `-0` and the infinities stay apart and no string can pass for another value
 */
export function dataKey(v: unknown): string {
  if (v === undefined) return 'u';
  if (v === null) return 'z';
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (typeof v === 'number') return `n${Object.is(v, -0) ? '-0' : String(v)};`;
  if (typeof v === 'string') return `s${v.length}:${v}`;
  if (Array.isArray(v)) return `[${v.map(dataKey).join('')}]`;
  return `{${Object.entries(v as object).map(([k, x]) => `${k.length}:${k}${dataKey(x)}`).join('')}}`;
}

/** the stylesheet `componentCss` serves for the libraries' layer (`@layer sinter-lib;`): a name no component can have */
export const LAYERS_SHEET = 'sn-layers';

/** A row of an unrolled loop (the second pass): its template, item and index, and `inst`, the instance path of what is in it; `up`: the row it is the top of, when the loop is itself a row's top element */
export type RowInfo = { tpl: P5Element; item: string; index: string | null; list: string; offset: number; k: number; value: unknown; inst: string; up?: RowInfo };

/** One use of a component: its tag in the caller's markup (`host`), replaced by the component's root. */
export interface Use {
  name: string;
  file: string;
  host: P5Element;
  root: P5Element;
  /** the component's `<template data-sn-props>`, where its contract is written */
  template: P5Element;
  /** declared props and events (null: written as a type the compiler cannot list, such as an alias); props without `Slot<T>` members */
  props: Member[] | null;
  /** the props type, without its `Slot<T>` members */
  propsText: string;
  /** a root's fills for slots it declares, kept for tree placements deep inside it (section 4), by name, with their fill ids (`fillDefs`) */
  treeFills?: Map<string, { nodes: P5Node[]; id: number }>;
  /** the slots that pass data: `Slot<T>` members of the props type, by name */
  slots?: Map<string, Member>;
  emits: Member[] | null;
  emitsText: string | null;
  /** the components it is inside, outer first, `#` for a `data-sn-for` or `data-sn-if` template between */
  chain: string[];
  /** `data-sn-early="off"` on its tag: this use is left out of the early script */
  late?: boolean;
  /** the root's state id: a script's refs reach their instance through it */
  sid?: number;
  /** what the component's markup sees of it */
  scope?: ComponentScope;
  /** the caller's scope at the use: its attributes on the tag and its slot content see it */
  caller?: Scope;
  /** a head component (`data-sn-props`): its elements, inlined at the use with no wrapper */
  head?: { roots: P5Element[]; parent: Use | null };
  /** what its markup sees, computed once (a head component's elements share it, and the branches of a chain root) */
  markup?: Scope;
  /** a root that is not one plain element: what it is (`rootShape`) */
  shape?: RootShape;
  /** such a root's tag was slot content: the use whose caller wrote it */
  hostSlot?: Use;
  /** a layout (`<html data-sn-props>`): the page is its tag, its root the layout's `<html>` */
  layout?: true;
  /** a layout's tag's handlers, compiled on the layout's `<body>` (the page's `<body>` handlers, as before layouts) */
  bodyHandlers?: P5Element;
}

/** A component file, read once: its text, scoped styles and script. */
/** a component file as a build keeps it for its compiles (`componentFile`): what was found (null: no file), and the tags its markup names, in order */
export interface CachedComponent { base: ComponentFile | null; names: string[] }

export interface ComponentFile {
  file: string;
  text: string;
  bad?: true;
  css?: string | null;
  /** its script (`/src/components/task-ring.ts`, or `/src/components/task-ring.html.script.ts` for a top-level `<script>` in
   *  the file), imported by the page modules that use it */
  script?: string | null;
  /** its top-level `<script>` elements, when it has any (one is its script) */
  inline?: InlineScript[];
  /** a script file beside a file that has a top-level `<script>` too: reported (SN312) */
  scriptBeside?: string;
  /** the class it exports: `TaskRing` for `task-ring`, else `default`; null when it exports neither */
  exported?: string | null;
  /**
   * its early renderer, beside the script (`/src/components/md-view.early.ts`): imported by the early files of the
   * pages where a use of it renders early (docs/components.md#early-renderers); `earlyDefault`: it has a default export
   */
  early?: string | null;
  earlyDefault?: boolean;
  /** its root element has no content of its own (no child but white space): what it shows is the script's */
  scriptFilled?: boolean;
  /** `<template data-sn-props>`: a head component */
  head?: boolean;
  /** its markup is only what a head and a body both hold (slots, `<script>`, `<style>`, `<noscript>`): a head
   *  component where it is used in a head, else a body component (`asKind`) */
  either?: boolean;
  /** its `<style>` as written, for `rootCss` */
  rawCss?: string;
  /** its styles in a file of their own beside it (`<tag>.css`, scoped as a `<style>` is), and that file's text */
  cssFile?: string;
  cssText?: string;
  /** the names of its slots that pass data (`Slot<T>` in its props type), read once */
  dataSlots?: Set<string>;
  /** a component of a library (`sinter({ libraries })`); `internal`: in its `components/internal/` */
  lib?: CompileLibrary;
  internal?: true;
}

/**
 * A `<slot>` that passes data (`data-sn-with` on it, `Slot<T>` in the props type): one place where a
 * fill renders. Its `data-sn-with` is compiled where the fill is walked, in the component's scope there.
 */
export interface Placement {
  /** the `<slot>`, detached once filled: where its `data-sn-with` is written */
  el: P5Element;
  use: Use;
  name: string;
  member: Member;
}

/**
 * A component's root, which renders at most one element: one plain element (`el`), an if/else chain
 * of roots, a component tag, `<sn-component use>`. `empty`: it may render nothing.
 */
/** a placement's default as a fill's `<slot>` takes it (`defaultShape`): data, its children from `shapeChildren` */
export type DefaultShape = { shape: RootShape; el: P5Element; what?: string };

export type RootShape =
  | { kind: 'el'; el: P5Element; empty: false }
  | { kind: 'chain'; templates: P5Element[]; branches: RootShape[]; empty: boolean }
  | { kind: 'tag' | 'choice'; el: P5Element; empty: boolean }
  /** a text fill (`<template slot data-sn-text>`) of the root `<slot>`: one text node, no element */
  | { kind: 'text'; el: P5Element; empty: false };

/** The elements a root renders as: each branch's, down to the elements (a component tag is not one). */
export function landingOf(s: RootShape): P5Element[] {
  return s.kind === 'el' ? [s.el] : s.kind === 'chain' ? s.branches.flatMap(landingOf) : [];
}

/** Whether a root may render nothing: a chain without an else, at any depth, or a choice. A component tag's is its root's, known when it expands. */
export function mayBeEmpty(s: RootShape): boolean {
  return s.kind === 'chain' ? s.empty || s.branches.some(mayBeEmpty) : s.empty;
}

/** An element or text that is not whitespace. */
export function realNode(c: P5Node): boolean {
  return isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
}

/**
 * The components whose markup starts at a node: `outer` first, then its own, each once (an outer one may
 * reach it twice: through the tags that pass their attributes on, and from the node it took the place of).
 */
function outerFirst(outer: Use[], own: Use[] | undefined): Use[] {
  return [...outer, ...(own ?? []).filter((u) => !outer.includes(u))];
}

/** A plain element as a component root: not a template, a slot, sinter's own element or a component. */
export function plainRoot(e: P5Node | undefined, c: Compiler): boolean {
  return !!e && isElement(e) && e.tagName !== 'template' && e.tagName !== 'slot' && !e.tagName.startsWith('sn-') && !componentFile(c, e.tagName);
}

/**
 * The placements a fill renders in, from the one expanded first (a forwarding slot of an outer
 * component, whose fill this is) to the one where it renders (`$slot` is the last one's values,
 * passed on through the others). One array per copy of a fill: its top-level nodes share it.
 */
export type FillChain = Placement[];

/**
 * an expression's place: the value of `attr` (null: the element's start tag), `shift` characters in.
 * `parts`: for a function the compiler wrote, the code it inlined (found in order) and where each was written.
 */
export interface Site { el: P5Element; attr: string | null; shift: number; parts?: Array<{ code: string; site: Site | null }> }

/** `<sn-component use>`: its one choice node, and each candidate's case (its definition and props), in order */
export interface ChoiceGroup {
  node: NodeDef | null;
  cases: Array<{ name: string; tid: number; props: string; deps: string[]; keys?: string[] }>;
  /** `use`, compiled once, and its dev warning for a value outside the candidates */
  pick: string | null;
  /** a map's key (`use="{ … }[key]"`), compiled once: a lookup table is keyed by the map's keys, not its names */
  key?: string | null;
  warn: string;
  site: Site | null;
  /** `use` analyzed for the candidates after the first, in the scope they share: one analysis, not one per candidate */
  later?: { scope: Scope; src: string; r: ExprResult };
}

export interface Ctx {
  scope: Scope;
  list: NodeDef[];
  /** template id, or -1 outside templates */
  tid: number;
  path: number[];
  stateIdx: number;
  /** inside a `<dialog>` of the same block (page or template) */
  dialog?: boolean;
  /** inside a `<form>` (template content included): a control's action there reports field errors on it */
  form?: boolean;
}

const ONCE_NAMES = new Set(['viewport', 'description', 'robots']);
const ONCE_PROPERTIES = new Set(['og:title', 'og:description', 'og:url', 'og:type', 'twitter:card', 'twitter:title', 'twitter:description']);

/** An element a head has once (SN321): what identifies it, and how a message names it. */
export function onceKey(el: P5Element): { id: string; label: string } | null {
  const a = (n: string) => el.attrs.find((x) => x.name === n)?.value;
  if (el.tagName === 'title' || el.tagName === 'base') return { id: el.tagName, label: `\`<${el.tagName}>\`` };
  if (el.tagName === 'link' && a('rel')?.trim().toLowerCase() === 'canonical') return { id: 'canonical', label: '`<link rel="canonical">`' };
  if (el.tagName !== 'meta' || a('media') !== undefined) return null;
  if (a('charset') !== undefined) return { id: 'charset', label: '`<meta charset>`' };
  const name = a('name')?.trim().toLowerCase();
  if (name && ONCE_NAMES.has(name)) return { id: `name:${name}`, label: `\`<meta name="${name}">\`` };
  const prop = a('property')?.trim().toLowerCase();
  if (prop && ONCE_PROPERTIES.has(prop)) return { id: `property:${prop}`, label: `\`<meta property="${prop}">\`` };
  return null;
}

/** the events the runtime itself sends, which bubble up the page */
export const SINTER_EVENTS = ['sn-error', 'sn-dismiss', 'sn-navigate'];
/** sinter's own events before they took the `sn-` prefix, as every one of them has now */
export const UNPREFIXED: Record<string, string> = { navigate: 'sn-navigate', dismiss: 'sn-dismiss' };

/** a prop's value that is a build-time constant, and those of them that are falsy */
export const CONST_PROP = /^(true|false|null|undefined|-?\d+(\.\d+)?|'[^'\\]*'|"[^"\\]*")$/;
export const FALSY_PROP = ['false', 'null', 'undefined', '0', "''", '""'];

/** The query parameters `paginate` adds to a request, by mode (`runtime/pages.ts`), and the cursor's fields. */
/** `paginate`, read (`pageSpec`): the cursor and the model with where they are written in the attribute */
export interface PageSpec {
  mode: Paginate['mode'];
  size: number;
  cursor: { text: string; at: number } | null;
  model: { name: string | null; at: number } | null;
  jump: boolean;
  /** numbered: `numbered: 'offset'`, the items to skip are sent instead of the page number */
  skip: boolean;
  params: { size?: string; page?: string; offset?: string; direction?: string };
  directions: Paginate['directionValues'] | null;
  /** `more: 'has_more'`: the response path that says whether there are more items */
  more: string | null;
}

export function paginateParams(p: Paginate, cursor: string | undefined): string[] {
  const out = [p.sizeParam];
  if (p.mode === 'numbered') out.push(p.skipParam ?? p.pageParam);
  else {
    out.push(p.directionParam);
    if (p.skipParam) out.push(p.skipParam);
    if (cursor) {
      try {
        const ast = parseExpression(cursor) as acorn.Expression;
        if (ast.type === 'ObjectExpression') for (const x of ast.properties) {
          if (x.type === 'Property' && !x.computed) out.push(x.key.type === 'Identifier' ? x.key.name : String((x.key as acorn.Literal).value));
        }
      } catch { /* reported where the cursor is compiled */ }
    }
  }
  return out;
}

/** The props a use gives as constants (`{ label: true }`), and the optional ones it leaves out (undefined), each as truthy or not. */
export function constantProps(src: string | undefined, props: Member[] | null): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const given = new Set<string>();
  if (src !== undefined && src.trim()) {
    let ast: acorn.Expression | null = null;
    try { ast = parseExpression(src) as acorn.Expression; } catch { ast = null; }
    if (!ast || ast.type !== 'ObjectExpression') return out;
    for (const p of ast.properties) {
      if (p.type !== 'Property' || p.computed) return new Map();
      const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null;
      if (key === null) continue;
      given.add(key);
      const code = src.slice(p.value.start, p.value.end).trim();
      if (CONST_PROP.test(code)) out.set(key, !FALSY_PROP.includes(code));
    }
  }
  for (const m of props ?? []) if (m.optional && !given.has(m.name)) out.set(m.name, false);
  return out;
}

/** what a component's tag may not carry: these change its content, which belongs to the component */
export const TAG_ONLY_HINT = 'a component\'s tag takes `data-sn-with`, `data-sn-model`, handlers, actions, `data-sn-class`, `-attr`, `-href`, `-style`, `-show` and `-transition`; the rest belongs inside the component';

/**
 * Component files' markup, parsed once per process and shared by every compile: by text (an edited file is another
 * key), and only read (each use takes a `freshCopy`). Cleared when it holds many texts: the editor and the dev
 * server see one per edit.
 */
const PARSED = new Map<string, DefaultTreeAdapterMap['documentFragment']>();
export function parsedText(text: string): DefaultTreeAdapterMap['documentFragment'] {
  let f = PARSED.get(text);
  if (!f) {
    if (PARSED.size >= 2000) PARSED.clear();
    PARSED.set(text, (f = parse5.parseFragment(text, { sourceCodeLocationInfo: true })));
    shareTree(f);
  }
  return f;
}

/**
 * What a compile reads and never changes, which a copy of its state shares (`copyState`): component files' parsed
 * markup (`parsedText`; each use takes a `freshCopy`), every node of it and its attributes and positions.
 */
export const SHARED = new WeakSet<object>();
function shareTree(n: object) {
  SHARED.add(n);
  const x = n as { attrs?: object[]; childNodes?: object[]; content?: object; sourceCodeLocation?: object | null };
  if (x.sourceCodeLocation) SHARED.add(x.sourceCodeLocation);
  for (const a of x.attrs ?? []) SHARED.add(a);
  if (x.attrs) SHARED.add(x.attrs);
  if (x.childNodes) { SHARED.add(x.childNodes); for (const c of x.childNodes) shareTree(c); }
  if (x.content) shareTree(x.content);
}

/**
 * Pages' and layouts' documents (`parseDocument`), parsed once per process by text, as `parsedText` keeps
 * components': each compile takes a copy (`copyParsed`), which it may change. A template's entries, and the passes
 * and the description of one page, parse the same text.
 */
const PARSED_DOCS = new Map<string, DefaultTreeAdapterMap['document']>();
export function parsedDocument(html: string): DefaultTreeAdapterMap['document'] {
  let d = PARSED_DOCS.get(html);
  if (!d) {
    if (PARSED_DOCS.size >= 500) PARSED_DOCS.clear();
    PARSED_DOCS.set(html, (d = parseDocument(html)));
  }
  return copyParsed(d, null) as unknown as DefaultTreeAdapterMap['document'];
}

/**
 * A parsed tree as the parser gives it, again: every node and attribute a new object (the positions shared, which
 * nothing changes), each property where the parser put one (a fragment or a document has no `parentNode`).
 */
function copyParsed(n: P5Node | P5Parent, parent: P5Parent | null): P5Node {
  const copy = { ...n } as P5Node;
  if ('parentNode' in n) (copy as { parentNode: P5Parent | null }).parentNode = parent;
  if ('attrs' in n) (copy as P5Element).attrs = n.attrs.map((a) => ({ ...a }));
  if ('childNodes' in n) (copy as P5Element).childNodes = n.childNodes.map((c) => copyParsed(c, copy as P5Parent)) as never[];
  if ('content' in n && n.content) (copy as P5Template).content = copyParsed(n.content as never, null) as never;
  return copy;
}

/**
 * (measurement, stage5-b1.md: `SN_APPLIED_LOG=<file>`) a second pass run with what it applies recorded: one line per
 * second pass, the kinds of decision it applied and where (`expandConstants`), the first pass's context, the page or test
 */
export function appliedLog<T>(first: Compiler, options: CompileOptions, constants: boolean, run: () => T): T {
  const log = proc?.env.SN_APPLIED_LOG;
  if (!log || passAuditing) return run();
  APPLIED = new Set();
  try { return run(); } finally {
    if (constants) APPLIED.add('constants (prefold)');
    if (!APPLIED.size) APPLIED.add('nothing applied');
    const w = (globalThis as { __vitest_worker__?: { filepath?: string; current?: { name?: string } } }).__vitest_worker__;
    const ctx = [first.layout ? 'layout' : '', options.images ? 'images' : '', first.permanentNames.length ? 'permanent' : ''].filter(Boolean).join(',');
    (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(log, `${[...APPLIED].sort().join(' + ')}\t${ctx || '-'}\t${w?.filepath ? `${w.filepath.replace(/^.*\/test\//, 'test/')} > ${w.current?.name ?? ''}` : options.file}\n`);
    APPLIED = null;
  }
}

/** B1 (stage5-b1.md): a page-level `<template>` the first pass's walk recorded (`fwStart`, `fwEnd`) */
type FwAnchor = {
  el: P5Element; kind: 'if' | 'else' | 'for' | 'choice'; elseIf: boolean; ctx: Ctx; node: NodeDef | null;
  /** its content as it was before the walk (a branch's) */
  snap: FwSnap | null;
  /** the tables' sizes and the plain fields before its walk (`fwMarks`) */
  marks: unknown[];
  /** the diagnostics its walk reported; the functions it made (from `f0`) and the calls of each */
  d0: number; d1: number; f0: number; uses: Map<number, number>;
  /** what its walk added, by table: a list's range, a map's or a set's keys; the plain fields it changed */
  added: Map<string, [number, number]>; changed: string[];
  /** the resources its walk read first */
  used: string[];
  p0: number;
  /** a candidate's tag before its walk made it a template (`recursionPoint`) */
  tag?: string;
};
type FromWalk = {
  anchors: FwAnchor[]; byEl: Map<P5Element, FwAnchor>; fields?: FwField[]; read?: (c: unknown, page: unknown) => unknown[];
  /**
   * what placing the build's unit before the walk added to the tables (`fwSince`: a list's range and its items, a map's or
   * a set's keys) and changed, and the functions it made with their calls: the second pass places none (`fromWalk`)
   */
  unit?: { added: Map<string, [number, number]>; items: Map<string, unknown[]>; changed: string[]; f1: number; fnUses: number[] };
  /** the embedded resources' elements the walk took out (`remove`): their ids, and where they stood (before `next`) */
  gone?: Array<{ id: number; parent: P5Parent; next: P5Node | null }>;
  /** the page's first call of each function made before it (`fn`): in the walk, and in the route's walks (`routing`) */
  pageAt?: Map<number, Site | null>;
  rewalkAt?: Map<number, Site | null>;
  routing?: boolean;

  /** the unit's entries of the page's tables by name that the page read after placing it, outside recorded walks */
  unitRead?: Set<string>;
  /** the tables watched for them (`fwWatchUnit`) */
  watched?: Array<Map<unknown, unknown> | Set<unknown>>;
  /** the minifier ran with a layout (`minify`: it reads the page's stylesheets, none loaded from elsewhere) */
  minified?: boolean;
};
/** `fwMarks`' readers, by the list of fields they read: one property read per field, not a lookup by name each */
const FW_READERS = new Map<string, (c: unknown, page: unknown) => unknown[]>();
function fwReader(key: string, fs: FwField[]): (c: unknown, page: unknown) => unknown[] {
  const at = (x: FwField) => `${x.page ? 'p' : 'c'}[${JSON.stringify(x.f)}]`;
  // eslint-disable-next-line no-new-func -- the compiler's own field names, read in one array
  const f = new Function('c', 'p', `return [${fs.map((x) => (x.t === 0 ? `${at(x)}.length` : x.t === 1 ? `${at(x)}.size` : at(x))).join(', ')}];`) as (c: unknown, page: unknown) => unknown[];
  if (FW_READERS.size > 50) FW_READERS.clear();
  FW_READERS.set(key, f);
  return f;
}
/** `fn()`'s calls while a recorded template is walked (`fwStart`), by function */
let FW_COUNTING: Map<number, number> | null = null;
/** the page's walk that records for B1 (`walkExpanded`), and the route's (`fromWalk`): `fn()` notes the page's sites */
let FW_WALKING: FromWalk | null = null;
/** a field `fwMarks` reads: its name (`page.` for the page info's), where it is, and whether it is a list (0), a map or a set (1), or plain (2) */
type FwField = { k: string; page: boolean; f: string; t: 0 | 1 | 2 };
/** a subtree's nodes as they are (`snapTree`): what a walk changes of them, put back by `restoreTree` */
type FwSnap = Array<{ n: P5Node; parent?: P5Parent | null; attrs?: P5Element['attrs']; kids?: P5Node[]; content?: P5Node[]; value?: string; data?: string }>;
export function snapTree(root: P5Parent): FwSnap {
  const out: FwSnap = [{ n: root as unknown as P5Node, kids: [...root.childNodes] as P5Node[] }];
  const visit = (p: P5Parent) => {
    for (const c of p.childNodes as P5Node[]) {
      const e: FwSnap[number] = { n: c, parent: (c as { parentNode?: P5Parent | null }).parentNode ?? null };
      if (isElement(c)) {
        e.attrs = c.attrs.map((a) => ({ ...a }));
        e.kids = [...c.childNodes] as P5Node[];
        if (c.tagName === 'template') e.content = [...(c as P5Template).content.childNodes] as P5Node[];
      } else if (c.nodeName === '#text') e.value = (c as DefaultTreeAdapterMap['textNode']).value;
      else if (c.nodeName === '#comment') e.data = (c as DefaultTreeAdapterMap['commentNode']).data;
      out.push(e);
      if (isElement(c)) { visit(c); if (c.tagName === 'template') visit((c as P5Template).content); }
    }
  };
  visit(root);
  return out;
}
export function restoreTree(s: FwSnap) {
  for (const e of s) {
    const n = e.n as unknown as { parentNode?: P5Parent | null; attrs?: unknown; childNodes?: P5Node[]; content?: { childNodes: P5Node[] }; value?: string; data?: string };
    if ('parent' in e) n.parentNode = e.parent;
    if (e.attrs) n.attrs = e.attrs.map((a) => ({ ...a }));
    if (e.kids) n.childNodes = [...e.kids];
    if (e.content) n.content!.childNodes = [...e.content];
    if (e.value !== undefined) n.value = e.value;
    if (e.data !== undefined) n.data = e.data;
  }
}
/** `fwMarks`: fields a walk changes that `fromWalk` follows itself (functions, templates, ids), or that are no table */
// (and the unit's: what of it the page changed, `touched`, which `restoreUnit` gives back, whatever walk changed it; the type
// check's, which is the first pass's as its walk made it: the unit's parts it took, by reference, and where)
const FW_IGNORED = new Set(['graphs', 'fns', 'fnAt', 'fnUses', 'fnIndex', 'callAt', 'templates', 'diagnostics', 'nextId', 'nextSid', 'useIds', 'at', 'lastExpr', 'fw', 'walk', 'walked', 'checkFrames', 'checkExprs', 'checkResources', 'keptDepth',
  'touched', 'checkParts', 'checkDone', 'frameOf', 'checkLast', 'checkOrder', 'defsAsked']);
/** tables the walk's last steps finish (`walkPage`: sources, write-through targets, tree fills, aliases), which a block the route walks again may not add to */
const FW_TAIL = ['srcCalls', 'pendingTargets', 'runtimePlacements', 'fillDefs'];
/** tables `fromWalk` follows itself (`roots`, by index) */
const FW_OWN = new Set(['roots']);
/**
 * tables a decided branch's walk may not add to: numbered by position (an action's, a resource's, a sync's, a lazy
 * module's index is in the IR or in code). What it adds to the others is taken out: the definitions it compiled and
 * what the walk's last steps did with them (fills, choices, sources) are in templates nothing reaches any more
 */
const FW_REFUSED = new Set(['actions', 'resources', 'syncs', 'lazyMods']);
/** plain fields a decided branch's walk may change */
const FW_CHANGES = new Set<string>([]);
/** at and above: a kept element's ids (`keptBase`) */
const KEPT_FROM = 1_000_000;
/** `fromWalk`: the indexes a block's walk gives its roots, a range per block, before they are put in place */
const FW_BASE = 10_000_000, FW_SPAN = 100_000;

/**
 * `inertFill`'s answers, by fill (an entry of a compiler's `fillDefs`). Kept outside the compiler: a field of its own
 * would have to be one of `LINK_FIELDS`, and the linker refuses to record a definition while one is not.
 */
export const INERT_FILLS = new WeakMap<object, boolean>();

/**
 * Whether an attribute can add to a page's description (`describesNothing`): a handler (`data-sn-on-<event>`, a key
 * filter's `keydown-…` counting as `keydown`) or an action's `data-sn-trigger` of an event no visitor causes, which
 * `loadEffects` reports (an event in `USER_EVENTS` it does not); `data-sn-import`, `data-sn-ref`, `data-sn-permanent`
 * and `data-sn-signed-in`, and the attributes of their families.
 */
export function describedAttr(name: string, value: string): boolean {
  if (/^data-sn-(import|ref|permanent|signed-in)(-|$)/.test(name)) return true;
  if (name.startsWith('data-sn-on-')) {
    const event = name.slice('data-sn-on-'.length), kf = /^(key(?:down|up))-/.exec(event);
    return !USER_EVENTS.has(kf ? kf[1]! : event);
  }
  if (name === 'data-sn-trigger') return !USER_EVENTS.has(value.trim());
  return false;
}

/** An element that by itself adds nothing to a description: no `<script>`, no `sn-` element but `<sn-component>`, no attribute `describedAttr` counts. */
export function quietElement(el: P5Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag.startsWith('sn-') && tag !== 'sn-component') return false;
  return !el.attrs.some((a) => describedAttr(a.name, a.value));
}

/**
 * A component's markup, every element of it quiet (`quietElement`, in templates' content too): the custom elements it
 * uses (each must be a component), or null when one is not quiet or it does not parse. By its text, for the process
 * (as `parsedText`): a build's descriptions ask it once per component, not once per page.
 */
export function quietMarkup(text: string): Set<string> | null {
  const known = QUIET_MARKUP.get(text);
  if (known !== undefined) return known;
  let frag: P5Parent | null;
  try { frag = parsedText(text); } catch { frag = null; }
  const tags = new Set<string>();
  const walk = (n: P5Parent): boolean => n.childNodes.every((c) => {
    if (!isElement(c)) return true;
    if (!quietElement(c)) return false;
    const tag = c.tagName.toLowerCase();
    if (tag.includes('-') && tag !== 'sn-component') tags.add(tag);
    const t = (c as P5Element & { content?: P5Parent }).content;
    return walk(c) && (!t || walk(t));
  });
  const r = frag && walk(frag) ? tags : null;
  if (QUIET_MARKUP.size >= 2000) QUIET_MARKUP.clear();
  QUIET_MARKUP.set(text, r);
  return r;
}
const QUIET_MARKUP = new Map<string, Set<string> | null>();

export class Compiler {
  readonly diagnostics: Diagnostic[] = [];
  readonly files = new Set<string>();
  /** the canonical link `canonical()` added to a page whose path is a pattern: bound to `$canonical`, not a reason to run */
  canonicalLink: P5Element | null = null;
  readonly fns: string[] = [];
  readonly fnIndex = new Map<string, number>();
  /** how many times each function's index was handed out: a function no longer used by anything is left out (`dropConstants`) */
  readonly fnUses: number[] = [];
  /** an action's element has an id, or bound attributes: `IR.tw` */
  twin = false;
  /** where each function in `fns` was first written: the expression that compiled to it, else the element being compiled */
  readonly fnAt: Array<Site | null> = [];
  /** the paths each expression changes as a whole (`page.mutated`, by where it was written) */
  readonly mutatedAt: WeakMap<P5Element, Map<string | null, Set<string>>> = new WeakMap();
  /** the element or expression being compiled: the site of functions the compiler writes itself */
  at: Site | null = null;
  /** each compiled expression's site, by its code: a function made from it maps to where it was written */
  readonly codeAt = new Map<string, Site>();
  /** dev builds: the site of each function's latest `fn()` call (identical code, one entry: this use's own place) */
  readonly callAt = new Map<number, Site | null>();
  /** each `data-sn-for` template's site, by template id: its row lookups map there */
  readonly templateAt = new Map<number, Site>();
  /** each state's `data-sn-state` and the site of each field, by state id: the early module's state functions */
  /** the early module's state functions, written for its table alone, by code */
  private readonly earlySites = new Map<string, Site>();
  readonly stateAt = new Map<number, { site: Site; fields: Map<string, Site> }>();
  readonly origins = new WeakMap<object, Origin>();
  /** template nodes and their elements (in template content), for constants written into templates */
  readonly tplEls: Map<NodeDef, P5Element> = new Map();
  /** a text node in a template: the node its path points at (its marking element, or its empty comment), so `anchors()` counts the path again */
  readonly textAt: Map<NodeDef, P5Node> = new Map();
  /** text nodes (`<template data-sn-text>`): the node that marks each, for the dry run of constant rows (never painted: the text stays a binding) */
  readonly textMarks: Map<NodeDef, P5Element> = new Map();
  /** text nodes outside templates: their anchor pair and slot, so `prerender()` can write a constant as plain text */
  readonly textRoots: Array<{ node: NodeDef; b: Binding; parent: P5Parent; nodes: P5Node[] }> = [];
  /** bindings in templates `prerender()` wrote into the template's markup: the page module leaves them out */
  readonly tplPainted = new Set<Binding>();
  /** `data-sn-if` templates whose condition is constant, by `file:offset`, for a second pass (null: the uses disagree) */
  readonly decided = new Map<string, boolean>();
  readonly undecided = new Set<string>();
  /** `data-sn-for` templates whose list is constant and whose rows need nothing at run time, by instance path (`instKey`, after the rows' paths around it), with the list's length */
  readonly unrolls = new Map<string, unknown[]>();
  /** the state fields (`file:offset#field`) each decided `data-sn-if` and unrolled loop reads, by its key */
  readonly foldReads = new Map<string, Set<string>>();
  /** the state fields (`$s<sid>.<field>`) whose bindings `dropConstants` left out */
  private readonly frozen = new Set<string>();
  private readonly notUnrolled = new Set<string>();
  /** the second pass: the top-level elements of each unrolled row, with what their item and index are */
  readonly rowOf: WeakMap<P5Element, RowInfo> = new WeakMap();
  /** the second pass: unrolled loops whose list has been compiled (once, for its diagnostics) */
  readonly listCompiled: WeakSet<P5Element> = new WeakSet();
  /** each recursion point and `<sn-component use>`: the components it is in and its nearest root, for expanding it as a use (`inlineInstance`) */
  readonly pointCtx: WeakMap<P5Element, { ch: string[]; en: Use | null }> = new WeakMap();
  /** the second pass: the top nodes of an expanded instance (a recursion point, a choice's case), with the instance path of what is in it */
  readonly instAt: WeakMap<P5Node, string> = new WeakMap();
  /** the scope a use's markup starts, per row or instance it is copied into (`markupOf`) */
  readonly markups = new WeakMap<Use, Map<string, Scope>>();
  /** a layout's `<body>`, which takes the handlers of the page's tag */
  readonly layoutBody: WeakMap<P5Element, Use> = new WeakMap();
  /** text forwarded into a component's named slot by a slot with `slot="…"` (elements carry the attribute) */
  readonly forwarded = new WeakMap<object, string>();
  /** layout files by tag, read once (null: no such layout) */
  readonly layoutFiles = new Map<string, { file: string; text: string } | null>();
  /** component files by tag, read once (null: no such component, a plain custom element) */
  readonly componentFiles = new Map<string, ComponentFile | null>();
  /** `paginate` read once per element (`pageSpec`) */
  readonly pageSpecs: WeakMap<P5Element, PageSpec | null> = new WeakMap();
  /** the component files whose kind is being decided (`componentFile`), against cycles */
  readonly kinding = new Set<string>();
  /** by component id (`ComponentScope.id`): the use, for the refs of its markup */
  readonly useById = new Map<number, Use>();
  /** slot content's top-level elements and the component whose markup they are ('' for the page's) */
  readonly slotEls: Array<{ el: P5Element; caller: string; host: string }> = [];
  /** a component's root, by the element that replaced its tag */
  readonly useOf: WeakMap<P5Element, Use> = new WeakMap();
  /** a component's tag: the use it belongs to */
  readonly hostUse: WeakMap<P5Element, Use> = new WeakMap();
  /** slot content's top-level nodes: the use whose caller wrote them */
  readonly slotOf = new WeakMap<object, Use>();
  /** a fill's top-level nodes (content for a slot that passes data): the placements it renders in */
  readonly fillOf = new WeakMap<object, FillChain>();
  /** an unfilled placement's default, at the top: its placement, compiled there for its diagnostics and types */
  readonly defaultOf = new WeakMap<object, FillChain>();
  /** unfilled placements with an empty default, by the node they were in: compiled when the walk reaches its children */
  readonly emptyDefaults = new WeakMap<object, FillChain[]>();
  /** a component tag: the use whose markup it is in (for slot content, its caller's), for tree placements' nearest root */
  readonly enclosing: WeakMap<P5Element, Use | null> = new WeakMap();
  /** above 0 while a shared definition expands: a tree placement there with no root in it is filled at run time */
  inDef = 0;
  /** walking a shared definition's markup (`compileDefinitionIn`) or a fill's case of a placement in one (`finishTreeFills`): its check expressions are that copy (`CheckExpr.def`) */
  defWalk = 0;
  /** tree placements inside shared definitions: `<slot>`s left for the walk, which makes each a choice anchor */
  readonly runtimeSlots: WeakSet<P5Element> = new WeakSet();
  /** every root's fill for a slot it declares, by id: a case template of each tree placement in a definition it reaches */
  readonly fillDefs: Array<{ id: number; use: Use; k: string; nodes: P5Node[] }> = [];
  /** the fill a tree placement's case template renders (`fillStays`, SN322) */
  readonly caseFill = new Map<number, { id: number; use: Use; k: string; nodes: P5Node[] }>();
  /** component files read as a graph (`fileGraph`) */
  /** tree placements in shared definitions, made choice anchors by the walk; their fills' cases after it (`finishTreeFills`) */
  readonly runtimePlacements: Array<{ el: P5Element; node: NodeDef; k: string; at: Scope; data: string; deps: string[]; members: Map<string, LetEntry>; shape: DefaultShape | null; cases: number[]; map: Record<number, number> }> = [];
  /** the top nodes of a fill's case template and the children it places: the scope each is walked in */
  readonly caseScopes = new WeakMap<object, Scope>();
  graphs?: Map<string, { uses: Set<string>; declares: Set<string>; places: Set<string>; data: Set<string>; helperChoice: boolean; reach?: Set<string>; tree?: boolean }>;
  /** a component tag (or `<sn-component>`) that is another component's root: the outer uses, outer first, whose tag's attributes pass on to it */
  readonly passOn: WeakMap<P5Element, Use[]> = new WeakMap();
  /** where a component's markup starts when its root is not one plain element (a chain's templates, a fill), or the outer components whose root an element also is: the uses, outer first */
  readonly scopeStart: WeakMap<P5Node, Use[]> = new WeakMap();
  /** an element that renders as a component's root besides its own `useOf` (a branch of a chain, a fill, the root of a component tag that is a root): the uses whose tag's attributes it takes */
  readonly landing: WeakMap<P5Element, Use[]> = new WeakMap();
  /** the elements that render as a use's root (`rootMarked`), and the copies `cloneTree` made of them */
  readonly rootEls: WeakSet<P5Node> = new WeakSet();
  /**
   * each copy of such an element, with the element it copies, in the order they were made: a row of a loop the build
   * unrolls is a copy of the loop's markup, so its roots are marked as the originals are (`data-sn-c`, `data-sn-r`)
   */
  private readonly rootCopies: Array<[P5Element, P5Element]> = [];
  /** the children a fill's `<slot>` places (the component's markup): the fill they are placed in */
  readonly childrenOf = new WeakMap<object, FillChain>();
  /** per fill: the scope at its placement (what its children see) and what the fill sees, computed at its first node */
  // (per instance too: the copies of an unrolled row share a component tag's fill, found through its use's host)
  readonly fillScopes = new WeakMap<FillChain, Map<string, { at: Scope; fill: Scope }>>();
  /** a fill that took the place of slot content it was written in (a row, a branch): the slot of that content */
  readonly writtenIn: WeakMap<P5Node, Use> = new WeakMap();
  /** the elements of a tree placement's case template: an instance of their own for `instOf` (first pass) */
  readonly caseInst: WeakMap<P5Element, string> = new WeakMap();
  /** a fill chain `cloneTree` copied, and the chain it was copied from */
  readonly chainCopyOf = new WeakMap<FillChain, FillChain>();
  /** fills of a slot placed more than once: each copy renders, so a literal `id` in one repeats */
  readonly repeatedFills = new WeakSet<object>();
  /** library errors found at every use of a component, reported once per place */
  readonly reportedOnce = new Set<string>();
  /** every use, by component name */
  readonly uses = new Map<string, Use[]>();
  /** the scripts of the components the page uses: module and local name in the page module */
  readonly scripts = new Map<string, { module: string; local: string; name: string; lazy?: string[] }>();
  /** `data-sn-import`: each lazy package's loader, by package, with its local name in the page module */
  readonly lazyLoads = new Map<string, string>();
  /** `data-sn-preload`: the lazy packages the build preloads with the page */
  readonly preloads = new Set<string>();
  /** `merge()`/`remove()` sources: what handlers assign to state paths and components emit, by reference (`@$s3.sel`, `@ev:2:select`) */
  readonly srcOf = new Map<string, Set<string>>();
  /** calls whose sources hold references, resolved after the walk */
  /** write-through targets whose row's source is a reference: added once it is resolved */
  readonly pendingTargets: Array<{ ap: () => ApplyDef | null; rd: Read; ref: string }> = [];
  readonly srcCalls: Array<{ el: P5Element; attr: string; shift: number; fn: string; offset: number; src: string[]; text: string }> = [];
  useIds = 0;
  /** components used inside themselves: their tags (recursion points), and the definition each compiles to */
  readonly points: WeakMap<P5Element, string> = new WeakMap();
  /** the definitions the page's own markup has recursion points or candidates of, in the order expansion found them (`placeUnits`) */
  readonly pointNames: string[] = [];
  /** the unit this first pass placed or made (`placeUnits`): its first pass must not be its output */
  placedUnit: BuildUnit | null = null;
  /** its definitions were compiled before its walk (a unit made here, kept or refused): its first pass must not be its output */
  earlyDefs = false;
  /** under the type check: the unit's names whose check data the walk took (`unitCheck`), the last one's place, whether in order */
  readonly checkDone = new Set<string>();
  checkLast = -1;
  checkOrder = true;
  /** a second pass whose unit does not hold for it after its walk (`shareTemplates`): why, and it is compiled again without one */
  unitStale: string | null = null;
  /** a second pass run by `unitPass`, which copies its output off a unit of its own and gives the unit back: only such a pass places one */
  unitHeld = false;
  /** a first pass compiled again to be the page's output (A2, `compileTwice`): it places a unit as a second pass does */
  finishedFirst = false;
  /** a second pass with a unit: the definitions its walk asked for, each of which the unit must hold and no other (`finishPage`) */
  readonly defsAsked = new Set<string>();
  /** what this page changed of its unit's objects, as they were (`touch`, `restoreUnit`) */
  readonly touched = new Map<object, unknown>();
  /** `<sn-component use>`: one point per candidate, rendered when `use` is its name; `key`: the value of the data that names it, for narrowing */
  readonly choices: WeakMap<P5Element, { name: string; key: string | null; keySrc: string | null; names: string[]; pool?: string[]; first: boolean; keys?: string[]; also?: string[]; hasElse?: boolean; group: ChoiceGroup; keyAt?: number }> = new WeakMap();
  /** `<sn-component use>`: one choice anchor per use, its candidates gathered as the walk reaches them (`finishChoices`) */
  readonly choiceGroups: ChoiceGroup[] = [];
  /** the `<template>` of each `if`, `for`, `else` and recursion point node, which `anchors()` turns into a pair of comments */
  readonly anchorEls: Map<NodeDef, P5Element> = new Map();
  /** each anchor node's start comment, once `anchors()` placed it */
  private readonly anchorStart = new Map<NodeDef, P5Node>();
  /** the head templates `anchors()` made, by template id, placed by `placeTemplates()` */
  readonly headTemplates: Map<number, P5Template> = new Map();
  readonly defs = new Map<string, { tid: number; id: string; use: Use } | null>();
  /** the elements a shared definition renders as its root, by element: its row's item name; given a node even without bindings */
  readonly defRoots: Map<P5Element, { rt: string; node?: NodeDef }> = new Map();
  /** per definition item (`$p<tid>`): the tag attributes its uses pass (`$a` of the item), as root bindings to add after the walk */
  readonly defAttrs = new Map<string, Map<string, Binding>>();
  /** the synthetic tag of a shared definition, whose props are the row's item `rt` */
  readonly defHosts: WeakMap<P5Element, { rt: string }> = new WeakMap();
  /** the page's `<head>`, where shared definitions go */
  head: P5Element | null = null;
  /** nodes of components with `data-sn-early="off"`: the early script leaves their bindings out */
  readonly lateNodes = new WeakSet<NodeDef>();
  /** attributes SN507 has measured, so an expression analysed twice is reported once */
  readonly measured: WeakMap<P5Element, Set<string>> = new WeakMap();
  readonly lineStarts = new Map<string, number[]>();
  readonly page: PageInfo;
  readonly resources: ResourceDef[] = [];
  /** resources with `early="off"`: no preload, no early request (one a request middleware answers or adds a header to) */
  readonly noEarly = new Set<string>();
  /** a GET resource's authentication, from the operation the spec matches (\`security\`): preloads and early requests follow it */
  readonly authOf = new Map<string, Auth>();
  /** by `<template data-sn-for>` outside templates: its reserved space and the content-sized box around it (`planSpace`) */
  private readonly spacePlan = new Map<P5Element, { sized: { el: P5Element; siblings: boolean; widths: string; ranges: Array<[number, number | undefined]> } | null; space: Reserved | null; resources: string[]; names: string[]; waitForm: 'static' | 'if'; waitOff: boolean; form: 'static' | 'if'; list: string; why: string | null; unsized: Array<{ el: P5Element; src: string | null; v: string | null }> }>();
  /** paginated lists over late data that hold no space, and why (the build prints them) */
  readonly unheld: Array<{ file: string; line: number; col: number; why: string }> = [];
  /** the placeholders' rules (`CompiledParts.paint`) */
  readonly paintRules: string[] = [];
  /** the rules that keep what follows a content-sized box invisible while its list's first rows load (`waitFor`) */
  readonly waitRules: string[] = [];
  /** each box whose following siblings wait for its list's first rows, for the build's output */
  readonly waits: Array<{ file: string; line: number; col: number; what: string; widths: string }> = [];
  private spaceN = 0;
  /** the static placeholders and their nodes, given ids after the walk (`placeholders`) */
  private readonly pendingSpace: Array<{ el: P5Element; node: NodeDef }> = [];
  /** the placeholders the walk inserted, settled after it (`settleSpace`) */
  private readonly spaces: Array<{ list: P5Element; names: string[]; k: string; space: Reserved; note: (why: string) => void; ph?: P5Element; node?: NodeDef; tpl?: P5Element }> = [];
  /** origins of resources that could be requested early but are not listed in `origins` */
  readonly unlisted = new Set<string>();
  /**
   * whether a resource's literal `src` may be requested before the page module: same-origin, or a listed origin. The
   * early file requests it with no check of its origin at runtime: its literal start fixes it (a value is encoded, so
   * it cannot start another `/` or `\`, nor go on with the host), as URL parsers read it (tabs and newlines dropped)
   */
  earlyOrigin(src: ResourceDef['src']): 'same' | 'listed' | null {
    const head = typeof src[0] === 'string' ? src[0].replace(/[\t\n\r]/g, '') : '';
    // (`/` alone before a value is not enough: an empty value and a `/` after it would make `//host`)
    if (src.length === 1 ? /^\/(?![/\\])/.test(head) : /^\/[^/\\]/.test(head)) return 'same';
    const m = /^https?:\/\/[^/?#\\]+(?=[/?#\\])/i.exec(head);
    if (!m) return null;
    const origin = new URL(m[0]).origin;
    if ((this.opts.origins ?? []).some((o) => { try { return new URL(o).origin === origin; } catch { return false; } })) return 'listed';
    this.unlisted.add(origin);
    return null;
  }
  readonly resourceEls: Map<string, P5Element> = new Map();
  readonly syncs: SyncDef[] = [];
  /** templates inside a `<dialog>`, at any depth: nothing in them is painted before that dialog opens */
  readonly dlTemplates = new Set<number>();
  /** per resource matched to a spec: its item schema, for write-through (`sch`, provenance sub-paths) */
  readonly itemSchema = new Map<string, { spec: number; schema: unknown }>();
  readonly roots: NodeDef[] = [];
  readonly templates: TemplateDef[] = [];
  readonly actions: ActionDef[] = [];
  readonly remove: P5Element[] = [];
  readonly embedded = new Map<string, number>();
  readonly features = new Set<string>();
  /** action functions called by the page (`archive`, `pgp.decrypt`) */
  readonly calls = new Set<string>();
  nextId = 0;
  nextSid = 0;
  readonly check: CheckUnit | null;
  /** whether `check` is recorded: what the walk tests (`check` names the page, which a shared definition must not read) */
  readonly checking: boolean;
  /**
   * `check`'s lists, as fields of their own: a shared definition's are recorded and linked as any table of the
   * compiler's (`LINK_FIELDS`), so a build that type-checks links its definitions too
   */
  readonly checkFrames: CheckUnit['frames'] = [];
  readonly checkExprs: CheckUnit['exprs'] = [];
  readonly checkResources: CheckUnit['resources'] = [];
  /**
   * a build's first pass with units: the parts of its units' check data the walk took, held by reference (their places
   * in `checkFrames` and `checkExprs` are empty until read: `checkExpr`); null where units are not placed
   */
  readonly checkParts: CheckPartRef[] | null;
  /** StateEntry / LoopEntry → frame index in `check.frames` */
  readonly frameOf = new Map<object, number>();
  /** `sinter check`: the condition a branch is checked under, when it is not its own `data-sn-if` (the `data-sn-else` of a choice); and each `if` binding's, for its `data-sn-else` */
  readonly branchGuard = new WeakMap<object, string>();
  /** an `if` binding's chain so far (its own condition, and each else-if's before it): an else-if after it is shown where none holds */
  readonly chainOf = new WeakMap<Binding, { inner: string; deps: string[]; src: string; elseIf: boolean }>();
  /** the templates of a chain with an else-if (`inElseIfChain`): not decided at build time */
  readonly chainEls: WeakSet<P5Element> = new WeakSet();
  /** a list's empty state (`emptyStates`): the `data-sn-else` after a `data-sn-for`, now a `data-sn-if`, and the list it is about */
  /** the second pass: the expressions of the branches it decided and the lists it unrolled to no rows, which read what they name (SN501) */
  private readonly foldedText: string[] = [];
  readonly emptyOf: WeakMap<P5Element, { list: string; at: P5Element }> = new WeakMap();
  /** index in `check.exprs` of the expression `expr()` recorded last, or null */
  lastExpr: number | null = null;
  /** action elements by literal `id` (`run()` targets) */
  readonly idEls: Map<string, P5Element> = new Map();
  /** check unit: the expressions recorded per element, so `run()` targets can type their `$event` */
  readonly exprsOf: Map<P5Element, Array<{ attr: string; i: number }>> = new Map();
  /** handlers that call `run()` or `refresh()`, for SN509 */
  readonly flows: Array<{ el: P5Element; attr: string; shift: number; runs: NonNullable<ExprResult['runs']>; refreshes: NonNullable<ExprResult['refreshes']> }> = [];
  /** first paint: page-level nodes with bindings, and every state scope's fields */
  readonly paints: Array<{ el: P5Element; node: NodeDef }> = [];
  /** the element that declared each resource and stream, for `runtimeReasons` */
  readonly declAt: WeakMap<object, P5Element> = new WeakMap();
  readonly stateInits: Array<{ sid: number; fields: Array<{ key: string; code: string; deps: string[] }>; persist: string | null }> = [];
  /** `<html data-sn-prefetch="off">`: other pages do not prefetch or prerender this one */
  prefetchOff = false;
  /** `data-sn-signed-in` on `<html>`: the page needs a session; `f` its condition over `$url` (none: always) */
  signedIn: { el: P5Element; f: number | null } | null = null;
  /** the guard, checked against the page's APIs (\`signedInGuard()\`): what the early script and the page module redirect with */
  guard: NonNullable<IR['si']> | null = null;
  /** `<html data-sn-swap="off">`: links to this page load it */
  swapOff = false;
  /** the kept elements (`data-sn-permanent`) and their names */
  readonly permanentEls: P5Element[] = [];
  readonly permanentNames: string[] = [];
  /** how many kept elements the walk is inside (a kept element in another is SN346) */
  keptDepth = 0;
  /** with swaps on, whether `n` is a kept element or inside one */
  inKept(n: P5Node): boolean {
    return this.keptOf(n) !== undefined;
  }
  /** with swaps on, the name of the kept element `n` is or is in */
  keptOf(n: P5Node): string | undefined {
    if (!this.opts.swap) return;
    for (let p: P5Node | null = n; p; p = (p as P5Element).parentNode as P5Node | null) if (this.permanentEls.includes(p as P5Element)) return this.permanentNames[this.permanentEls.indexOf(p as P5Element)];
  }
  /** each kept element's next id once its walk is done (its placeholders are numbered after the walk, in its range) */
  readonly keptNext = new Map<string, number>();
  /** the kept elements that bind (their ids from their range), and where each kept element was written */
  readonly keptBound = new Set<string>();
  readonly keptSource = new Map<string, string>();
  readonly keptSlot = new Set<string>();
  /** `data-sn-path` patterns (for `$url` in the early file's requests) */
  pathList: string[] = [];
  /** `$s<sid>.<name>` paths a persisted model writes at mount */
  readonly persisted = new Set<string>();
  /** models on `$url` parameters: whether each binds a list (`<select multiple>`, a checkbox with a `value`) */
  readonly urlBinds: Array<{ name: string; array: boolean; report: (msg: string) => void }> = [];
  /** links and what the build can see of where they go (static `href`s, the literal starts of bound ones); elements whose `href` is bound */
  readonly hrefs: Array<{ el: P5Element; prefixes: HrefPrefix[]; literal: boolean; query?: string[]; src?: string }> = [];
  readonly boundHrefs: Set<P5Element> = new Set();
  /**
   * Same-page links (query-links.ts): the query parameters the page reads, from the IR's dependencies
   * (`$url.<name>`); null when it reads `$url` whole or by a computed name, or has none.
   */
  urlReads(ir: IR, patterns: string[]): string[] | null {
    const fromPath = new Set(patterns.flatMap((p) => p.split('/').filter((x) => x[0] === ':').map((x) => x.slice(1))));
    const names = new Set<string>();
    let whole = false;
    eachPath(ir, (p) => {
      if (typeof p !== 'string' || (p !== '$url' && !p.startsWith('$url.'))) return;
      const n = p.slice(5).split('.')[0] ?? '';
      // `$url`, `$url[k]` (`*`) and the like: every parameter may be read
      if (p === '$url' || /^[*#~{]/.test(n)) whole = true;
      else names.add(n);
    }, () => {});
    const query = [...names].filter((n) => !fromPath.has(n));
    return whole || !query.length ? null : [...names].sort();
  }
  /**
   * The URLs the page is served at, and the forms of them the source may link to: `pagePaths`
   * (`/about/`, `/about`, `/`, `/index.html`, `data-sn-path` patterns) and the page's file (`/about.html`).
   */
  ownPaths(patterns: string[]): string[] {
    const rel = this.opts.file.slice(this.opts.root.length).replace(/^\/+/, ''), base = this.opts.base ?? '/';
    return [...new Set([...pagePaths(rel, base, patterns), ...(patterns.length ? [] : [(base.replace(/\/*$/, '/')) + rel])])];
  }
  /** Whether a link the build can see goes to the page itself: a static `href` resolved against the page's file, or a bound one by its start. */
  seesSameLink(paths: string[]): boolean {
    const rel = this.opts.file.slice(this.opts.root.length).replace(/^\/+/, ''), here = 'http://x' + (this.opts.base ?? '/').replace(/\/*$/, '/') + rel;
    return this.hrefs.some((h) => h.prefixes.some((p) => {
      // a static relative `href` (`about.html?q=1`, `./?q=1`): resolved as the browser would, from the page's file
      if (h.literal && p.s && !/^([a-z][a-z0-9+.-]*:|\/|\?|#)/i.test(p.s)) {
        try { const u = new URL(p.s, here); return samePage({ s: u.pathname + (u.search || '?'), whole: true }, paths); } catch { return false; }
      }
      return samePage(p, paths);
    }));
  }
  /**
   * SN519: a pager link (a query-only `href` that sets a `model` (paginate) parameter: static, or a `data-sn-href`
   * template, whose parameter names are literal) that drops query parameters the page reads. A filter or tab
   * link that drops the page is how a list starts at page 1; a static `href` beside a bound one is its fallback.
   */
  checkDroppedQuery(reads: string[], patterns: string[]): void {
    const models = new Set(this.pageModels.map((m) => m.name));
    const fromPath = new Set(patterns.flatMap((p) => p.split('/').filter((x) => x[0] === ':').map((x) => x.slice(1))));
    const query = reads.filter((n) => !fromPath.has(n) && !models.has(n));
    for (const h of this.hrefs) {
      const v = h.prefixes[0]?.s;
      if (!h.query && (!h.literal || v?.[0] !== '?' || this.boundHrefs.has(h.el))) continue;
      const has = new Set(h.query ?? new URLSearchParams(v!.slice(1).split('#')[0]).keys());
      const model = [...has].find((n) => models.has(n));
      if (model === undefined) continue;
      const dropped = query.filter((n) => !has.has(n));
      const name = h.query ? 'data-sn-href' : 'href', shown = h.src ?? v;
      if (dropped.length) report(this, h.el, name, 'SN519', `\`${shown}\` keeps only its own query: ${dropped.map((n) => `\`${n}\``).join(', ')}, which this page reads, ${dropped.length > 1 ? 'are' : 'is'} dropped when it is followed`, 0,
        `keep ${dropped.length > 1 ? 'them' : 'it'} in the link's template (\`data-sn-href="?${dropped.map((n) => `${n}={$url.${n}}&`).join('')}${model}={n}"\`: a parameter that is not set is left out), or leave ${dropped.length > 1 ? 'them' : 'it'} out on purpose`);
    }
  }
  /** `model` (paginate) parameters: one is never a list */
  readonly pageModels: Array<{ name: string; report: (msg: string) => void }> = [];
  /**
   * The checks that need every array parameter: one bound as a list and as one value (SN210), a list
   * written to a parameter that is not one (SN210), a list tested as a condition (SN211).
   */
  checkUrlArrays(arrays: Set<string>) {
    // a write to an array parameter goes through `$l` (location.ts), decided here: the runtime keeps no
    // list of them for writes. Same length as `$u`, so source maps still line up.
    if (arrays.size) this.fns.forEach((f, i) => {
      if (f.includes('$.$u(')) for (const n of arrays) f = f.split(`$.$u(${JSON.stringify(n)}, `).join(`$.$l(${JSON.stringify(n)}, `);
      this.fns[i] = f;
    });
    for (const p of this.pageModels) if (arrays.has(p.name)) p.report(`\`model\` (paginate) takes a URL parameter that is one value; \`$url.${p.name}\` is a list (a \`<select multiple>\` or a checkbox with a \`value\` binds it)`);
    for (const b of this.urlBinds) if (!b.array && arrays.has(b.name)) b.report(`\`$url.${b.name}\` is a list elsewhere on the page (a \`<select multiple>\` or a checkbox with a \`value\`), and one value here; bind it as a list everywhere`);
    for (const w of this.page.urlWrites ?? []) {
      if (w.list && !arrays.has(w.name)) w.report('SN210', `\`$url.${w.name}\` is one value (no \`<select multiple>\` or checkbox with a \`value\` binds it), and a list is written to it; write one value`);
      if (w.test && arrays.has(w.name)) w.report('SN211', `\`$url.${w.name}\` is a list and always truthy; use \`$url.${w.name}.length\``);
    }
  }
  /** resources without `key` typed as a list (`type="Comment[]"`, an OpenAPI list), with what says so */
  readonly listTyped = new Map<string, string>();
  /** SN542: `upsert`, `patch` or `remove` of a resource without `key` that holds a list changes the whole list */
  checkListWrites() {
    const what: Record<string, string> = { upsert: 'replaces the whole list with the item', merge: 'merges the fields into the list', remove: 'sets the whole list to `null`' };
    for (const w of this.page.listWrites ?? []) {
      const why = this.listTyped.get(w.name);
      if (why) w.report('SN542', `\`${w.fn}\` on \`${w.name}\` ${what[w.fn] ?? 'changes the whole list'}: resource \`${w.name}\` has no \`key\`, and ${why}`,
        'add `key` with the field that identifies an item, such as `key="id"`; to replace the list, reload it with `refresh()`');
    }
  }
  /** the page's array parameters (`IR.urlArrays`), sorted */
  urlArrays(): string[] { return [...new Set(this.urlBinds.filter((b) => b.array).map((b) => b.name))].sort(); }
  /** bindings `prerender()` wrote into the HTML as constants: the early chunk leaves them out */
  readonly painted = new Set<Binding>();
  /** what `prerender()` wrote for each binding it wrote into the HTML or a template's markup */
  readonly paintValue = new Map<Binding, ConstantWrite>();
  /** what each binding in the rows of an unrolled loop writes, by the row's instance path (null: not a constant), for the second pass */
  readonly rowPaint = new Map<Binding, Map<string, ConstantWrite | null>>();
  /** each recursion point and candidate of `<sn-component use>` (`pick`: its `use`, compiled), for `prerender()`'s decisions */
  readonly pointOf = new Map<NodeDef, { el: P5Element; group: ChoiceGroup | null; top: boolean; pick: { code: string; deps: PathRef[] } | null }>();
  /** bindings `dropConstants` left out: constant for good */
  readonly dropped = new Set<Binding>();
  /** the first pass: the rows of each unrolled loop rendered from its compiled templates, by its key, for the second (`rowRenderer`) */
  readonly rendered = new Map<string, RenderedRows>();
  /** the first pass: why each loop or choice it decided was not rendered, by key (the second pass counts it where it compiles it instead) */
  readonly unrendered = new Map<string, { why: string; rows: number }>();
  /** the diagnostics the walk reported in each template's content (its nested templates' too), by template: rows it renders are not rendered (`rowRenderer`) */
  readonly tplDiags = new Map<number, number>();
  /** the candidates of a choice (by its first candidate's tag) whose tags were reported on: such a case it renders outside rows is not rendered (`rowRenderer`) */
  readonly choiceDiags: WeakMap<P5Element, Set<string>> = new WeakMap();
  /** a `data-sn-if` or `data-sn-for` template's attribute as written, before the walk strips it (`rowRenderer`: what the second pass folds) */
  readonly snSource: WeakMap<P5Element, string> = new WeakMap();
  /**
   * The first pass, rows rendered (`rowRenderer`): a template element's attributes as the walk met them, before it
   * stripped what it compiled: what the second pass's minifier and layout read on that element in an unrolled row
   * before its bindings are painted (`RenderedRows.shown`)
   */
  readonly snAttrs: WeakMap<P5Element, P5Element['attrs']> = new WeakMap();
  /** whether the walk records `snAttrs` (the first pass, rows rendered) */
  keepsAttrs = false;
  /** the second pass: the top elements of rendered rows (`RenderedRows`), the first of each block with what the walk does for it */
  readonly renderedAt: WeakMap<P5Element, { tpl: P5Element; list: string; offset: number; rows: RenderedRows } | null> = new WeakMap();
  /** the second pass: the resources the rendered rows read (`RenderedRows.reads`), read for SN501 */
  private readonly renderedReads = new Set<string>();
  /** the second pass: the rendered rows' empty texts, taken out once the markup is minified (`RenderedRows.empty`) */
  private readonly renderedEmpty: P5Node[] = [];
  /** the second pass: the rendered rows' elements with the attributes their markup had before paint (`RenderedRows.shown`: what a rendered row's element had as attributes in the markup it stands for, before its bindings were painted, which the minifier reads on it) */
  private readonly renderedShown: Array<[P5Element, P5Element['attrs']]> = [];
  /** the second pass: rendered images' marks of scoped styles, written after the image pipeline (`RenderedRows.late`) */
  private readonly renderedLate: Array<[P5Element, P5Element['attrs']]> = [];
  /** the value attributes of each element, the bindings each made, and whether it was reported on (`collectConstants`) */
  readonly attrSources: Array<{ src: P5Element; node: NodeDef; attr: string; bindings: Binding[]; noted: boolean }> = [];
  /** the first pass: what the second one writes before the layout (`CompileOptions.constants`), and the state fields they read */
  readonly constants = new Map<string, ConstantWrite[] | null>();
  readonly constantSites = new Set<string>();
  /** the first pass: the trees over the expansion limit, by key, with the limit, for the second pass to report too */
  readonly overLimit = new Map<string, number>();
  /**
   * The first pass: a copy of the markup the layout reads (before the layout), the layout's answers for its images
   * and lists then, and the styled roots in the copy, for the dry run of constant classes and styles (`dryRun`)
   */
  dry: { doc: DefaultTreeAdapterMap['document']; styled: Set<P5Element>; imgs: string; space: string; twin: Map<P5Element, P5Element>; traces: Map<P5Element, ReserveTrace> } | null = null;
  /** the second pass: images whose `src` or `srcset` `prefold` wrote, which resolve against the page as in the browser */
  private readonly foldedUrl = new WeakSet<P5Element>();
  /** the page's stylesheets as a cascade (images: boxes of static and bound images) */
  layout: Layout | null = null;
  /** a bound `<img src>` goes through the resizing service (`remoteImages`), with these widths */
  remoteUsed = false;
  readonly remoteWidths = new Set<number>();

  /** B1 (stage5-b1.md): the page-level branches and loops the first pass's walk recorded, for `fromWalk`; null when not recording */
  fw: FromWalk | null = null;

  constructor(readonly opts: CompileOptions) {
    this.checkParts = opts.check && opts.units && unitsOn() ? [] : null;
    this.check = !opts.check ? null : this.checkParts
      ? checkUnitWithParts(opts.file, this.checkResources, this.checkFrames, this.checkExprs, this.checkParts)
      : { file: opts.file, resources: this.checkResources, frames: this.checkFrames, exprs: this.checkExprs };
    this.checking = !!opts.check;
    const ns = new Map<string, Set<string>>();
    for (const [k, v] of Object.entries(opts.helpers.namespaces)) ns.set(k, new Set(v.members));
    this.page = {
      resources: new Map(), helpers: new Set(opts.helpers.names), namespaces: ns,
      actions: new Set([...(opts.actions?.names ?? []), ...Object.keys(opts.actions?.namespaces ?? {})]),
      usedHelpers: new Set(), usedNs: new Map(), usesNow: false, pathParams: new Set(), dialogs: new Set(), popovers: new Set(), fed: new Set(), ids: new Map(), emitted: new Set(),
      ...(opts.apis?.list.some((a) => a.token) ? { tokens: true } : {}),
      ...(opts.dev ? { dev: true } : {}),
      ...(opts.helperWrites?.size ? { helperWrites: opts.helperWrites } : {}),
    };
    const l = opts.locale;
    if (l) {
      const b = l.base.startsWith('/') ? l.base.replace(/\/?$/, '/') : '/';
      // a page whose paths have parameters: its path in another language is the browser's, with that language's prefix
      // (a language's segment: its `paths` entry, else its tag)
      // ('' for a language on its own domain: its paths have none)
      const own = l.paths?.[l.name] ?? l.name, seg = l.paths ? `((${JSON.stringify(l.paths)})[l] ?? l)` : 'l';
      const localeUrl = l.urls ? `((l) => (${JSON.stringify(l.urls)})[l])`
        : !l.paths ? `((l) => ${JSON.stringify(b)} + l + location.pathname.slice(${b.length + l.name.length}))`
        : `((l, s = ${seg}) => ${JSON.stringify(b)} + (s ? s + '/' : '') + location.pathname.slice(${b.length + (own ? own.length + 1 : 0)}))`;
      this.page.locale = { name: l.name, messages: null, localeUrl, ...(l.urls ? { ownUrls: true } : {}), ...(l.prefix === false ? { prefix: false as const } : {}) };
    }
    if (opts.folds?.size) this.page.folds = { values: opts.folds, literal: jsLiteral };
    const cns = Object.keys(opts.contentNs ?? {});
    if (cns.length) this.page.contentNs = new Set(cns);
    if (opts.axisUrls && Object.keys(opts.axisUrls).length) this.page.axisUrl = `((s, k) => (${JSON.stringify(opts.axisUrls)})[s]?.[k])`;
    // helpers whose declaring module reaches a lazy package: each module loads whole, when a let first needs it
    const reach = opts.lazyModule;
    if (reach) {
      const lazy = new Map<string, { i: number; name: string }>(), mods = new Map<string, number>();
      const add = (key: string, mod: string | null | undefined, name: string) => {
        if (!mod) return;
        let i = mods.get(mod);
        if (i === undefined) {
          const pkgs = reach(mod);
          if (!pkgs.length) return;
          mods.set(mod, (i = this.lazyMods.push({ module: mod, local: `$lh$${this.lazyMods.length}`, lazy: pkgs }) - 1));
        }
        if (i >= 0) lazy.set(key, { i, name });
      };
      for (const h of opts.helpers.names) { const o = opts.helpers.from?.[h]; add(h, o?.module ?? opts.helpers.module, o?.name ?? h); }
      for (const [k, v] of Object.entries(opts.helpers.namespaces)) {
        if (isContentNsModule(v.module)) continue;
        for (const m of v.members) { const o = v.from?.[m]; add(`${k}$${m}`, o?.module ?? v.module, o?.name ?? m); }
      }
      if (lazy.size) this.page.lazy = lazy;
    }
  }

  /** the helper modules that reach lazy packages (`page.lazy` indexes them) */
  readonly lazyMods: Array<{ module: string; local: string; lazy: string[] }> = [];

  run(html: string): CompiledParts & { canonicalOnly?: boolean } {
    return this.finishPage(this.walkPage(html));
  }

  /** the diagnostics `walkPage` reported, before anything evaluated the page (`decideFor` keeps these) */
  private walked = 0;
  /** what `finishPage` takes over from the walk */
  private walk: { doc: DefaultTreeAdapterMap['document']; images: ReturnType<typeof rewriteImages> | undefined; paths: string[] } | null = null;

  /** The page parsed, expanded and walked: its program, up to evaluating it (`prerender`). */
  walkPage(html: string): NonNullable<Compiler['walk']> {
    return this.walkExpanded(this.expandPage(html));
  }

  /**
   * The page parsed, its layout merged and its components expanded, with what checks the expanded tree (`walkPage`'s
   * first steps): nothing here reads what a first pass decided, so a template's entries can start from one copy of it
   * (`keptExpansion`).
   */
  expandPage(html: string): DefaultTreeAdapterMap['document'] {
    let doc = parsedDocument(html);
    tag(this, doc, { file: this.opts.file, src: html, chain: [] });
    if (isLayoutFile(this, this.opts.file)) this.diagnostics.push({ severity: 'error', code: 'SN318', message: 'a layout is not a page: a page uses it by its tag. Leave `src/layouts/` out of the build\'s inputs', file: this.opts.file, line: 1, col: 1 });
    else doc = mergeLayout(this, doc) ?? doc;
    pagesOf(this, doc);
    this.head = findHead(doc);
    expandComponents(this, doc, []);
    emptyStates(this, doc);
    strayAndRepeated(this, doc);
    accessible(this, doc);
    slotsPlaced(this);
    return doc;
  }

  /**
   * What other pages read of this one before it compiles, without its walk (`pageHead`): its `data-sn-path` patterns
   * (`pathPatterns`), `<html data-sn-prefetch="off">` and `<html data-sn-swap="off">`, read off the page with its layout
   * merged and its entry's path written (`expandPage`'s first steps), as the walk reads them there.
   */
  readHead(html: string): PageHead {
    const doc0 = parsedDocument(html);
    tag(this, doc0, { file: this.opts.file, src: html, chain: [] });
    const doc = isLayoutFile(this, this.opts.file) ? doc0 : mergeLayout(this, doc0) ?? doc0;
    pagesOf(this, doc);
    const el = doc.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'html');
    const off = (n: string) => !!el && attr(el, `data-sn-${n}`)?.trim() === 'off';
    return { path: pathPatterns(this, doc), prefetchOff: off('prefetch'), swapOff: off('swap') };
  }

  /** `walkPage` after `expandPage`: what the first pass decided applied, the layout, the walk */
  walkExpanded(doc: DefaultTreeAdapterMap['document']): NonNullable<Compiler['walk']> {
    this.keepsAttrs = collecting(this) && renderOn();
    // the second pass: what the first decided, per instance, at any depth (decided templates and choices, unrolled loops)
    if (this.opts.decided?.size || this.opts.unrolled?.size) this.expandConstants(doc, '', false);
    if (this.opts.urls) canonical(this, doc);
    // a page in one language says which: `<html lang="de">`
    if (this.opts.locale && this.opts.locale.prefix !== false) { const h = doc.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'html'); if (h) setAttr(h, 'lang', this.opts.locale.name); }
    // the page's language, for what the build sorts (`order` on a `file:` list): its `<html lang>`, the layout's included;
    // and in an app that sets no locale itself, the locale of `$locale` and the formatters (`pageLocale`)
    { const h = doc.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'html'); this.pageLang = (h && attr(h, 'lang')) || undefined; this.htmlLocale = h && !this.tagBindsLang ? literalLang(h) : undefined; }
    checkHead(this);
    const co = coexistingIds(this, doc);
    const twice = componentIds(this, co);
    for (const { el, why } of this.repeatedIds) {
      const site = this.siteKey(el);
      if (site && twice.has(site)) continue;
      if (site) twice.add(site);
      report(this, el, 'id', 'SN532', `\`id="${attr(el, 'id')}"\` is in markup that renders more than once (${why}): the page would have that id more than once`, 0,
        `compute it from the row: \`data-sn-attr="{ id: '${attr(el, 'id')}-' + item.id }"\`, or move the element out of the repeated markup`);
    }
    duplicateIds(this, co, twice);
    // the second pass: bindings the first found constant for good, written before the layout and the images read the markup
    if (this.opts.constants?.size) this.prefold(doc);
    const sheets = this.opts.styles ?? this.opts.images?.styles;
    // rendered rows, as the markup they stand for to the minifier, the layout and the images: the bindings the old
    // route still has there, not their paint (`RenderedRows.shown`); painted again before `declare`
    const painted = this.renderedShown.map(([e]) => e.attrs);
    for (const [e, a] of this.renderedShown) e.attrs = a;
    // builds: comments and white space that show nothing out, before anything counts nodes (docs/minify.md)
    if (this.opts.minify) this.minify(doc);
    // rendered rows' empty texts: elements to the minifier (`WRITTEN`), nothing in the page
    for (const t of this.renderedEmpty) { const kids = (t as { parentNode?: P5Parent }).parentNode?.childNodes as P5Node[] | undefined; const i = kids?.indexOf(t) ?? -1; if (i >= 0) kids!.splice(i, 1); }
    // the first pass: a copy of the markup the layout reads, for the dry run of constant classes and styles (`dryRun`)
    if (sheets?.length && collecting(this)) this.snapshot(doc);
    const layout = this.layout = sheets?.length ? new Layout(sheets, doc, this.layoutOptions()) : null;
    // the lists whose rows arrive after the first paint: their space, before anything else reads the markup's bindings
    if (layout) this.planSpace(doc, layout);
    if (layout && this.dry) { this.dry.imgs = this.layoutAnswers(doc, layout); this.dry.space = this.spaceAnswers(); }
    const images = this.opts.images ? rewriteImages(doc, this.imageContext(layout)) : undefined;
    this.renderedShown.forEach(([e], i) => { e.attrs = painted[i]!; });
    // (the marks of rendered images, after the image pipeline, as the old route's walk writes them)
    for (const [e, marks] of this.renderedLate) for (const m of marks) setAttr(e, m.name, m.value);
    declare(this, doc);
    const paths = pathPatterns(this, doc);
    this.pathList = paths;
    // (the shift audit, `SN_UNITS_SHIFT_AT=walk`: the whole first pass numbered otherwise, from before its walk)
    // (`SN_UNITS_SHIFT_AT=p2`: the second pass numbered otherwise, from before its walk, which ships: the canonical
    // forms must be the same, stage5-assembly.md step 0; not in dev, which keeps every function it made, the shift's too)
    const second = !!(this.opts.decided || this.opts.unrolled || this.opts.constants);
    if (unitShift && (proc?.env.SN_UNITS_SHIFT_AT === 'walk' ? !second : proc?.env.SN_UNITS_SHIFT_AT === 'p2' && second && !this.opts.dev)) {
      for (let i = 0; i < unitShift; i++) { newTemplate(this); this.fn(`() => "sn-shift ${i}"`); }
      this.nextSid += unitShift;
      this.useIds += unitShift;
      this.nextId += unitShift;
    }
    // builds: the page's definitions from the build's units, before anything is numbered (`units.ts`); in a second pass
    // (whose numbers ship) a unit of its own, held whole and given back after the page's output is copied (stage5-a1.md)
    // (a second pass's: the definitions of the points left in its tree, which its walk compiles, `livePoints`)
    // (only a second pass that gives its unit back after its output, `unitPass`: any other compiles as before; a first
    // pass that is finished, compiled again to be the output, places one as a second pass does: A2)
    const ships = second || this.finishedFirst;
    // (not with a source map: a function the page and the unit both write is at the unit's place, which comes first,
    // where the old route has the page's when the page wrote it first: another site, not another number. Counted)
    if (ships && this.unitHeld && this.opts.units && this.opts.sourcemap && unitsOn() && units2On() && !this.opts.describeOnly && !this.opts.dev && this.livePoints(doc).size) unitFallback('pass 2: a source map');
    const live = ships && this.unitHeld && !this.opts.sourcemap && this.opts.units && unitsOn() && units2On() && !this.opts.describeOnly && !this.opts.dev ? this.livePoints(doc) : null;
    if (this.opts.units && unitsOn() && (!ships || live?.size) && !this.opts.describeOnly && !this.opts.dev) {
      // (B1: what placing it adds to the page's tables, which the second pass from this walk takes out: `fromWalk`)
      const sizes = this.fw && this.pointNames.length ? this.fwSizes() : null;
      this.placedUnit = placeUnits(this, this.opts.units as UnitStore, [this.keepsAttrs, pageLocale(this) ?? '', this.page.axisUrl ?? '', this.finishedFirst ? 'first' : ''].join('\u0001'), ships, live ?? undefined);
      if (sizes && (this.placedUnit || this.earlyDefs)) { this.fw!.unit = { ...this.fwSince(sizes), f1: this.fns.length, fnUses: this.fnUses.slice() }; this.fwWatchUnit(); }
      if (ships) holdUnit(this);
      // (a unit refused after its definitions were compiled here: the page compiled again without one, `compileTwice`)
      if (ships && !this.placedUnit && this.earlyDefs) this.unitStale = 'its unit refused';
    }
    const walking = FW_WALKING;
    FW_WALKING = this.fw;
    try { walkChildren(this, doc, { scope: { loops: [], states: [] }, list: this.roots, tid: -1, path: [], stateIdx: -1 }); } finally { FW_WALKING = walking; }
    // (B1: the unit's entries watched in the walk only: what follows goes over every definition, `fwWatchUnit`)
    if (this.fw?.watched) for (const o of this.fw.watched.splice(0)) for (const m of ['get', 'has', 'set', 'delete', 'add']) delete (o as unknown as Record<string, unknown>)[m];
    finishTreeFills(this);
    defRootBindings(this);
    finishChoices(this);
    resolveSources(this);
    fileUses(this);
    this.applyAliases(doc);
    this.markScoped();

    for (const [name, id] of this.embedded) {
      const r = this.resources.find((x) => x.name === name);
      if (r) r.data = id;
    }
    this.fileScripts(doc);
    this.declareLayers(doc);
    if (this.opts.embed) this.addPlaceholders(doc);
    this.placeholders();
    // read by what the second pass decided and took out (a branch, a list with no entries): read
    let folded: Set<string> | undefined;
    for (const n of this.renderedReads) { const info = this.page.resources.get(n); if (info) info.used = true; }
    for (const info of this.page.resources.values()) {
      if (!info.used && !(folded ??= foldedNames(this.foldedText)).has(info.name)) {
        const el = this.resourceEls.get(info.name)!;
        report(this, el, 'name', 'SN501', `resource \`${info.name}\` is declared but never read`, 0);
      }
    }
    runTargets(this);
    if (this.opts.swap && !this.swapOff) swapScripts(this, doc);
    runCycles(this);
    // (B1: where an embedded resource's element stood, whose id is in document order: `renumberIds`)
    if (this.fw && this.embedded.size) {
      const ids = new Map([...this.embedded].flatMap(([n, id]) => { const el = this.resourceEls.get(n); return el ? [[el, id] as const] : []; }));
      const out = new Set<P5Node>(this.remove);
      for (const el of this.remove) {
        const id = ids.get(el), p = el.parentNode as P5Parent | null;
        if (id === undefined || !p) continue;
        // (the next node that stays and may hold an id: an element, an anchor; the elements after it may go too, the
        // texts merge)
        const kids = p.childNodes as P5Node[];
        let k = kids.indexOf(el as never) + 1;
        while (k < kids.length && (out.has(kids[k]!) || !(isElement(kids[k]!) || kids[k]!.nodeName === '#comment'))) k++;
        (this.fw.gone ??= []).push({ id, parent: p, next: kids[k] ?? null });
      }
    }
    for (const el of this.remove) detach(el);
    this.markLowPriority();
    this.walked = this.diagnostics.length;
    return (this.walk = { doc, images, paths });
  }

  /** after the walk: the marks of components' roots and slot content that scoped styles and devtools read (`walkExpanded`; `fromWalk` again for the markup it walks) */
  markScoped() {
      // the component's name on its root: in dev builds for devtools, and on pages with scoped styles,
      // which start at the roots and stop at other components' roots and at slot content (`data-sn-s`)
      const styled = [...this.uses.keys()].filter((n) => this.componentFiles.get(n)?.css);
      if (this.opts.dev || styled.length) for (const list of this.uses.values()) for (const u of list) {
        if (u.head) continue;
        // a chain root: each branch carries it; a fill that is the root is the caller's markup, and a component tag's root the inner
        // component's (a branch of its own markup is its own, slot content of an outer use or not: a choice's case in a fill)
        for (const el of u.shape ? landingOf(u.shape).filter((e) => !this.slotOf.has(e) || this.origins.get(e)?.file === this.componentFiles.get(u.name)?.file) : [u.root]) { touchMark(this, el); setAttr(el, 'data-sn-c', u.name); }
      }
      // an element that is also the root of outer components (through their tag as root): their names, for their root rules
      if (styled.length) for (const list of this.uses.values()) for (const u of list) for (const el of rootMarked(this, u)) {
        const outer = [...new Set((this.landing.get(el) ?? []).filter((x) => x.name !== u.name && this.componentFiles.get(x.name)?.css).map((x) => x.name))];
        if (outer.length) { touchMark(this, el); setAttr(el, 'data-sn-r', outer.join(' ')); for (const n of outer) this.rootStyled.add(n); }
      }
      // a copy of a root (a row of an unrolled loop): its marks are its original's, so its scoped styles apply to it too
      if (this.opts.dev || styled.length) for (const [from, copy] of this.rootCopies) for (const n of ['data-sn-c', 'data-sn-r']) {
        const v = attr(from, n);
        if (v !== undefined && attr(copy, n) === undefined) { touchMark(this, copy); setAttr(copy, n, v); }
      }
      if (styled.length) for (const x of this.slotEls) if (attr(x.el, 'data-sn-c') === undefined) { touchMark(this, x.el); setAttr(x.el, 'data-sn-s', x.caller); }
  }

  /**
   * The components whose recursion points and choices' candidates (`points`) are left in the tree, which the walk
   * compiles a shared definition of: a second pass places a unit of these (stage5-a1.md). A page whose every instance the
   * first pass decided (an email from a file, its rows rendered) has none left, and compiles no definition.
   */
  livePoints(doc: P5Parent): Set<string> {
    const out = new Set<string>(), todo: P5Node[] = [...doc.childNodes as P5Node[]];
    while (todo.length) {
      const n = todo.pop()!;
      if (!isElement(n) || this.renderedAt.has(n)) continue;
      const p = this.points.get(n);
      if (p !== undefined) out.add(p);
      todo.push(...n.childNodes as P5Node[]);
      const t = (n as P5Template).content;
      if (t) todo.push(...t.childNodes as P5Node[]);
    }
    return out;
  }

  /**
   * An element's `data-sn-style` entries as one binding (`Binding.g`): its function returns the values in the
   * order of its names, which are listed once per distinct list in the IR (`sg`), and the runtime writes those
   * that changed. What a page with many styled elements ships (a component library that renders a tree, one
   * element per node, each with the properties it may have) is then one function and one binding per element,
   * not one of each per property. Entries that all read one object under their own key
   * (`{ color: node.style.color, 'font-size': node.style['font-size'] }`) read it once. Only plain entries are
   * grouped: not one that reads `$el` or compares a row with an outer value (`s`). The names stay the literal
   * keys the compiler checked; the runtime sets only those.
   */
  groupStyles(): string[][] {
    const lists: string[][] = [], byKey = new Map<string, number>();
    const prefix = '($) => (';
    const group = (node: NodeDef) => {
      const st = node.b.filter((b) => b.k === 'style' && b.n !== undefined && b.f !== undefined && !b.e && !b.s);
      if (st.length < 2) return;
      const codes = st.map((b) => this.fns[b.f!]!);
      if (!codes.every((c) => c.startsWith(prefix) && c.endsWith(')'))) return;
      const exprs = codes.map((c) => c.slice(prefix.length, -1));
      const names = st.map((b) => b.n!);
      // one object read under each entry's own name: read it once
      let object: string | null = null;
      const reads = exprs.map((x) => {
        let n: acorn.Expression;
        try { n = parseExpression(x) as acorn.Expression; } catch { return null; }
        if (n.type !== 'MemberExpression') return null;
        const key = n.computed ? (n.property.type === 'Literal' && typeof n.property.value === 'string' ? n.property.value : null) : (n.property as acorn.Identifier).name;
        return key === null ? null : { object: x.slice(n.object.start, n.object.end), key };
      });
      if (reads.every((r, i) => r && r.key === names[i] && r.object === reads[0]!.object)) object = reads[0]!.object;
      const code = object !== null
        ? `($) => (((o) => [${names.map((n) => (/^[A-Za-z_$][\w$]*$/.test(n) ? `o.${n}` : `o[${JSON.stringify(n)}]`)).join(', ')}])(${object}))`
        : `($) => ([${exprs.map((x) => `(${x})`).join(', ')}])`;
      const key = JSON.stringify(names);
      let g = byKey.get(key);
      if (g === undefined) byKey.set(key, (g = lists.push(names) - 1));
      const d = new Map<string, PathRef>();
      for (const b of st) for (const x of b.d ?? []) d.set(JSON.stringify(x), x);
      const merged = devBinding(this, { k: 'style', f: this.fn(code, this.fnAt[st[0]!.f!] ?? null), g, ...(d.size ? { d: [...d.values()] } : {}), ...(st.some((b) => b.i) ? { i: 1 as const } : {}) });
      for (const b of st) if (--this.fnUses[b.f!]! === 0) this.fns[b.f!] = '0';
      const at = node.b.indexOf(st[0]!);
      node.b = node.b.flatMap((b, i) => (i === at ? [merged] : st.includes(b) ? [] : [b]));
    };
    for (const n of this.roots) group(n);
    for (const t of this.templates) for (const n of t.nodes) group(n);
    return lists;
  }

  /**
   * `$build` decides a `data-sn-if` (the build writes the branch it chooses, or decides as the browser will see it):
   * anywhere else it would be `true` in what the build writes and undefined in the browser, so it is SN201 there.
   * Checked before the build evaluates anything, which drops the bindings it wrote.
   */
  buildOnlyInIfs() {
    for (const n of [...this.roots, ...this.templates.flatMap((t) => t.nodes)]) for (const b of n.b) {
      for (const f of [b.f, b.a]) {
        if (f === undefined || b.k === 'if' && f === b.f || !this.fns[f]?.includes('$.$build')) continue;
        const at = this.fnAt[f];
        if (at?.el) report(this, at.el, at.attr, 'SN201', '`$build` is only for `data-sn-if`: it is true where the build evaluates and undefined in the browser, so anywhere else the page would show one thing and the browser another', 0, 'decide a branch with it: `data-sn-if="$build && item"` renders the branch at build time when `item` is a build-time constant');
      }
    }
  }

  /** The walked page evaluated, its constants written and dropped, and its HTML, IR and module parts. */
  /** `finishPage`'s first steps: what the page writes and decides at build time (`prerender`) */
  settle() {
    this.buildOnlyInIfs();
    if (this.opts.prerender) { prerender(this); embedFolded(this); this.dropConstants(); dropFiles(this); foldScriptsOut(this); if (collecting(this)) collectConstants(this); }
  }

  /** B1: `settle`'s evaluation, deciding only (`prerender(true)`), as `decideFor` evaluates a kept template's entry */
  decideOnly() {
    this.buildOnlyInIfs();
    if (!this.opts.prerender) return;
    prerender(this, true);
    this.needsMarkup = collecting(this) && constantSources(this).some(({ s }) => !s.bindings.every((b) => this.rowPaint.has(b)) && s.bindings.every((b) => this.paintValue.has(b)));
    if (collecting(this) && !this.needsMarkup) collectConstants(this, true);
  }

  /** after `decideOnly`: evaluated again, writing (`settle`), when its own output or its constants are needed after all */
  settleAgain() {
    this.diagnostics.length = this.walked;
    for (const m of [this.decided, this.undecided, this.unrolls, this.foldReads, this.overLimit, this.constants, this.constantSites, this.rowPaint, this.foldWhy, this.painted, this.tplPainted, this.paintValue, this.textFolded, this.rendered, this.unrendered]) m.clear();
    this.foldedFields.length = 0;
    this.needsMarkup = false;
    this.settle();
  }

  /**
   * B1: whether the evaluation may decide a page-level branch the walk recorded (`prerender`'s candidates: a condition
   * over constants and state nothing writes, or `$build`) or render a loop, so that the second pass may come from this walk
   */
  fwPlausible(): boolean {
    if (!this.fw?.anchors.length || !this.opts.prerender) return false;
    const written = this.writtenState();
    const fixed = (ds: PathRef[] | undefined) => strs(ds).every((d) => {
      if (fileConstant(this, d)) return true;
      if (d === '$locale' && this.opts.helperFold) return true;
      const m = /^\$s(\d+)\.([^.]+)/.exec(d);
      return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
    });
    // (or a loop over constants, which it may render)
    // (or a choice over constants, whose case it may render)
    return this.fw.anchors.some((a) => a.node?.b.some((b) => b.f !== undefined && (b.k === 'if' ? fixed(b.d) || this.fns[b.f]!.includes('$.$build') : b.k === 'for' && !b.e && fixed(b.d)))
      || (a.kind === 'choice' && ((n) => !!n && !!this.pointOf.get(n)?.pick && fixed(this.pointOf.get(n)!.pick!.deps))(this.choices.get(a.el)?.group.node)));
  }

  /**
   * After `settle`: whether the rest of `finishPage` can report an error, which would keep a second pass from
   * unrolling (`compilePasses`' `clean`). Its errors are a page's signed-in guard (SN347), `$url` lists (SN210,
   * SN211, a model's or a binding's), and a page per entry reading its pattern's parameters (SN345); the rest
   * reports warnings, late ones, or SN322, which `clean` does not count.
   */
  /**
   * B1: a first pass that is not quiet (`quietFinish`), whose finish would find what the second pass from its walk finds:
   * no decided branch or loop the route drops added what `finishPage`'s errors read (a `$url` list's binding, a page
   * model, a write of the URL, a read of `$url` on a page per entry), and no signed-in guard. Then the route finishes it,
   * and its errors are the old route's first pass's: none, or it is compiled the old way (`compileTwice`).
   */
  fwFinishAlike(): boolean {
    if (!this.fw || this.signedIn) return false;
    for (const a of this.fw.anchors) {
      if (a.added.has('urlBinds') || a.added.has('pageModels') || a.added.has('page.urlWrites')) return false;
      if (this.pagesDecl) for (const i of a.uses.keys()) if (i >= a.f0 && this.fns[i]?.includes('$url')) return false;
    }
    return true;
  }

  quietFinish(): boolean {
    return !this.signedIn && !this.pagesDecl && !this.urlBinds.length && !this.pageModels.length && !this.page.urlWrites?.length;
  }

  /** `settled`: `settle` ran already */
  finishPage({ doc, images, paths }: NonNullable<Compiler['walk']>, settled = false): CompiledParts & { canonicalOnly?: boolean } {
    // (a second pass's unit holds a definition its walk did not ask for: what it read, its files and uses, would be the
    // page's; compiled again without it, `compileTwice`)
    if (this.placedUnit?.finished && this.placedUnit.names.some((n) => !this.defsAsked.has(n))) this.unitStale ??= 'a definition of its unit it does not compile';
    if (!settled) this.settle();
    this.anchors();
    // (before the early file and the head templates: both number the templates that are left)
    if (this.opts.prerender && !this.opts.dev) this.shareTemplates();
    this.guard = this.signedInGuard();
    let early = this.opts.early ? this.earlyParts() : undefined;
    this.placeTemplates(doc, early);
    placeFolded(this, doc, early);
    if (early && this.opts.sourcemap) early.sources = sourcesOf(this, early.fns, this.earlySites);
    // (after the passes that read one binding per property: the constants written at build time, the early file)
    const styleGroups = this.groupStyles();
    // row templates (data-sn-for) get a compiled element lookup; if/else branches render once per
    // toggle and use the generic path walk, which costs no code per template
    const rowTemplates = new Set([...this.roots, ...this.templates.flatMap((t) => t.nodes)].flatMap((n) => n.b.filter((b) => b.k === 'for').map((b) => b.x!)));
    this.at = null;
    for (const t of this.templates) {
      // (a wrapper's rows are not cloned: nothing to look up)
      if (!t.nodes.length || !rowTemplates.has(t.id) || t.a) continue;
      const at = this.templateAt.get(t.id) ?? null;
      t.find = this.fn(findCode(t.nodes), at);
      const make = makeCode(t.nodes, this.fns);
      // each binding's expression is inlined: it maps to its own attribute
      const parts = t.nodes.flatMap((nd) => nd.b.filter((b) => b.k !== 'on' && b.f !== undefined).map((b) => ({ code: bodyOf(this.fns[b.f!]!), site: this.fnAt[b.f!] ?? null })));
      if (make) t.make = this.fn(make, at && { ...at, parts });
    }

    if (this.opts.prerender) this.fixedDeps();
    // nothing left to run in the browser: no script at all, the stylesheets the page module imported are linked
    const runtime = this.runtimeReasons();
    const isStatic = !!this.opts.prerender && !runtime.length;
    if (this.opts.static) {
      const root = this.opts.root.replace(/[\\/]+$/, '') + '/', file = this.opts.file.replace(/\\/g, '/');
      const page = file.startsWith(root.replace(/\\/g, '/')) ? file.slice(root.length) : basename(file);
      for (const r of runtime) this.diagnostics.push({ severity: 'error', code: 'SN322', message: `${page} must ship no JavaScript (\`sinter({ static })\`), but ${r.what} runs in the browser`, file: r.file, line: r.line, col: r.col, hint: 'make it a constant (a literal, a prop given as one, state nothing writes: those are written into the HTML at build time), remove it, or take the page out of `static` in vite.config' });
    }
    if (isStatic && early !== undefined) early = null;
    if (isStatic) this.linkStyles(doc, images?.css ? this.opts.images?.stylesheet ?? null : null);
    else this.injectScript(doc, early !== undefined && (early !== null || !!this.opts.early!.module) ? this.opts.early!.src ?? null : null);
    // a template whose content is one element (foreign content: inside its <svg> or <math>) is marked, so the runtime
    // clones that element alone; a later minifier can only drop whitespace, which leaves an unmarked one correct
    for (const [tid, tpl] of this.headTemplates) {
      const t = this.templates[tid], top = tpl.content.childNodes, kids = t?.w ? (top[0] as P5Element | undefined)?.childNodes ?? [] : top;
      if (t && kids.length == 1 && 'tagName' in kids[0]!) t.o = 1;
    }
    const ir: IR = { v: 2, resources: this.resources, syncs: this.syncs, roots: this.roots, templates: this.templates, actions: this.actions };
    if (styleGroups.length) ir.sg = styleGroups;
    if (this.page.usesNow) ir.now = true;
    if (this.guard) { ir.si = this.guard; this.features.add('signed-in'); }
    if (this.twin) ir.tw = 1;
    if (this.page.popover) ir.po = 1;
    // lets that wait for a lazy helper module (lets.ts), each module loaded by a function of the table
    const lazyHelpers = this.lazyMods.filter((_, i) => this.fns.some((c) => c.includes(`$.$z(${i}, `)));
    if (lazyHelpers.length) {
      this.features.add('lets');
      ir.lm = this.lazyMods.map((m) => this.fn(lazyHelpers.includes(m) ? `() => ${m.local}()` : '() => null', null));
    }
    if (paths.length) ir.path = paths;
    const arrays = this.urlArrays();
    if (arrays.length) ir.urlArrays = arrays;
    this.checkUrlArrays(new Set(arrays));
    // each URL template as code (`urlCode`): the page module makes its URLs with none of `expand`
    for (const d of [...this.resources, ...this.syncs, ...this.actions]) {
      const t = 'url' in d ? d.url : d.src;
      // a constant (`fx`, no `src`): its URL is empty, which the runtime needs to store its embedded value at all
      if (t.length || ('fx' in d && d.fx)) d.u = this.fn(`($) => ${t.length ? urlFn(this, t) : '""'}`, null);
    }
    this.checkListWrites();
    const builtin: string[] = [];
    const user: string[] = [];
    // a lazy module's helpers are not imported: the module loads when a let needs it
    // and a helper whose every call ran at build time (written into the HTML) is not imported either
    const live = namesIn(this.fns.filter((c) => c !== '0').join('\n'), [...this.page.usedHelpers, '$href', '$hq', '$hv', ...[...this.page.usedNs].flatMap(([k, v]) => [...v].map((m) => `${k}$${m}`))]);
    const imported = (key: string) => !this.page.lazy?.has(key) && live(key);
    for (const h of [...this.page.usedHelpers].sort()) if (imported(h)) (this.page.helpers.has(h) ? user : builtin).push(h);
    // a link's URL template (`data-sn-href`) that is not written into the HTML
    for (const h of ['$href', '$hq', '$hv']) if (imported(h)) builtin.push(h);
    const namespaces: Record<string, string[]> = {};
    for (const [k, v] of [...this.page.usedNs].sort(([a], [b]) => a.localeCompare(b))) {
      const ms = [...v].filter((m) => imported(nsLocal(k, m))).sort();
      if (ms.length) namespaces[k] = ms;
    }
    // unchanged reloads skipped by version, where reloads are routine: refreshes, refresh events and reconnects
    if (this.features.has('refresh') || this.features.has('sse')) this.features.add('versions');
    // a handler or model that writes `$url`: the query string follows (location.ts)
    if (this.page.writesUrl) this.features.add('location');
    // same-page links: the module, and location.ts for the history, on pages with one the build can see.
    // Not with `<base href>`: links resolve against it, not the page's URL
    // a page per entry is written at a fixed path: what its pattern's parameters were is the entry's, not the URL's
    if (this.pagesDecl) {
      const params = new Set(this.pagesDecl.pattern.split('/').filter((x) => x[0] === ':').map((x) => x.slice(1)));
      const read = new Set<string>();
      eachPath(ir, (p) => { if (typeof p === 'string' && p.startsWith('$url.')) { const n = p.slice(5).split('.')[0]!; if (params.has(n)) read.add(n); } }, () => {});
      for (const n of [...read].sort()) report(this, this.pagesDecl.html, 'data-sn-for', 'SN345', `\`$url.${n}\` on a page per entry (\`data-sn-for\` on \`<html>\`): each entry's page is written at its own path, so \`:${n}\` is the entry's field, \`${this.pagesDecl.name}.${n}\``, 0);
    }
    // Back and Forward restore what the page showed as it was left: cache.ts with `cache`, else back.ts where a resource can
    // come back (not `for`, `call`, `method="POST"`, `file:`, embedded data, which wins, or `append`, which is not written)
    if (!this.features.has('cache') && this.resources.some((r) => !r.call && !r.each && r.body == null && !r.fx && r.data == null && r.paginate?.mode !== 'append')) this.features.add('back');
    const reads = this.urlReads(ir, paths), own = this.ownPaths(paths);
    if (reads) this.checkDroppedQuery(reads, paths);
    // `navigate()` may go to this page with another query too: the build cannot see where, so it loads the module
    const navigates = this.fns.some((c) => c.includes('$f.navigate('));
    if (reads && !hasBase(doc) && (navigates || this.seesSameLink(own))) { ir.urlReads = reads; this.features.add('query-links'); this.features.add('location'); }
    // dev builds: text formatted in `<html lang>`, which the dev module checks against the app's locale (warning 35)
    if (this.opts.dev && this.langFolded && ownLang(this)) ir.lf = ownLang(this);
    this.fileJson(early);
    // builds: the last pass over the tables, after every pass that leaves a template or a function unused
    if (!this.opts.dev) this.compactTables(ir, early);
    else repeatCalls(this);
    return {
      ...(this.jsonOut.size ? { json: this.jsonOut } : {}),
      ...(this.lateDiags.length ? { lateDiagnostics: this.lateDiags } : {}),
      html: parse5.serialize(doc),
      runtime, ...(isStatic ? { static: true as const } : {}), ...(isStatic && this.canonicalLink ? { canonicalOnly: true } : {}),
      ir, fns: this.fns,
      ...(this.opts.prerender ? { fixedState: this.fixedState() } : {}),
      ...(this.opts.sourcemap ? { sources: sourcesOf(this, this.fns) } : {}),
      features: [...(this.opts.dev ? ['dev'] : []), ...['sse', 'optimistic', 'paginate', 'persist', 'cache', 'back', 'versions', 'refresh', 'for', 'options', 'keys', 'write-through', 'fields', 'form', 'select', 'location', 'typing', 'query-links', 'navigate', 'call', 'debounce', 'confirm', 'models', 'transition', 'components', 'nested', 'lets', 'signed-in'].filter((f) => this.features.has(f))],
      helpers: { user, builtin }, namespaces, calls: [...this.calls].sort(),
      diagnostics: this.diagnostics, files: [...this.files].sort(), ...(this.fileGlobs.length ? { globs: this.fileGlobs } : {}), ...(this.pagesOut ? { pages: this.pagesOut } : {}), ...(this.axesOut.length && (this.opts.axes?.length ?? 0) < this.axisDecls.length ? { axes: this.axesOut } : {}), ...(Object.values(this.opts.contentNs ?? {}).some((x) => x.export && this.opts.perCollections?.has(x.export)) ? { contentNs: contentNs(this) } : {}),
      ...(this.check ? { check: this.check } : {}),
      ...(early !== undefined ? { early } : {}),
      ...(images ? { images } : {}),
      ...(this.opts.paintCss ? { paint: [...this.paintRules, ...this.waitRules].join('\n') + (this.paintRules.length + this.waitRules.length ? '\n' : '') } : {}),
      ...(this.unheld.length ? { unheld: this.unheld } : {}),
      ...(this.waits.length ? { waits: this.waits } : {}),
      ...(this.remoteUsed ? { remote: this.opts.remoteImages!, remoteWidths: [...this.remoteWidths].sort((a, b) => a - b) } : {}),
      prefetch: this.prefetchOff ? null : this.prefetchParts(),
      embed: this.embedSlots(),
      ...(this.prefetchOff ? { prefetchOff: true as const } : {}),
      ...((effect) => (effect ? { loadEffect: effect } : {}))(loadEffects(this, ir, doc)),
      ...(this.permanentNames.length ? { permanent: [...this.permanentNames], keptSource: Object.fromEntries(this.keptSource), ...(this.keptBound.size ? { keptBound: [...this.keptBound] } : {}) } : {}),
      ...(this.swapOff ? { swapOff: true as const } : {}),
      // (only for a page module that reads the locale: a built-in formatter, `$locale`, a component's script)
      ...(ownLang(this) && (builtin.some((h) => FORMATTERS.has(h)) || this.scripts.size
        || this.fns.some((f) => f.includes('$.$locale'))) ? { lang: ownLang(this) } : {}),
      ...(this.unlisted.size ? { unlistedOrigins: [...this.unlisted].sort() } : {}),
      styles: [...this.uses.keys()].sort().flatMap((n) => {
        const f = this.componentFiles.get(n), css = f?.css;
        // the root rules of a component that is the root of another component's tag, outside its scope
        const plain = css && this.rootStyled.has(n) ? rootCss(f!.rawCss ?? '', n) : null;
        const root = plain && f!.lib ? `@layer ${LIBRARY_LAYER} {\n${plain}\n}\n` : plain;
        return css ? [{ name: n, css: root ? css + root : css }] : [];
      }),
      scripts: [...this.scripts].sort(([a], [b]) => a.localeCompare(b)).map(([name, x]) => ({ name, module: x.module, local: x.local, export: x.name, ...(x.lazy ? { lazy: x.lazy } : {}) })),
      lazy: [...this.lazyLoads].map(([spec, local]) => ({ spec, local })),
      lazyHelpers,
      preload: [...this.preloads].sort(),
    };
  }

  /**
   * Builds: the templates nothing renders and the functions nothing calls leave the page, and the rest are numbered
   * again, in their order. The passes before leave them in place to keep the others' indexes: a template `shareTemplates`
   * pointed elsewhere (`{ id, nodes: [] }`), one under a branch or loop the build decided, a function that is `'0'`
   * (`groupStyles`, `dropConstants`, `fixedDeps`, the shared templates' copies) or only a dropped template's. A template
   * is kept when an anchor of the page's or the early file's reaches it; a function when a field of the IR names it
   * (`mapFns`, the fields `validateIR` checks), one copy of each code. What holds the numbers follows: the anchors'
   * `x`, `z` and `c` (the early file's too, and its table by template), the head templates' `sn-t-<id>`, the loop index
   * names `$i<id>` (in paths, where the runtime reads the template from them, and in code), the function table's
   * sites (the source map's `fns`), uses and index. The early file's own table is apart, and has no gaps.
   */
  compactTables(ir: IR, early: EarlyParts | null | undefined) {
    const T = this.templates, E = early?.ir.templates;
    const live = new Set<number>();
    const todo = [...ir.roots, ...(early?.ir.roots ?? [])].flatMap((n) => n.b.flatMap(templatesOf));
    while (todo.length) {
      const x = todo.pop()!;
      if (live.has(x) || !T[x]) continue;
      live.add(x);
      for (const n of [...T[x]!.nodes, ...(E?.[x]?.nodes ?? [])]) for (const b of n.b) todo.push(...templatesOf(b));
    }
    const tmap = new Map<number, number>();
    T.forEach((_, i) => { if (live.has(i)) tmap.set(i, tmap.size); });
    if (tmap.size < T.length || [...tmap].some(([a, b]) => a !== b)) {
      const point = (n: NodeDef) => {
        for (const b of n.b) {
          if (b.k === 'for' || b.k === 'if') { b.x = tmap.get(b.x!)!; if (b.z != null) b.z = tmap.get(b.z)!; }
          if (b.k === 'ch') b.c = b.c!.map((x) => tmap.get(x)!);
        }
      };
      // a loop's index name holds its template's id (`$i<id>`): its paths (`{$i<id>}`) tell the runtime the row's template
      const names = new Map<string, string>();
      for (const [a, b] of tmap) if (a !== b && T[a]!.ii === `$i${a}`) names.set(`$i${a}`, `$i${b}`);
      const re = /(?<![\w$])\$i\d+(?![\w$])/g;
      const rename = <S extends string | number>(x: S): S => (typeof x === 'string' && names.size ? x.replace(re, (m) => names.get(m) ?? m) as S : x);
      const heads = [...this.headTemplates];
      this.headTemplates.clear();
      for (const [tid, tpl] of heads) {
        const j = tmap.get(tid);
        if (j === undefined) { detach(tpl); continue; }
        tpl.attrs = tpl.attrs.map((a) => (a.name === 'id' ? { ...a, value: `sn-t-${j}` } : a));
        this.headTemplates.set(j, tpl);
      }
      const kept = T.filter((_, i) => live.has(i));
      T.splice(0, T.length, ...kept);
      T.forEach((t, i) => { t.id = i; if (t.ii) t.ii = rename(t.ii); });
      for (const n of [...ir.roots, ...T.flatMap((t) => t.nodes)]) point(n);
      if (early) {
        const et: EarlyIR['templates'] = [];
        for (const [a, b] of tmap) et[b] = E![a] ?? null;
        for (let i = 0; i < et.length; i++) et[i] ??= null;
        while (et.length && et[et.length - 1] === null) et.pop();
        early.ir.templates = et;
        for (const n of [...early.ir.roots, ...et.flatMap((t) => t?.nodes ?? [])]) point(n);
        if (names.size) early.fns.forEach((c, i) => { early.fns[i] = rename(c); });
      }
      if (names.size) {
        eachPath(ir, (p, set) => set(rename(p)), (p, set) => set(rename(p)));
        this.fns.forEach((c, i) => { this.fns[i] = rename(c); });
      }
    }
    // the functions the IR names, in their order, each code once
    const used = new Set<number>();
    mapFns(ir, (i) => (used.add(i), i));
    const fmap = new Map<number, number>(), byCode = new Map<string, number>();
    const fns: string[] = [], at: Array<Site | null> = [], uses: number[] = [];
    for (let i = 0; i < this.fns.length; i++) {
      if (!used.has(i)) continue;
      const code = this.fns[i]!;
      let j = byCode.get(code);
      if (j === undefined) { byCode.set(code, (j = fns.push(code) - 1)); at[j] = this.fnAt[i] ?? null; uses[j] = 0; }
      uses[j]! += this.fnUses[i] ?? 1;
      fmap.set(i, j);
    }
    if (fns.length === this.fns.length && [...fmap].every(([a, b]) => a === b)) return;
    mapFns(ir, (i) => fmap.get(i)!);
    this.fns.splice(0, this.fns.length, ...fns);
    this.fnAt.splice(0, this.fnAt.length, ...at);
    this.fnUses.splice(0, this.fnUses.length, ...uses);
    this.fnIndex.clear();
    for (const [code, j] of byCode) this.fnIndex.set(code, j);
  }

  /**
   * A copy of a kept expansion, for an entry (`secondPass`): what `expandPage` wrote from the entry the template was
   * kept for, written for this one (its own path on `<html>`, `pagesOf`).
   */
  forEntry() {
    if (this.pagesDecl && this.opts.page) setAttr(this.pagesDecl.html, 'data-sn-path', this.opts.page.path);
  }

  /** `entryFromWalk`: the page finished from its walk (`fromWalk` made it the second pass's) */
  finishWalked(): CompiledParts & { canonicalOnly?: boolean } { return this.finishPage(this.walk!); }

  /**
   * A copy of a kept walk, for an entry (`entryFromWalk`): what the walk wrote for the entry the template was kept for,
   * written for this one: its paths (`pathPatterns`), its canonical link (`canonical`). False when this entry's are of
   * another kind (a diagnostic about its path; one canonical link the early script writes, the other the build).
   */
  entryUrls(): boolean {
    // the page's path, this entry's (`pathPatterns`, which reads it off `<html>` before the walk takes it off)
    if (this.pagesDecl && this.opts.page && this.walk) {
      const html = this.pagesDecl.html, d0 = this.diagnostics.length;
      setAttr(html, 'data-sn-path', this.opts.page.path);
      const paths = pathPatterns(this, this.walk.doc as DefaultTreeAdapterMap['document']);
      html.attrs = html.attrs.filter((a) => a.name !== 'data-sn-path');
      if (this.diagnostics.length > d0) return false;
      this.walk.paths = paths;
      this.pathList = paths;
    }
    const u = this.opts.urls;
    if (!u) return true;
    const was = this.page.urls;
    this.page.urls = { ...u };
    const head = this.head;
    const link = head?.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'link' && (attr(n, 'rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'));
    if (!link) return true;
    // the author's: the same for every entry
    if (link.sourceCodeLocation) { const href = attr(link, 'href') ?? ''; if (/^https?:\/\//i.test(href)) this.page.urls.canonical = href; return true; }
    if ((u.canonical === null) !== (was?.canonical === null)) return false;
    if (u.canonical !== null) setAttr(link, 'href', u.canonical);
    return true;
  }

  /** A kept template (`fromTemplate`): whether its program is the same for every entry (no entry's URL in it). */
  entryProgram(): boolean {
    return !!this.pagesDecl && this.fileData.has(this.pagesDecl.name) && !this.page.readsUrl;
  }

  /** Two walks of one template, for two entries: the same program (the functions they compiled, in order). */
  sameProgram(other: Compiler): boolean {
    return this.fns.length === other.fns.length && this.fns.every((f, i) => f === other.fns[i])
      && this.templates.length === other.templates.length && this.paints.length === other.paints.length;
  }

  /**
   * A kept template evaluated for one of its entries (`fromTemplate`): the entry's value in place of the one walked,
   * and what the evaluation decides, afresh. Nothing is written into the markup (`prerender(true)`), so each entry
   * starts from the same walk.
   */
  decideFor(options: CompileOptions) {
    (this as { opts: CompileOptions }).opts = { ...this.opts, page: options.page, foldLog: options.foldLog };
    this.fileData.get(this.pagesDecl!.name)!.value = options.page!.value;
    this.diagnostics.length = this.walked;
    for (const m of [this.decided, this.undecided, this.unrolls, this.foldReads, this.overLimit, this.constants, this.constantSites, this.rowPaint, this.foldWhy, this.painted, this.tplPainted, this.paintValue, this.textFolded, this.rendered]) m.clear();
    this.foldedFields.length = 0;
    prerender(this, true);
    // the constants the layout and the images read: those of rows come from the evaluation (`rowPaint`); one written into
    // the first pass's own markup and dropped from it (`dropConstants`) needs that pass, so this entry is compiled the usual way
    this.needsMarkup = collecting(this) && constantSources(this).some(({ s }) => !s.bindings.every((b) => this.rowPaint.has(b)) && s.bindings.every((b) => this.paintValue.has(b)));
    if (collecting(this) && !this.needsMarkup) collectConstants(this, true);
  }

  /** `decideFor`: a constant the layout or the images read is one the first pass writes into its own markup */
  needsMarkup = false;

  /** `either` components as a head or a body component, one copy of each per file (its fields are the file's) */
  readonly kinds = new WeakMap<ComponentFile, { head?: ComponentFile; body?: ComponentFile }>();
  librariesKeyText: string | undefined;
  /** components on a cycle of tags (`componentFile`'s kinding): not kept in the build's cache */
  readonly kindCycle = new Set<string>();

  /** components whose root rules are needed outside their scope (`data-sn-r`) */
  private readonly rootStyled = new Set<string>();

  /** elements whose `id` a component's tag gave them (its use's own), and that tag */
  readonly tagIds: WeakMap<P5Element, P5Element> = new WeakMap();

  /** literal ids in repeated markup, reported after `componentIds` (which may report the same element as SN209) */
  readonly repeatedIds: Array<{ el: P5Element; why: string }> = [];

  /** this page's linking (`definitions`): the units linked or recorded so far, and how they renumber */
  defLink = { depth: 0, chain: [] as string[], off: false, maps: { outs: new Map<number, unknown[]>() }, prior: new Map<object, { u: number; i: number }>() };

  /**
   * A compiler for one definition (a unit, `recordChild`): this page's numbering copied (`UNIT_NUMBERING`), its context and
   * caches shared (`shared`), the definitions before it importable; its other tables (`own`) the recorder gives it, over
   * this page's, as views that log what it reads and writes.
   */
  unitChild(): { child: Compiler; own: string[]; shared: string[] } {
    const me = this as unknown as Record<string, any>, child = new Compiler(this.opts) as unknown as Record<string, any>;
    const own: string[] = [], shared: string[] = [];
    for (const [k, f] of Object.entries(LINK_FIELDS)) {
      if (!(k in me)) continue;
      const v = me[k];
      if (UNIT_NUMBERING.has(k)) child[k] = v instanceof Map ? new Map(v) : Array.isArray(v) ? v.slice() : v;
      else if (k === 'defs') child[k] = new Map(v);
      else if (UNIT_SHARED.has(k) || f.how !== 'table' && f.how !== 'weak') { child[k] = v; shared.push(k); }
      else { child[k] = v; own.push(k); }
    }
    child.defLink = { ...this.defLink, depth: 1, off: true };
    return { child: child as unknown as Compiler, own, shared };
  }

  /** Index of a function in the page's table; identical code shares one entry (one compile in the engine). */
  fn(code: string, site?: Site | null): number {
    let i = this.fnIndex.get(code);
    if (i === undefined) {
      this.fnIndex.set(code, (i = this.fns.push(code) - 1));
      this.fnAt[i] = this.codeAt.get(code) ?? (site !== undefined ? site : this.at);
    }
    else if (FW_WALKING && !FW_COUNTING) {
      // (B1: the page's own first call of code made before it, by a recorded branch's walk or the unit: its site, which
      // the second pass gives the function, `fromWalk`; the route's walks apart, they come in another order)
      const m = FW_WALKING.routing ? (FW_WALKING.rewalkAt ??= new Map()) : (FW_WALKING.pageAt ??= new Map());
      if (!m.has(i)) m.set(i, site !== undefined ? site : this.at);
    }
    this.fnUses[i] = (this.fnUses[i] ?? 0) + 1;
    if (FW_COUNTING) FW_COUNTING.set(i, (FW_COUNTING.get(i) ?? 0) + 1);
    if (this.opts.dev) this.callAt.set(i, site !== undefined ? site : this.at);
    return i;
  }

  /** the path (without the API's base) of the last `urlTemplate` */
  lastPath: UrlTemplate = [];
  /** the API each resource's `src` goes to (`sinter({ apis })`): its request settings for preloads, the early file and embedding */
  readonly apiOfResource = new Map<string, ApiDef>();

  /** the resources whose operation needs their API's token (\`token\`, docs/apis.md#a-token): signed out, they load empty without a request */
  readonly needsToken = new Set<string>();

  /** `file:` resources by name: their value is in the head (`data-sn` id), written there by `run()` */
  readonly fileData = new Map<string, { id: number; value: unknown; el?: P5Element; at?: P5Element; fields?: string[] | null; content?: boolean }>();
  /** the folders `file:` globs listed, and what their files match: the dev server reloads the page when one is added or removed */
  readonly fileGlobs: Array<{ dir: string; match: string }> = [];
  /** `<html data-sn-for>`: the variable, its list, the pattern as written, and the internal resource that holds the entry */
  pagesDecl: { name: string; of: string; pattern: string; html: P5Element; entry: P5Element } | null = null;
  /** `<html data-sn-for>`, compiled as the template: the entries and their paths */
  pagesOut: CompiledParts['pages'] | undefined;
  /** the page's `<html lang>`, once the layout is merged */
  pageLang: string | undefined;
  /** the page's `<html lang>` when it is literal (`literalLang`), once the layout and its tag are merged */
  htmlLocale: string | undefined;
  /** a layout's tag has a `data-sn-attr` that may set `lang` (it binds the layout's `<html>`) */
  tagBindsLang = false;
  /** a built-in formatter ran at build time in the page's `<html lang>` (`IR.lf`) */
  langFolded = false;

  /** `data-sn-for` on `<html>`: the axes the page is built over, outer first (`axisOf`) */
  readonly axisDecls: Array<{ name: string; of: string; html: P5Element; entry: P5Element }> = [];
  readonly axesOut: NonNullable<CompiledParts['axes']> = [];

  /** the axis lists of this page (`axisLists`), each its `src`, its entries as JSON and its key fields, by resource name */
  axisListsOf: Map<string, { src: string; json: Set<string>; key: string[] }> | null = null;

  /** prerender's helper calls, while it evaluates (`helperCalls`) */
  folding: ReturnType<typeof helperCalls> | null = null;
  /**
   * What `prerender(true)` read of the program alone, for a kept template's next entry (`decideFor`): the candidates, the
   * state written, the texts, the codes it may run and their compiled tables, by the names they see. `shape`: the
   * program's sizes it was read at; a program that grew is read again
   */
  evalProgram: { shape: string; walk: WalkMemo; cands: EvalCand[]; written: Set<string>; choosing: boolean; texts: Compiler['textRoots']; used: string[]; tables: Map<string, { bind: (v: unknown[]) => void; fns: Map<string, ($: unknown) => unknown> } | null> } | null = null;
  /** by compiled code: the app helper whose call kept it from being a build-time constant, and why (SN322) */
  readonly foldWhy = new Map<string, string>();

  /** state fields whose value a helper call computed at build time (`prerender`), and where each is written once */
  readonly foldedFields: Array<{ sid: number; key: string; value: unknown }> = [];
  readonly foldScripts = new Map<number, string>();
  headEl: P5Element | null = null;

  /** the values `placeFolded` put first in the head, for the early script: it stands after them (`injectScript`, src/vite.ts) */
  readonly earlyValues: WeakSet<P5Element> = new WeakSet();
  /** text nodes `prerender()` wrote as plain text: `dropConstants` removes their nodes */
  readonly textFolded = new Set<NodeDef>();

  /**
   * The HTML minifier (minify.ts) over the page as expanded. White space only with the page's stylesheets
   * (`styles`, all of them: none from another origin but Google Fonts' `@font-face` rules); markup a
   * component's scoped styles reach is left as written, as the layout does not read them.
   */
  minify(doc: P5Parent) {
    const styles = (typeof this.opts.minify === 'object' ? this.opts.minify.styles : undefined) ?? this.opts.styles;
    let remote = false;
    const scan = (p: P5Parent) => {
      for (const c of p.childNodes) {
        if (!isElement(c)) continue;
        if (c.tagName === 'link' && /(^|\s)stylesheet(\s|$)/i.test(attr(c, 'rel') ?? '') && /^([a-z][a-z\d+.-]*:)?\/\//i.test(attr(c, 'href') ?? '') && !/^(https?:)?\/\/fonts\.googleapis\.com\//i.test(attr(c, 'href') ?? '')) remote = true;
        scan(c.tagName === 'template' ? (c as P5Template).content : c);
      }
    };
    scan(doc);
    const layout = styles && !remote ? new Layout(styles, doc, this.layoutOptions()) : null;
    if (this.fw) this.fw.minified = !!layout;
    minifyMarkup(doc, { layout, ...this.minifyHooks() });
  }

  /**
   * B1 (`fromWalk`): what the page's layout (its stylesheets, `this.layout`) answered before the walk that rendered rows
   * spliced where their template was would change, or null. The layout answers a structural or sibling selector for an
   * element beside a template as not known (`siblingsUnknown`), and the second pass, with the rows there, as it is; and
   * it sizes nothing by its content (an `auto` width that would follow it is not known either). So what can change is
   * what it was asked about the rows' parent's other children and what is in them: an image's size, a late list's space
   * (`planSpace`); and a `:has()` rule, which the rows may match from above.
   */
  layoutAround(tpl: P5Element, rows: RenderedRows): string | null {
    const sheets = this.opts.styles ?? this.opts.images?.styles ?? [];
    if (sheets.some((x) => /:has\(/i.test(x.css))) return 'a `:has()` rule';
    if (!rows.nodes.some(isElement)) return 'no element in the rows';
    const P = tpl.parentNode as P5Parent | null;
    if (!P) return 'a template out of the page';
    const MEDIA = /^(img|picture|source|video|iframe|embed|object)$/;
    let why: string | null = null;
    const look = (p: P5Parent) => {
      for (const c of p.childNodes as P5Node[]) {
        if (why || !isElement(c) || c === tpl) continue;
        if (MEDIA.test(c.tagName)) { why = 'an image beside them'; return; }
        if (c.tagName === 'template') { const plan = this.spacePlan.get(c); if (plan && (plan.sized || plan.space)) { why = 'a late list\'s space beside them'; return; } look((c as P5Template).content); continue; }
        look(c);
      }
    };
    look(P);
    return why;
  }

  /** the image pipeline's questions about the page (`walkExpanded`; `fromWalk` again for rows it splices) */
  imageContext(layout: Layout | null, eagerTaken = false): Parameters<typeof rewriteImages>[1] {
    return {
      host: this.opts.images!, root: this.opts.root,
      ...(layout ? { layout: (el: P5Element) => layout.box(el), maxWidth: (el: P5Element) => layout.maxWidth(el), fluidSizes: (el: P5Element, w?: number) => layout.fluidSizes(el, w), autoFitRows: () => layout.autoFitRows, scaled: (el: P5Element, what: 'box' | 'bound') => scaledWidth(this, layout, el, what) } : {}),
      // a folded `src` is the URL the browser would have loaded, relative to the page
      fileOf: (el) => RENDERED_FILE.get(el) ?? (this.foldedUrl.has(el) ? this.opts.file : this.origins.get(el)?.file ?? this.opts.file),
      warn: (el, a, code, message, hint) => report(this, el, a, code, message, 0, hint),
      // the first pass, rows rendered: a template's image as it was, which the rows it renders stand for (`rowRenderer`)
      ...(this.keepsAttrs ? { rewrote: (el: P5Element, before: P5Element['attrs']) => REWROTE.set(el, before) } : {}),
      ...(eagerTaken ? { eagerTaken } : {}),
    };
  }

  /**
   * B1 (`fromWalk`): the constants the second pass writes before the images read the page (`prefold`), written into
   * rendered rows just spliced, their bindings taken off; the keys found there, into `found`
   */
  prefoldRows(rows: P5Node[], consts: Map<string, ConstantWrite[]>, found: Set<string>) {
    const seen = new Map(consts);
    const get = seen.get.bind(seen);
    seen.get = (k: string) => { const v = get(k); if (v) found.add(k); return v; };
    this.prefold({ nodeName: '#document-fragment', childNodes: rows } as unknown as P5Parent, seen);
  }

  /**
   * B1 (`fromWalk`): whether a constant the rows did not take is one the second pass writes outside them (`prefold`): an
   * element of the page there with its key (as `prefold` keys them; the walk took the binding's attribute off, so the key
   * is what tells; a constant is collected for a binding only). One in the rows that took none: painted there already
   * (`rowRenderer`), which the second pass's `prefold` finds no attribute on either.
   */
  prefoldsOutside(consts: Map<string, ConstantWrite[]>, found: Set<string>, rows: Set<P5Node>): boolean {
    const left = new Set([...consts.keys()].filter((k) => !found.has(k)));
    if (!left.size) return false;
    let hit = false;
    const look = (src: P5Element, prefix: string) => {
      for (const name of FOLDED) {
        const key = this.constKey(src, name);
        if (key && (left.has(prefix + key) || left.has(key))) hit = true;
      }
    };
    const visit = (parent: P5Parent, prefix: string) => {
      for (const c of parent.childNodes as P5Node[]) {
        if (hit || !isElement(c) || rows.has(c)) continue;
        const row = this.instAt.get(c) ?? this.rowOf.get(c)?.inst ?? prefix;
        look(c, row);
        const use = this.useOf.get(c);
        if (use && !use.head && !use.layout) look(use.host, row);
        visit(c, row);
        if (c.tagName === 'template') visit((c as P5Template).content, row);
      }
    };
    visit(this.walk!.doc, '');
    return hit;
  }

  /**
   * B1 (`fromWalk`): rendered rows with images, spliced into the page after the image pipeline ran over it: their images
   * through it now, as the second pass's runs over them in place (the rows' paints shown as their bindings, a layout over
   * the page as it is), its variants and pending files added to the page's; the page's first image, the eager one, the
   * one before them if there is one. Why not, where its rules would not be in the page's order (rules the page had none of,
   * on a page with rules of its own: they go in document order).
   */
  imagesInRows(rows: P5Node[], done: RenderedRows): string | null {
    const sheets = this.opts.styles ?? this.opts.images?.styles;
    const layout = sheets?.length ? new Layout(sheets, this.walk!.doc, this.layoutOptions()) : null;
    // (an image before the rows, outside templates: the page's eager one)
    const first = rows.find(isElement);
    let before = false, found = false;
    const scan = (p: P5Parent) => {
      for (const c of p.childNodes as P5Node[]) {
        if (found || before) return;
        if (c === first) { found = true; return; }
        if (!isElement(c)) continue;
        if (c.tagName === 'template') continue;
        if (c.tagName === 'img') { before = true; return; }
        scan(c);
      }
    };
    scan(this.walk!.doc);
    const painted = done.shown.map(([e]) => e.attrs);
    for (const [e, a] of done.shown) e.attrs = a;
    let got: ReturnType<typeof rewriteImages>;
    try { got = rewriteImages({ nodeName: '#document-fragment', childNodes: rows } as unknown as P5Parent, this.imageContext(layout, before)); } finally { done.shown.forEach(([e], i) => { e.attrs = painted[i]!; }); }
    const page = this.walk!.images ??= { pending: [], variants: [], css: '' };
    const had = new Set(page.css.split('\n').filter(Boolean)), mine = got.css.split('\n').filter(Boolean);
    if (mine.some((r) => !had.has(r)) && had.size) return 'its rules among the page\'s';
    for (const f of got.pending) if (!page.pending.includes(f)) page.pending.push(f);
    const urls = new Set(page.variants.map((v) => this.opts.images!.url(v)));
    for (const v of got.variants) if (!urls.has(this.opts.images!.url(v))) { urls.add(this.opts.images!.url(v)); page.variants.push(v); }
    if (!had.size) page.css = got.css;
    return null;
  }

  /** the minifier's questions about the page's elements (`minify`; `fromWalk` again for rows it splices) */
  minifyHooks(): Omit<MinifyHooks, 'layout'> {
    const scoped = new Set([...this.componentFiles.values()].filter((f) => f?.css).map((f) => f!.file));
    return {
      opaque: (el) => {
        const o = this.origins.get(el);
        if ((o && scoped.has(o.file)) || SCOPED.has(el)) return true;
        // a component's root takes its tag's bindings in the walk: a class or style set there is not on it yet
        const host = this.useOf.get(el)?.host;
        return WRITTEN.get(el) === 'opaque' || (!!host && host.attrs.some((a) => a.name === 'data-sn-class' || a.name === 'data-sn-style' || a.name === 'data-sn-show' || a.name === 'data-sn-attr'));
      },
      removed: (el) => el.tagName === 'sn-resource' || el.tagName === 'sn-sync',
      written: (n) => { const w = WRITTEN.get(n); return w === 'opaque' ? undefined : w; },
    };
  }

  /**
   * B1 (`fromWalk`): rendered rows spliced into `P` where their template was, after the minifier ran with a layout,
   * which the second pass runs with the rows in place. The minifier judged the white space beside the template by what
   * is past it; beside rows that start (end) with a block-level box (an item, in a flex, grid or table container) it is
   * removed whatever is past it, and a text there loses its white space on the rows' side: that, for the text right
   * before and right after the rows. Rows that start or end otherwise are judged as the template was (what it renders is
   * no block). False where that cannot be told from the walked page: `P` or an element above it bound (its class,
   * style or display the walk took off), no element in the rows.
   */
  respaceRows(P: P5Parent, rows: P5Node[], shown: RenderedRows['shown'] = []): boolean {
    // (the rows as the markup they stand for, to the minifier and its layout: the bindings, not their paint, as the
    // second pass shows them, `walkExpanded`)
    const painted = shown.map(([e]) => e.attrs);
    for (const [e, a] of shown) e.attrs = a;
    try { return this.respaceRowsAs(P, rows); } finally { shown.forEach(([e], i) => { e.attrs = painted[i]!; }); }
  }

  respaceRowsAs(P: P5Parent, rows: P5Node[]): boolean {
    const sheets = (typeof this.opts.minify === 'object' ? this.opts.minify.styles : undefined) ?? this.opts.styles;
    if (!sheets) return true;
    if (!isElement(P as P5Node) || !rows.some(isElement)) return false;
    const ids = new Map(this.roots.flatMap((n) => (n.id !== undefined ? [[n.id, n] as const] : [])));
    // (an element the walk took a class, a style or a display off: the layout would judge it otherwise now)
    const bound = (e: P5Element) => { const a = attr(e, 'data-sn'); return a !== undefined && (!/^\d+$/.test(a) || !!ids.get(+a)?.b.some((b) => b.k !== 'on' && b.k !== 'model' && b.k !== 'text')); };
    for (let e: P5Node | null = P as P5Node; e && isElement(e); e = (e as P5Element).parentNode as P5Node | null) if (bound(e as P5Element)) return false;
    const el = P as unknown as P5Element, hooks = this.minifyHooks();
    if (el.namespaceURI !== parse5.html.NS.HTML || /^(script|style|textarea|title|noscript|xmp|iframe|noembed|noframes|plaintext|pre|listing)$/.test(el.tagName)) return true;
    const layout = new Layout(sheets, this.walk!.doc, this.layoutOptions());
    if (hooks.opaque(el) || !layout.collapsesSpace(el)) return true;
    const kind = layout.childLayout(el);
    if (kind === null) return true;
    const isText = (n: P5Node): n is DefaultTreeAdapterMap['textNode'] => n.nodeName === '#text' && hooks.written?.(n) !== 'text';
    const SPACE_ONLY = /^[\t\n\f\r ]*$/;
    const kids = P.childNodes as P5Node[], mine = new Set(rows);
    let i0 = kids.indexOf(rows[0] as never), i1 = kids.indexOf(rows[rows.length - 1] as never);
    if (i0 < 0 || i1 < 0) return false;
    // texts that meet, merged (the minifier's first step: a row's last text and the next row's first are one run)
    for (let k = Math.max(1, i0); k <= Math.min(kids.length - 1, i1 + 1); k++) {
      const a = kids[k - 1]!, b = kids[k]!;
      if (!isText(a) || !isText(b)) continue;
      a.value = (a.value + b.value).replace(/[\t\n\f\r ]+/g, (run) => (/[\n\r]/.test(run) ? '\n' : ' '));
      if (mine.has(b)) mine.add(a);
      kids.splice(k, 1);
      i1--;
      k--;
    }
    i0 = Math.max(0, i0);
    let ok = true;
    // what is past the text at `i` in direction `d`, as the minifier's `side` and `item` ask it (an element past
    // the rows that the walk changed: not known)
    const side = (i: number, d: -1 | 1): 'block' | 'other' => {
      for (let k = i + d; k >= 0 && k < kids.length; k += d) {
        const n = kids[k]!;
        if (n.nodeName === '#comment' || (isText(n) && SPACE_ONLY.test(n.value))) continue;
        if (!isElement(n) || n.namespaceURI !== parse5.html.NS.HTML || hooks.opaque(n)) return 'other';
        if (hooks.removed(n)) continue;
        if (n.tagName === 'template' || (!mine.has(n) && bound(n))) { ok = false; return 'other'; }
        return (kind === 'items' ? layout.isItem(n) : layout.blockLevel(n)) ? 'block' : 'other';
      }
      return kind === 'items' ? 'block' : layout.edgesStartLines(el) ? 'block' : 'other';
    };
    // the texts whose neighbours the rows changed: the rows' own (a row's edge was its template content's), and the one
    // right before and right after them; the rest of the rows' white space is as the minifier left it there
    const drop = new Set<P5Node>();
    for (let k = Math.max(0, i0 - 1); k <= Math.min(kids.length - 1, i1 + 1); k++) {
      const n = kids[k]!;
      if (!isText(n)) continue;
      const left = side(k, -1), right = side(k, 1);
      if (SPACE_ONLY.test(n.value)) { if (left !== 'other' || right !== 'other') drop.add(n); continue; }
      if (left !== 'other') n.value = n.value.replace(/^[\t\n\f\r ]+/, '');
      if (right !== 'other') n.value = n.value.replace(/[\t\n\f\r ]+$/, '');
    }
    if (!ok) return false;
    // (in place: the caller holds the list)
    for (let k = kids.length - 1; k >= 0; k--) if (drop.has(kids[k]!)) kids.splice(k, 1);
    return true;
  }

  layoutOptions() {
    return { ...(this.opts.normalLineHeight ? { normalLineHeight: this.opts.normalLineHeight } : {}), ...(this.opts.zeroWidth ? { zeroWidth: this.opts.zeroWidth } : {}) };
  }

  /**
   * The first pass, before the layout: a copy of the markup, when a constant class or style could change what the
   * layout feeds (a `data-sn-class` or `-style` on the page, and an image or a list in it), with the styled roots
   * mapped into it (the two trees have one shape).
   */
  snapshot(doc: DefaultTreeAdapterMap['document']) {
    let bound = false, feeds = false;
    const scan = (p: P5Parent) => {
      for (const c of p.childNodes) {
        if (!isElement(c)) continue;
        const host = this.useOf.get(c)?.host;
        if ([c, ...(host ? [host] : [])].some((e) => e.attrs.some((a) => a.name === 'data-sn-class' || a.name === 'data-sn-style'))) bound = true;
        if (c.tagName === 'img' || (c.tagName === 'template' && attr(c, 'data-sn-for') !== undefined)) feeds = true;
        scan(c.tagName === 'template' ? (c as P5Template).content : c);
      }
    };
    scan(doc);
    if (!bound || !feeds) return;
    const copy = this.cloneTree(doc as unknown as P5Node, null as unknown as P5Parent) as unknown as DefaultTreeAdapterMap['document'];
    // each element's twin in the copy: the styled roots, and what a traced `reserve()` read (`planSpace`)
    const styled = this.styledRoots(), mapped = new Set<P5Element>(), twin = new Map<P5Element, P5Element>();
    const pair = (a: P5Parent, b: P5Parent) => a.childNodes.forEach((x, i) => {
      const y = b.childNodes[i]!;
      if (!isElement(x)) return;
      twin.set(x, y as P5Element);
      if (styled.has(x)) mapped.add(y as P5Element);
      pair(x, y as P5Parent);
      if (x.tagName === 'template') pair((x as P5Template).content, (y as P5Template).content);
    });
    pair(doc, copy);
    this.dry = { doc: copy, styled: mapped, imgs: '', space: '', twin, traces: new Map() };
  }

  /**
   * What the layout tells the images in `doc`, in document order (templates included): what `rewriteImages` and
   * `remoteImage` ask, the box and its scaled width, or the rendered width at every viewport width (with the file's
   * own width when it is a local image), whether an `auto-fit` grid was why that failed, and the bound.
   */
  layoutAnswers(doc: P5Parent, layout: Layout): string {
    const out: unknown[] = [];
    const host = this.opts.images, ctx = { root: this.opts.root, fileOf: (el: P5Element) => this.origins.get(el)?.file ?? this.opts.file };
    const visit = (p: P5Parent) => {
      for (const c of p.childNodes) {
        if (!isElement(c)) continue;
        if (c.tagName === 'img') {
          // what the image pipeline and `remoteImage` go on to ask, given the answers before: a fixed box needs only its
          // scaled width; else the width at every viewport width (with the file's own width for a local image), and
          // the bound when that fails
          const box = layout.box(c);
          if (box && box !== 'fluid') { out.push([box, scaledWidth(this, layout, c, 'box')]); continue; }
          const file = host ? sourceFile(c, ctx) : null;
          const fluid = layout.fluidSizes(c, (file && host!.info(file)?.width) || undefined), auto = !!layout.autoFitRows;
          const bound = fluid ? null : layout.maxWidth(c);
          out.push([box, fluid, auto, bound, bound !== null ? scaledWidth(this, layout, c, 'bound') : null]);
        }
        visit(c.tagName === 'template' ? (c as P5Template).content : c);
      }
    };
    visit(doc);
    return JSON.stringify(out);
  }

  /** The reserved space `planSpace` planned, list by list in document order: the placeholder, the content-sized box, the unsized images. */
  spaceAnswers(): string {
    return JSON.stringify([...this.spacePlan.values()].map((p) => [p.space, p.sized && [p.sized.widths, p.sized.siblings, p.sized.ranges], p.unsized.length, p.why, p.form, p.waitForm]));
  }

  /**
   * The dry run (the first pass): the constant classes and styles written into the copy of the markup, and the
   * layout computed again on it, without a walk: whether any image's or list's answer differs from the first
   * pass's. Only then is the page compiled again for them.
   */
  dryRun(consts: Map<string, ConstantWrite[]>): boolean {
    const dry = this.dry!, sheets = this.opts.styles ?? this.opts.images?.styles ?? [];
    this.prefold(dry.doc, consts);
    const layout = new Layout(sheets, dry.doc, this.layoutOptions());
    // `planSpace` writes the plan by template: the first pass's, kept aside
    const plan = new Map(this.spacePlan);
    this.spacePlan.clear();
    try {
      this.planSpace(dry.doc, layout, dry.styled);
      return this.spaceAnswers() !== dry.space || this.layoutAnswers(dry.doc, layout) !== dry.imgs;
    } finally {
      this.spacePlan.clear();
      for (const [k, v] of plan) this.spacePlan.set(k, v);
    }
  }

  /** An attribute where it was written, the same in both passes: its element's file, offset and component uses. */
  constKey(el: P5Element, name: string): string | null {
    const at = this.siteKey(el);
    return at && `${at}|${this.origins.get(el)?.use ?? ''}|${name}`;
  }

  /**
   * The second pass, before the layout and the images: each value attribute the first pass found constant for
   * good is written into the markup and removed, so the layout sees the class and the image pipeline a static
   * `<img>`. A component's tag passes its attributes to its root: written there, and removed from the tag only
   * when every root it gave them to (one per row of an unrolled loop) has them.
   */
  prefold(doc: P5Parent, consts: Map<string, ConstantWrite[]> = this.opts.constants!) {
    const found = new Map<P5Element, Map<string, Array<{ el: P5Element; writes: ConstantWrite[] | undefined }>>>();
    const look = (src: P5Element, el: P5Element, prefix: string) => {
      for (const name of FOLDED) {
        if (attr(src, name) === undefined) continue;
        const key = this.constKey(src, name);
        const writes = key ? (prefix ? consts.get(prefix + key) : undefined) ?? consts.get(key) : undefined;
        let bySrc = found.get(src);
        if (!bySrc) found.set(src, bySrc = new Map());
        let list = bySrc.get(name);
        if (!list) bySrc.set(name, list = []);
        list.push({ el, writes });
      }
    };
    const visit = (parent: P5Parent, prefix: string) => {
      for (const c of parent.childNodes) {
        if (!isElement(c)) continue;
        const row = this.instAt.get(c) ?? this.rowOf.get(c)?.inst ?? prefix;
        look(c, c, row);
        const use = this.useOf.get(c);
        if (use && !use.head && !use.layout) look(use.host, c, row);
        visit(c, row);
        if (c.tagName === 'template') visit((c as P5Template).content, row);
      }
    };
    visit(doc, '');
    for (const [src, names] of found) for (const [name, list] of names) {
      if (!list.every((x) => x.writes)) continue;
      for (const x of list) for (const w of x.writes!) {
        writeFirstPaint(x.el, w.k, w.n, w.v);
        if (w.k === 'attr' && (w.n === 'src' || w.n === 'srcset')) this.foldedUrl.add(x.el);
      }
      src.attrs = src.attrs.filter((a) => a.name !== name);
    }
  }

  /**
   * Where a template or an attribute was written, the same in both passes: its element's file and offset and the
   * uses of the components it is in (`Origin.use`: two uses on one line differ), or null for one the compiler made.
   * Inside an unrolled row, the row's instance path goes before it (`expandConstants`).
   */
  instKey(el: P5Element): string | null {
    const at = this.siteKey(el);
    return at && `${at}|${this.origins.get(el)?.use ?? ''}`;
  }

  /** The key of a candidate of `<sn-component use>`: the element's, and the component it renders. */
  choiceKey(el: P5Element, name: string): string | null {
    const at = this.instKey(el);
    return at && `${at}|use:${name}`;
  }

  /**
   * The second pass, top down: each decided `data-sn-if` template becomes its branch (or the `data-sn-else` after
   * it), or nothing; a candidate of `<sn-component use>` the first pass did not choose goes; each unrolled
   * `data-sn-for` becomes its rows, one copy of its content per item, whose top elements get the item and index
   * as derived names (`rowOf`), so their bindings are constants. Inside a row, keys start with the row's instance
   * path (`<loop>#<k>/`), at every level. Loops are unrolled outside templates only; in a template that stays (a
   * row that renders at run time) only `data-sn-if`s over fixed state are decided, as before.
   */
  expandConstants(parent: P5Parent, prefix: string, inTemplate: boolean) {
    const decided = this.opts.decided, unrolled = this.opts.unrolled;
    const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
    // a tree the page-wide pass did not reach (a shared definition): its empty states, before a list unrolls away
    emptyStates(this, parent, false);
    let changed = false;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const c = parent.childNodes[i]!;
      if (!isElement(c) || this.renderedAt.has(c)) continue;
      const row = this.rowOf.get(c);
      const pre = this.instAt.get(c) ?? row?.inst ?? prefix;
      // a node that takes `c`'s place at the top of a row is the top of that row too, and at the top of an
      // instance expanded at build time (a root chain's branch), in that instance
      const at = this.instAt.get(c);
      const place = (nodes: P5Node[], count: number) => {
        for (const n of nodes) {
          (n as { parentNode: P5Parent }).parentNode = parent;
          if (row && isElement(n) && !this.rowOf.has(n)) this.rowOf.set(n, row);
          if (at !== undefined && isElement(n) && !this.instAt.has(n)) this.instAt.set(n, at);
          // a fill that was a chain (`<template slot data-sn-if>`): its kept branch is that fill, and reads its `$slot`
          for (const map of [this.fillOf, this.defaultOf, this.childrenOf]) if (isElement(n) && map.has(c) && !map.has(n)) map.set(n, map.get(c)!);
        }
        this.inheritSlot(c, nodes);
        // a component's root chain, decided: its markup starts at what is left
        const start = this.scopeStart.get(c);
        if (start) for (const n of nodes) if (isElement(n)) this.scopeStart.set(n, outerFirst(start, this.scopeStart.get(n)));
        parent.childNodes.splice(i, count, ...(nodes as never[]));
        changed = true;
        i--;
      };
      /**
       * what the first pass rendered at `key` (a loop's rows, a choice's case), outside rows and instances: spliced in
       * here, with what compiling it would have done that the page keeps (the loop's list, `list`, compiled at its first
       * element in the walk)
       */
      const splice = (key: string, list: string, offset: number): boolean => {
        const done = !pre && !row && at === undefined ? this.opts.rendered?.get(key) : undefined;
        if (!done) return false;
        // (the first pass checked where it is: one it rendered has nothing decided in it to compile its rows with)
        const why = this.renderedHere(c, done);
        if (why) renderStat(`second pass: ${why}`, done.rows);
        this.foldedText.push(...done.folded);
        for (const f of done.files) this.files.add(f);
        for (const n of done.reads) this.renderedReads.add(n);
        this.renderedEmpty.push(...done.empty);
        this.renderedShown.push(...done.shown);
        this.renderedLate.push(...done.late);
        // (the outer components whose root rules an instance's root takes, `data-sn-r`: shipped)
        for (const n of done.rootStyled) this.rootStyled.add(n);
        // (the components its instances use, which the old route expands here: their styles shipped, the page's marks)
        // (and their scoped styles, as the first pass's expansion scoped them: the old route's `expandUse` does it here)
        for (const x of done.uses) {
          if (this.uses.has(x.name)) continue;
          const f = componentFile(this, x.name);
          if (f && f.css === undefined && x.css !== undefined) { f.css = x.css; f.rawCss = x.rawCss; }
          this.uses.set(x.name, []);
        }
        const first = done.nodes.find(isElement);
        for (const n of done.nodes) if (isElement(n)) this.renderedAt.set(n, n === first ? { tpl: c, list, offset, rows: done } : null);
        RENDER_STATS.spliced++;
        place(done.nodes, 1);
        return true;
      };
      const key = c.tagName === 'template' && attr(c, 'data-sn-if') !== undefined ? this.instKey(c) : null;
      const v = key ? decided?.get(pre + key) : undefined;
      const where = inTemplate ? 'template' : row ? 'row' : pre ? 'instance' : at !== undefined ? 'instance' : 'page';
      if (v !== undefined) {
        applied(`if:${where}`);
        this.foldedText.push(attr(c, 'data-sn-if')!, this.emptyOf.get(c)?.list ?? '');
        const j = parent.childNodes.findIndex((x, k) => k > i && real(x));
        const other = j >= 0 && isElement(parent.childNodes[j]!) && (parent.childNodes[j] as P5Element).tagName === 'template' && attr(parent.childNodes[j] as P5Element, 'data-sn-else') !== undefined ? parent.childNodes[j] as P5Element : null;
        place([...(v ? (c as P5Template).content.childNodes : other ? (other as P5Template).content.childNodes : [])], (other ? j : i) - i + 1);
        continue;
      }
      const choice = this.choices.get(c);
      const ck = choice ? this.choiceKey(c, choice.name) : null;
      // a tree over the expansion limit, which the first pass reported: reported here too, since this pass's warnings are the build's
      const over = this.opts.overLimit?.get(pre + (ck ?? (c.tagName === 'template' && attr(c, 'data-sn-for') !== undefined ? this.instKey(c) ?? '' : '')));
      if (over !== undefined) expansionWarning(this, c, over, !ck);
      if (over !== undefined) applied('over limit');
      if (ck && decided?.get(pre + ck) === false) { applied(`choice dropped:${where}`); place([], 1); continue; }
      // a choice's case, or a recursion point, that the first pass expanded: the component's markup here, as a use,
      // whose own templates are decided and unrolled as the loop goes on over them (item 5)
      const point = this.points.get(c);
      const pk = point && !choice ? this.instKey(c) : null;
      if (ck && decided?.get(pre + ck) === true && splice(ck, '', 0)) { applied('choice rendered'); continue; }
      if ((ck && decided?.get(pre + ck) === true) || (pk && unrolled?.has(pre + pk))) {
        const before = parent.childNodes.length, start = this.scopeStart.get(c);
        if (!pre && !row && at === undefined) this.oldRoute((ck ?? pk)!, 1);
        applied(`${ck ? 'choice' : 'point'} inlined:${where}`);
        if (this.inlineInstance(c, point!)) {
          const inst = `${pre}${ck ?? pk}#0/`, nodes = parent.childNodes.slice(i, i + parent.childNodes.length - before + 1);
          this.inheritSlot(c, nodes);
          for (const x of nodes) {
            this.instAt.set(x, inst);
            if (row && isElement(x) && !this.rowOf.has(x)) this.rowOf.set(x, row);
            // the outer components whose markup started at the candidate (a choice as their root) start here
            if (start && isElement(x)) this.scopeStart.set(x, outerFirst(start, this.scopeStart.get(x)));
            // a candidate that was a fill, or among the children a fill's `<slot>` places: so is what it renders
            for (const map of [this.fillOf, this.defaultOf, this.childrenOf]) if (isElement(x) && map.has(c) && !map.has(x)) map.set(x, map.get(c)!);
          }
          changed = true;
          i--;
          continue;
        }
      }
      const value = !inTemplate && c.tagName === 'template' ? attr(c, 'data-sn-for') : undefined;
      const tkey = value !== undefined ? this.instKey(c) : null;
      const items = tkey ? unrolled?.get(pre + tkey) : undefined;
      const m = items !== undefined ? /^\s*(?:\(\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\)|([A-Za-z_][\w]*))\s+in\s+/.exec(value!) : null;
      if (m) {
        if (!items!.length) this.foldedText.push(value!.slice(m[0].length));
        // rows the first pass rendered: their markup, and what compiling them would have done that the page keeps
        if (splice(tkey!, value!.slice(m[0].length), m[0].length)) { applied('loop rendered'); continue; }
        applied(`loop unrolled:${where}`);
        // (the old route, outside rows: counted, with the first pass's reason)
        if (!pre && !row && at === undefined) this.oldRoute(tkey!, items!.length);
        const rows: P5Node[] = [];
        for (let k = 0; k < items!.length; k++) {
          const info: RowInfo = { tpl: c, item: (m[1] ?? m[3])!, index: m[2] ?? null, list: value!.slice(m[0].length), offset: m[0].length, k, value: items![k], inst: `${pre}${tkey}#${k}/`, ...(row ? { up: row } : {}) };
          for (const x of (c as P5Template).content.childNodes) {
            const copy = this.cloneTree(x, parent);
            if (isElement(copy)) this.rowOf.set(copy, info);
            rows.push(copy);
          }
        }
        // (the rows' own templates are decided and unrolled as the loop goes on over them)
        place(rows, 1);
        continue;
      }
      this.expandConstants(c, pre, inTemplate);
      if (c.tagName === 'template') this.expandConstants((c as P5Template).content, pre, true);
    }
    if (changed) mergeText(parent);
  }

  /**
   * The second pass: why rows the first pass rendered are compiled after all (null: they are spliced in), from where
   * the loop is: slot content or a fill (its caller's scope, its marks), where a component's markup starts, in the
   * `<head>`; or rows with nothing to hold what their walk does (no element).
   */
  oldRoute(key: string, rows: number) {
    const u = this.opts.unrendered?.get(key);
    // (with rendering off, `SN_RENDER=0` or the audit's compile, every loop takes it: not counted)
    if (renderOn()) renderStat(u?.why ?? 'not rendered', u?.rows ?? rows);
  }

  renderedHere(c: P5Element, r: RenderedRows): string | null {
    for (const map of [this.slotOf, this.fillOf, this.defaultOf, this.childrenOf, this.scopeStart, this.landing, this.useOf] as Array<WeakMap<object, unknown>>) if (map.has(c)) return 'where it is';
    for (let p: P5Node | null = c; p; p = (p as P5Element).parentNode as P5Node | null) if (isElement(p) && p.tagName === 'head') return 'in the head';
    if ((r.ids || r.list) && !r.nodes.some(isElement)) return 'no element';
    return null;
  }

  /**
   * The second pass: a recursion point or a choice's case that the first pass found constant, expanded as a use of
   * its component where it is (instead of an instance of its shared definition): its markup's uses keyed as the
   * definition's (`Origin.use`), so the first pass's decisions inside it apply.
   */
  inlineInstance(host: P5Element, name: string): boolean {
    const at = this.pointCtx.get(host), def = componentFile(this, name);
    if (!at || !def || def.bad || def.head) return false;
    if (this.choices.has(host)) {
      host.tagName = host.nodeName = name;
      host.attrs = host.attrs.filter((a) => a.name !== 'use');
      // the plain attributes of the tags whose root the choice is: onto the tag, which moves them to the root
      for (const u of this.passOn.get(host) ?? []) for (const a of u.host.attrs) {
        if (a.name.startsWith('data-sn-') || a.name === 'slot') continue;
        if (a.name === 'class') setAttr(host, 'class', `${attr(host, 'class') ?? ''} ${a.value}`.trim());
        else if (attr(host, a.name) === undefined) host.attrs.push({ ...a });
      }
    }
    this.points.delete(host);
    this.choices.delete(host);
    this.enclosing.set(host, at.en);
    const root = expandUse(this, host, def, at.ch);
    if (!root) return false;
    // the component's own markup, keyed as in its definition, whose host is synthetic: one origin for all of it
    // (a slot root's default and the children a fill places too), not a fill that took the root's place, which
    // is its caller's markup and keyed as written
    const use = this.hostUse.get(host);
    const o = this.origins.get(use?.template ?? root);
    if (o && o.file === def.file) o.use = '<';
    if (use?.shape) expandComponents(this, { childNodes: root.parentNode!.childNodes.filter((c) => this.scopeStart.get(c)?.includes(use)) } as unknown as P5Parent, [name], false, use);
    else expandComponents(this, root, [name], false, use ?? null);
    return true;
  }

  /**
   * Nodes that take the place of `from` (a decided `data-sn-if`'s branch, an unrolled loop's rows): when
   * `from` was slot content, so are they, in the scope of the caller that wrote them and outside the
   * component's scoped styles.
   */
  inheritSlot(from: P5Element, nodes: P5Node[]) {
    const use = this.slotOf.get(from);
    if (!use) return;
    const w = this.writtenIn.get(from);
    if (w) for (const n of nodes) if (!this.writtenIn.has(n)) this.writtenIn.set(n, w);
    const el = this.slotEls.find((x) => x.el === from);
    for (const n of nodes) {
      // a fill of a component written in this slot content: its own slot's, and written in this one (`writtenIn`)
      if (this.slotOf.has(n)) { if (this.slotOf.get(n) !== use && !this.writtenIn.has(n)) this.writtenIn.set(n, use); continue; }
      this.slotOf.set(n, use);
      if (el && isElement(n)) this.slotEls.push({ ...el, el: n });
    }
  }

  /** A copy of markup that compiles as the original: its source locations, origins, slot content and component uses. */
  cloneTree(node: P5Node, parent: P5Parent, chains = new Map<FillChain, FillChain>()): P5Node {
    const copy = { ...node, parentNode: parent } as P5Node;
    // (a candidate of `<sn-component use>` in an unrolled row: still one)
    for (const map of [this.origins, this.slotOf, this.useOf, this.forwarded, this.points, this.choices, this.scopeStart, this.landing, this.passOn, this.pointCtx] as Array<WeakMap<object, unknown>>) if (map.has(node)) map.set(copy, map.get(node));
    if (this.defRoots.has(node as P5Element)) this.defRoots.set(copy as P5Element, { rt: this.defRoots.get(node as P5Element)!.rt });
    if (this.repeatedFills.has(node)) this.repeatedFills.add(copy);
    if (this.rootEls.has(node)) { this.rootEls.add(copy); this.rootCopies.push([node as P5Element, copy as P5Element]); }
    const empty = this.emptyDefaults.get(node);
    if (empty) this.emptyDefaults.set(copy, empty.map((c) => { if (!chains.has(c)) chains.set(c, [...c]); return chains.get(c)!; }));
    // a fill copied with it renders in its own place: its own chain, so its `$slot` is compiled there
    for (const map of [this.fillOf, this.defaultOf, this.childrenOf]) {
      const c = map.get(node);
      if (!c) continue;
      if (!chains.has(c)) { const copy = [...c]; chains.set(c, copy); this.chainCopyOf.set(copy, c); }
      map.set(copy, chains.get(c)!);
    }
    if (!('childNodes' in node)) return copy;
    const el = copy as P5Element;
    if ('attrs' in node) el.attrs = (node as P5Element).attrs.map((a) => ({ ...a }));
    el.childNodes = (node as P5Element).childNodes.map((x) => this.cloneTree(x, el, chains)) as never[];
    if ((node as P5Element).nodeName === 'template') {
      const content = { ...(node as P5Template).content } as P5Template['content'];
      content.childNodes = (node as P5Template).content.childNodes.map((x) => this.cloneTree(x, content, chains)) as never[];
      const empty = this.emptyDefaults.get((node as P5Template).content);
      if (empty) this.emptyDefaults.set(content, empty.map((c) => { if (!chains.has(c)) chains.set(c, [...c]); return chains.get(c)!; }));
      (el as P5Template).content = content;
    }
    return copy;
  }

  /** Where an element was written, the same in both passes: its file and offset, or null for one the compiler made. */
  siteKey(el: P5Element): string | null {
    const at = el.sourceCodeLocation?.startOffset;
    return at === undefined ? null : `${this.origins.get(el)?.file ?? this.opts.file}:${at}`;
  }

  /**
   * Anchors as comments (docs/proposals/component-libraries.md, section 1). Each `if`, `for`, choice and
   * recursion point's `<template>` becomes a pair of comments in place, `<!--sn 4-->` and `<!--/sn-->` (in
   * a row, `<!--sn-->`: it is found by its path), and its content a head template `<template id="sn-t-<id>">`
   * (a shared definition's is already one). An `if`'s `data-sn-else` becomes its `z`, and the else's node
   * goes. Then each template's markup is normalized as the browser will parse it, and the paths in rows
   * are counted again from it: an anchor is its start comment.
   */
  anchors() {
    const ad = parse5.defaultTreeAdapter;
    // (a second pass's unit is anchored when it is made: its nodes, templates and head templates are left as they are)
    const done = this.placedUnit?.finished ? this.placedUnit.own : null;
    const listOf = new Map<NodeDef, NodeDef[]>();
    for (const l of [this.roots, ...this.templates.map((t) => t.nodes)]) for (const n of l) listOf.set(n, l);
    const gone = new Set<NodeDef>();
    const head = (tid: number, el: P5Template) => {
      if (this.headTemplates.has(tid)) return;
      const tpl = ad.createElement('template', parse5.html.NS.HTML, [{ name: 'id', value: `sn-t-${tid}` }]) as P5Template;
      const frag = el.content ?? ad.createDocumentFragment(), ns = el.namespaceURI;
      // foreign content: a template's content is parsed as HTML, so a row inside `<svg>` is written inside an `<svg>`
      // and made of that element's children (`w`)
      if (ns === parse5.html.NS.SVG || ns === parse5.html.NS.MATHML) {
        const wrap = ad.createElement(ns === parse5.html.NS.SVG ? 'svg' : 'math', ns, []);
        wrap.childNodes = frag.childNodes;
        for (const c of wrap.childNodes) c.parentNode = wrap;
        frag.childNodes = [wrap as never];
        wrap.parentNode = frag as never;
        this.templates[tid]!.w = 1;
      }
      tpl.content = frag;
      this.headTemplates.set(tid, tpl);
    };
    for (const [node, el] of this.anchorEls) {
      if (done?.has(node)) continue;
      const b = node.b.find((x) => x.k === 'for' || x.k === 'if' || x.k === 'ch');
      // an else goes with its if; an element that is gone (an error) needs nothing
      if (!b || !el.parentNode) continue;
      if (b.k !== 'ch') head(b.x!, el as P5Template);
      if (b.k === 'if' && b.y !== undefined) {
        const en = listOf.get(node)![b.y]!, ee = this.anchorEls.get(en), eb = en.b.find((x) => x.k === 'else');
        if (ee && eb) { head(eb.x!, ee as P5Template); b.z = eb.x!; detach(ee); gone.add(en); }
        delete b.y;
      }
      const parent = el.parentNode as P5Parent, at = parent.childNodes.indexOf(el as never);
      const start = ad.createCommentNode(node.id !== undefined ? `sn ${node.id}` : 'sn'), end = ad.createCommentNode('/sn');
      start.parentNode = end.parentNode = parent as never;
      parent.childNodes.splice(at, 1, start as never, end as never);
      node.tag = '#';
      this.anchorStart.set(node, start);
    }
    if (gone.size) this.dropNodes(gone);
    // as the browser parses the markup: adjacent text is one node, empty text none
    const norm = (p: P5Parent) => {
      const out: P5Node[] = [];
      for (const c of p.childNodes as P5Node[]) {
        if (c.nodeName === '#text') {
          const t = c as DefaultTreeAdapterMap['textNode'];
          if (!t.value) continue;
          const last = out[out.length - 1];
          if (last?.nodeName === '#text') { (last as DefaultTreeAdapterMap['textNode']).value += t.value; continue; }
        }
        out.push(c);
        if (isElement(c)) norm(c.tagName === 'template' && (c as P5Template).content ? (c as P5Template).content : c);
      }
      p.childNodes = out as never;
    };
    for (const tpl of this.headTemplates.values()) if (!done?.has(tpl)) norm(tpl.content);
    for (const t of this.templates) {
      const tpl = this.headTemplates.get(t.id);
      if (!tpl || done?.has(t)) continue;
      const root: P5Parent = t.w ? (tpl.content.childNodes[0] as P5Element) : tpl.content;
      for (const nd of t.nodes) {
        const target = (this.anchorStart.get(nd) ?? this.tplEls.get(nd) ?? this.textAt.get(nd)) as P5Node | undefined;
        if (!target) continue;
        const path: number[] = [];
        for (let n = target as { parentNode: P5Parent | null }; n.parentNode && n !== (root as unknown); n = n.parentNode as unknown as { parentNode: P5Parent | null }) path.unshift(n.parentNode.childNodes.indexOf(n as never));
        nd.path = path;
      }
      // a wrapper: its content is one `if` or choice anchor and nothing else (a row whose only content is a branch, a
      // branch whose only content is a choice). The runtime renders it without nodes of its own: no clone, no comments,
      // its anchor's branch stands for it (docs/proposals/flat-anchors.md)
      const [nd] = t.nodes, b = nd?.b[0];
      if (!t.w && t.nodes.length === 1 && nd!.b.length === 1 && (b!.k === 'if' || b!.k === 'ch') && nd!.state === undefined && !nd!.dl && !b!.e
        && root.childNodes.length === 2 && this.anchorStart.get(nd!) === root.childNodes[0]) t.a = 1;
      // a text run: its content is one `<template data-sn-text>` and nothing else (its mark and its place, two empty
      // comments). The runtime renders it as a text node, bound itself: no clone, no comments
      if (!t.w && t.nodes.length === 1 && nd!.tag === '#' && nd!.b.length === 1 && b!.k === 'text' && b!.n === '+' && nd!.state === undefined && !nd!.dl
        && root.childNodes.length === 2 && this.textAt.get(nd!) === root.childNodes[0] && root.childNodes[1]!.nodeName === '#comment') t.tx = 1;
    }
  }

  /** Nodes out of their lists (`roots`, a template's), the indexes after them renumbered: `p`, and the roots' resource and stream scopes. */
  dropNodes(gone: Set<NodeDef>) {
    const lists = [this.roots, ...this.templates.map((t) => t.nodes)];
    for (const list of lists) {
      if (!list.some((n) => gone.has(n))) continue;
      const at = new Map<number, number>();
      list.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
      const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i) ?? -1);
      const kept = list.filter((n) => !gone.has(n));
      for (const n of kept) if (n.p !== undefined) n.p = re(n.p);
      if (list === this.roots) {
        for (const r of this.resources) if (r.scope !== undefined) r.scope = re(r.scope);
        for (const x of this.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
      }
      list.splice(0, list.length, ...kept);
    }
  }

  /**
   * Where each head template goes: those the early file renders last in the `<head>` (after what the browser
   * fetches and the embedded data: the Vite plugin moves them after the tags it adds, `headTemplatesLast`),
   * the rest at the end of the `<body>`, where nothing waits for them. In id order.
   */
  placeTemplates(doc: P5Parent, early: EarlyParts | null | undefined) {
    if (!this.headTemplates.size) return;
    const used = new Set<number>();
    early?.ir.templates.forEach((t, i) => { if (t) used.add(i); });
    const head = this.head ?? findHead(doc), body = findBody(doc);
    for (const [tid, tpl] of [...this.headTemplates].sort(([a], [b]) => a - b)) {
      // a wrapper or a text run is never cloned by the page module (docs/proposals/flat-anchors.md): its template is
      // in the page only for the early file, which renders it as written
      const t = this.templates[tid];
      if ((t?.a || t?.tx) && !used.has(tid)) continue;
      const into = used.has(tid) || !body ? head : body;
      if (!into) continue;
      tpl.parentNode = into as never;
      into.childNodes.push(tpl as never);
    }
  }

  /**
   * Templates written alike in several shared definitions (a markdown library's loop over a node's children, in each
   * component that has children) are kept once. Inside a definition every name a row adds is the template's own
   * (`n$17`, `$i17`: rows chain to the caller's scope), so the same markup compiles to other names in each; two
   * subtrees (a template and the templates under it, up to the next definition) are the same when they are equal
   * with the names they bind numbered by position, and the props of the definition around each (`$p16`) read as
   * that definition's: the runtime gives every definition's row its props under one more name, `$pp`, which the kept
   * subtree's functions read instead. A subtree is a candidate only when nothing else in it names its definition or
   * a template: no state, no handler or action, no model, no fills of its own (their case templates' ids), no
   * dependency path through the props. The others point at the one kept, and theirs are left empty.
   */
  shareTemplates() {
    const u = this.placedUnit;
    if (!u?.finished) { this.shareRun(); return; }
    // a second pass's unit is shared within when it is made (`units.ts`). What the page adds under its definitions (a tree
    // fill's cases, `finishTreeFills`) is shared here against the unit's subtrees, by the forms they had then: the page's
    // subtrees only, as the old route would find them. A page with definitions of its own beside the unit's, or with
    // templates of its own under a unit's template that is not a definition (whose form the unit's sharing took without
    // them), is compiled again without the unit (`compileTwice`)
    const T = this.templates, K = u.share!.count;
    if (T.some((t, i) => i >= K && t.item?.startsWith('$p'))) { this.unitStale = 'definitions of its own beside its unit'; return; }
    let adds = false;
    for (let i = 0; i < K; i++) for (const n of T[i]!.nodes) for (const b of n.b) for (const x of templatesOf(b)) {
      if (x < K) continue;
      if (!T[i]!.item?.startsWith('$p')) { this.unitStale = 'templates of its own inside its unit\'s rows'; return; }
      adds = true;
    }
    if (adds) this.shareRun({ kept: u.share!.kept, owner: u.share!.owner, min: K });
  }

  /**
   * `shareTemplates` over the page, or (`base`) over its templates from `min` on, against the forms `kept` already (a
   * second pass's unit's, `units.ts`): the unit's own templates are not visited. Returns the forms kept, by form.
   */
  shareRun(base?: { kept: ReadonlyMap<string, number>; owner: ReadonlyMap<number, number>; min: number }): { kept: Map<string, number>; owner: Map<number, number> } {
    const T = this.templates;
    const isDef = (t: TemplateDef | undefined) => !!t?.item?.startsWith('$p');
    const kids = (t: TemplateDef) => t.nodes.flatMap((n) => n.b.flatMap(templatesOf));
    // each template's definition: the one whose markup it is in; -1 for one reached from two
    // (`base`: the unit's templates' owners as its sharing found them, before it pointed one at another)
    const owner = new Map<number, number>(base?.owner ?? []);
    for (const d of T) {
      if (!isDef(d)) continue;
      const todo = kids(d);
      while (todo.length) {
        const id = todo.pop()!, t = T[id];
        if (!t || isDef(t) || owner.get(id) === d.id || (base && id < base.min)) continue;
        owner.set(id, owner.has(id) ? -1 : d.id);
        todo.push(...kids(t));
      }
    }
    for (const [id, o] of [...owner]) if (o === -1) { const todo = [id]; while (todo.length) { const x = todo.pop()!; if (owner.get(x) === -1 && x !== id) continue; owner.set(x, -1); for (const k of kids(T[x]!)) if (!isDef(T[k])) todo.push(k); } }
    // a subtree's templates, in order (none past a definition)
    const subtree = (root: number) => {
      const out: number[] = [], seen = new Set<number>();
      const go = (id: number) => { if (seen.has(id) || isDef(T[id])) return; seen.add(id); out.push(id); for (const k of kids(T[id]!)) go(k); };
      go(root);
      return out;
    };
    const esc = (n: string) => n.replace(/\$/g, '\\$');
    const names = (ns: Map<string, string>) => new RegExp(`(?<![\\w$])(${[...ns.keys()].map(esc).join('|')})(?![\\w$])`, 'g');
    const KINDS = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'for', 'if', 'ch']);
    // a head template's markup, serialized once: every subtree around it has it in its form
    const htmls = new Map<number, string | null>();
    const htmlOf = (id: number) => {
      let h = htmls.get(id);
      if (h === undefined) htmls.set(id, (h = this.headTemplates.has(id) ? parse5.serialize(this.headTemplates.get(id)!.content) : null));
      return h;
    };
    // the subtree's form with its names numbered, or null when it is not a candidate
    const formOf = (root: number): string | null => {
      const d = owner.get(root);
      if (d === undefined || d < 0) return null;
      const ids = subtree(root), pos = new Map(ids.map((id, i) => [id, i]));
      const ns = new Map<string, string>([[T[d]!.item!, '@D']]);
      ids.forEach((id, i) => { const t = T[id]!; if (t.item) ns.set(t.item, `@${i}i`); if (t.index) ns.set(t.index, `@${i}x`); if (t.ii) ns.set(t.ii, `@${i}n`); });
      const re = names(ns), own = new RegExp(`(?<![\\w$])${esc(T[d]!.item!)}(?![\\w$])`);
      const code = (i: number | null | undefined) => (i == null ? null : this.fns[i]!.replace(re, (m) => ns.get(m)!));
      let bad = false;
      const path = (p: PathRef) => { if (typeof p === 'string' && own.test(p)) bad = true; return typeof p === 'string' ? p.replace(re, (m) => ns.get(m)!) : p; };
      const ref = (x: number) => (pos.has(x) ? `T${pos.get(x)}` : `A${x}`);
      const form = ids.map((id) => {
        const t = T[id]!;
        const { id: _i, nodes, item: _a, index: _b, ii: _c, key, find: _f, make: _m, ...rest } = t;
        return {
          ...rest, key: code(key), html: htmlOf(id),
          nodes: nodes.map((n) => {
            if (n.state !== undefined || n.sid !== undefined || n.persist !== undefined || n.dl) bad = true;
            return {
              ...n, b: n.b.map((b) => {
                if (!KINDS.has(b.k) || b.at) bad = true;
                if (b.f !== undefined && /"\$f": \{/.test(this.fns[b.f]!)) bad = true;
                const { at: _t, ...o } = b;
                return {
                  ...o, f: code(b.f), d: b.d?.map(path), w: b.w?.map(path),
                  ...(b.s ? { s: { ...b.s, r: code(b.s.r), o: code(b.s.o), d: b.s.d.map(path) } } : {}),
                  ...(b.k === 'for' || b.k === 'if' ? { x: ref(b.x!), ...(b.z != null ? { z: ref(b.z) } : {}) } : {}),
                  ...(b.k === 'ch' ? { c: b.c!.map(ref) } : {}),
                };
              }),
            };
          }),
        };
      });
        return bad ? null : JSON.stringify(form);
    };
    // from each definition, outer subtrees first: the first of a form is kept, a later one points at it
    const kept = new Map<string, number>(base?.kept ?? []), to = new Map<number, number>(), visited = new Set<number>(), sharedBy = new Set<number>();
    for (const d of T) {
      if (!isDef(d)) continue;
      const go = (id: number) => {
        if (visited.has(id) || isDef(T[id]) || (base && id < base.min)) return;
        visited.add(id);
        const f = formOf(id), k = f === null ? undefined : kept.get(f);
        if (k !== undefined && k !== id) { to.set(id, k); sharedBy.add(k); return; }
        if (f !== null) kept.set(f, id);
        for (const x of kids(T[id]!)) go(x);
      };
      for (const x of kids(d)) go(x);
    }
    if (!to.size) return { kept, owner };
    const point = (n: NodeDef) => {
      for (const b of n.b) {
        if ((b.k === 'for' || b.k === 'if') && to.has(b.x!)) b.x = to.get(b.x!);
        if ((b.k === 'for' || b.k === 'if') && b.z != null && to.has(b.z)) b.z = to.get(b.z);
        if (b.k === 'ch') b.c = b.c!.map((x) => to.get(x) ?? x);
      }
    };
    // what the others held goes: their functions (unless used elsewhere), their head templates
    const drop = (i: number | null | undefined) => {
      if (i == null || --this.fnUses[i]! > 0) return;
      this.fnIndex.delete(this.fns[i]!);
      this.fns[i] = '0';
    };
    for (const from of to.keys()) {
      for (const id of subtree(from)) {
        const t = T[id]!;
        drop(t.key);
        for (const n of t.nodes) for (const b of n.b) { drop(b.f); drop(b.a); if (b.s) { drop(b.s.r); drop(b.s.o); } }
        T[id] = { id, nodes: [] };
        this.headTemplates.delete(id);
      }
    }
    for (const n of this.roots) point(n);
    for (const t of T) for (const n of t.nodes) point(n);
    // the kept subtrees read their definition's props as `$pp`: they render inside other definitions too
    const fresh = (code: string, at: Site | null) => {
      const i = this.fn(code, at);
      if (this.fns[i] !== '0') return i;
      this.fnUses[i]!--;
      this.fnIndex.set(code, (this.fns.push(code) - 1));
      const j = this.fns.length - 1;
      this.fnUses[j] = 1;
      this.fnAt[j] = at;
      return j;
    };
    for (const k of sharedBy) {
      const own = new RegExp(`(?<![\\w$])${esc(T[owner.get(k)!]!.item!)}(?![\\w$])`, 'g');
      const swap = (i: number | undefined) => {
        if (i === undefined || !own.test(this.fns[i]!)) return i;
        own.lastIndex = 0;
        const j = fresh(this.fns[i]!.replace(own, '$pp'), this.fnAt[i] ?? null);
        drop(i);
        return j;
      };
      for (const id of subtree(k)) {
        const t = T[id]!;
        if (t.key != null) t.key = swap(t.key) ?? null;
        for (const n of t.nodes) for (const b of n.b) { if (b.f !== undefined) b.f = swap(b.f); if (b.s) { b.s.r = swap(b.s.r)!; b.s.o = swap(b.s.o)!; } }
      }
    }
    return { kept, owner };
  }

  /**
   * A binding `prerender()` wrote into the HTML that reads nothing (no data, URL or language) but
   * state nothing writes can never change: the page module leaves it out, with its function when
   * nothing else uses it, and its node when nothing else is bound there (`data-sn` too). The roots
   * after it are renumbered.
   */
  dropConstants() {
    const written = this.writtenState();
    // a state field no write reaches keeps its first value, which the HTML has
    const fixed = (d: string) => {
      // a `file:` resource's value and status never change; a helper that folded read no `$locale`
      if (fileConstant(this, d) || (d === '$locale' && this.opts.helperFold)) return true;
      const m = /^\$s(\d+)\.([^.]+)/.exec(d);
      return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
    };
    const drop = (b: Binding) => this.painted.has(b) && !b.w?.length && b.k !== 'model' && strs(b.d).every(fixed);
    const gone = new Set<NodeDef>();
    for (const node of this.textFolded) {
      if (!node.b.every(drop)) continue;
      for (const b of node.b) { if (b.f !== undefined) this.fnUses[b.f]!--; this.freeze(b.d); this.dropped.add(b); }
      touch(this, node);
      node.b = [];
      gone.add(node);
    }
    for (const { el, node } of this.paints) {
      // a kept element's bindings stay, constants too: the next page passes it other values (swaps, §3)
      if (this.inKept(el)) continue;
      const keep = node.b.filter((b) => !drop(b));
      if (keep.length === node.b.length) continue;
      for (const b of node.b) if (drop(b)) { if (b.f !== undefined) this.fnUses[b.f]!--; this.freeze(b.d); this.dropped.add(b); }
      touch(this, node);
      node.b = keep;
      if (!keep.length && node.state === undefined && node.sid === undefined) {
        gone.add(node);
        touch(this, el);
        el.attrs = el.attrs.filter((a) => a.name !== 'data-sn');
      }
    }
    // in templates: what was written into the template's markup, and nodes left with nothing
    for (const t of this.templates) {
      const out = new Set<NodeDef>();
      for (const node of t.nodes) {
        if (!node.b.some((b) => this.tplPainted.has(b))) continue;
        for (const b of node.b) if (this.tplPainted.has(b)) { if (b.f !== undefined) this.fnUses[b.f]!--; this.freeze(b.d); this.dropped.add(b); }
        touch(this, node);
        node.b = node.b.filter((b) => !this.tplPainted.has(b));
        if (!node.b.length && node.state === undefined && node.sid === undefined) out.add(node);
      }
      if (!out.size) continue;
      const at = new Map<number, number>();
      t.nodes.forEach((n, i) => { if (!out.has(n)) at.set(i, at.size); });
      const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
      touch(this, t);
      t.nodes = t.nodes.filter((n) => !out.has(n));
      for (const n of t.nodes) {
        touch(this, n);
        if (n.p !== undefined) n.p = re(n.p);
        for (const b of n.b) if (b.y !== undefined) { touch(this, b); b.y = re(b.y); }
      }
    }
    // a function nothing uses: a placeholder keeps the others' indexes
    for (let i = 0; i < this.fns.length; i++) if (this.fnUses[i] === 0) this.fns[i] = '0';
    if (!gone.size) return;
    const at = new Map<number, number>();
    this.roots.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
    const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
    const kept = this.roots.filter((n) => !gone.has(n));
    for (const n of kept) {
      if (n.p !== undefined) n.p = re(n.p);
      for (const b of n.b) if (b.y !== undefined) b.y = re(b.y);
    }
    for (const r of this.resources) if (r.scope !== undefined) r.scope = re(r.scope);
    for (const x of this.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
    this.roots.splice(0, this.roots.length, ...kept);
  }

  /**
   * A dependency on a state field nothing writes never fires: it is left out of every binding's and
   * resource's `d`/`deps`, so the runtime subscribes to nothing for it (the page module only: the early
   * chunk, made before, decides what is known by the full list).
   */
  fixedDeps() {
    const written = this.writtenState();
    const fixed = (d: PathRef) => {
      const m = typeof d === 'string' ? /^\$s(\d+)\.([^.]+)/.exec(d) : null;
      return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
    };
    // (what is left out is frozen: `fixedState`)
    const strip = (ds: PathRef[] | undefined) => { if (!ds?.some(fixed)) return ds; this.freeze(ds.filter(fixed)); return ds.filter((d) => !fixed(d)); };
    const nodes = [...this.roots, ...this.templates.flatMap((t) => t.nodes)];
    for (const n of nodes) for (const b of n.b) if (b.d) b.d = strip(b.d)!;
    for (const r of this.resources) if (r.deps) r.deps = strip(r.deps);
    // a state field nothing writes and no function reads anymore (its readers were written into the markup): out of the state
    // which functions read each state object whole (`$s0`, not followed by `.`) or a field of it (`$s0.k`):
    // one scan of the functions, instead of a regular expression per field over every function
    const readers = stateReaders(this.fns);
    const byOther = (key: string, own: string) => { const r = readers.get(key); return !!r && (r.size > 1 || !r.has(own)); };
    const inits = new Map(this.stateInits.map((x) => [x.sid, x] as const).reverse());
    const emptied = new Set<NodeDef>();
    for (const n of nodes) {
      if (n.sid === undefined || n.state === undefined) continue;
      const st = inits.get(n.sid);
      if (!st || st.persist) continue;
      const sid = n.sid, own = this.fns[n.state]!;
      // the whole object read (`$s0[k]`, passed on): every field stays
      if (byOther(`$s${sid}`, own)) continue;
      const unread = (k: string) => !written.has(`$s${sid}.${k}`) && !byOther(`$s${sid}.${k}`, own);
      const keep = st.fields.filter((x) => !unread(x.key));
      if (keep.length === st.fields.length || !keep.every((x) => x.code.startsWith('($) => ('))) continue;
      this.fnUses[n.state]!--;
      if (this.fnUses[n.state] === 0) this.fns[n.state] = '0';
      if (!keep.length) { emptied.add(n); continue; }
      n.state = this.fn(`($) => ({ ${keep.map((x) => `${JSON.stringify(x.key)}: (${x.code.slice('($) => ('.length, -1)})`).join(', ')} })`);
    }
    this.dropEmptyStates(emptied);
  }

  /**
   * A page-level `data-sn-state` none of whose fields are left (nothing writes or reads them) is no
   * scope at all: its node goes when nothing else is bound there, with its `data-sn` id, and the nodes
   * inside take the scope around it. A branch's or row's state stays, with no fields.
   */
  dropEmptyStates(emptied: Set<NodeDef>) {
    const gone = new Set<NodeDef>();
    for (const n of emptied) {
      const i = this.roots.indexOf(n);
      if (i < 0 || n.b.length) { n.state = this.fn('($) => ({})'); continue; }
      gone.add(n);
      for (const m of this.roots) if (m.p === i) m.p = n.p;
      const el = this.paints.find((x) => x.node === n)?.el;
      if (el) el.attrs = el.attrs.filter((a) => a.name !== 'data-sn');
    }
    if (!gone.size) return;
    // a resource or stream declared in it: in the scope around it
    for (const r of [...this.resources, ...this.syncs]) {
      const s = r.scope === undefined ? undefined : this.roots[r.scope];
      if (s && gone.has(s)) r.scope = s.p;
    }
    const at = new Map<number, number>();
    this.roots.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
    const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
    const kept = this.roots.filter((n) => !gone.has(n));
    for (const n of kept) {
      if (n.p !== undefined) n.p = re(n.p);
      for (const b of n.b) if (b.y !== undefined) b.y = re(b.y);
    }
    for (const r of this.resources) if (r.scope !== undefined) r.scope = re(r.scope);
    for (const x of this.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
    this.roots.splice(0, this.roots.length, ...kept);
  }

  /**
   * Every state field something can write, as `$s<sid>.<field>`, or `$s<sid>` for a write that may
   * reach any of its fields (a computed key, `**`): handlers, models, actions' `then`/`catch`,
   * resources' and events' `then`, component scripts (their `cmp` bindings), and the runtime's own
   * (a form's `$error`, persisted values restored from storage).
   */
  /** The state fields `deps` reads, by where their `data-sn-state` was written (`file:offset#field`): the same in both passes. */
  stateSites(deps: PathRef[] | undefined): Set<string> {
    const out = new Set<string>();
    for (const d of strs(deps)) {
      const m = /^\$s(\d+)\.([^.]+)/.exec(d);
      const at = m && m[2] !== '*' && m[2] !== '**' ? this.stateAt.get(Number(m[1])) : undefined;
      const key = at && this.siteKey(at.site.el);
      if (key) out.add(`${key}#${m![2]}`);
    }
    return out;
  }

  // ---- B1: the second pass from the first pass's walk (redesign-notes/stage5-b1.md)

  /**
   * The tables of the compiler and of its page info, and its plain fields, as `fwMarks` reads them: their names, and
   * the objects (each walk's marks are a list of numbers and values in this order)
   */
  fwFields(): FwField[] {
    const fw = this.fw!;
    if (fw.fields) return fw.fields;
    const out: FwField[] = [];
    // (the objects are not kept in it: a copy of the compiler, `copyState`, copies this list too)
    const take = (pre: string, o: Record<string, unknown>) => {
      const page = !!pre;
      for (const f of Object.keys(o)) {
        if (!pre && FW_IGNORED.has(f)) continue;
        const v = o[f];
        // (a field that is a table is one for good; a plain one, read as it is)
        if (Array.isArray(v)) out.push({ k: pre + f, page, f, t: 0 });
        else if (v instanceof Map || v instanceof Set) out.push({ k: pre + f, page, f, t: 1 });
        else if (v === null || (typeof v !== 'object' && typeof v !== 'function')) out.push({ k: pre + f, page, f, t: 2 });
      }
    };
    take('', this as unknown as Record<string, unknown>);
    take('page.', this.page as unknown as Record<string, unknown>);
    return (fw.fields = out);
  }

  /** each of `fwFields`: a table's size, a plain field's value (read by a function made once per list of fields) */
  fwMarks(): unknown[] {
    const fs = this.fwFields();
    const fw = this.fw!;
    if (!fw.read) { const key = fs.map((x) => `${x.t}${x.k}`).join(','); fw.read = FW_READERS.get(key) ?? fwReader(key, fs); }
    return fw.read(this, this.page);
  }

  /** the walk is at a page-level `<template>` (`walkChildren`): a branch or a loop is recorded, its markup as it is before its walk */
  fwStart(el: P5Element, ctx: Ctx): FwAnchor | null {
    const kind: FwAnchor['kind'] | null = this.choices.has(el) ? 'choice' : attr(el, 'data-sn-for') !== undefined ? 'for' : attr(el, 'data-sn-if') !== undefined ? 'if' : attr(el, 'data-sn-else') !== undefined ? 'else' : null;
    if (!kind) return null;
    const unused: string[] = [];
    for (const r of this.page.resources.values()) if (!r.used) unused.push(r.name);
    const a: FwAnchor = {
      el, kind, elseIf: kind === 'if' && attr(el, 'data-sn-else') !== undefined, ctx, node: null,
      snap: kind === 'for' ? null : snapTree(kind === 'choice' ? { nodeName: '#document-fragment', childNodes: [el] } as unknown as P5Parent : (el as P5Template).content), marks: this.fwMarks(),
      d0: this.diagnostics.length, d1: 0, f0: this.fns.length, uses: new Map(), added: new Map(), changed: [], used: unused, p0: this.paints.length,
      ...(kind === 'choice' ? { tag: el.tagName } : {}),
    };
    FW_COUNTING = a.uses;
    return a;
  }

  /** `fwStart`'s template walked: what its walk added to each table (a list's range, a map's or a set's sizes), and what else it changed */
  fwEnd(a: FwAnchor) {
    FW_COUNTING = null;
    a.d1 = this.diagnostics.length;
    for (let i = a.p0; i < this.paints.length; i++) if (this.paints[i]!.el === a.el) { a.node = this.paints[i]!.node; break; }
    const d = this.fwDelta(a.marks);
    a.added = d.added;
    a.changed = d.changed;
    a.used = a.used.filter((n) => this.page.resources.get(n)?.used);
    this.fw!.anchors.push(a);
    this.fw!.byEl.set(a.el, a);
  }

  /** what was added to each table since `m` (`fwMarks`): a list's range, a map's or a set's sizes; the plain fields changed */
  fwDelta(m: unknown[]): { marks: unknown[]; added: Map<string, [number, number]>; changed: string[] } {
    const fs = this.fwFields(), added = new Map<string, [number, number]>(), changed: string[] = [];
    const me = this as unknown as Record<string, unknown>, page = this.page as unknown as Record<string, unknown>;
    for (let i = 0; i < fs.length; i++) {
      const x = fs[i]!, v = (x.page ? page : me)[x.f], v0 = m[i];
      const v1 = x.t === 0 ? (v as unknown[]).length : x.t === 1 ? (v as Set<unknown>).size : v;
      if (v1 === v0) continue;
      if (x.t < 2 && (v1 as number) > (v0 as number)) added.set(x.k, [v0 as number, v1 as number]);
      else changed.push(x.k);
    }
    return { marks: m, added, changed };
  }

  /**
   * B1: the entries by name that placing the unit added to the page's tables (a component's `uses`, `files`, `scripts`, a
   * namespace, ...), watched until the route takes them out (`fromWalk`): one the page reads after placing it, outside the
   * walks the route drops, is one it may need, which it did not add because the unit had (the route then keeps the page
   * from the walk). The tables' own methods, on the page's objects only.
   */
  /**
   * B1 (§21): whether the page keeps some of the unit's definitions (`fromWalk`): a point of one, or a use of one, left
   * where the route keeps the page (not in rendered rows, not in a branch a decision drops). Then the unit is kept whole
   * as the page's own; else what placing it added is taken out (the second pass places none)
   */
  fwKeepsUnit(ds: Array<{ a: FwAnchor; v: boolean; other: FwAnchor | null; rows?: RenderedRows }>, unit: NonNullable<FromWalk['unit']>, next: CompileOptions): boolean {
    const names = new Set((unit.items.get('defs') ?? []).filter((x): x is string => typeof x === 'string'));
    if (!names.size) return false;
    // (what the route takes out: rendered rows, the branch a decision drops)
    const skip = new Set<P5Element>();
    for (const d of ds) { const x = d.rows || !d.v ? d.a.el : d.other?.el; if (x) skip.add(x); }
    // (a branch's markup as it was before the walk compiled it, which the route walks again: its snapshot's)
    const was = new Map<P5Node, FwSnap[number]>();
    for (const d of ds) for (const x of d.other ? [d.a, d.other] : [d.a]) for (const e of x.snap ?? []) was.set(e.n, e);
    const todo: P5Node[] = [...this.walk!.doc.childNodes as P5Node[]];
    while (todo.length) {
      const n = todo.pop()!;
      if (!isElement(n) || skip.has(n) || this.renderedAt.has(n)) continue;
      // (and what the second pass's expansion takes out in what the page keeps: a loop it renders, a branch it drops)
      if (n.tagName === 'template') {
        const k = this.instKey(n);
        const as = was.get(n)?.attrs ?? n.attrs, has = (a: string) => as.some((x) => x.name === a);
        if (k && ((has('data-sn-for') && next.rendered?.has(k)) || (has('data-sn-if') && next.decided?.get(k) === false))) continue;
      }
      const p = this.points.get(n);
      if ((p !== undefined && names.has(p)) || names.has(n.tagName)) return true;
      todo.push(...(was.get(n)?.kids ?? n.childNodes as P5Node[]));
      const t = (n as P5Template).content;
      if (t) todo.push(...(was.get(n)?.content ?? was.get(t as unknown as P5Node)?.kids ?? t.childNodes as P5Node[]));
    }
    return false;
  }

  fwWatchUnit() {
    const fw = this.fw!, u = fw.unit!, own = this.placedUnit?.own;
    for (const [k] of u.added) {
      const o = this.fwField(k) as Map<unknown, unknown> | Set<unknown>;
      if (!(o instanceof Map || o instanceof Set) || own?.has(o)) continue;
      const names = new Set(u.items.get(k)!.filter((x) => typeof x === 'string'));
      if (!names.size) continue;
      const watch = (m: string) => {
        const f = (o as unknown as Record<string, (...a: unknown[]) => unknown>)[m]!;
        Object.defineProperty(o, m, { configurable: true, writable: true, value(this: unknown, ...a: unknown[]) { if (!FW_COUNTING && names.has(a[0] as string)) (fw.unitRead ??= new Set()).add(`${k} ${String(a[0])}`); return f.apply(this, a); } });
      };
      for (const m of o instanceof Map ? ['get', 'has', 'set', 'delete'] : ['has', 'add', 'delete']) watch(m);
      (fw.watched ??= []).push(o);
    }
  }

  /** `fwFields`' sizes and values now, by name, its list made afresh (before the walk: placing a unit makes fields of the page info) */
  fwSizes(): Map<string, unknown> {
    const out = new Map<string, unknown>();
    const take = (pre: string, o: Record<string, unknown>) => {
      for (const f of Object.keys(o)) {
        if (!pre && FW_IGNORED.has(f)) continue;
        const v = o[f];
        if (Array.isArray(v)) out.set(pre + f, v.length);
        else if (v instanceof Map || v instanceof Set) out.set(pre + f, v.size);
        else if (v === null || (typeof v !== 'object' && typeof v !== 'function')) out.set(pre + f, v);
      }
    };
    take('', this as unknown as Record<string, unknown>);
    take('page.', this.page as unknown as Record<string, unknown>);
    return out;
  }

  /** what was added to each table since `fwSizes` gave `m` (a table made since: all of it), and the plain fields changed */
  fwSince(m: Map<string, unknown>): { added: Map<string, [number, number]>; items: Map<string, unknown[]>; changed: string[] } {
    const added = new Map<string, [number, number]>(), items = new Map<string, unknown[]>(), changed: string[] = [];
    for (const [k, v1] of this.fwSizes()) {
      const o = this.fwField(k), table = Array.isArray(o) || o instanceof Map || o instanceof Set;
      const v0 = m.has(k) ? m.get(k) : table ? 0 : undefined;
      if (v1 === v0) continue;
      if (table && typeof v0 === 'number' && (v1 as number) > v0) {
        added.set(k, [v0, v1 as number]);
        items.set(k, Array.isArray(o) ? o.slice(v0) : [...(o as Map<unknown, unknown> | Set<unknown>).keys()].slice(v0));
      } else changed.push(k);
    }
    return { added, items, changed };
  }

  /** a table of the compiler (`k`), or of its page info (`page.k`) */
  fwField(k: string): unknown {
    return k.startsWith('page.') ? (this.page as unknown as Record<string, unknown>)[k.slice(5)] : (this as unknown as Record<string, unknown>)[k];
  }

  /**
   * B1: this first pass, walked and evaluated without writing (`decideOnly`), made into what the second pass would
   * have walked (`next`: its options): each decided page-level branch replaced by the markup of the branch it keeps,
   * restored to what it was before this walk compiled it as a template and walked again as the page's, in the place
   * and the scope it was in; what the walks of the templates it drops added to the compiler's tables taken out; the
   * page's ids numbered again in document order. Then `finishPage` goes on as the second pass's would. Null when it is
   * done; else why not, and whether the compiler is spent (it changed already: the second pass is compiled after all).
   */
  fromWalk(next: CompileOptions, dry = false): { why: string; spent: boolean } | null {
    const was = FW_WALKING;
    try { return this.fromWalkIn(next, dry); } finally { FW_WALKING = was; }
  }

  /** `fromWalk` itself (its walks note the page's sites, `FW_WALKING`) */
  fromWalkIn(next: CompileOptions, dry: boolean): { why: string; spent: boolean } | null {
    const fw = this.fw;
    const no = (why: string, spent = false) => ({ why, spent });
    if (!fw) return no('not recorded');
    // (the unit's entries, no longer watched: the page's walk is over)
    if (!dry) for (const o of fw.watched?.splice(0) ?? []) for (const m of ['get', 'has', 'set', 'delete', 'add']) delete (o as unknown as Record<string, unknown>)[m];
    // (constants the second pass writes before the layout and the images read the page: only an image's own
    // attributes, in rendered rows, which the route writes where it splices them, `prefoldRows`)
    if (next.constants?.size && !imageConstants(next.constants)) return no('constants the layout or the images read (prefold)');
    const prefolded = new Set<string>(), splicedRows = new Set<P5Node>();
    if (next.overLimit?.size) return no('over the expansion limit');
    // a loop unrolled outside rows is one the first pass rendered (one in a row goes with its row)
    for (const k of next.unrolled?.keys() ?? []) if (!k.includes('#') && !next.rendered?.has(k)) return no(renderOn() ? 'a loop unrolled, not rendered' : 'a loop unrolled, rendering off (SN_RENDER=0)');
    // the minifier and the image pipeline go over rendered rows in the second pass, before its walk; the layout reads them
    const sheets = (typeof this.opts.minify === 'object' ? this.opts.minify.styles : undefined) ?? this.opts.styles;
    const minLayout = !!this.opts.minify && !!sheets;
    const decided = next.decided ?? new Map<string, boolean>();
    // the branches decided at the page's level, and the `data-sn-else` after each
    type D = { a: FwAnchor; v: boolean; other: FwAnchor | null; at: number; rows?: RenderedRows; group?: FwAnchor[]; pick?: P5Element; left?: P5Element[] };
    const ds: D[] = [];
    const index = new Map(this.roots.map((n, i) => [n, i]));
    const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
    const IMG = /^(img|picture|source|video)$/;
    const imgs = (ns: P5Node[]): boolean => ns.some((n) => isElement(n) && (IMG.test(n.tagName) || imgs(n.childNodes as P5Node[]) || (n.tagName === 'template' && imgs((n as P5Template).content.childNodes as P5Node[]))));
    for (const a of fw.anchors) {
      // a page-level `<sn-component use>` the evaluation decided (§22): its candidates, each walked as a recursion point,
      // the first's node among the roots; the case it renders, rendered rows spliced in their place (as the second pass's
      // expansion splices them), or nothing
      if (a.kind === 'choice') {
        const ch = this.choices.get(a.el)!;
        if (!ch.first) continue;
        const group = fw.anchors.filter((x) => x.kind === 'choice' && this.choices.get(x.el)?.group === ch.group);
        const keys = group.map((x) => this.choiceKey(x.el, this.choices.get(x.el)!.name));
        const vs = keys.map((k) => (k ? decided.get(k) : undefined));
        if (vs.every((v) => v === undefined)) continue;
        // (some decided away, the others left to the browser: those walked again as a choice of their own, §22)
        const left = group.filter((_, n) => vs[n] === undefined).map((x) => x.el);
        if (left.length && vs.includes(true)) return no('a choice partly decided');
        const node = a.node ?? ch.group.node, at = node ? index.get(node) : undefined, r = a.added.get('roots');
        if (at === undefined || !r || r[0] !== at || r[1] !== at + 1 || group.slice(1).some((x) => x.added.has('roots'))) return no('a choice not among the roots');
        const k = vs.indexOf(true), pick = k >= 0 ? group[k]!.el : undefined, rows = k >= 0 ? next.rendered?.get(keys[k]!) : undefined;
        if (pick && rows) {
          const here = this.renderedHere(pick, rows);
          if (here) return no(`a choice's case rendered ${here}`);
          if (rows.idAttrs.length) return no('ids in rendered rows');
          if (this.layout) { const why = this.layoutAround(a.el, rows); if (why) return no(`rendered rows and a layout: ${why}`); }
        }
        ds.push({ a, v: !!pick || left.length > 0, other: null, at, ...(rows ? { rows } : {}), group, ...(pick ? { pick } : {}), ...(left.length ? { left } : {}) });
        continue;
      }
      if (a.kind === 'for' && a.node) {
        // a loop the first pass rendered: its rows in its place, as the second pass splices them
        const key = this.instKey(a.el), rows = key && next.unrolled?.has(key) ? next.rendered?.get(key) : undefined;
        if (!rows) continue;
        const at = index.get(a.node), r = a.added.get('roots');
        if (at === undefined || !r || r[0] !== at) return no('a loop not among the roots');
        if (this.renderedHere(a.el, rows)) return no(`rendered rows ${this.renderedHere(a.el, rows)}`);
        if (rows.idAttrs.length) return no('ids in rendered rows');
        // (the minifier's layout: the white space beside them as the minifier leaves it beside rows, `respaceRows`; the
        // page's own layout, which the images, the space of late rows and the dry run of constants read: not yet)
        if (this.layout) { const why = this.layoutAround(a.el, rows); if (why) return no(`rendered rows and a layout: ${why}`); }
        // (an image in them: through the image pipeline where they are spliced, `imagesInRows`)
        ds.push({ a, v: true, other: null, at, rows });
        continue;
      }
      if (a.kind !== 'if' || !a.node) continue;
      const key = this.instKey(a.el), v = key ? decided.get(key) : undefined;
      if (v === undefined) continue;
      if (a.elseIf) return no('an else-if decided');
      const kids = (a.el.parentNode as P5Parent | null)?.childNodes ?? [];
      const i = kids.indexOf(a.el as never);
      if (i < 0) return no('a branch moved');
      let j = i + 1;
      while (j < kids.length && !real(kids[j]!)) j++;
      const o = j < kids.length && isElement(kids[j]!) ? fw.byEl.get(kids[j] as P5Element) ?? null : null;
      const other = o && o.kind === 'else' ? o : null;
      if (other?.elseIf) return no('an else-if after a decided branch');
      const at = index.get(a.node);
      if (at === undefined) return no('a branch not among the roots');
      // (the roots its walk added: its own node first, and what a fill walked as the page's there added; its else's after)
      const r = a.added.get('roots'), ro = other?.added.get('roots');
      if (!r || r[0] !== at) return no('a branch not among the roots');
      if (other && (!other.node || !ro || ro[0] !== r[1] || index.get(other.node) !== r[1])) return no('an else not after its branch');
      ds.push({ a, v, other, at });
    }
    if (!ds.length) return no('nothing decided at the page\'s level');
    const all = ds.flatMap((d) => d.group ?? (d.other ? [d.a, d.other] : [d.a]));
    // what the walk of a decided branch did that the second pass would not have done, and cannot be taken out
    for (const x of all) {
      // (its diagnostics: taken out with its walk, the new walk's put where they were, below; a rendered loop's, which the
      // rows' splice does not report again, refused)
      if (x.d1 > x.d0 && x.kind === 'for') return no('diagnostics in a rendered loop');
      if (x.d1 > x.d0 && proc?.env.SN_FROM_WALK_DIAGS === '0') return no('diagnostics in a decided branch');
      for (const k of x.changed) if (!FW_CHANGES.has(k)) return no(`a decided branch changes \`${k}\``);
      for (const k of x.added.keys()) if (FW_REFUSED.has(k)) return no(`a decided branch adds to \`${k}\``);
      // (a choice's candidate: its markup walked again only where its case is expanded in place)
      if (!x.snap || (x.kind === 'choice' && !ds.some((d) => (d.pick === x.el && !d.rows) || d.left?.includes(x.el)))) continue;
      if (this.layout && x.snap.some((e) => isElement(e.n))) return no('a layout');
      if (this.opts.images && x.snap.some((e) => isElement(e.n) && IMG.test((e.n as P5Element).tagName))) return no('an image in a decided branch');
    }
    // a unit placed before the walk: what placing it added, taken out as a dropped walk's (the second pass places none,
    // its points rendered), where it is still there as it was added and is no table numbered by position
    const unit = fw.unit;
    // (§21: where the page keeps some of the unit's definitions, a point or a use of one left where the page stays: the
    // unit kept whole, as the page's own, every object of it held to be given back, `holdWhole`; its definitions each
    // one the page still reaches, below. A unit that does not list its objects: as before)
    const keepUnit = !!unit && !!this.placedUnit && this.fwKeepsUnit(ds, unit, next);
    if (keepUnit && !this.placedUnit!.objects) return no('a unit\'s definition the page keeps');
    if (unit && !keepUnit && fw.unitRead?.size) return no(`the page reads the unit's \`${[...fw.unitRead][0]!.replace(' ', '` entry `')}\``);
    if (unit && !keepUnit) {
      for (const k of unit.changed) if (k !== 'earlyDefs') return no(`placing a unit changes \`${k}\``);
      for (const [k, [a]] of unit.added) {
        if (FW_REFUSED.has(k) || FW_OWN.has(k)) return no(`placing a unit adds to \`${k}\``);
        const o = this.fwField(k), was = unit.items.get(k)!;
        if (Array.isArray(o) ? was.some((x, i) => o[a + i] !== x) : !was.every((x) => (o as Map<unknown, unknown> | Set<unknown>).has(x))) return no(`a unit's entries of \`${k}\` changed`);
      }
    }
    // the functions the walks of the decided branches compiled: theirs no longer; one they made first and something else
    // calls too would keep the site of the branch's call (the unit's likewise: the second pass compiles none of them)
    const uses = this.fnUses.slice();
    for (const x of all) for (const [i, n] of x.uses) uses[i]! -= n;
    // (a choice's own function, which the walk's last steps made for its group, `finishChoices`: its node goes too)
    for (const d of ds) { const f = d.group ? this.choices.get(d.a.el)?.group.node?.b[0]?.f : undefined; if (f !== undefined) uses[f]! -= 1; }
    if (unit && !keepUnit) for (let i = 0; i < unit.f1; i++) uses[i]! -= unit.fnUses[i] ?? 0;
    // (where the page calls it too: the function the page's, at the page's site, below; known after the route's walks)
    const shared = new Set<number>();
    for (const x of all) for (const i of x.uses.keys()) if (i >= x.f0 && uses[i]! > 0) shared.add(i);
    if (unit && !keepUnit) for (let i = 0; i < unit.f1; i++) if (uses[i]! > 0) shared.add(i);
    // (one the page called outside its walk, after it: where is not recorded)
    for (const i of shared) if (!fw.pageAt?.has(i)) return no('code a decided branch compiled first is compiled elsewhere too');
    // (`dry`: whether it may be taken, nothing changed: a kept template's entry asks before it copies the kept walk)
    if (dry) return null;

    // ---- from here on the compiler is the second pass's
    fw.routing = true;
    // (the templates the first walk made: the route's walks make the second pass's, which it keeps as it makes them)
    const t0 = this.templates.length;
    FW_WALKING = fw;
    // (a unit placed: what of it the steps below and `finishPage` write into outside its templates, held to be given
    // back, `touch`: the resources', syncs' and actions' records, the page's resource infos; its templates are refused below
    // where the page keeps one, and emptied, held, where it does not)
    if (keepUnit) holdWhole(this);
    if (this.placedUnit) {
      for (const x of [...this.resources, ...this.syncs, ...this.actions, ...this.page.resources.values()]) touch(this, x);
      for (const n of this.roots) { touch(this, n); touch(this, n.b); for (const b of n.b) touch(this, b); }
    }
    (this as { opts: CompileOptions }).opts = next;
    this.keepsAttrs = false;
    this.dry = null;
    for (const m of [this.decided, this.undecided, this.unrolls, this.foldReads, this.overLimit, this.constants, this.constantSites, this.rowPaint, this.foldWhy, this.painted, this.tplPainted, this.paintValue, this.textFolded, this.rendered, this.unrendered]) m.clear();
    this.foldedFields.length = 0;
    this.attrSources.length = 0;
    this.diagnostics.length = this.walked;
    for (let i = 0; i < uses.length; i++) {
      if (uses[i] === this.fnUses[i]) continue;
      this.fnUses[i] = uses[i]!;
      if (uses[i] === 0) { const code = this.fns[i]!; if (this.fnIndex.get(code) === i) this.fnIndex.delete(code); this.fns[i] = '0'; }
    }
    const checks = [this.checkFrames.length, this.checkExprs.length, this.checkResources.length];
    const fs = this.fwFields();
    // the maps and sets the decided walks added to: the keys they added, by position (one pass over each)
    const keysOf = new Map<string, Map<FwAnchor, unknown[]>>();
    for (const x of all) for (const [k] of x.added) {
      const o = this.fwField(k);
      if (!(o instanceof Map || o instanceof Set) || keysOf.has(k)) continue;
      const ranges = all.flatMap((y) => { const r = y.added.get(k); return r ? [{ y, r }] : []; }).sort((p, q) => p.r[0] - q.r[0]);
      const got = new Map<FwAnchor, unknown[]>();
      let n = 0, at = 0;
      for (const key of o.keys()) {
        while (at < ranges.length && n >= ranges[at]!.r[1]) at++;
        if (at >= ranges.length) break;
        const { y, r } = ranges[at]!;
        if (n >= r[0]) { let l = got.get(y); if (!l) got.set(y, (l = [])); l.push(key); }
        n++;
      }
      keysOf.set(k, got);
    }
    // (the unit's keys out of the maps and sets now, before the walks below add what they compile and render)
    if (unit && !keepUnit) for (const [k] of unit.added) {
      const o = this.fwField(k);
      if (o instanceof Map || o instanceof Set) { touch(this, o); for (const x of unit.items.get(k)!) o.delete(x); }
    }
    const resources = new Set<string>();
    // (the definitions the dropped walks compiled: their templates are nothing's once the walks below do not use them)
    const dropped = new Map<string, number | undefined>();
    // each block: the roots it replaces (at `at`, `n` of them), and the nodes its walk made, numbered in a range of their
    // own (from `base`): all are put in place at the end, and every index of a root renumbered once
    const blocks: Array<{ at: number; n: number; nodes: NodeDef[]; base: number }> = [];
    // (the choices and the definitions' roots the walks below add, which the walk's last steps finish: `walkPage`)
    const newGroups: ChoiceGroup[] = [], newRoots: Array<[P5Element, { rt: string; node?: NodeDef }]> = [];
    // the last first: the positions the earlier ones recorded in the lists stay as they were
    ds.sort((x, y) => y.at - x.at);
    // (the resources a dropped walk read first: unread, before any block is walked again, which reads them again)
    for (const x of all) for (const n of x.used) { const r = this.page.resources.get(n); if (r) { touch(this, r); r.used = false; resources.add(n); } }
    // what the dropped walks added to the maps and sets: their keys out, before any block is walked again or spliced, which
    // may add one of them again (a component's file that a dropped candidate's walk added first, and rows a later block
    // renders add too)
    for (const x of all) for (const [k] of x.added) {
      if (FW_OWN.has(k)) continue;
      const o = this.fwField(k);
      if (o instanceof Map || o instanceof Set) for (const key of keysOf.get(k)?.get(x) ?? []) { if (k === 'defs') dropped.set(key as string, this.defs.get(key as string)?.tid); o.delete(key); }
    }
    for (const [bi, d] of ds.entries()) {
      const xs = d.group ?? (d.other ? [d.a, d.other] : [d.a]);
      // what the walks of the branch and its else added to the tables: taken out (the walk below adds what it compiles)
      // (its walks' diagnostics, out: the second pass reports what its walk of the block reports, there, in document order)
      const dAt = Math.min(...xs.map((x) => x.d0));
      for (const x of [...xs].sort((p, q) => q.d0 - p.d0)) if (x.d1 > x.d0) { this.diagnostics.splice(x.d0, x.d1 - x.d0); this.walked -= x.d1 - x.d0; }
      const dLen = this.diagnostics.length;
      // (a list's range; a map's or a set's keys went before the first block, above)
      for (const x of [...xs].reverse()) for (const [k, add] of x.added) {
        if (FW_OWN.has(k)) continue;
        const o = this.fwField(k);
        if (Array.isArray(o)) { const [s0, s1] = add as [number, number]; o.splice(s0, s1 - s0); }
      }
      let placed: P5Node[];
      // (a choice's: the candidate it renders, where its rows go, as the second pass's expansion has it)
      const c = d.pick ?? d.a.el;
      // (where it goes: a choice's first candidate is in place, the others out of the page)
      const P = d.a.el.parentNode as P5Parent;
      if (d.rows) {
        // the rows, with what compiling them would have done that the page keeps (`expandConstants`' splice)
        const done = d.rows;
        this.foldedText.push(...done.folded);
        for (const f of done.files) this.files.add(f);
        for (const n of done.reads) this.renderedReads.add(n);
        this.renderedEmpty.push(...done.empty);
        this.renderedShown.push(...done.shown);
        this.renderedLate.push(...done.late);
        for (const n of done.rootStyled) this.rootStyled.add(n);
        for (const x of done.uses) {
          if (this.uses.has(x.name)) continue;
          const f = componentFile(this, x.name);
          if (f && f.css === undefined && x.css !== undefined) { f.css = x.css; f.rawCss = x.rawCss; }
          this.uses.set(x.name, []);
        }
        const value = this.snSource.get(c) ?? '', m = LOOP_HEAD.exec(value), off = m ? m[0].length : 0;
        const first = done.nodes.find(isElement);
        for (const n of done.nodes) if (isElement(n)) this.renderedAt.set(n, n === first ? { tpl: c, list: value.slice(off), offset: off, rows: done } : null);
        RENDER_STATS.spliced++;
        placed = done.nodes;
      } else {
        for (const x of xs) if (x.snap) restoreTree(x.snap);
        // (a choice's: the case it renders, the candidate as it was, expanded in place by the second pass's expansion below)
        for (const x of d.group ?? []) if (x.tag) x.el.tagName = x.el.nodeName = x.tag;
        const kept = d.group ? null : d.v ? d.a : d.other;
        const nodes = kept ? [...(kept.el as P5Template).content.childNodes] as P5Node[] : d.pick ? [d.pick] : d.left ? [...d.left] : [];
        // (the candidates left: a choice of their own, as the second pass's walk meets them)
        if (d.left) { const g: ChoiceGroup = { node: null, cases: [], pick: null, warn: '', site: null }; for (const el of d.left) this.choices.set(el, { ...this.choices.get(el)!, group: g }); }
        if (kept) (kept.el as P5Template).content.childNodes = [];
        // the branches decided in it, as the second pass's expansion decides them
        const box = { nodeName: '#document-fragment', childNodes: nodes } as unknown as P5Parent;
        for (const n of nodes) (n as { parentNode: P5Parent }).parentNode = box;
        const was = APPLIED;
        APPLIED = new Set();
        let got: Set<string>;
        try { this.expandConstants(box, '', false); } finally { got = APPLIED; APPLIED = was; }
        // (a choice's case expanded in place: as an instance, whose own decisions the expansion applies with its key)
        for (const k of got) { was?.add(k); if (k !== 'if:page' && k !== 'loop rendered' && !(d.pick && (k === 'choice inlined:page' || k.endsWith(':instance')))) return no(`${k} in a decided branch`, true); }
        placed = box.childNodes as P5Node[];
        // (a choice's case expanded in place: the image pipeline goes over its markup in the second pass, before its walk)
        if (d.pick && this.opts.images && imgs(placed)) return no('an image in a choice\'s case expanded in place', true);
        if (d.pick && this.layout && placed.some(isElement)) return no('a layout', true);
      }
      const kids = P.childNodes as P5Node[];
      // (a choice's candidates: side by side, from the first)
      const at = d.group ? d.group.map((x) => kids.indexOf(x.el as never)) : null;
      // (the first walked as a recursion point, in place; the others out of the page, `remove`)
      if (at && (at[0]! < 0 || at.some((x, n) => x >= 0 && x !== at[0]! + n))) return no('a choice\'s candidates moved', true);
      const i = at ? at[0]! : kids.indexOf(c), j = at ? Math.max(...at) : d.other ? kids.indexOf(d.other.el) : i;
      for (const n of placed) {
        (n as { parentNode: P5Parent }).parentNode = P;
        for (const map of [this.fillOf, this.defaultOf, this.childrenOf]) if (isElement(n) && map.has(c) && !map.has(n)) map.set(n, map.get(c)!);
      }
      this.inheritSlot(c, placed);
      const start = this.scopeStart.get(c);
      if (start) for (const n of placed) if (isElement(n)) this.scopeStart.set(n, outerFirst(start, this.scopeStart.get(n)));
      const after = kids[j + 1] ?? null;
      kids.splice(i, j - i + 1, ...(placed as never[]));
      if (!d.rows && !d.group) this.foldedText.push(this.snSource.get(c) ?? '', this.emptyOf.get(c)?.list ?? '');
      if (d.rows && minLayout && fw.minified && !this.respaceRows(P, placed, d.rows.shown)) return no('rendered rows and a layout: a bound element around them', true);
      mergeText(P);
      // the second pass's steps over the rows before its walk: the constants written into them, then the images
      if (d.rows) for (const n of placed) splicedRows.add(n);
      if (d.rows && next.constants?.size) this.prefoldRows(placed, next.constants as Map<string, ConstantWrite[]>, prefolded);
      if (d.rows && this.opts.images && imgs(placed)) { const why = this.imagesInRows(placed, d.rows); if (why) return no(`an image in rendered rows: ${why}`, true); }
      // the range the branch's markup is in now (a text that met another is in that one; the parent's other texts may
      // meet too, where what the first walk took out stood)
      // (an embedded resource's element that stood right before the template: before what took its place)
      for (const g of fw.gone ?? []) if (g.parent === P && (g.next === c || g.next === d.other?.el || d.group?.some((x) => x.el === g.next))) g.next = placed.find((n) => kids.includes(n as never)) ?? (after && kids.includes(after) ? after : null);
      const here = new Set(placed);
      let from = -1, to = -1;
      for (let k = 0; k < kids.length; k++) if (here.has(kids[k]!)) { if (from < 0) from = k; to = k + 1; }
      if (from < 0) from = to = 0;
      const lens = this.fwMarks(), al0 = this.page.aliases?.length ?? 0, of0 = this.page.objectFields?.size ?? 0;
      // (a list whose length starts at the block's base: what the walk reads of it is its length, and it pushes)
      const base = FW_BASE + bi * FW_SPAN, made: NodeDef[] = [];
      const list = { push: (...n: NodeDef[]) => made.push(...n), get length() { return base + made.length; } } as unknown as NodeDef[];
      if (to > from) walkChildren(this, P, { ...d.a.ctx, list }, { from, to });
      // what the walk's last steps (`walkPage`) finish of what this walk added: its choices, its definitions' root
      // bindings, below; what else they finish (sources, write-through targets, tree fills, aliases), refused
      const tail = this.fwDelta(lens).added;
      for (const k of FW_TAIL) if (tail.has(k)) return no(`a block walked again adds to \`${k}\` (the walk's last steps)`, true);
      // (the page info's, made when first needed)
      if ((this.page.aliases?.length ?? 0) > al0 || (this.page.objectFields?.size ?? 0) > of0) return no('a block walked again adds to `page.aliases` (the walk\'s last steps)', true);
      const cg = tail.get('choiceGroups'), dr = tail.get('defRoots');
      if (cg) newGroups.push(...this.choiceGroups.slice(cg[0], cg[1]));
      if (dr) newRoots.push(...[...this.defRoots].slice(dr[0], dr[1]));
      blocks.push({ at: d.at, n: xs.reduce((n, x) => { const r = x.added.get('roots'); return n + (r ? r[1] - r[0] : 0); }, 0), nodes: made, base });
      // what this walk added to the other lists: where the branch's walk had added it (document order)
      for (let f = 0; f < fs.length; f++) {
        if (fs[f]!.t !== 0) continue;
        const k = fs[f]!.k, o = this.fwField(k) as unknown[], n1 = lens[f] as number;
        if (o.length <= n1 || FW_OWN.has(k)) continue;
        const at = d.a.marks[f] as number;
        if (at >= n1) continue;
        const tail = o.splice(n1);
        o.splice(at, 0, ...tail);
      }
      // (what its expansion and its walk reported: where the dropped walks' diagnostics were)
      if (this.diagnostics.length > dLen) { const got = this.diagnostics.splice(dLen); this.diagnostics.splice(dAt, 0, ...got); this.walked += got.length; }
    }
    // the walk's last steps for what the walks above added, in their order (`walkPage`)
    if (newRoots.length) defRootBindings(this, newRoots);
    if (newGroups.length) finishChoices(this, newGroups);
    // (a constant the second pass writes outside the rows spliced: not the route's)
    if (next.constants?.size && this.prefoldsOutside(next.constants, prefolded, splicedRows)) return no('constants the layout or the images read (prefold)', true);
    // (a definition the dropped walk compiled first and the new one uses: compiled again here, at the first use the
    // second pass compiles it at, in its scope; numbered otherwise. Its first copy goes where nothing reaches it, below)
    // (a unit placed, whose definitions were taken out: one the walks above compiled again is one the second pass places
    // from a unit of its own, whose writes are not these)
    if (unit && !keepUnit && this.defs.size) return no('a definition the page compiles, a unit placed', true);
    // (the unit's items out of the lists, which come before what every walk added: the positions above hold till here)
    if (unit && !keepUnit) for (const [k, [a, b]] of unit.added) { const o = this.fwField(k); if (Array.isArray(o)) { touch(this, o); o.splice(a, b - a); } }
    // rendered rows' empty texts (elements to the minifier, nothing in the page), and their marks after the image pipeline
    for (const t of this.renderedEmpty) { const k = (t as { parentNode?: P5Parent }).parentNode?.childNodes as P5Node[] | undefined; const i = k?.indexOf(t) ?? -1; if (i >= 0) k!.splice(i, 1); }
    for (const [e, marks] of this.renderedLate) for (const m of marks) setAttr(e, m.name, m.value);
    // the roots: each block in place of what it replaces, and every index of a root (a node's scope `p`, an `if`'s
    // `data-sn-else` `y`, a resource's or a sync's scope) to where its root is now
    blocks.sort((x, y) => x.at - y.at);
    const roots: NodeDef[] = [], to = new Map<number, number>();
    let b = 0;
    for (let i = 0; i < this.roots.length; i++) {
      if (b < blocks.length && blocks[b]!.at === i) {
        const k = blocks[b]!;
        k.nodes.forEach((n, j) => { to.set(k.base + j, roots.length); roots.push(n); });
        i += k.n - 1;
        b++;
        continue;
      }
      to.set(i, roots.length);
      roots.push(this.roots[i]!);
    }
    const re = (x: number) => to.get(x) ?? x;
    for (const n of roots) { if (n.p !== undefined && n.p >= 0) n.p = re(n.p); for (const x of n.b) if (x.y !== undefined) x.y = re(x.y); }
    for (const r of this.resources) if (typeof r.scope === 'number' && r.scope >= 0) r.scope = re(r.scope);
    for (const y of this.syncs) if (y.scope !== undefined && y.scope >= 0) y.scope = re(y.scope);
    this.roots.splice(0, this.roots.length, ...roots);
    // the type check reads the page as written: its frames and expressions are the first pass's
    this.checkFrames.length = checks[0]!; this.checkExprs.length = checks[1]!; this.checkResources.length = checks[2]!;
    // (what the rows spliced above read: read, as the second pass's walk has it, `walkExpanded`)
    for (const n of this.renderedReads) { const info = this.page.resources.get(n); if (info && !info.used) { touch(this, info); info.used = true; } }
    // a resource read only in a dropped branch, which the second pass reports (SN501): not known here, where a read of it
    // by the page after the branch's walk left no trace (the branch's walk read it first)
    let foldedIn: Set<string> | undefined;
    for (const n of resources) if (!this.page.resources.get(n)!.used && !(foldedIn ??= foldedNames(this.foldedText)).has(n)) return no('a resource read only in a decided branch (SN501)', true);
    for (const n of resources) this.page.resources.get(n)!.used = true;
    // the walk's last steps, again for what it walked: scoped styles' marks, what it removes
    this.markScoped();
    for (const el of this.remove) if (el.parentNode?.childNodes.includes(el as never)) { touch(this, el); touch(this, el.parentNode.childNodes); detach(el); }
    // the templates nothing reaches now: empty (`compactTables` drops them), and a decided `if` in one that stays is
    // one the second pass decides in it
    const live = new Set<number>(), todo = this.roots.flatMap((n) => n.b.flatMap(templatesOf));
    while (todo.length) {
      const x = todo.pop()!;
      if (live.has(x) || !this.templates[x]) continue;
      live.add(x);
      for (const n of this.templates[x]!.nodes) for (const y of n.b) todo.push(...templatesOf(y));
    }
    // (a unit's definition the page keeps, the unit taken out: refused; kept whole (`keepUnit`), every object of it held
    // and given back, its templates as they are. A unit's template nothing reaches, the unit taken out: emptied, held,
    // like any other. The templates the route's walks made: kept as they made them, the second pass's)
    const own = this.placedUnit?.own;
    for (const t of this.templates) {
      const mine = !!own && (own.has(t) || t.nodes.some((n) => own.has(n)));
      if (live.has(t.id) || t.id >= t0 || (mine && keepUnit)) {
        if (mine && !keepUnit) return no('a unit\'s definition the page keeps', true);
        for (const n of t.nodes) if (n.b.some((y) => y.k === 'if')) { const el = this.tplEls.get(n), key = el && this.instKey(el); if (key && decided.has(key)) return no('a decided if in a template that stays', true); }
        continue;
      }
      // (and out of the tables keyed by its nodes that \`finishPage\` goes over: an anchor's, a text's)
      for (const n of t.nodes) { this.tplEls.delete(n); this.anchorEls.delete(n); this.textAt.delete(n); this.textMarks.delete(n); }
      // (its head template, which a definition's walk made: `compactTables` would take it out; a unit's markup, not walked again)
      this.headTemplates.delete(t.id);
      touch(this, t);
      t.nodes = [];
    }
    // (a definition compiled again by the walks above: its first copy is one nothing reaches, or the page has it twice)
    for (const [n, tid] of dropped) if (tid !== undefined && live.has(tid) && this.defs.has(n) && this.defs.get(n)?.tid !== tid) return no('a definition compiled first in a decided branch, used by the page', true);
    // (the unit kept whole: each of its definitions one the second pass compiles, a point left in the page, which its unit
    // holds, or one the page reaches; one it does not is one whose other entries the second pass would not have. Its
    // templates as they are: the second pass's, reached or not)
    if (keepUnit) {
      const points = this.livePoints(this.walk!.doc);
      for (const n of this.placedUnit!.names) { const e = this.defs.get(n); if (e && !points.has(n) && !live.has(e.tid)) return no('a unit\'s definition the page does not keep, beside one it keeps', true); }
    }
    // (which resources load late, by what still reads them)
    for (const r of this.resources) delete r.lo;
    this.markLowPriority();
    // the page's ids, in document order (a kept element's keep theirs)
    // a function a dropped walk or the unit made first that the page calls too: at the site the second pass gives it, the
    // page's first call (a definition's own code, `codeAt`, keeps its); the page's walk and the route's both calling it:
    // which comes first in the page is not known here
    for (const i of shared) {
      const a = fw.pageAt?.get(i), b = fw.rewalkAt?.get(i), code = this.fns[i]!;
      if (a !== undefined && b !== undefined) return no('code a decided branch compiled first is compiled elsewhere too', true);
      this.fnAt[i] = this.codeAt.get(code) ?? (a !== undefined ? a : b)!;
    }
    if (!this.renumberIds(this.walk!.doc)) return no('an embedded resource\'s place', true);
    return null;
  }

  /**
   * `fromWalk`: the ids of the page's bound nodes and anchors, handed out again in the order the markup has them, with
   * the gap a rendered block leaves (the ids its rows' bindings would have taken: today's numbering, where it is free)
   */
  renumberIds(doc: P5Parent): boolean {
    const map = new Map<number, number>();
    let next = 0;
    const id = (old: number) => { if (old >= KEPT_FROM) return old; let n = map.get(old); if (n === undefined) map.set(old, (n = next++)); return n; };
    // (an embedded resource's id, where its element stood: the walk numbered it there)
    const gone = this.fw?.gone ?? [], before = new Map<P5Node, number[]>(), last = new Map<P5Parent, number[]>();
    for (const g of gone) {
      if (g.next && !g.parent.childNodes.includes(g.next as never)) return false;
      const m = g.next ? before : last, k = (g.next ?? g.parent) as never;
      let l = m.get(k);
      if (!l) m.set(k, (l = []));
      l.push(g.id);
    }
    let seen = 0;
    const visit = (p: P5Parent) => {
      for (const c of p.childNodes as P5Node[]) {
        const b = before.get(c);
        if (b) for (const x of b) { id(x); seen++; }
        if (isElement(c)) {
          // (rendered rows: the ids their bindings would have taken, as the walk leaves them, `walkChildren`)
          const r = this.renderedAt.get(c);
          if (r) next += r.rows.ids;
          const a = c.attrs.find((x) => x.name === 'data-sn');
          if (a && /^\d+$/.test(a.value)) a.value = String(id(+a.value));
          if (c.tagName !== 'template') visit(c);
        } else if (c.nodeName === '#comment') {
          const m = /^sn (\d+)$/.exec((c as DefaultTreeAdapterMap['commentNode']).data);
          if (m) (c as DefaultTreeAdapterMap['commentNode']).data = `sn ${id(+m[1]!)}`;
        }
      }
      const e = last.get(p);
      if (e) for (const x of e) { id(x); seen++; }
    };
    visit(doc);
    if (seen < gone.length) return false;
    for (const n of this.roots) if (n.id !== undefined) n.id = id(n.id);
    // (the embedded data's ids, where the resources hold them)
    for (const [k, v] of this.embedded) if (v < KEPT_FROM) this.embedded.set(k, id(v));
    for (const r of this.resources) if (typeof r.data === 'number' && r.data < KEPT_FROM) { touch(this, r); r.data = id(r.data); }
    this.nextId = next;
    return true;
  }

  /** For the second pass: the state fields the decided `data-sn-if`s and unrolled loops read. */
  foldedState(): Set<string> {
    return new Set([...this.decided.keys(), ...this.unrolls.keys()].flatMap((k) => [...this.foldReads.get(k) ?? []]));
  }

  /** State fields the build used as constants: read by a binding `dropConstants` left out, or left out of a binding's dependencies. */
  freeze(deps: PathRef[] | undefined) {
    for (const d of strs(deps)) {
      const m = /^\$s(\d+)\.([^.]+)/.exec(d);
      if (m && m[2] !== '*' && m[2] !== '**') this.frozen.add(`$s${m[1]}.${m[2]}`);
    }
  }

  /**
   * `fixedState`: the fields the build used as constants. Those the first pass's folds read are named by where
   * their state was written (each use of a component agreed on the fold), in this pass's state ids.
   */
  fixedState(): string[] {
    const out = new Set(this.frozen);
    const sites = this.opts.frozen;
    if (sites?.size) for (const [sid, at] of this.stateAt) {
      const key = this.siteKey(at.site.el);
      if (key) for (const f of at.fields.keys()) if (sites.has(`${key}#${f}`)) out.add(`$s${sid}.${f}`);
    }
    return [...out].sort();
  }

  /**
   * Writes through an alias (docs/spec.md, Aliases): a compiled write also marks the paths whose objects it may
   * change through an alias the page's handlers and state initializers made (`sel = y`, `box.a = y`,
   * `list.push(y)`), in both directions and through chains of them; one the compiler cannot trace (a helper's
   * result, a let, an event's detail) marks every state scope and resource, and any change inside an object
   * marks everything under it. Before anything reads the writes (`writtenState`, folding, the IR).
   */
  applyAliases(doc?: DefaultTreeAdapterMap['document']) {
    // a component's script assigns its state's fields anything, a prop's object included
    // (unless the build reads it and finds it gives them only values that hold none of the page's objects: script-values.ts)
    for (const us of this.uses.values()) for (const u of us) if (u.sid !== undefined && this.componentFiles.get(u.name)?.script) {
      const why = this.scriptState(u.name);
      if (!why) continue;
      (this.page.aliases ??= []).push({ t: [`$s${u.sid}`, '*'], s: null, why: `\`<${u.name}>\`'s script may give its state's fields any object: ${why}` });
      (this.page.objectFields ??= new Set()).add(`$s${u.sid}.*`);
    }
    // what a handler's `$event` holds: a DOM event's (`@dom:<event>`), none of the page's objects; another event's detail
    // (`@evn:<event>`), what the page's `emit()`s of it pass (aliases of `@evn:<event>`). Each only when the build read
    // every event of that name the page's modules can make (src/event-senders.ts) and none carries a detail it cannot
    // follow, and for a DOM event's name, when no `emit()` and no component of the page sends one too; else untraceable
    if (this.page.aliases?.some((a) => /^@(dom|evn):/.test(a.s?.[0] ?? ''))) {
      const senders = this.opts.eventSenders ? this.opts.eventSenders(...this.pageModules(doc)) : null;
      const sent = new Set(this.page.emitted);
      for (const us of this.uses.values()) for (const u of us) for (const m of u.emits ?? []) sent.add(m.name);
      const blocked = (ev: string): string | null => (!senders ? 'the build did not read the page\'s modules (`compile()` without `eventSenders`)'
        : senders.unknown ?? senders.risky.get(ev) ?? (sent.has('*') ? 'an `emit()` of the page names its event by a value' : null));
      this.page.aliases = this.page.aliases.flatMap((a) => {
        const m = /^@(dom|evn):(.*)$/.exec(a.s?.[0] ?? '');
        if (!m) return [a];
        const ev = m[2]!, why = blocked(ev);
        if (why) return [{ ...a, s: null, why: `\`$event\` of \`${ev}\` may be any object: ${why}` }];
        if (m[1] === 'evn') return [a];
        // a DOM event's name the page sends too: its detail is what the page's `emit()`s of it pass, the browser's holds none
        if (!sent.has(ev)) return [];
        const props = a.s!.slice(1);
        return [{ ...a, s: [`@evn:${ev}`, ...(props[0] === 'detail' ? props.slice(1) : ['**'])] }];
      });
    }
    // a field only ever given primitives (its initializer and every assignment) holds none of the page's objects
    const objects = this.page.objectFields ?? new Set<string>();
    const fields = new Set(this.stateInits.flatMap((x) => x.fields.map((f) => `$s${x.sid}.${f.key}`)));
    const prim = (p: string[] | null) => !!p && p.length >= 2 && fields.has(`${p[0]}.${p[1]}`) && !objects.has(`${p[0]}.${p[1]}`) && !objects.has(`${p[0]}.*`);
    const seen = new Set<string>();
    const list = (this.page.aliases ?? []).filter((a) => {
      const k = `${a.t.join('.')}\0${a.s?.join('.') ?? '?'}`;
      if (seen.has(k) || (a.s && a.s.join('.') === a.t.join('.')) || prim(a.t) || prim(a.s)) return false;
      seen.add(k);
      return true;
    });
    if (!list.length) return;
    const mutated = this.page.mutated ?? new Set<string>();
    const sids = [...new Set(this.stateInits.map((x) => x.sid))].sort((a, b) => a - b);
    const ALL = [...sids.map((x) => `$s${x}.**`), ...this.resources.map((r) => `$r.${r.name}.**`)];
    // resource data is read-only (SN205; dev builds freeze it): a write through state never changes an object of a
    // resource's, so what it may change through an alias is state only (store functions name the resource they change)
    const STATE = ALL.filter((a) => a.startsWith('$s'));
    // a segment of `p` stands for one of `x`: equal, or either is any key or row; a list's structure (`#`) only for itself
    const seg = (a: string, b: string) => a === b || (a !== '#' && b !== '#' && (a === '*' || b === '*' || b[0] === '{' || b === '~' || a[0] === '{' || a === '~'));
    // `**`: anything below, at any depth
    const under = (p: string[], x: string[]) => { const k = p.indexOf('**'), q = k < 0 ? p : p.slice(0, k); return q.length <= x.length && q.every((y, i) => seg(y, x[i]!)); };
    const deep = (p: string[]) => { const k = p.indexOf('**'); return k < 0 ? p : p.slice(0, k + 1); };
    this.resourceWrites(list, seg);
    /**
     * `ws` with what it reaches through aliases; with `causes`, the untraceable aliases that would make it everything (-1: its
     * size), instead; with `roots`, without the aliases through a helper's result (`call`), those that would add to it instead
     */
    const extend = (ws: string[], causes?: Set<number>, roots?: Set<number>): string[] => {
      // each path with the alias it came through, which it does not go back through
      const out = new Set(ws), queue: Array<[string, number]> = ws.map((w) => [w, -1]);
      while (queue.length) {
        if (out.size > 400) { if (causes) causes.add(-1); else for (const a of ALL) out.add(a); break; }
        const [w, from] = queue.shift()!, W = w.split('.'), end = W[W.length - 1]!;
        // the object the write changes: the one holding the field it assigns, or the one a method changes
        const whole = (mutated.has(w) && end !== '#') || end === '**', O = end === '#' || end === '**' ? W.slice(0, -1) : whole ? W : W.slice(0, -1);
        let via = -1;
        const add = (p: string[]) => { const k = p.join('.'); if (roots && list[via]!.call) roots.add(via); else if (!out.has(k)) { out.add(k); queue.push([k, via]); } };
        const fromState = W[0] !== '$r', every = fromState ? STATE : ALL;
        const changes = (t: string[], s: string[] | null) => {
          if (fromState && s?.[0] === '$r') return;
          if (under(t, O)) {
            if (!s) return void (causes ? causes.add(via) : every.forEach((a) => add([a])));
            const out = t.includes('**') ? [...s, '**'] : [...s, ...W.slice(t.length)];
            // the object written is a marked row element (`~`, by identity): the rows that hold it, not all of them
            if (!t.includes('**') && O[t.length - 1] === '~' && out[s.length - 1] === '*') out[s.length - 1] = '~';
            add(deep(out));
          } else if (whole && O.length < t.length && under(O, t)) {
            // a change of everything inside an object that holds the alias (a list's order, `#`, changes no object in it)
            if (s) add(deep([...s, '**'])); else if (causes) causes.add(via); else every.forEach((a) => add([a]));
          }
        };
        for (const [i, a] of list.entries()) {
          if (i === from) continue;
          via = i;
          changes(a.t, a.s);
          if (a.s) changes(a.s, a.t);
          // an untraceable object may be any of the page's: a change inside one may be inside it
          else if (O.length >= 2) add([...a.t, '**']);
        }
      }
      return [...out];
    };
    const done = new WeakSet<PathRef[]>();
    // SN548: for each alias the compiler cannot trace, the handlers whose writes reach it (and so everything)
    const blamed = this.opts.explainWrites ? new Map<number, string[]>() : null;
    // and for each alias through a helper's result that adds to a handler's writes: those handlers, and the fields added
    const helped = blamed && new Map<number, { owners: string[]; also: Set<string> }>();
    /** the state field, resource or page value a written path is in (`$s0.sel`, `$r.rows`, `$now`); none for an event's detail */
    const field = (p: string) => { const x = p.split('.'); return x[0]![0] === '@' ? '' : /^\$(s\d+|r)$/.test(x[0]!) ? `${x[0]}.${x[1] === '**' ? '*' : x[1]}` : x[0]!; };
    let owner = '';
    const fix = (ws: PathRef[] | undefined) => {
      if (!ws?.length || done.has(ws)) return;
      done.add(ws);
      if (blamed) {
        const causes = new Set<number>();
        extend(strs(ws), causes);
        for (const i of causes) { const l = blamed.get(i) ?? []; l.push(owner); blamed.set(i, l); }
      }
      const next = extend(strs(ws)).filter((p) => !p.startsWith('@evn:'));
      if (helped && next.length !== ws.length) {
        // the list as it would be without the helpers' results (`roots`: those that add to it), against the whole one
        const roots = new Set<number>(), had = new Set(extend(strs(ws), undefined, roots).map(field));
        const also = [...new Set(next.map(field))].filter((f) => f && !had.has(f));
        if (also.length) for (const i of roots) {
          const h = helped.get(i) ?? { owners: [], also: new Set<string>() };
          h.owners.push(owner);
          for (const f of also) h.also.add(f);
          helped.set(i, h);
        }
      }
      if (next.length !== ws.length) ws.splice(0, ws.length, ...next);
    };
    for (const n of [...this.roots, ...this.templates.flatMap((t) => t.nodes)]) for (const b of n.b) { if (blamed) owner = this.ownerOf(b); fix(b.w); }
    for (const a of this.actions) { if (blamed) owner = 'an action\'s `then`'; fix(a.w); }
    for (const r of this.resources) { if (blamed) owner = `\`<sn-resource name="${r.name}">\``; fix(r.w); }
    for (const x of this.syncs) for (const e of x.events) { if (blamed) owner = `\`<sn-event name="${e.name}">\``; fix(e.w); }
    if (blamed) this.explainWrites(blamed, list);
    if (helped) this.explainHelpers(helped, list);
  }

  /**
   * The modules a page loads beyond the project's: the scripts of the components it uses (an inline one by its text) and
   * its own `<script>`s; one from another origin, or an import map, is out of the build's sight (`unknown`, an entry the
   * scan cannot find).
   */
  private pageModules(doc?: DefaultTreeAdapterMap['document']): [string[], Array<{ name: string; text: string }>] {
    const files: string[] = [], inline: Array<{ name: string; text: string }> = [];
    const file = (p: string) => (p.startsWith('/') && !p.startsWith(this.opts.root) ? this.opts.root + p : p);
    for (const name of this.uses.keys()) {
      const c = this.componentFiles.get(name);
      if (!c?.script) continue;
      // an inline one: the file's top-level scripts, by their text (each, whichever is the script)
      if (/\.html\.script\.[jt]s$/.test(c.script)) for (const x of c.inline ?? []) inline.push({ name: c.file, text: x.code });
      else files.push(file(c.script));
    }
    const visit = (n: P5Node) => {
      if (isElement(n) && n.tagName === 'script') {
        const type = attr(n, 'type') ?? '';
        const src = attr(n, 'src');
        if (type === 'importmap') files.push('importmap:');
        else if (type === '' || type === 'module' || /javascript/.test(type)) {
          if (src) files.push(/^[a-z]+:|^\/\//i.test(src) ? src : file(src.startsWith('/') ? src : resolvePath(dirname(this.opts.file), src)));
          else inline.push({ name: `${this.opts.file}#script`, text: (n.childNodes as P5Node[]).map((x) => (x as { value?: string }).value ?? '').join('') });
        }
      }
      for (const c of ((n as { childNodes?: P5Node[] }).childNodes ?? [])) visit(c);
      const content = (n as { content?: P5Node }).content;
      if (content) visit(content);
    };
    if (doc) visit(doc as unknown as P5Node);
    return [files, inline];
  }

  /** Why the script of component `name` may keep one of the page's objects in its state (`freshState`), or null when it surely does not. */
  private scriptState(name: string): string | null {
    const c = this.componentFiles.get(name);
    if (!c?.script) return null;
    const inline = /\.html\.script\.[jt]s$/.test(c.script);
    const file = inline ? c.file : c.script.startsWith('/') && !c.script.startsWith(this.opts.root) ? this.opts.root + c.script : c.script;
    let texts: string[];
    try { texts = inline ? (c.inline ?? []).map((x) => x.code) : [this.opts.readFile(file)]; } catch { return `the build could not read \`${c.script}\``; }
    for (const text of texts) {
      const key = `${file}\0${text}`;
      let why = SCRIPT_STATE.get(key);
      if (why === undefined) {
        try { why = freshState(parseModule(text, inline ? `${file}.ts` : file) as never, (n) => { const { line, col } = lineCol(text, n.start); return `${this.relFile(file)}:${line}:${col}`; }); } catch (e) { why = `the build could not parse \`${c.script}\`: ${(e as Error).message}`; }
        SCRIPT_STATE.set(key, why);
      }
      if (why) return why;
    }
    return null;
  }

  /** where a handler is, for SN548: its attribute, file and line */
  private ownerOf(b: Binding): string {
    const at = b.f === undefined ? null : this.fnAt[b.f];
    if (!at) return `a \`${b.k}\` binding`;
    const o = this.origins.get(at.el) ?? { file: this.opts.file, src: '', chain: [] };
    const { line } = at.el.sourceCodeLocation ? lineColOf(this, o.src, valueOffset(this, at.el, at.attr) + at.shift) : { line: 1 };
    return `\`${at.attr ?? at.el.tagName}\` (${this.relFile(o.file)}:${line})`;
  }

  private relFile(f: string): string {
    return f.startsWith(this.opts.root) ? f.slice(this.opts.root.length).replace(/^\//, '') : f;
  }

  /**
   * The untraceable aliases an expression made (from `a0` on), those of a resource's data and those through a helper's
   * result (`calls`: only these): their place, kept with them (a linked definition's aliases keep theirs).
   */
  aliasSites(a0: number, el: P5Element, attrName: string, src: string, shift: number, calls = false) {
    const list = this.page.aliases ?? [];
    if (list.length <= a0) return;
    const o = this.origins.get(el) ?? { file: this.opts.file, src: '', chain: [] };
    const { line, col } = el.sourceCodeLocation ? lineColOf(this, o.src, valueOffset(this, el, attrName) + shift) : { line: 1, col: 1 };
    const at: AliasSite = { text: src.replace(/\s+/g, ' ').trim(), file: o.file, line, col };
    for (let i = a0; i < list.length; i++) if ((list[i]!.call || (!calls && (!list[i]!.s || /^@(dom|evn):/.test(list[i]!.s![0]!) || list[i]!.s![0] === '$r' || list[i]!.t[0]!.startsWith('@evn:')))) && !list[i]!.at) list[i]!.at = at;
  }

  /**
   * SN205 through state: a write in place (an assignment below it, a mutating method, a model) into state that may hold
   * resource data changes the resource's own object, which production does not freeze: what reads the resource keeps
   * the old value, and the next `merge()` of the item takes the change in. Resource data reaches state through the alias
   * records (`list`), followed from a resource through state and events' details. A helper's result (a source ending
   * in `**`) is not followed: the build does not read what it returns, and a draft a helper builds from a resource's
   * fields would be reported (`newDraft(addressbooks)`); that and an untraceable alias are left to the dev freeze.
   * Reported once per handler and field, before the write lists are extended.
   */
  private resourceWrites(list: NonNullable<PageInfo['aliases']>, seg: (a: string, b: string) => boolean) {
    type Held = { p: string[]; r: string; by: NonNullable<PageInfo['aliases']>[number] };
    const cut = (p: string[]) => { const k = p.indexOf('**'); return k < 0 ? p : p.slice(0, k); };
    const pre = (a: string[], b: string[]) => a.length <= b.length && a.every((x, i) => seg(x, b[i]!));
    const held: Held[] = [];
    // a path under one already held adds nothing (and would grow without end through `xs.* <- xs`)
    const hold = (p: string[], r: string, by: Held['by']) => { if (held.length < 1000 && !held.some((x) => pre(x.p, p))) held.push({ p, r, by }); };
    const followed = list.filter((a) => a.s && a.s.at(-1) !== '**');
    for (const a of followed) if (a.s![0] === '$r' && a.s![1]) hold(cut(a.t), a.s![1]!, a);
    for (let i = 0; i < held.length; i++) {
      const h = held[i]!;
      for (const a of followed) {
        if (a.s![0] === '$r') continue;
        const s = cut(a.s!), t = cut(a.t);
        // the source holds the held object inside it, or is inside it
        if (pre(s, h.p)) hold([...t, ...h.p.slice(s.length)], h.r, a.at ? a : h.by);
        else if (pre(h.p, s)) hold(t, h.r, a.at ? a : h.by);
      }
    }
    const inState = held.filter((h) => h.p[0]!.startsWith('$s') && h.p.length >= 2);
    if (!inState.length) return;
    const told = new Set<string>();
    const check = (ws: PathRef[] | undefined, f: number | null | undefined) => {
      const site = f == null ? null : this.fnAt[f];
      if (!ws?.length || !site) return;
      const mutated = this.mutatedAt.get(site.el)?.get(site.attr);
      for (const w of strs(ws)) {
        const W = w.split('.');
        const h = inState.find((x) => pre(x.p, W) && (W.length > x.p.length || !!mutated?.has(w)));
        const k = `${f}\0${h?.p.join('.')}`;
        if (!h || told.has(k)) continue;
        told.add(k);
        const name = h.p.slice(1).join('.').replace(/\{[^}]*\}|~/g, '*'), wrote = W.slice(1).join('.').replace(/\{[^}]*\}|~/g, '*');
        const from = h.by.at ? ` (from \`${h.by.at.text.length > 60 ? h.by.at.text.slice(0, 57) + '…' : h.by.at.text}\`, ${this.relFile(h.by.at.file)}:${h.by.at.line})` : '';
        report(this, site.el, site.attr, 'SN205', `\`${wrote}\` is written in place, and \`${name}\` may hold \`${h.r}\`'s data${from}: the write would change the resource's own object, which the page's reads of \`${h.r}\` do not see`, site.shift, `copy it when storing (\`structuredClone(…)\`, or a spread where one level is enough) if the page edits a draft; use \`merge(…)\` or write-through if the server should see the change`);
      }
    };
    for (const n of [...this.roots, ...this.templates.flatMap((t) => t.nodes)]) for (const b of n.b) check(b.w, b.f);
    for (const a of this.actions) check(a.w, a.then ?? a.catch);
    for (const r of this.resources) check(r.w, r.then);
    for (const x of this.syncs) for (const e of x.events) check(e.w, e.then);
  }

  /**
   * SN548, once per alias the compiler cannot trace that makes some handler's writes everything: where it was made, what
   * it holds, and the handlers it reaches (the first few). One alias of these marks all of a page's state from any handler
   * that writes inside an object, so the page's lists of them are short: removing each makes those handlers precise.
   */
  private explainWrites(blamed: Map<number, string[]>, list: NonNullable<PageInfo['aliases']>) {
    for (const [i, owners] of blamed) {
      const a = i >= 0 ? list[i] : undefined;
      const n = new Set(owners).size, shown = [...new Set(owners)].slice(0, 3).join(', ') + (n > 3 ? `, and ${n - 3} more` : '');
      const what = a?.why ?? (i < 0 ? 'a write reaches more than 400 paths through aliases' : 'it holds a value the compiler cannot follow');
      const message = i < 0
        ? `the writes of ${n === 1 ? 'a handler' : `${n} handlers`} cannot be followed (${what}), so ${n === 1 ? 'it re-renders' : 'they re-render'} everything that reads state: ${shown}`
        : `\`${a?.t.join('.').replace(/^\$s\d+\./, '')}\` may hold any of the page's objects (${what}), so the writes of ${n === 1 ? 'a handler' : `${n} handlers`} cannot be followed and re-render everything that reads state: ${shown}`;
      const at = a?.at;
      this.diagnostics.push({ severity: 'warning', code: 'SN548', message: at ? `${message}. It was made by \`${at.text.length > 80 ? at.text.slice(0, 77) + '…' : at.text}\`` : message, file: at?.file ?? this.opts.file, line: at?.line ?? 1, col: at?.col ?? 1,
        hint: 'give the alias a value the compiler can follow: a state path, a list\'s element, `structuredClone(…)` of the value, or a primitive (`String(…)`, `Number(…)`) (docs/diagnostics.md#sn548-untraceable-writes)' });
    }
  }

  /**
   * SN548 for aliases through a helper's result (`draft = newDraft(item)`: `draft` may hold objects of `item`), once per
   * helper call and place: the state or event detail that holds the result, the handlers whose writes it adds to (those
   * inside what holds it), and the fields those writes mark besides what they would without it. It marks nothing itself.
   */
  private explainHelpers(helped: Map<number, { owners: string[]; also: Set<string> }>, list: NonNullable<PageInfo['aliases']>) {
    const name = (f: string) => (f.endsWith('.*') ? 'every field of a state scope' : `\`${f.replace(/^\$s\d+\./, '').replace(/^\$r\./, 'resource ')}\``);
    // one per call and place: a call's arguments are an alias each
    const sites = new Map<string, { a: NonNullable<PageInfo['aliases']>[number]; owners: Set<string>; also: Set<string> }>();
    for (const [i, h] of helped) {
      const a = list[i]!, k = `${a.at?.file}:${a.at?.line}:${a.at?.col}\0${a.call}\0${a.t[0]}.${a.t[1]}`;
      const x = sites.get(k) ?? { a, owners: new Set<string>(), also: new Set<string>() };
      for (const o of h.owners) x.owners.add(o);
      for (const f of h.also) x.also.add(f);
      sites.set(k, x);
    }
    for (const { a, owners, also } of sites.values()) {
      const m = /^@evn:(.*)$/.exec(a.t[0]!), holds = m ? `the detail of \`${m[1]}\`` : `\`${a.t.slice(1).filter((x) => x !== '**').join('.').replace(/\{[^}]*\}|~/g, '*')}\``;
      const n = owners.size, shown = [...owners].slice(0, 3).join(', ') + (n > 3 ? `, and ${n - 3} more` : '');
      const fs = [...also].map(name).sort(), fields = fs.slice(0, 3).join(', ') + (fs.length > 3 ? `, and ${fs.length - 3} more` : '');
      const message = `${holds} comes from \`${a.call}\`, whose result may hold objects found in its arguments, so the writes of ${n === 1 ? 'a handler' : `${n} handlers`} inside ${m ? 'the state that takes it' : 'it'} also mark ${fs.length === 1 ? 'a field' : `${fs.length} fields`} ${n === 1 ? 'it does' : 'they do'} not write (${fields}), and what reads ${fs.length === 1 ? 'it' : 'them'} renders again: ${shown}`;
      const at = a.at;
      this.diagnostics.push({ severity: 'warning', code: 'SN548', message: at ? `${message}. It was made by \`${at.text.length > 80 ? at.text.slice(0, 77) + '…' : at.text}\`` : message, file: at?.file ?? this.opts.file, line: at?.line ?? 1, col: at?.col ?? 1,
        hint: `store a copy, which holds none of the page's objects (\`structuredClone(…)\` of the helper's result${m ? ', or of `$event.detail` where the state takes it' : ''}), or give the helper values that are surely primitives (\`String(id)\`, \`Number(n)\`); leave it where the state is meant to hold one of those objects (docs/diagnostics.md#sn548-untraceable-writes)` });
    }
  }

  writtenState(): Set<string> {
    const out = new Set<string>();
    const add = (ws: PathRef[] | undefined) => {
      for (const w of strs(ws)) {
        const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(w);
        if (!m) continue;
        out.add(m[2] === undefined || m[2] === '*' || m[2] === '**' ? `$s${m[1]}` : `$s${m[1]}.${m[2]}`);
      }
    };
    for (const n of [...this.roots, ...this.templates.flatMap((t) => t.nodes)]) for (const b of n.b) add(b.w);
    for (const a of this.actions) add(a.w);
    for (const r of this.resources) add(r.w);
    for (const x of this.syncs) for (const e of x.events) add(e.w);
    for (const st of this.stateInits) {
      if (st.persist) out.add(`$s${st.sid}`);
      if (st.fields.some((f) => f.key === '$error')) out.add(`$s${st.sid}.$error`);
    }
    for (const p of this.persisted) add([p]);
    return out;
  }

  /**
   * The early chunk's bindings: outside `data-sn-for` templates and `<dialog>`s, reading only state fields whose
   * initial value needs no data (literal, helpers, `$locale`, persisted values), and no built-in
   * formatter or `$el`. A `data-sn-if` of that kind renders its branch, whose bindings follow the
   * same rule. Everything else waits for the page module, which takes the rendered DOM over.
   */
  earlyParts(): EarlyParts | null {
    const userHelpers = new Set(this.opts.helpers.names);
    const BUILTIN = /(?<![\w$.])(date|relative|number|bytes)\(/g;
    // for requests: no formatter (their URLs and `when`s stay as before)
    const builtin = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!));
    // for bindings and state fields: the formatters the early file carries (EARLY_FORMATTERS) give the text the page module
    // writes at mount (the same functions over the same locale); `relative` reads the clock, which the early file has not
    const late = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!) && !EARLY_FORMATTERS.includes(m[1]!));
    // state fields known before data, by scope
    const fields = new Map<number, Map<string, string>>();
    // a resource with embedded data: its data is in the page, so bindings over it render early (rows too)
    const embedded = new Map(this.resources.filter((r) => r.data != null).map((r) => [r.name, r]));
    const usedEmb = new Set<string>();
    let readsUrl = false;
    // resources whose state at mount the early file knows: no data yet, and loading if their `when` holds (`$meta.<name>.loading`,
    // `.error` and `.loadedAt`): not embedded, `each` or `call`, and a `when` the early file can evaluate. With `cache`, only in a tab
    // that has cached nothing (the early file checks): cached rows would be there at mount
    const pre = this.predictable();
    // embedded resources whose status at mount the build knows (`$meta.<name>.loading`, `.error`, `.loadedAt`): the embedded
    // payload is their first load (`loadedAt` the mount's time; a `file:` or `content:` constant's null), nothing loads at
    // mount and nothing failed. Not with `when` (falsy at mount, the payload is not stored), `paginate` (a `model` page
    // the URL names loads at mount), `each`, `call` or a stream (an event replayed at the takeover refreshes it)
    const fixed = new Map([...embedded].filter(([n, d]) => d.when == null && !d.paginate && !d.each && !d.call && !this.page.fed.has(n)));
    const known = (deps: string[], status = true) => deps.every((d) => {
      if (d === '$locale') return true;
      // the URL: the browser knows it as the head is parsed
      if (d === '$url' || d.startsWith('$url.')) return (readsUrl = true);
      // with embedded or predictable data, any resource: one the early file cannot tell throws when it is read, which leaves
      // that binding to the page module (`($url.feed ? feed : articles)`)
      const r = /^\$r\.([^.]+)/.exec(d);
      if (r) { if (!embedded.size && !(status && pre.size)) return false; if (embedded.has(r[1]!)) usedEmb.add(r[1]!); return true; }
      // a status field, or the whole status (a `data-sn-let` of it); another resource's throws early
      const mt = /^\$meta\.([^.]+)(?:\.([^.]+))?$/.exec(d);
      if (mt) {
        if (!status) return false;
        // an embedded one: its data is read with the status (an empty placeholder throws early, and the page module loads it)
        const e = fixed.get(mt[1]!);
        if (e) { if (!e.fx) usedEmb.add(e.name); return ['loading', 'error', 'loadedAt'].includes(mt[2]!); }
        if (!pre.size) return false;
        // a field the early file knows, or the whole status (its pager and stream fields throw early)
        return mt[2] === undefined || ['loading', 'error', 'loadedAt'].includes(mt[2]);
      }
      const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
      const f = m ? fields.get(Number(m[1])) : undefined;
      if (!m || !f) return false;
      const st = this.stateInits.find((x) => x.sid === Number(m[1]))!;
      return m[2] !== undefined ? f.has(m[2]) : f.size === st.fields.length;
    });
    for (const st of [...this.stateInits].sort((a, b) => a.sid - b.sid)) {
      const f = new Map<string, string>();
      for (const x of st.fields) {
        // (a field over a resource's status is not: one that throws early takes its state's other fields with it)
        if (known(x.deps, false) && !late(x.code) && x.code.startsWith('($) => (')) f.set(x.key, x.code.slice('($) => ('.length, -1));
        else f.delete(x.key);
      }
      fields.set(st.sid, f);
    }
    // for requests also the clock and the URL: a URL computed from them early is the one the page
    // module computes (or the page module sends its own request), and no binding shows these fields
    const reqFields = new Map<number, Map<string, string>>();
    const knownReq = (deps: string[]) => deps.every((d) => {
      if (d === '$locale' || d === '$now' || d === '$url' || d.startsWith('$url.')) return true;
      const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
      const f = m ? reqFields.get(Number(m[1])) : undefined;
      if (!m || !f) return false;
      const st = this.stateInits.find((x) => x.sid === Number(m[1]))!;
      return m[2] !== undefined ? f.has(m[2]) : f.size === st.fields.length;
    });
    for (const st of [...this.stateInits].sort((a, b) => a.sid - b.sid)) {
      const f = new Map<string, string>();
      for (const x of st.fields) {
        if (knownReq(x.deps) && !builtin(x.code) && x.code.startsWith('($) => (')) f.set(x.key, x.code.slice('($) => ('.length, -1));
      }
      reqFields.set(st.sid, f);
    }
    const fns: string[] = [], index = new Map<string, number>();
    /**
     * `$build` as the browser has it, written into a function of the early file: undefined (the page module's scope
     * answers so for a name it does not know; the early script's throws for one, and the binding would wait for the page
     * module: an `if` over `!$build && open` painted neither branch)
     */
    const noBuild = (code: string): string => {
      if (!code.includes('$.$build')) return code;
      let ast: any;
      try { ast = parseExpression(code); } catch { return code; }
      const at: Array<[number, number]> = [];
      const visit = (n: any) => {
        if (!n || typeof n.type !== 'string') return;
        if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === '$' && n.property.name === '$build') { at.push([n.start, n.end]); return; }
        for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object') visit(v); }
      };
      visit(ast);
      for (const [a, b] of at.reverse()) code = code.slice(0, a) + '(void 0)' + code.slice(b);
      return code;
    };
    const fn = (code: string) => { code = noBuild(code); let i = index.get(code); if (i === undefined) index.set(code, (i = fns.push(code) - 1)); return i; };
    /**
     * A binding over the resources the early file knows, with their state at mount written in: `[]` (null for one object)
     * for the data, `{ loading, error: null, loadedAt: null }` for the status, loading when the `when` holds. A resource
     * with `cache` checks first that this tab has cached nothing (else it throws, and the page module renders the binding).
     */
    /** the last `status()`'s code before its checks: the binding's value once they pass */
    let written = '';
    const status = (code: string): string => {
      let ast: acorn.Node;
      written = code;
      try { ast = parseExpression(code); } catch { return code; }
      const edits: Array<[number, number, string]> = [];
      const checks = new Set<number>(), reads = new Set<string>(), up = new Map<any, any>();
      const name = (m: any): string | null => (m.computed ? (m.property.type === 'Literal' && typeof m.property.value === 'string' ? m.property.value : null) : m.property.name);
      // `$.$meta.<name>` or `$.$r.<name>`, with `$` the function's parameter
      const at = (m: any, kind: string) => m?.type === 'MemberExpression' && m.object.type === 'MemberExpression' && !m.object.computed && m.object.object.type === 'Identifier'
        && m.object.object.name === '$' && m.object.property.name === kind ? name(m) : null;
      const visit = (n: any, parent: any) => {
        if (!n || typeof n.type !== 'string') return;
        const r = at(n, '$r'), mt = at(n, '$meta'), def = pre.get((r ?? mt)!), e = mt !== null ? fixed.get(mt) : undefined;
        if (e) {
          // an embedded resource's status at mount (above): `loading` false, `error` null, `loadedAt` null for a constant, else
          // the mount's time, which the build cannot write: `true` where only its truth counts (`!`, a `?:` test, the left of
          // `&&`, as the empty state's condition reads it). Any other read, or the whole status, is left as written: it throws
          // early, and the page module renders the binding
          const field = parent?.type === 'MemberExpression' && parent.object === n && !parent.computed ? parent.property.name : null;
          const gp = up.get(parent);
          const truth = gp && ((gp.type === 'UnaryExpression' && gp.operator === '!') || (gp.type === 'ConditionalExpression' && gp.test === parent)
            || (gp.type === 'LogicalExpression' && gp.operator === '&&' && gp.left === parent));
          const v = field === 'loading' ? 'false' : field === 'error' || (field === 'loadedAt' && e.fx) ? 'null' : field === 'loadedAt' && truth ? 'true' : null;
          if (v) { edits.push([parent.start, parent.end, v]); if (!e.fx) reads.add(e.name); }
          return;
        }
        if (def && (r !== null || mt !== null)) {
          // cached or prefetched rows would be there at mount: this resource's entries (its URL's literal start, its select
          // and total paths, as the cache and next-page data key them), checked once per binding (below). An entry without
          // data (no rows, a null object: a signed-out visitor's `{user: null}`) fills the resource with what is written in
          // here, and `loadedAt` stays null at mount, so it changes nothing: the binding stays early (otherwise a branch over
          // it renders at mount, after the first paint, in every tab that opened another page first)
          // without `cache`: its `sn:c:` entry only on Back or Forward (cache.ts), as a load's navigation type or a swap's mark says
          if (def.body == null) {
            const start = JSON.stringify(typeof def.src[0] === 'string' ? def.src[0] : '').slice(1, -1), end = `,${JSON.stringify(def.select ?? null)},${JSON.stringify(def.total ?? null)}]`;
            const none = JSON.stringify(def.key ? '[]' : 'null');
            // (the swap's mark only in an app with swaps: no other sets it)
            const kinds = def.cache != null ? '/^sn:[cp]:\\[/' : `(performance.getEntriesByType?.('navigation')[0]?.type == 'back_forward'${this.opts.swap ? " || sessionStorage.getItem('sn:back') == location.href" : ''} ? /^sn:[cp]:\\[/ : /^sn:p:\\[/)`;
            checks.add(fn(`() => { for (const k of Object.keys(sessionStorage)) if (${kinds}.test(k) && k.includes(${JSON.stringify(start)}) && k.endsWith(${JSON.stringify(end)})) { let e; try { e = JSON.parse(sessionStorage.getItem(k)); } catch { throw 0; } if (!e || JSON.stringify(e.items) !== ${none} || e.total != null) throw 0; } }`));
          }
          // its API's token, when the operation needs it: with none stored the resource is loaded, empty, at mount (signed
          // out, `$meta.user.loadedAt && !user`), and not loading; the early file reads the storage the request layer reads
          const t = this.needsToken.has(def.name) ? settingsOf(this, def.name)?.t : undefined;
          const out = t ? `$so(${JSON.stringify(t.s)}, ${JSON.stringify(t.k)})` : null;
          const when = (def.when != null ? `!!f[${fn(this.fns[def.when]!)}]($)` : 'true') + (out ? ` && !${out}` : '');
          if (r !== null) { edits.push([n.start, n.end, def.key || def.ls ? '[]' : 'null']); return; }
          const field = parent?.type === 'MemberExpression' && parent.object === n && !parent.computed ? parent.property.name : null;
          if (field === 'loading') { edits.push([parent.start, parent.end, `(${when})`]); return; }
          if (field === 'loadedAt' && out) { edits.push([parent.start, parent.end, `(${out} ? new Date() : null)`]); return; }
          if (field === 'error' || field === 'loadedAt') { edits.push([parent.start, parent.end, 'null']); return; }
          // the whole status (a `data-sn-let`, a helper): every field as it is at mount; a pager's or a stream's fields are not known
          // before then, and throw (the page module renders what reads them)
          const open = def.paginate || this.page.fed.has(def.name);
          const at = out ? `${out} ? new Date() : null` : 'null';
          const make = fn(open
            ? `(l) => ({ loading: l, error: null, loadedAt: ${at}, get total() { throw 0; }, get live() { throw 0; }, get page() { throw 0; }, get pages() { throw 0; }, get from() { throw 0; }, get to() { throw 0; }, get hasPrev() { throw 0; }, get hasNext() { throw 0; } })`
            : `(l) => ({ loading: l, error: null, loadedAt: ${at}, total: null, live: null })`);
          edits.push([n.start, n.end, `f[${make}](${when})`]);
          return;
        }
        for (const k of Object.keys(n)) {
          if (k === 'start' || k === 'end' || k === 'type') continue;
          const v = n[k];
          if (Array.isArray(v)) for (const c of v) { up.set(c, n); visit(c, n); }
          else if (v && typeof v === 'object') { up.set(v, n); visit(v, n); }
        }
      };
      visit(ast, null);
      if (!edits.length) return code;
      let out = code;
      for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
      written = out;
      // a tab that has cached or prefetched rows of these: the binding throws, and the page module renders it; an embedded
      // resource's data, read first: a placeholder the server left empty throws, and the page module loads it
      const first = [...[...checks].map((i) => `f[${i}]()`), ...[...reads].map((n) => `$.$r${/^[A-Za-z_$][\w$]*$/.test(n) ? `.${n}` : `[${JSON.stringify(n)}]`}`)];
      return first.length ? `($) => (${first.map((x) => `${x}, `).join('')}(${out})($))` : out;
    };
    const templates: EarlyIR['templates'] = this.templates.map(() => null);
    // a binding over a resource without data is early only when it reads a status the early file knows (a loading branch):
    // anything else of it reads data that is not there yet
    // (with embedded data on the page, as before: a binding may name another resource, which throws only if it is read,
    // `$url.feed ? feed : articles`)
    const statusOnly = (deps: string[]) => embedded.size > 0 || !deps.some((d) => { const r = /^\$r\.([^.]+)/.exec(d); return r && !embedded.has(r[1]!); })
      || deps.some((d) => { const m = /^\$meta\.([^.]+)/.exec(d); return !!m && pre.has(m[1]!); });
    /**
     * A use of a component with a script (its `cmp` binding, `[class, props, keys]`): the component, and its props as a
     * value function (`($) => ({ … })`); null for a ref's binding (`[state, name]`)
     */
    const cmpOf = (b: Binding) => {
      if (b.k !== 'cmp' || b.f === undefined) return null;
      const code = this.fns[b.f]!;
      let e: any;
      try { e = (parseExpression(code) as any).body; } catch { return null; }
      if (e?.type !== 'ArrayExpression' || e.elements.length !== 3 || e.elements[0]?.type !== 'Identifier' || e.elements[1]?.type !== 'ObjectExpression') return null;
      const local = e.elements[0].name as string;
      const name = [...this.scripts].find(([, x]) => x.local === local)?.[0];
      const file = name !== undefined ? this.componentFiles.get(name) : null;
      if (!file) return null;
      return { name: name!, file, props: `($) => (${code.slice(e.elements[1].start, e.elements[1].end)})` };
    };
    /**
     * Whether a binding's function reads, on every path through it, a resource the early script cannot know: one without
     * embedded data that is not predictable (`$.$r.<name>`, `$.$meta.<name>`). The early scope throws there, so the binding
     * would never paint early: it is the page module's, with the templates, state and helpers only it needs. A read in one
     * branch only (`$url.feed ? feed : articles`, a `&&` or `||` right side, a callback) may not happen: that binding stays.
     */
    const alwaysThrows = (code: string): boolean => {
      let ast: any;
      try { ast = parseExpression(code); } catch { return false; }
      if (ast?.type !== 'ArrowFunctionExpression' || ast.params[0]?.type !== 'Identifier' || ast.params[0].name !== '$') return false;
      const unknown = (n: any) => {
        if (n.type !== 'MemberExpression' || n.object.type !== 'MemberExpression' || n.object.computed || n.object.object.type !== 'Identifier' || n.object.object.name !== '$') return false;
        const kind = n.object.property.name, name = n.computed ? (n.property.type === 'Literal' ? n.property.value : null) : n.property.name;
        if (typeof name !== 'string') return false;
        if (kind === '$r') return !embedded.has(name) && !pre.has(name);
        if (kind === '$meta') return !fixed.has(name) && !pre.has(name);
        return false;
      };
      const must = (n: any): boolean => {
        if (!n || typeof n.type !== 'string') return false;
        if (unknown(n)) return true;
        // a field of a predictable object resource: null at mount (written in as such), so reading into it throws
        if (n.type === 'MemberExpression' && !n.optional && n.object.type === 'MemberExpression' && !n.object.computed && n.object.object.type === 'MemberExpression'
          && !n.object.object.computed && n.object.object.object.type === 'Identifier' && n.object.object.object.name === '$' && n.object.object.property.name === '$r') {
          const d = pre.get(n.object.property.name);
          if (d && !d.key && !d.ls) return true;
        }
        switch (n.type) {
          case 'ConditionalExpression': return must(n.test) || (must(n.consequent) && must(n.alternate));
          case 'LogicalExpression': return must(n.left);
          case 'ArrowFunctionExpression': case 'FunctionExpression': return false;
          case 'ChainExpression': return must(n.expression);
          case 'MemberExpression': return must(n.object) || (n.computed && !n.optional && must(n.property));
          case 'CallExpression': return must(n.callee) || (!n.optional && n.arguments.some(must));
          case 'SequenceExpression': return n.expressions.some(must);
        }
        for (const k of Object.keys(n)) {
          if (k === 'type' || k === 'start' || k === 'end') continue;
          const v = n[k];
          if (Array.isArray(v) ? v.some((c) => c && must(c)) : v && typeof v === 'object' && must(v)) return true;
        }
        return false;
      };
      return must(ast.body);
    };
    const value = (b: Binding) => !b.e && b.f !== undefined && statusOnly(strs(b.d)) && known(strs(b.d)) && !late(this.fns[b.f]!) && !this.painted.has(b) && !alwaysThrows(this.fns[b.f]!)
      // a let that waits for a lazy helper module is not early
      && !this.fns[b.f]!.includes('$.$z(');
    // a component's early renderer, where the use's props are known early: it fills the root, and the instance adopts it
    const eligible = (b: Binding) => (['text', 'attr', 'class', 'style', 'show', 'model', 'if', ...(embedded.size ? ['for', 'ch'] : [])].includes(b.k)
      || (b.k === 'cmp' && !!cmpOf(b)?.file.earlyDefault)) && value(b);
    /** the early renderers the page's early file imports: by local name, the module */
    const renderers: Record<string, string> = {};
    /**
     * SN543: a component whose script fills its root (the root has no content of its own) and that has no early
     * renderer, used where the early script renders (its props are known early, inside the page's roots or an early
     * branch or row): its content appears at mount, after the first paint, and moves what follows it
     */
    const unrendered = (b: Binding) => {
      const c = cmpOf(b);
      if (!c || c.file.early || !c.file.scriptFilled) return;
      // (asked without what `known` notes of the reads: nothing of this binding goes into the early file)
      const emb = [...usedEmb], url = readsUrl, early = value(b);
      usedEmb.clear(); emb.forEach((n) => usedEmb.add(n)); readsUrl = url;
      if (!early) return;
      // reported at the use's tag (the binding's site is the component's root)
      const root = this.fnAt[b.f!]?.el, host = (root && this.useOf.get(root)?.host) ?? root;
      if (host) report(this, host, null, 'SN543', `\`<${c.name}>\` is filled by its script at mount, after the first paint, where the early script renders what is around it: its content moves what follows it`, 0, `give it an early renderer, \`${rootRel(this, c.file.file).replace(/^\/?/, '/').replace(/\.html$/, '.early.ts')}\` (\`export default (root, props) => { … }\`), which the early script runs with the same props, or reserve its space with CSS`);
    };
    /**
     * A `data-sn-if` (without a `data-sn-else`) that the resources' state at mount closes, whether or not they load
     * (no data, not loading or loading): what the HTML shows already, so nothing to render early. One that reads
     * anything else (state, the URL) is evaluated as before.
     */
    const closedAtMount = (b: Binding) => {
      if (b.k !== 'if' || b.z !== undefined) return false;
      const names = [...new Set(strs(b.d).map((d) => /^\$(?:r|meta)\.([^.]+)/.exec(d)?.[1]).filter((n): n is string => !!n))];
      // any resource without embedded data: whether it loads at mount does not matter (both are tried), and one with cached
      // rows is the page module's either way
      const defs = names.map((n) => this.resources.find((r) => r.name === n));
      // (one that needs a token may be loaded at mount: signed out)
      if (!names.length || defs.some((d) => !d || embedded.has(d.name) || d.each || d.call || this.needsToken.has(d.name))) return false;
      const data = Object.fromEntries(defs.map((d) => [d!.name, d!.key || d!.ls ? [] : null]));
      const code = this.fns[b.f!]!;
      return shows(code, names, { loading: true }, [], data) === false && shows(code, names, { loading: false }, [], data) === false;
    };
    /** the page's persisted models, by the path each writes (`$s<n>.<field>`, or below a field, or an item's, a prop's) */
    const stored = [...this.roots, ...this.templates.flatMap((t) => t.nodes)].flatMap((nd) => nd.b).filter((b) => b.k === 'model' && b.p !== undefined).map((b) => String(b.w?.[0]));
    /**
     * Whether what the page keeps in storage is followed: every persisted model writes a state's whole field. One that
     * writes anything else (a member of what a field holds, an item, a prop) writes where the build does not look, and
     * nothing on the page is taken to start as written.
     */
    const followed = stored.every((p) => /^\$s\d+\.[^.]+$/.test(p));
    const NONE = Symbol('not known');
    /**
     * The value a state field (`$s<n>.<field>`) starts with, in the early script and in the page module alike, when it
     * is a primitive (a string, a finite number, a boolean, null) that nothing stored can replace: its state is not
     * persisted, no persisted model writes it, and its initializer is that literal, or a value the build computed and
     * embedded (`$.$d(id)`), as the browser reads it back from its JSON. A primitive is no one else's to change through
     * a copy. NONE for anything else: an object or a list, a field computed in the browser, one that reads another, a
     * field its literal names more than once (`{ open: false, open: true }`, quoted or not: JavaScript keeps the last).
     */
    const startValue = (d: string): unknown => {
      const m = /^\$s(\d+)\.([^.]+)$/.exec(d);
      const st = m ? this.stateInits.find((x) => x.sid === Number(m[1])) : undefined, xs = st?.fields.filter((y) => y.key === m![2]) ?? [], x = xs[0]!;
      if (!st || xs.length !== 1 || st.persist || stored.includes(d)) return NONE;
      const emb = /^\(\$\) => \(\$\.\$d\((\d+)\)\)$/.exec(x.code);
      let v: unknown = NONE;
      if (emb) { try { v = JSON.parse(this.foldScripts.get(Number(emb[1]))!); } catch { return NONE; } } else {
        let ast: any;
        try { ast = parseExpression(x.code); } catch { return NONE; }
        const e = ast?.type === 'ArrowFunctionExpression' ? ast.body : null, neg = e?.type === 'UnaryExpression' && e.operator === '-' && e.argument.type === 'Literal' && typeof e.argument.value === 'number';
        if (neg) v = -e.argument.value; else if (e?.type === 'Literal' && !e.regex) v = e.value;
      }
      return v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : NONE;
    };
    /**
     * Whether a condition is false when the page starts, for every visitor: it is made of whole state fields, literals
     * and operators alone (`fieldsOnly`), each field starts with a primitive nothing stored can replace (`startValue`),
     * and over those values it evaluates false (here: operators over primitives, the same on any machine). Anything
     * else, an evaluation that throws included, is not known to be false.
     */
    const startsFalse = (code: string): boolean => {
      code = noBuild(code);
      const reads = followed ? fieldsOnly(code) : null;
      if (!reads) return false;
      const $: Record<string, Record<string, unknown>> = {};
      for (const d of reads) { const v = startValue(d), [s, f] = d.split('.') as [string, string]; if (v === NONE) return false; ($[s] ??= {})[f] = v; }
      // eslint-disable-next-line no-new-func -- build time only: literals, operators and the fields above (`fieldsOnly`)
      try { return !new Function('$', `"use strict"; return (${code})($);`)($); } catch { return false; }
    };
    /**
     * A `data-sn-if` (without a `data-sn-else`) whose condition is false when the page starts (`startsFalse`): the early
     * script would render nothing for it, and the page module mounts with it closed, so the binding is left out, with
     * the templates, functions and state fields only it needs. Anything else is kept.
     */
    const closedByState = (b: Binding) => b.k === 'if' && b.z === undefined && startsFalse(this.fns[b.f!]!);
    /**
     * A `data-sn-if` (without a `data-sn-else`) whose condition, with the resources' state at mount written in (`status`),
     * reads nothing any more and is false (`user` on an API with a token: null signed out and while it loads): the early
     * script would render nothing, whether its checks pass or throw. Left out, with what the look added to the table.
     */
    const closedAsWritten = (b: Binding) => {
      if (b.k !== 'if' || b.z !== undefined) return false;
      const mark = fns.length;
      status(this.fns[b.f!]!);
      for (const c of fns.splice(mark)) index.delete(c);
      // (a state field left in it is read off no scope, and throws: not closed)
      if (!fieldsOnly(written)) return false;
      // eslint-disable-next-line no-new-func -- build time only: literals and operators (`fieldsOnly`), nothing in scope
      try { return !new Function(`"use strict"; return (${written})();`)(); } catch { return false; }
    };
    /**
     * whether something that would be in the early file was left out because it would do nothing there (`closedByState`,
     * `closedAsWritten`, a request whose `when` is closed): a page with nothing else early keeps an early file, empty (below)
     */
    let left = false;
    const list = (defs: NodeDef[]): NodeDef[] => {
      // a dialog's bindings wait until it opens (as in the runtime): nothing of a closed dialog is painted
      const bs = defs.map((nd) => (nd.dl || this.lateNodes.has(nd) ? [] : nd.b.filter(eligible).filter((b) => !closedAtMount(b)).filter((b) => !(closedByState(b) || closedAsWritten(b)) || !(left = true))));
      for (const nd of defs) if (!nd.dl && !this.lateNodes.has(nd)) for (const b of nd.b) unrendered(b);
      const keep = new Map<number, number>();
      defs.forEach((nd, i) => { if (nd.state !== undefined || bs[i]!.length) keep.set(i, keep.size); });
      if (defs === this.roots) rootKeep = keep;
      const out: NodeDef[] = [];
      for (const [i, j] of keep) {
        const nd = defs[i]!, o: NodeDef = { tag: nd.tag, p: (nd.p ?? -1) >= 0 ? keep.get(nd.p!) ?? -1 : -1, b: [] };
        if (nd.id !== undefined) o.id = nd.id; else o.path = nd.path!;
        if (nd.state !== undefined) {
          // the init function once the fields the early bindings read are known (below)
          states.push(o);
          o.sid = nd.sid!;
          if (nd.persist) o.persist = nd.persist;
        }
        for (const b of bs[i]!) {
          reads.push(...strs(b.d), ...strs(b.w));
          const nb: Binding = { k: b.k, f: fn(status(this.fns[b.f!]!)) };
          if (b.n !== undefined) nb.n = b.n;
          // (the setter is for a persisted model's stored value alone: `pm`)
          if (b.k === 'model' && b.p !== undefined) { nb.a = fn(this.fns[b.a!]!); nb.p = b.p; }
          if (b.k === 'if') { nb.x = tpl(b.x!); if (b.z !== undefined) nb.z = tpl(b.z); }
          if (b.k === 'for') nb.x = tpl(b.x!);
          if (b.k === 'ch') nb.c = b.c!.map(tpl);
          // a component's early renderer: over its props alone (`n`: the module's local name in the early file)
          if (b.k === 'cmp') {
            const c = cmpOf(b)!, local = `$er$${c.name.replace(/-/g, '_')}`;
            nb.f = fn(status(c.props));
            nb.n = local;
            renderers[local] = c.file.early!;
          }
          o.b.push(nb);
        }
        out[j] = o;
      }
      return out;
    };
    const tpl = (x: number) => {
      if (!templates[x]) {
        const t = this.templates[x]!;
        templates[x] = { nodes: [], ...(t.item ? { item: t.item, index: t.index ?? null } : {}), ...(t.w ? { w: 1 as const } : {}) };
        templates[x]!.nodes = list(t.nodes);
      }
      return x;
    };
    const states: NodeDef[] = [], reads: string[] = [];
    let rootKeep = new Map<number, number>();
    const roots = list(this.roots);
    while (templates.length && templates[templates.length - 1] === null) templates.pop();
    // the resources the early file requests: `src` and `when` read only what is known early
    // (state, persisted values, `$url`, `$now`, helpers); not `call`, `each` or embedded data; a
    // paginated one: its first page, with the query parameters the pager sends for it
    // the APIs' request settings, once per page: each early request names its API's by index
    const as: NonNullable<EarlyIR['as']> = [], asAt = new Map<string, number>();
    const settings = (name: string) => {
      const x = settingsOf(this, name);
      if (!x) return {};
      const k = JSON.stringify(x);
      let i = asAt.get(k);
      if (i === undefined) asAt.set(k, (i = as.push(x) - 1));
      return { a: i };
    };
    const res: NonNullable<EarlyIR['res']> = [];
    let url = false;
    for (const def of this.resources) {
      // embedded signed out (`so`): requested early with the token, when one is stored (`r`: not without one)
      if (def.call || def.each || (def.data != null && !def.so) || !def.src.length || !knownReq(strs(def.deps))) continue;
      // a URL the HTML preloads (see injectScript) leaves earlier than this file runs
      if (preloaded(this, def) || loadsLate(this, def.name)) continue;
      // another origin only when listed in `origins` (the runtime's allowlist, known at build time)
      const where = this.earlyOrigin(def.src);
      if (!where) continue;
      const start = def.paginate?.start;
      const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(start != null ? [start] : [])].map((i) => this.fns[i]!);
      const scope = (def.scope ?? -1) < 0 ? -1 : rootKeep.get(def.scope!);
      if (scope === undefined || codes.some(builtin) || codes.some((c) => /\$(r|meta|el)\b/.test(c))) continue;
      // its `when` is false when the page starts (`startsFalse`): the early script would not send the request (`q` sends
      // only where `u()` is truthy), nor does the page module at mount; it requests it when the state lets it
      if (def.when != null && startsFalse(this.fns[def.when]!)) { left = true; continue; }
      reads.push(...strs(def.deps));
      url ||= codes.some((c) => c.includes('$url'));
      res.push({ src: def.src.map((x) => (typeof x === 'number' ? fn(this.fns[x]!) : x)), ...(def.when != null ? { when: fn(this.fns[def.when]!) } : {}), scope, ...(def.paginate ? { q: firstParams(def.paginate) } : {}), ...(def.paginate && start != null ? { sp: startOf(def.paginate, fn(this.fns[start]!)) } : {}), ...(def.lo ? { lo: 1 as const } : {}), ...(where === 'listed' ? { xo: 1 as const } : {}), ...(settings(def.name)), ...(this.needsToken.has(def.name) || def.so ? { r: 1 as const } : {}) });
    }
    if (!roots.some((n) => n.b.length) && !res.length && !this.guard) {
      // nothing to run early. Where that is only because the build left out what would do nothing, the page keeps an early
      // file with nothing in it: what a build ties to a page having one stays as it was (its web fonts load after the
      // window's `load`, docs/first-paint.md#fonts-after-the-load; the page module waits for it as before)
      return left ? { ir: { roots: [], templates: [] }, fns: [], helpers: [], namespaces: {} } : null;
    }
    // only the state fields the early bindings read (and the fields those read): a field whose
    // initializer calls a heavy helper stays out of the early chunk unless something shown needs it
    const need = new Map<number, Set<string> | 'all'>();
    const add = (d: string) => {
      const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
      if (!m) return;
      const sid = Number(m[1]), cur = need.get(sid);
      if (cur === 'all') return;
      const st = this.stateInits.find((x) => x.sid === sid)!;
      const keys = m[2] === undefined ? st.fields.map((x) => x.key) : [m[2]];
      const set = cur ?? new Set<string>();
      need.set(sid, m[2] === undefined ? 'all' : set);
      for (const k of keys) {
        if (set.has(k)) continue;
        set.add(k);
        for (const x of st.fields) if (x.key === k) x.deps.forEach(add);
      }
    };
    reads.forEach(add);
    for (const o of states) {
      const f = reqFields.get(o.sid!)!, n = need.get(o.sid!);
      const keep = [...f].filter(([k]) => n === 'all' || n?.has(k));
      const code = `($) => ({ ${keep.map(([k, code]) => `${JSON.stringify(k)}: (${code})`).join(', ')} })`;
      o.state = fn(code);
      // written here, from the state's fields: each maps to its field in `data-sn-state`
      const at = this.stateAt.get(o.sid!);
      if (at) this.earlySites.set(code, { ...at.site, parts: keep.map(([k, c]) => ({ code: `${JSON.stringify(k)}: (${c})`, site: at.fields.get(k) ?? null })) });
    }
    // the helpers and namespace members the early functions call
    const calls = namesIn(fns.join('\n'), [...this.opts.helpers.names, ...EARLY_FORMATTERS, ...memberNames(this.opts.helpers.namespaces)]);
    const helpers = this.opts.helpers.names.filter((n) => calls(n));
    // the built-in formatters the early functions call, and only those: the page's early file bundles each
    const formatters = EARLY_FORMATTERS.filter((n) => !userHelpers.has(n) && calls(n));
    const namespaces: Record<string, string[]> = {};
    for (const [ns, { members }] of Object.entries(this.opts.helpers.namespaces)) {
      const used = members.filter((m) => calls(nsLocal(ns, m)));
      if (used.length) namespaces[ns] = used;
    }
    const ir: EarlyIR = { roots, templates };
    if (usedEmb.size) ir.emb = Object.fromEntries([...usedEmb].map((n) => [n, { id: embedded.get(n)!.data!, select: embedded.get(n)!.select ?? null, ...(embedded.get(n)!.ls ? { ls: 1 as const } : {}), ...(embedded.get(n)!.so ? { t: settingsOf(this, n)!.t! } : {}) }]));
    if (res.length) ir.res = res;
    if (as.length) ir.as = as;
    // the page needs a session: the early script sends a visitor with no token to sign in before anything paints
    if (this.guard) {
      const g = this.guard;
      ir.si = { t: g.t, i: g.i, ...(g.f != null ? { f: fn(this.fns[g.f]!) } : {}) };
      if (g.f != null) readsUrl = true;
    }
    if ((url || readsUrl) && this.pathList.length) ir.path = this.pathList;
    const arrays = this.urlArrays();
    if ((url || readsUrl) && arrays.length) ir.urlArrays = arrays;
    // an app that sets no locale: the page's literal `<html lang>`, for the formatters and `$locale` (`$lang`)
    const lang = ownLang(this);
    return { ir, fns, helpers, namespaces, ...(formatters.length ? { formatters } : {}), ...(Object.keys(renderers).length ? { renderers } : {}), ...(lang ? { lang } : {}) };
  }

  /**
   * The resources whose state when the page module mounts the early file can tell: no data, loading
   * if their `when` holds. Not embedded, `each` or `call`; a `when` only over what the early file
   * knows (`$url`, `$now`, `$locale`, helpers but the built-in formatters; not state),
   * in a scope the early file has.
   */
  predictable(): Map<string, ResourceDef> {
    const out = new Map<string, ResourceDef>();
    const userHelpers = new Set(this.opts.helpers.names);
    const builtin = (code: string) => [...code.matchAll(/(?<![\w$.])(date|relative|number|bytes)\(/g)].some((m) => !userHelpers.has(m[1]!));
    for (const def of this.resources) {
      if (def.call || def.each || def.data != null || this.embedded.has(def.name)) continue;
      // its URL and its `when` (and the page it starts at) over what the early file knows: then its load starts at mount
      // exactly when the `when` holds. Not state (its fields at mount may differ from their first values), nor another
      // resource (its data is not there at mount: the load waits for it)
      const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => this.fns[i]!);
      if (codes.some((c) => builtin(c) || /\$(r|meta|el)\b/.test(c))) continue;
      if (!strs(def.deps).every((d) => d === '$now' || d === '$locale' || d === '$url' || d.startsWith('$url.'))) continue;
      out.set(def.name, def);
    }
    return out;
  }

  /**
   * After the walk (`prefetchLater`): this page's description's `prefetch` (`finishPage`'s, `prefetchOff` or
   * `prefetchParts()`), or why it is not known yet: a page that needs a session has its guard from `finishPage`
   */
  firstPrefetch(): NonNullable<CompiledParts['firstPrefetch']> {
    if (this.signedIn) return { why: 'a page that needs a session' };
    return { parts: this.prefetchOff ? null : this.prefetchParts() };
  }

  /**
   * The resources another page can request for this one before it is opened: a `src` and `when`
   * that read only `$url`, constants and the app's helpers (no state, resources, clock, formatters
   * or messages); not `for`, `call`, `method="POST"` or embedded data. A paginated one at the page its
   * first load requests: the first, or with `model` (paginate) the one the URL names (a `$url` read too).
   */
  prefetchParts(): PrefetchParts | null {
    const userHelpers = new Set(this.opts.helpers.names);
    const BUILTIN = /(?<![\w$.])(date|relative|number|bytes)\(/g;
    const builtin = (code: string) => [...code.matchAll(BUILTIN)].some((m) => !userHelpers.has(m[1]!));
    const messages = Object.entries(this.opts.helpers.namespaces).filter(([, v]) => isContentNsModule(v.module)).map(([k]) => k);
    const fns: string[] = [], index = new Map<string, number>();
    const fn = (code: string) => { let i = index.get(code); if (i === undefined) index.set(code, (i = fns.push(code) - 1)); return i; };
    const res: PrefetchParts['res'] = [];
    const puses = new Set<string>();
    for (const def of this.resources) {
      if (def.call || def.each || def.data != null || def.body != null || !def.src.length) continue;
      if (!strs(def.deps).every((d) => d === '$url' || d.startsWith('$url.'))) continue;
      const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : [])].map((i) => this.fns[i]!);
      if (codes.some((c) => /\$\.\$(?!url\b)/.test(c) || builtin(c) || messages.some((m) => c.includes(`${m}$`)))) continue;
      // its URL as code over the link's `$url` (its `when` first: false, nothing is requested), the first page's
      // parameters in it as in the early file
      const vals: string[] = [];
      for (const x of def.src) if (typeof x === 'number') vals[x] = inline(this, x);
      const sp = def.paginate?.start != null ? startOf(def.paginate, 0) : null;
      let u = requestUrl(def.src, vals, def.paginate ? firstParams(def.paginate) : undefined, sp ? { ...sp, code: inline(this, def.paginate!.start!) } : undefined, puses);
      if (def.when != null) u = `${inline(this, def.when)} && ${u}`;
      res.push({
        u: fn(`($) => ${u}`),
        ...(def.select != null ? { i: def.select } : {}), ...(def.total != null ? { t: def.total } : {}), ...(def.key ? { k: 1 as const } : {}),
        ...(def.paginate ? { q: firstParams(def.paginate) } : {}),
        ...(sp ? { sp: { k: sp.k, s: sp.s, ...(sp.o ? { o: sp.o } : {}) } } : {}),
      });
    }
    if (!res.length) return null;
    const calls = namesIn(fns.join('\n'), [...memberNames(this.opts.helpers.namespaces), ...this.opts.helpers.names]);
    const namespaces: Record<string, string[]> = {};
    for (const [ns, { members }] of Object.entries(this.opts.helpers.namespaces)) {
      const used = members.filter((m) => calls(nsLocal(ns, m)));
      if (used.length) namespaces[ns] = used;
    }
    const arrays = this.urlArrays();
    // a page that needs a session: a signed-out visitor is sent on from it, so its data is not requested ahead
    const g = this.guard ? { t: this.guard.t, ...(this.guard.f != null ? { f: fn(this.fns[this.guard.f]!) } : {}) } : null;
    return { path: this.pathList, res, fns, helpers: this.opts.helpers.names.filter(calls), namespaces, uses: [...puses].sort(), ...(arrays.length ? { a: arrays } : {}), ...(g ? { g } : {}) };
  }

  /**
   * The lists outside templates (and dialogs): each one's placeholder for the rows its resource brings
   * after the first paint (`Layout.reserve`: a paginated resource's `size` rows, or
   * `data-sn-reserve="n"`), and the box around it whose width follows its content
   * (`Layout.contentSized`). Read before the walk, which removes the bindings the cascade looks at.
   */
  /** the roots a component's own `<style>` reaches from (its root, slot content it passes on), which the layout does not read */
  styledRoots(): Set<P5Element> {
    const styled = new Set(this.componentFiles.size ? [...this.uses].filter(([n]) => this.componentFiles.get(n)?.css).flatMap(([, us]) => us.map((u) => u.root)) : []);
    for (const x of this.slotEls) if (this.componentFiles.get(x.caller)?.css) styled.add(x.el);
    return styled;
  }

  planSpace(doc: DefaultTreeAdapterMap['document'], layout: Layout, styledIn?: Set<P5Element>) {
    const resources = new Map<string, P5Element>(), lists: P5Element[] = [];
    const walk = (p: P5Parent, dialog: boolean) => {
      for (const c of p.childNodes) {
        if (!isElement(c)) continue;
        if (c.tagName === 'sn-resource' && attr(c, 'name')) resources.set(attr(c, 'name')!, c);
        if (c.tagName === 'template') {
          if (attr(c, 'data-sn-for') !== undefined && !dialog) lists.push(c);
          continue;
        }
        walk(c, dialog || c.tagName === 'dialog');
      }
    };
    walk(doc, false);
    const words = (t: string) => new Set(t.match(/[A-Za-z_$][\w$]*/g) ?? []);
    // the roots a component's own `<style>` reaches from (its root, slot content it passes on): the layout reads the page's
    // stylesheets, not these
    const styled = styledIn ?? this.styledRoots();
    const inStyled = (tpl: P5Element) => {
      for (let up = tpl.parentNode as P5Element | null; up && 'attrs' in up; up = up.parentNode as P5Element | null) if (styled.has(up)) return true;
      const down = (p: P5Parent): boolean => p.childNodes.some((c) => isElement(c) && (styled.has(c) || down(c.tagName === 'template' ? (c as P5Template).content : c)));
      return down((tpl as P5Template).content);
    };
    for (const tpl of lists) {
      const sized = layout.contentSized(tpl);
      const m = /^\s*(?:\(\s*[A-Za-z_]\w*\s*,\s*[A-Za-z_]\w*\s*\)|[A-Za-z_]\w*)\s+in\s+([\s\S]+)$/.exec(attr(tpl, 'data-sn-for')!);
      let space: Reserved | null = null, names: string[] = [], form: 'static' | 'if' = 'static', why: string | null = null;
      // what follows a content-sized box waits for the list (`waitFor`): needs no row count, only which resources it can be
      let cands: string[] = [], waitForm: 'static' | 'if' = 'if';
      // read here: the walk removes the box's directives before it reaches the list
      const waitOff = sized ? attr(sized.el, 'data-sn-wait')?.trim() === 'off' : false;
      // planned in dev too (no placeholders there): what SN529 says follows the same plan as a build
      if (m) {
        const list = m[1]!.trim();
        // the resources the list can be: named in its expression, or in a `data-sn-let` around it that the expression reads
        // each `data-sn-let` entry around the list, innermost first, that the list's expression names
        // (and, for the resources, the entries those name in turn)
        const around: Array<{ k: string; v: string }> = [];
        for (let up = tpl.parentNode as P5Element | null; up && 'attrs' in up; up = up.parentNode as P5Element | null) {
          const l = attr(up, 'data-sn-let')?.trim().replace(/^\{|\}$/g, '');
          if (l) for (const [, k, v] of l.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([^,]*(?:\([^)]*\)[^,]*)*)/g)) around.push({ k: k!, v: v! });
        }
        const used = words(list);
        for (const { k, v } of around) if (used.has(k)) for (const w of words(v)) used.add(w);
        names = [...used].filter((n) => resources.has(n));
        cands = names.slice();
        // worth a note when it does not work out: a list over a paginated resource
        if (names.some((n) => attr(resources.get(n)!, 'paginate') !== undefined)) why = '';
        if (names.length && !names.every((n) => attr(resources.get(n)!, 'paginate') !== undefined)) { names = []; why &&= ''; if (why === '') why = 'it can be a resource without `paginate`, whose rows the build cannot count'; }
        // only a choice between resources (`$url.feed ? feed : articles`, `a ?? b`): no call, member or index (a filter, a
        // field), whose rows the build could not count
        const chooses = (t: string) => {
          const bare = t.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`$]*`/g, '0').replace(/\$url\.[A-Za-z_$][\w$]*/g, '0');
          return !/[.[\]{}]|[\w$)\]]\s*\(|=>/.test(bare);
        };
        const lets = around.filter(({ k }) => words(list).has(k)).map(({ v }) => v);
        if (![list, ...lets].every(chooses)) cands = [];
        if (cands.some((c) => ['for', 'call'].some((x) => attr(resources.get(c)!, x) !== undefined))) cands = [];
        waitForm = cands.length === 1 && list === cands[0] && attr(resources.get(cands[0])!, 'when') === undefined ? 'static' : 'if';
        if (![list, ...lets].every(chooses)) { if (why === '') why = 'the list is not a resource or a choice between resources (a filter, a field), whose rows the build could count'; names = []; }
        const rs = names.map((n) => resources.get(n)!);
        // paginated (their size, the least), loading by URL or always: not `each` or `call`, nor data the page has (embedded)
        const ok = rs.length && rs.every((r) => attr(r, 'paginate') !== undefined && !['for', 'call'].some((x) => attr(r, x) !== undefined));
        if (rs.length && !ok && why === '') why = 'a resource with `for` or `call`';
        // the list is a resource that always loads: the placeholder is page markup; else it shows by its resources' status,
        // which the early file decides (`if`)
        form = names.length === 1 && list === names[0] && attr(rs[0]!, 'when') === undefined ? 'static' : 'if';
        const n = ok ? Math.min(...rs.map((r) => pageSpec(this, r)?.size ?? NaN)) : NaN;
        // in a box whose width follows its content, only rows of a width of their own (the placeholder takes it)
        if (Number.isInteger(n) && n > 0 && styled.size && inStyled(tpl)) { if (why === '') why = 'a component\'s own `<style>` styles the rows or their container, and the build reads only the page\'s stylesheets'; }
        else if (Number.isInteger(n) && n > 0) {
          // (the `if` form's anchor after the rows is comments: `:last-child` and the like see the rows as the last elements)
          // the dry run (`styledIn`: the copy): the first pass's result, when what it read is the same in the copy
          const dry = this.dry, count = Math.min(n, 1000);
          const trace = styledIn && dry ? dry.traces.get(tpl) : undefined;
          const reused = trace ? layout.reuse(trace, (el) => dry!.twin.get(el)) : undefined;
          if (reused !== undefined) space = reused;
          else if (dry && !styledIn && dry.twin.has(tpl)) {
            const tr = layout.reserveTraced(tpl, count, { sized: !!sized });
            dry.traces.set(dry.twin.get(tpl)!, tr);
            space = tr.result;
          } else space = layout.reserve(tpl, count, { sized: !!sized });
          if (!space && why === '') why = sized && layout.unreserved?.startsWith('the box') ? `the box around it is as wide as its content (${sized.widths}), and the rows have no width of their own (SN529)` : layout.unreserved ?? 'unknown';
        }
      }
      // images in the rows without a height before their file: each one grows its row when it loads
      // with what its `src` is bound to (read here: the walk removes the bindings), for the fix SN530 suggests
      const unsized: Array<{ el: P5Element; src: string | null; v: string | null }> = [];
      const v = /^\s*(?:\(\s*([A-Za-z_]\w*)\s*,\s*[A-Za-z_]\w*\s*\)|([A-Za-z_]\w*))\s+in\b/.exec(attr(tpl, 'data-sn-for')!);
      const srcOf = (c: P5Element) => /(?:^|[{,]\s*)src\s*:\s*([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+)\s*(?=[,}])/.exec(attr(c, 'data-sn-attr') ?? '')?.[1]?.replace(/\?\./g, '.') ?? null;
      const scan = (p: P5Parent) => { for (const c of p.childNodes) { if (!isElement(c)) continue; if (/^(img|video|iframe|embed|object)$/.test(c.tagName) && layout.sized(c) === false) unsized.push({ el: c, src: srcOf(c), v: v?.[1] ?? v?.[2] ?? null }); scan(c.tagName === 'template' ? (c as P5Template).content : c); } };
      scan((tpl as P5Template).content);
      this.spacePlan.set(tpl, { sized, space, resources: space ? names : [], names: cands, waitForm, waitOff, form, list: m?.[1]!.trim() ?? '', why: why || null, unsized });
    }
  }

  /**
   * A placeholder's class: unique across pages, should two pages' rules end up in one stylesheet; in a kept element,
   * from its name and its own count, the same on every page that keeps it (the next page's rule sizes the one kept)
   */
  private spaceKey(pre: string, el: P5Element): string {
    const kn = this.keptOf(el), rel = kn !== undefined ? `kept:${kn}` : this.opts.file.slice(this.opts.root.length).replace(/^[\\/]+/, '');
    let hash = 0x811c9dc5;
    for (const ch of rel) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193);
    const n = kn !== undefined ? this.keptSpaceN.get(kn) ?? 0 : this.spaceN++;
    if (kn !== undefined) this.keptSpaceN.set(kn, n + 1);
    return `${pre}${(hash >>> 0).toString(36).slice(0, 4)}${kn !== undefined ? 'k' : ''}${n}`;
  }
  private readonly keptSpaceN = new Map<string, number>();

  /**
   * After a list's template is compiled: SN529 for a list over late data in a box whose width its rows
   * decide, and the planned placeholder after the template. `static` (the list is a resource that always
   * loads): an element whose one binding removes it once the resource has rows or no load is running.
   * `if` (a `when`, a `data-sn-let` or an expression over resources): a `data-sn-if` over the same, so
   * the early file decides it from the resources' status at mount, and the page module removes it as any
   * branch. A "Loading…" branch over the same status right before the list takes the placeholder's place.
   */
  spaceFor(el: P5Element, node: NodeDef, ctx: Ctx) {
    const plan = this.spacePlan.get(el);
    const b = node.b.find((x) => x.k === 'for');
    if (!plan || !b || ctx.tid >= 0) return;
    const late = strs(b.d).map((d) => /^\$r\.([^.]+)/.exec(d)?.[1]).filter((n): n is string => !!n && !this.embedded.has(n));
    const names = plan.resources, deps = strs(b.d);
    const reads = (d: string) => names.some((n) => d === `$r.${n}` || d.startsWith(`$r.${n}.`));
    // the static form: the list's only dependency is its resource; the if form: the resources and what the early file knows
    // every resource's load starts at mount: else the space would go at mount and come back. The static form needs no more
    // (a `src` over state starts from its first values); the if form is the early file's, so its resources must be `predictable`
    const pre = this.predictable();
    const starts = (n: string) => { const def = this.resources.find((r) => r.name === n); return !!def && !def.src.some((x) => typeof x === 'number' && /\$(r|meta|el)\b/.test(this.fns[x]!)); };
    const held = !!plan.space && names.length > 0 && !names.some((n) => this.embedded.has(n)) && names.every((n) => /^[A-Za-z_$][\w$]*$/.test(n))
      && names.every((n) => (plan.form === 'static' ? starts(n) : pre.has(n)))
      && (plan.form === 'static' ? deps.every(reads) : deps.every((d) => reads(d) || d === '$url' || d.startsWith('$url.') || d === '$locale'));
    const waits = plan.sized?.siblings && late.length && !held ? this.waitFor(el, plan, deps, starts, pre, ctx) : false;
    if (plan.sized?.siblings && late.length && !held && !waits) {
      const what = plan.sized.el.tagName + (attr(plan.sized.el, 'class') ? `.${attr(plan.sized.el, 'class')!.trim().split(/\s+/).join('.')}` : '');
      report(this, el, 'data-sn-for', 'SN529', `this list's rows arrive after the first paint inside \`<${what}>\`, whose width follows its content (${plan.sized.widths}): the rows widen it and move what is beside it`, 0,
        'give that box a width or flex basis of its own (`flex: 1 1 0`, `width: 100%`), or give the rows a width');
    }
    if (late.length) for (const u of plan.unsized) report(this, u.el, null, 'SN530', `\`<${u.el.tagName}>\` in a list whose rows arrive after the first paint has no height before its file loads: when it does, its row grows and what follows moves`, 0,
      unsizedFix(this, u, plan.list));
    const note = (why: string) => {
      const o = this.origins.get(el), at = o && el.sourceCodeLocation ? lineColOf(this, o.src, el.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
      this.unheld.push({ file: o?.file ?? this.opts.file, line: at.line, col: at.col, why });
    };
    if (plan.why && !waits) note(plan.why);
    else if (plan.space && !held) note(!names.every((n) => (plan.form === 'static' ? starts(n) : pre.has(n))) ? 'a resource\'s `src` or `when` reads more than the URL (state, another resource): its load may not start when the page module mounts' : 'the list reads more than its resources and the URL');
    if (!held || !plan.space || !this.opts.paintCss) return;
    const k = this.spaceKey('snr', el);
    const tag = plan.space.tag, markup = `<${tag} class="sn-reserve ${k}" aria-hidden="true"></${tag}>`;
    if (plan.form === 'static') {
      const ph = this.afterList(el, markup);
      this.spaces.push({ list: el, names, k, space: plan.space, note, ph, node: this.goneWithRows(el, tag, names[0]!, ctx) });
    } else {
      // no rows yet, and one of the resources loading: the walk compiles it next, as page markup
      const t = this.branchAfterList(el, `!(${plan.list})?.length && (${names.map((n) => `$meta.${n}.loading`).join(' || ')})`, markup);
      this.spaces.push({ list: el, names, k, space: plan.space, note, tpl: t });
    }
  }

  /** `markup`'s element, put right after the list's template `el` */
  private afterList(el: P5Element, markup: string): P5Element {
    const parent = el.parentNode as P5Element, at = parent.childNodes.indexOf(el) + 1;
    const x = parse5.parseFragment(markup).childNodes[0] as P5Element;
    x.parentNode = parent;
    parent.childNodes.splice(at, 0, x as never);
    return x;
  }

  /** a `data-sn-if` template over `cond` holding `markup`, right after the list's template `el`: the walk compiles it next, as page markup */
  private branchAfterList(el: P5Element, cond: string, markup: string): P5Element {
    const t = this.afterList(el, `<template data-sn-if="${cond.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${markup}</template>`);
    const origin = this.origins.get(el);
    if (origin) tag(this, t, origin);
    return t;
  }

  /**
   * The node of an element after the list `el` that removes itself once the resource `name` has rows or no load
   * is running: it ended (empty, failed) or never started (a `src` that cannot be built); the load starts at mount, before this runs
   */
  private goneWithRows(el: P5Element, tag: string, name: string, ctx: Ctx): NodeDef {
    const r = `.${name}`;
    return { tag, p: ctx.stateIdx, b: [devBinding(this, { k: 'imp', f: this.fn(`($) => ($.$r${r}?.length || !$.$meta${r}.loading) && $.$el.remove()`, { el, attr: 'data-sn-for', shift: 0 }), d: [`$r.${name}`, `$meta.${name}`], e: 1 })] };
  }

  /**
   * A list over late data in a box whose width follows its content, with boxes after it (SN529's case), and no
   * space held: what follows the box stays invisible (`visibility: hidden`, still laid out) while the list's first
   * rows load, so when they widen or lengthen the box nothing that is shown moves. A marker after the list's
   * template is there exactly then: the static form's element is removed for good once the resource has rows or no
   * load is running; the `if` form's branch shows with no rows while one of its resources the early file knows
   * makes its first load (`!loadedAt`): a resource it cannot tell (a `when` over another resource, as "Your Feed"
   * over the user) never shows it. The box's following siblings are hidden by a rule over the marker (`:has()`;
   * a browser without it shows them, as before), for at most 3 s (an animation), should the page script never run.
   * Builds only; dev plans the same and reports nothing. Returns whether it did (then no SN529).
   */
  waitFor(el: P5Element, plan: NonNullable<ReturnType<typeof this.spacePlan.get>>, deps: string[], starts: (n: string) => boolean, pre: Map<string, ResourceDef>, ctx: Ctx): boolean {
    const names = plan.names, box = plan.sized?.el;
    if (!box || !names.length || names.some((n) => this.embedded.has(n) || !/^[A-Za-z_$][\w$]*$/.test(n))) return false;
    if (plan.waitOff) return false;
    const reads = (d: string) => names.some((n) => d === `$r.${n}` || d.startsWith(`$r.${n}.`));
    const known = names.filter((n) => pre.has(n));
    if (plan.waitForm === 'static' ? !(names.every(starts) && deps.every(reads)) : !(known.length && deps.every((d) => reads(d) || d === '$url' || d.startsWith('$url.') || d === '$locale'))) return false;
    const o = this.origins.get(el), at = o && el.sourceCodeLocation ? lineColOf(this, o.src, el.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
    const what = box.tagName + (attr(box, 'class') ? `.${attr(box, 'class')!.trim().split(/\s+/).join('.')}` : '');
    this.waits.push({ file: o?.file ?? this.opts.file, line: at.line, col: at.col, what, widths: plan.sized!.widths });
    if (!this.opts.paintCss) return true;
    const k = this.spaceKey('snw', el);
    setAttr(box, 'class', [attr(box, 'class'), k].filter(Boolean).join(' '));
    const markup = `<i class="${k}m" hidden></i>`;
    if (plan.waitForm === 'static') {
      const mk = this.afterList(el, markup);
      this.pendingSpace.push({ el: mk, node: this.goneWithRows(el, 'i', names[0]!, ctx) });
    } else this.branchAfterList(el, `!(${plan.list})?.length && (${known.map((n) => `$meta.${n}.loading && !$meta.${n}.loadedAt`).join(' || ')})`, markup);
    if (!this.waitRules.length) this.waitRules.push('@keyframes sn-wait { to { visibility: visible } }');
    // `:not(#_)`: an id's weight, over the author's rules for those boxes; the animation shows them after 3 s whatever happens
    // only at the widths where the box follows its content: elsewhere nothing moves, and nothing is hidden
    const rule = `.${k}:has(.${k}m) ~ :not(#_) { visibility: hidden; animation: sn-wait 0s 3s forwards }`;
    for (const [lo, hi] of plan.sized!.ranges) {
      // the breakpoints are the stylesheets' own: `max-width` one hundredth below the next so the two never overlap
      const q = [lo > 0 ? `(min-width: ${Math.round(lo * 100) / 100}px)` : '', hi !== undefined ? `(max-width: ${Math.round(hi * 100) / 100 - 0.02}px)` : ''].filter(Boolean).join(' and ');
      this.waitRules.push(q ? `@media ${q} { ${rule} }` : rule);
    }
    return true;
  }

  /**
   * After the walk, every binding compiled: each planned placeholder against the page's loading indicators,
   * the `data-sn-if` and `data-sn-show` bindings over one of its resources' status (tried with `shows`: while
   * loading with no rows, with rows, and loaded). One that does not show while loading with no rows never meets
   * it. A branch right before the list (only templates between) with one element, which shows exactly then,
   * takes the placeholder's place: the rows' box, and the placeholder hidden while it shows. Any other that may
   * show then leaves the list without space, as the two would be taller than the rows.
   */
  settleSpace() {
    const elOf = new Map<NodeDef, P5Element>([...this.paints.map((x) => [x.node, x.el] as const), ...this.tplEls]);
    const bindings = [...this.roots, ...this.templates.flatMap((t) => t.nodes)].flatMap((nd) => nd.b.filter((b) => (b.k === 'if' || b.k === 'show') && b.f !== undefined).map((b) => ({ b, el: elOf.get(nd) })));
    for (const sp of this.spaces) {
      const reads = (b: Binding) => strs(b.d).some((d) => sp.names.some((n) => d === `$meta.${n}` || d.startsWith(`$meta.${n}.`)));
      const kids = (sp.list.parentNode as P5Element).childNodes.filter(isElement), at = kids.indexOf(sp.list);
      let branch: P5Element | null = null, clash = false;
      for (const { b, el } of bindings) {
        if (!reads(b) || (sp.tpl && el === sp.tpl)) continue;
        const code = this.fns[b.f!]!, now = shows(code, sp.names, { loading: true }, []);
        if (now === false) continue;
        const i = el ? kids.indexOf(el) : -1;
        const roots = b.k === 'if' && el ? ((el as P5Template).content?.childNodes ?? []).filter((c) => isElement(c) || (c.nodeName === '#text' && /\S/.test((c as DefaultTreeAdapterMap['textNode']).value))) : [];
        if (now === true && !branch && b.k === 'if' && i >= 0 && i < at && kids.slice(i + 1, at).every((x) => x.tagName === 'template')
          && shows(code, sp.names, { loading: true }, [{}]) === false && shows(code, sp.names, { loading: false }, []) === false && roots.length === 1 && isElement(roots[0]!)) branch = roots[0] as P5Element;
        else clash = true;
      }
      // a resource the server embeds (a slot the walk added, `embed`): its rows are in the first frame
      const served = sp.names.some((n) => this.resources.find((r) => r.name === n)?.data != null);
      if (served || clash) {
        sp.note(served ? 'its data is embedded by the server, in the first frame' : 'a loading indicator over the same status may show with the space, and the two would be taller than the rows (one "Loading…" branch right before the list, as one element, takes its place)');
        if (sp.ph) detach(sp.ph);
        // the inserted branch never shows
        if (sp.tpl) { const nd = this.paints.find((x) => x.el === sp.tpl)?.node, ib = nd?.b.find((x) => x.k === 'if'); if (ib) ib.f = this.fn('($) => (false)'); }
        continue;
      }
      if (sp.ph && sp.node) this.pendingSpace.push({ el: sp.ph, node: sp.node });
      // `:not(#_)` counts as an id: the rules win over the author's, `!important` ones of an id and two classes or less included
      if (!this.paintRules.length) this.paintRules.push(`.sn-reserve:not(#_) { ${PLACEHOLDER_BASE} }`);
      const k = sp.k, sel = `.sn-reserve.${k}:not(#_)`, media = (from: number, rule: string) => (from ? `@media (min-width: ${Math.round(from * 100) / 100}px) { ${rule} }` : rule);
      for (const p of sp.space.pieces) this.paintRules.push(media(p.from, `${sel} { ${p.decls} }`));
      if (branch) {
        // the branch takes the rows' box (their height, their outer margins, which collapse with what is around as the rows'
        // will), and while it shows, the placeholder after it does not
        setAttr(branch, 'class', [attr(branch, 'class'), `${k}b`].filter(Boolean).join(' '));
        this.paintRules.push(`.${k}b ~ .sn-reserve.${k}:not(#_) { display:none !important }`);
        for (const p of sp.space.pieces) this.paintRules.push(media(p.from, `.${k}b:not(#_) { box-sizing:border-box !important;min-height:${p.height} !important;margin-top:${p.mt} !important;margin-bottom:${p.mb} !important }`));
      }
    }
  }

  /** the placeholders' root nodes, last, with the last ids */
  placeholders() {
    this.settleSpace();
    for (const { el, node } of this.pendingSpace) {
      // in a kept element, from its range: the next page's code finds it there, where its own id would be another node's
      const kept = this.keptOf(el), at = kept !== undefined ? this.keptNext.get(kept) : undefined;
      if (kept !== undefined && at !== undefined) {
        node.id = at;
        this.keptNext.set(kept, at + 1);
        if (at + 1 - keptBase(kept) > KEPT_IDS) report(this, el, null, 'SN346', `a kept element binds at most ${KEPT_IDS} nodes (\`${kept}\` binds ${at + 1 - keptBase(kept)})`, 0);
        this.keptBound.add(kept);
      } else node.id = this.nextId++;
      setAttr(el, 'data-sn', String(node.id));
      this.roots.push(node);
    }
  }

  /**
   * `embed`: a placeholder at the end of the head for each resource without one whose `src`,
   * `when` and `model` (paginate) read only `$url`, constants and helpers (what a server knows at the
   * page request; helpers make it a request only a resolver can make)
   */
  /** the values of the `file:` resources, as embedded data in the head (not placeholders: nothing for a server to fill) */
  fileScripts(doc: DefaultTreeAdapterMap['document']) {
    const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
    const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
    this.headEl = head ?? null;
    if (!head || !this.fileData.size) return;
    // the elements now, their JSON once the page is compiled and only for what is left (`fileJson`): a list that every
    // page of a `<html data-sn-for>` template declares would otherwise be written and parsed in each, and then dropped
    for (const d of this.fileData.values()) {
      const el = parse5.defaultTreeAdapter.createElement('script', parse5.html.NS.HTML, [{ name: 'type', value: 'application/json' }, { name: 'data-sn', value: String(d.id) }]);
      parse5.defaultTreeAdapter.appendChild(head, el);
      d.el = el;
    }
  }

  /**
   * the `file:` values still in the page: a placeholder in each element, which `compileParts` fills with the value's
   * JSON once the passes are done (a first pass whose page is compiled again would write it for nothing)
   */
  readonly jsonOut = new Map<number, unknown>();
  /**
   * diagnostics about the page as it ends (what still ships): in a first pass that may be followed by a second, they
   * wait (`late`), since the second pass may fold away what they are about, and a first pass with errors has none
   */
  readonly lateDiags: Diagnostic[] = [];
  reportLate(el: P5Element, a: string | null, code: Code, message: string, at: number, hint?: string) {
    const n = this.diagnostics.length;
    report(this, el, a, code, message, at, hint);
    if (collecting(this)) this.lateDiags.push(...this.diagnostics.splice(n));
  }
  /**
   * What the browser's code reads of each `file:` value (`resourceReads` over the page module's functions and the early
   * file's), so that only that is embedded (`prune`): a build's, where nothing can change the value or read it by a
   * route that code does not show. Whole in dev (its modules are replaced while the page stays), with `select` (read
   * below its path), and when the page writes one (aliases included), a store function names one by its name (`merge`,
   * `upsert`, `remove`), or a stream feeds it.
   */
  embedReads(early: EarlyParts | null | undefined): Map<string, string[][]> | null {
    if (this.opts.dev) return null;
    const code = [...this.fns, ...(early?.fns ?? [])].filter((c) => c !== '0');
    if (code.some((c) => /\$f\.(merge|upsert|remove)\(/.test(c))) return null;
    for (const n of [...this.roots, ...this.templates.flatMap((t) => t.nodes)]) for (const b of n.b) if (strs(b.w).some((w) => w === '$r' || w.startsWith('$r.'))) return null;
    for (const w of [...this.actions.map((a) => a.w), ...this.resources.map((r) => r.w), ...this.syncs.flatMap((x) => x.events.map((e) => e.w))]) if (strs(w).some((x) => x === '$r' || x.startsWith('$r.'))) return null;
    const r = resourceReads(code);
    return r.all ? null : r.reads;
  }

  fileJson(early?: EarlyParts | null) {
    let reads: Map<string, string[][]> | null | undefined;
    for (const [name, d] of this.fileData) if (d.el && !d.el.childNodes.length && d.el.parentNode) {
      // what the browser still reads: only the fields `fields` names, of each entry; a collection's is named, always,
      // so that what a CMS returns and no page shows does not ship (SN344)
      if (d.content && !d.fields && d.at) this.reportLate(d.at, d.at.tagName === 'html' ? 'data-sn-for' : 'src', 'SN344', `browser code reads \`${name}\`, a collection, so it would ship to the page: name the fields it gets with \`fields="…"\`${d.at.tagName === 'html' ? ' on its list' : ''}`, 0, 'a collection holds what a loader returned, which can be more than a page shows (a CMS\'s internal fields); `fields="sku,name,price"` ships those of each entry, and nothing else');
      parse5.defaultTreeAdapter.insertText(d.el, `\u0001sn-json:${d.id}\u0001`);
      const value = d.fields ? pickFields(d.value, d.fields) : d.value;
      // only what the code reads of it: an object's fields, at each depth the reads name them (a list is kept whole)
      if (reads === undefined) reads = this.embedReads(early);
      const def = this.resources.find((x) => x.name === name);
      const paths = reads && !def?.select && !this.page.fed.has(name) ? reads.get(name) ?? [] : null;
      this.jsonOut.set(d.id, paths ? prune(value, paths) : value);
    }
  }

  addPlaceholders(doc: DefaultTreeAdapterMap['document']) {
    const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
    const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
    if (!head) return;
    for (const def of this.resources) {
      if (def.data != null || def.call || def.each || (unembedded(this, def.name) && !signedOut(this, def.name)) || !def.src.length) continue;
      if (!strs(def.deps).every((d) => d === '$url' || d.startsWith('$url.'))) continue;
      const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => this.fns[i]!);
      if (codes.some((c) => /\$\.\$(?!url\b)/.test(c))) continue;
      const id = this.nextId++;
      def.data = id;
      if (unembedded(this, def.name)) def.so = 1;
      this.embedded.set(def.name, id);
      const el = parse5.parseFragment(`<script type="application/json" data-sn="${id}"></script>`).childNodes[0] as P5Element;
      el.parentNode = head;
      head.childNodes.push(el as never);
    }
  }

  /** The embedded-data placeholders a server can fill, with each resource's request where the URL alone decides it. */
  embedSlots(): EmbedSlot[] {
    const out: EmbedSlot[] = [], arrays = this.urlArrays();
    for (const def of this.resources) {
      if (def.data == null || def.fx) continue;
      const parts = def.call || def.each ? null : def.src.map((x) => {
        if (typeof x === 'string') return x;
        const m = URL_READ.exec(this.fns[x]!);
        return m ? { url: m[1]! } : null;
      });
      const pg = def.paginate;
      const startUrl = pg?.start != null ? URL_READ.exec(this.fns[pg.start]!)?.[1] ?? null : undefined;
      const described = parts && parts.length && parts.every((x) => x != null) && startUrl !== null;
      out.push({
        id: def.data, resource: def.name, src: described ? parts as EmbedSlot['src'] : null,
        ...(this.apiOfResource.get(def.name)?.headers ? { headers: this.apiOfResource.get(def.name)!.headers } : {}),
        // a `when` that reads an array parameter is the browser's to evaluate
        ...(def.when != null ? { when: (!arrays.some((n) => readsParam(this.fns[def.when!]!, n)) && condOf(this.fns[def.when]!)) || true as const } : {}), ...(pg ? { query: Object.entries(firstParams(pg)) } : {}),
        ...(pg && startUrl ? { start: { url: startUrl, key: pg.skipParam ?? pg.pageParam, size: pg.size, ...(pg.skipParam ? { skip: true as const } : {}), query: Object.entries(pageParams(pg, 2)) } } : {}),
      });
    }
    return out.sort((a, b) => a.id - b.id);
  }

  /**
   * A resource that only elements inside `<dialog>`s read (bindings, state, actions, their handlers)
   * is not needed for the first paint: its requests go out with low priority (`lo`), so the
   * visible content's requests get the bandwidth first. A read anywhere else, in another
   * resource's `src`/`when`/`then`, or in a stream's events keeps the default priority.
   */
  markLowPriority() {
    const codes: string[] = [];
    const fn = (i: number | null | undefined) => { if (i != null) codes.push(this.fns[i]!); };
    const action = (a: ActionDef) => { for (const x of a.url) if (typeof x === 'number') fn(x); fn(a.when); fn(a.body); fn(a.optimistic); fn(a.then); fn(a.catch); fn(a.confirm); if (a.call) { fn(a.call.args); fn(a.call.run); } };
    const node = (n: NodeDef) => { fn(n.state); for (const b of n.b) { fn(b.f); fn(b.a); if (b.k === 'on' && b.x != null) action(this.actions[b.x]!); } };
    for (const n of this.roots) if (!n.dl) node(n);
    for (const t of this.templates) if (!this.dlTemplates.has(t.id)) for (const n of t.nodes) if (!n.dl) node(n);
    for (const r of this.resources) { for (const x of r.src) if (typeof x === 'number') fn(x); fn(r.when); fn(r.then); if (r.each) fn(r.each.list); if (r.call) { fn(r.call.args); fn(r.call.run); } fn(r.paginate?.cursor); }
    for (const y of this.syncs) { for (const x of y.src) if (typeof x === 'number') fn(x); for (const e of y.events) { fn(e.value); fn(e.when); fn(e.then); } }
    const read = new Set<string>();
    for (const c of codes) for (const m of c.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_$][\w$]*)/g)) read.add(m[1]!);
    for (const r of this.resources) if (!read.has(r.name) && r.data == null) r.lo = 1;
  }

  /**
   * Why the page needs the runtime, in document order: each element with something bound, a state or a
   * component script (by its first sinter attribute), each resource and stream. Empty: nothing runs.
   */
  /** why a node's bindings (or the rows of its templates) stayed in the browser, when an app helper's call kept them there */
  whyNotFolded(n: NodeDef, seen = new Set<number>()): string | null {
    for (const b of n.b) {
      const w = b.f !== undefined ? this.foldWhy.get(this.fns[b.f]!) : undefined;
      if (w) return w;
      if ((b.k === 'for' || b.k === 'if' || b.k === 'else') && b.x !== undefined && !seen.has(b.x)) {
        seen.add(b.x);
        for (const m of this.templates[b.x]?.nodes ?? []) { const r = this.whyNotFolded(m, seen); if (r) return r; }
      }
    }
    if (n.state !== undefined) {
      const st = this.stateInits.find((x) => x.sid === n.sid);
      for (const f of st?.fields ?? []) { const w = this.foldWhy.get(f.code); if (w) return w; }
    }
    return null;
  }

  /**
   * `data-sn-signed-in`, checked (SN347): the page's API with a \`token\` (one: with several, the one the page's resources
   * use, and only one), its \`signIn\`, which must not be this page (a loop). Null without the attribute or when it is wrong.
   */
  signedInGuard(): NonNullable<IR['si']> | null {
    const g = this.signedIn;
    if (!g) return null;
    const fail = (m: string, hint?: string) => { report(this, g.el, 'data-sn-signed-in', 'SN347', m, 0, hint); return null; };
    const all = (this.opts.apis?.list ?? []).filter((a) => a.token);
    if (!all.length) return fail('`data-sn-signed-in` needs an API with a `token` (`sinter({ apis: { main: { token } } })`): with none, the page cannot tell whether the visitor is signed in', 'a session cookie the browser keeps is the server\'s to check: answer the page\'s requests with a 401 and redirect there');
    const used = new Set([...this.apiOfResource.values()].filter((a) => a.token).map((a) => a.name));
    const cands = used.size ? all.filter((a) => used.has(a.name)) : all;
    if (cands.length > 1) return fail(`\`data-sn-signed-in\`: ${cands.map((a) => `\`${a.name}\``).join(' and ')} have a \`token\`${used.size ? ' and the page reads both' : ''}: which session the page needs is not clear`, 'give the token to one API, or keep the page\'s resources on one of them');
    const a = cands[0]!, to = a.token!.signIn;
    if (!to) return fail(`\`data-sn-signed-in\`: the API \`${a.name}\` has no \`token.signIn\`, the page a signed-out visitor goes to`);
    const path = new URL(to.to, 'http://x').pathname, segs = path.split('/').filter(Boolean);
    const mine = this.pathList.some((p) => { const w = p.split('/').filter(Boolean); return w.length === segs.length && w.every((x, i) => x[0] === ':' || x === segs[i]); });
    if (mine) return fail(`\`data-sn-signed-in\` on the sign-in page (\`${to.to}\`, the API \`${a.name}\`'s \`token.signIn\`): a signed-out visitor would be sent here again and again`, 'remove it from this page');
    const t = a.token!;
    return { a: a.name, t: { s: t.storage === 'local' ? 'l' : 's', k: t.key }, i: signInWire(localSignIn(to, this.opts.locale)), ...(g.f != null ? { f: g.f } : {}) };
  }

  /** a URL's literal start in the page's language when it names one of the site's pages (`inLanguage`); else as written */
  inPageLanguage(start: string): string {
    const l = this.opts.locale;
    if (this.opts.points) {
      for (const x of this.opts.points) { const r = inPoint(start, x.prefix, this.opts.base ?? l?.base, x.pages); if (r !== start) return r; }
      return start;
    }
    return l?.list && l.pages ? inLanguage(start, l.name, { base: l.list[0]!, list: l.list, ...(l.paths ? { paths: l.paths } : {}) }, l.base, l.pages) : start;
  }

  runtimeReasons(): RuntimeReason[] {
    const out: Array<RuntimeReason & { at: number }> = [];
    const self = this.canonicalLink;
    const at = (el: P5Element, attrName: string | null) => ({ ...locOf(this, el, attrName), at: el.sourceCodeLocation?.startOffset ?? 0 });
    const BY_KIND: Record<string, string> = { text: 'data-sn-text', attr: 'data-sn-attr', class: 'data-sn-class', style: 'data-sn-style', show: 'data-sn-show', model: 'data-sn-model', if: 'data-sn-if', for: 'data-sn-for' };
    const written = (el: P5Element) => Object.keys(el.sourceCodeLocation?.attrs ?? {});
    const nameOf = (el: P5Element, b: Binding | undefined): string | null => {
      const names = written(el);
      const want = b ? (b.k === 'on' && b.n ? `data-sn-on-${b.n}` : b.k === 'attr' && b.n === 'data-sn-vt' ? 'data-sn-transition' : BY_KIND[b.k]) : 'data-sn-state';
      if (want && names.includes(want)) return want;
      return names.find((n) => n.startsWith('data-sn-') && !['data-sn-with', 'data-sn-component', 'data-sn-key', 'data-sn-early'].includes(n)) ?? null;
    };
    const elOf = new Map(this.paints.map((x) => [x.node, x.el]));
    for (const n of this.roots) {
      if (!n.b.length && n.state === undefined) continue;
      // an anchor (a loop, branch, choice or recursion point left to the browser) paints nothing: its element
      // is the template or tag it took the place of, so that it is never left out
      const el = elOf.get(n) ?? this.tplEls.get(n) ?? this.pointOf.get(n)?.el ?? this.anchorEls.get(n);
      if (el === self) continue;
      // (no element to point at: still a reason, at the page, so that a page never ships code without one)
      if (!el) { const k = n.b[0] && BY_KIND[n.b[0].k]; out.push({ what: `${k ? `\`${k}\`` : 'a binding'} (where it was written is not known)`, file: this.opts.file, line: 1, col: 1, at: 0 }); continue; }
      const b = n.b.find((x) => x.k === 'cmp') ?? n.b[0];
      if (b?.k === 'cmp') { out.push({ what: `the script of \`<${this.useOf.get(el)?.name ?? el.tagName}>\``, ...at(el, null) }); continue; }
      const name = nameOf(el, b);
      const why = this.whyNotFolded(n);
      out.push({ what: `${name ? `\`${name}\`` : `\`<${this.points.get(el) ?? el.tagName}>\``}${why ? ` (${why})` : ''}`, ...at(el, name) });
    }
    // a fill of a tree placement that renders in the browser whatever its data (`fillStays`): named, with why
    for (const F of new Set(this.caseFill.values())) {
      const why = fillStays(this, F);
      const el = F.nodes.find(isElement);
      if (!why || !el) continue;
      const tag = this.useOf.get(el)?.host ?? el;
      out.push({ what: `the fill \`<${tag.tagName} slot="${F.k}">\` (${why}, so it renders in the browser)`, ...at(tag, null) });
    }
    for (const r of this.resources) {
      const el = this.declAt.get(r);
      out.push({ what: `resource \`${r.name}\``, ...(el ? at(el, 'name') : { file: this.opts.file, line: 1, col: 1, at: 0 }) });
    }
    for (const x of this.syncs) {
      const el = this.declAt.get(x);
      out.push({ what: '`<sn-sync>`', ...(el ? at(el, null) : { file: this.opts.file, line: 1, col: 1, at: 0 }) });
    }
    // the page needs a session: the early script and the page module send a signed-out visitor to sign in
    if (this.signedIn) out.push({ what: '`data-sn-signed-in` (it sends a signed-out visitor to sign in)', ...at(this.signedIn.el, 'data-sn-signed-in') });
    // a kept element needs the swap's code to be kept (with swaps on)
    if (this.opts.swap) for (const el of this.permanentEls) out.push({ what: '`data-sn-permanent` (links swap the next page in around it)', ...at(el, 'data-sn-permanent') });
    const page = (r: RuntimeReason) => (r.file === this.opts.file ? 0 : 1);
    return out.sort((a, b) => page(a) - page(b) || (a.file === b.file ? a.at - b.at : 0)).map(({ at: _, ...r }) => r);
  }

  /**
   * A page that uses a library's scoped styles: `@layer sinter-lib;` in a stylesheet linked before
   * anything else in its head, so the libraries' layer comes first and the app's own layers and its
   * unlayered CSS win. An app that declares the layer itself (`@layer reset, sinter-lib, app;`) in a
   * stylesheet before it places it among its layers.
   */
  declareLayers(doc: DefaultTreeAdapterMap['document']) {
    if (!this.opts.componentCss || ![...this.uses.keys()].some((n) => this.componentFiles.get(n)?.lib && this.componentFiles.get(n)?.css)) return;
    const head = findHead(doc);
    if (!head) return;
    const link = parse5.parseFragment(`<link rel="stylesheet" href="${this.opts.componentCss(LAYERS_SHEET).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">`).childNodes[0] as P5Element;
    link.parentNode = head;
    const first = head.childNodes.findIndex((c) => isElement(c) && (c.tagName === 'link' || c.tagName === 'style'));
    head.childNodes.splice(first < 0 ? head.childNodes.length : first, 0, link as never);
  }

  /**
   * A page with nothing to run: the stylesheets its module would have imported (the components' scoped
   * styles, the images' rules) are linked in its head instead, for the bundler to build.
   */
  linkStyles(doc: DefaultTreeAdapterMap['document'], images: string | null) {
    const head = findHead(doc);
    if (!head) return;
    const hrefs = [
      ...(images ? [images] : []),
      ...(this.opts.componentCss ? [...this.uses.keys()].sort().filter((n) => this.componentFiles.get(n)?.css).map((n) => this.opts.componentCss!(n)) : []),
    ];
    const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    for (const href of hrefs) {
      const link = parse5.parseFragment(`<link rel="stylesheet" href="${esc(href)}">`).childNodes[0] as P5Element;
      link.parentNode = head;
      head.childNodes.push(link as never);
    }
  }

  injectScript(doc: DefaultTreeAdapterMap['document'], early: string | null) {
    const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
    const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
    if (!head) return;
    const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    // first paint: the requests fixed at build time start while the head is parsed, before any script;
    // the runtime's fetch() takes the preloaded response (same URL and credentials mode)
    if (this.opts.early) {
      // another origin named in a `src`: its connection (DNS, TCP, TLS) is made while the page bundle downloads,
      // instead of when the first request leaves the runtime; anonymous, as the request layer and EventSource connect
      const links = [...preconnects(this.resources, this.syncs).map((o) => `<link rel="preconnect" href="${esc(o)}" crossorigin>`), ...preloadLinks(this)]
        .map((t) => parse5.parseFragment(t).childNodes[0] as P5Element);
      for (const l of links) l.parentNode = head;
      // after the leading <meta>s (charset first) and the values the early script reads, before stylesheets and scripts
      head.childNodes.splice(headStart(this, head), 0, ...(links as never[]));
    }
    if (early) {
      // with `observe`, a classic script (the dev server bundles it) after the leading <meta>s and the values it reads
      // (`placeFolded`), before stylesheets (a classic script waits for those before it) and scripts: it renders as the
      // parser goes; else a render-blocking module, before the page module
      const observe = !!this.opts.observe;
      const tag = parse5.parseFragment(observe ? `<script src="${esc(early)}"></script>` : `<script type="module" src="${esc(early)}" blocking="render"></script>`).childNodes[0] as P5Element;
      tag.parentNode = head;
      OWN_SCRIPTS.add(tag);
      if (observe) head.childNodes.splice(headStart(this, head), 0, tag as never);
      else head.childNodes.push(tag as never);
    }
    const src = this.opts.moduleSrc ?? `./${basename(this.opts.file).replace(/\.html?$/, '')}.sinter.js`;
    const frag = parse5.parseFragment(`<script type="module" src="${esc(src)}"></script>`);
    const script = frag.childNodes[0] as P5Element;
    script.parentNode = head;
    OWN_SCRIPTS.add(script);
    head.childNodes.push(script as never);
    // builds: where the Vite plugin writes the head scripts (`headMark`), before the first of the head's own elements
    // that is a stylesheet, a module preload or a script (a classic script waits for the stylesheets before it, and the
    // page module waits for the early script); the values the early script reads are no such script (`placeFolded`).
    // Not before the charset declaration (`headStart`), even where a stylesheet or script of the page's own is
    if (this.opts.headMark) {
      const start = headStart(this, head);
      const first = head.childNodes.findIndex((n, i) => i >= start && isElement(n) && (n.tagName === 'script' ? !this.earlyValues.has(n) : n.tagName === 'link' && /^(stylesheet|modulepreload)/i.test(attr(n, 'rel') ?? '')));
      const mark = parse5.parseFragment(`<!--${this.opts.headMark}-->`).childNodes[0]!;
      mark.parentNode = head;
      head.childNodes.splice(first, 0, mark as never);
    }
  }
}
/** Flags for the runtime: `e` when the expression reads `$el`, `i` when it reads a loop index. */
export const usesEl = (r: ExprResult): Pick<Binding, 'e' | 'i'> => ({ ...(r.usesEl ? { e: 1 as const } : {}), ...(r.usesIndex ? { i: 1 as const } : {}) });

export function binding(b: Binding): Binding {
  const out: Binding = { k: b.k };
  for (const key of ['f', 'd', 'n', 'q', 'm', 'x', 'a', 'y', 'z', 'c', 'w', 'p', 'e', 'i', 'ms', 's', 'g', 'r'] as const) {
    const v = b[key];
    if (v === undefined || (Array.isArray(v) && v.length === 0 && key !== 'd')) continue;
    (out as unknown as Record<string, unknown>)[key] = v;
  }
  if (out.d && out.d.length === 0) delete out.d;
  return out;
}

/** The item schema of a nested list: the list under `fields` of an item of `schema` (any of them), its items. */
export function nestedSchema(doc: unknown, schema: unknown, fields: string[]): unknown {
  for (const f of fields) {
    const props = properties(doc, schema);
    if (!props.has(f)) continue;
    const list = deref(doc, props.get(f)) as { items?: unknown } | null;
    if (list?.items) return list.items;
  }
  return null;
}

/** sinter's anchor comments, exactly: `sn` (in a row), `sn <id>`, `/sn`, and empty (a text separator) */
export const ANCHOR_COMMENT = /^(?:sn(?: \d+)?|\/sn)?$/;

/** `task-ring` → `TaskRing`: the class a component's script exports */
export const pascalName = (name: string) => name.split('-').map((p) => p[0]!.toUpperCase() + p.slice(1)).join('');

/** Whether two placements cannot render together: some if/else chain has them in different branches (paths of `chain:branch`). */
export function exclusive(a: string[], b: string[]): boolean {
  const branch = new Map(a.map((x) => x.split(':') as [string, string]));
  return b.some((x) => { const [c, k] = x.split(':') as [string, string]; return branch.has(c) && branch.get(c) !== k; });
}
/** the ids of a kept element's nodes: a range of its own, from its name, past any page's own numbering */
export const KEPT_IDS = 1000;
export const keptBase = (name: string) => {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return 1_000_000 + ((h >>> 0) % 1000) * KEPT_IDS;
};
export const hashText = (t: string) => {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};
/** a component template's props type: `data-sn-props` as written, or the name the compiler gave it (`declaration()`) */
export const propsDecl = (t: P5Element) => attr(t, 'data-sn-props') ?? attr(t, 'data-sn-component');

/**
 * Merges adjacent text nodes, as parsing the serialized HTML would. A rendered row's text that a binding wrote stays
 * apart until the minifier has run: to it, it is the `<template data-sn-text>` it was, and the white space beside it
 * the markup's (`WRITTEN`).
 */
export function mergeText(parent: P5Parent) {
  const kids = parent.childNodes as Array<P5Node & { value?: string }>;
  for (let i = kids.length - 1; i > 0; i--) {
    if (kids[i]!.nodeName === '#text' && kids[i - 1]!.nodeName === '#text' && WRITTEN.get(kids[i]!) !== 'text' && WRITTEN.get(kids[i - 1]!) !== 'text') {
      kids[i - 1]!.value += kids[i]!.value!;
      kids.splice(i, 1);
    }
  }
}

/** the scripts sinter writes into a page (its early file, its page module): not the page's own (`loadEffects`) */
export const OWN_SCRIPTS: WeakSet<P5Element> = new WeakSet();

/**
 * The events only a visitor causes (`loadEffects`): a handler of any other may run while a prerendered page loads. Not
 * `focus` (`autofocus`), `load`, `error`, `toggle` (`<details open>`), `scroll`, `sn-error` or a component's own events.
 */
export const USER_EVENTS = new Set(['click', 'dblclick', 'auxclick', 'contextmenu', 'input', 'beforeinput', 'change', 'submit', 'reset', 'invalid',
  'keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
  'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'touchstart', 'touchend',
  'touchmove', 'touchcancel', 'wheel', 'dragstart', 'drag', 'dragend', 'dragenter', 'dragover', 'dragleave', 'drop', 'copy', 'cut', 'paste',
  'close', 'cancel', 'navigate', 'dismiss']);

/**
 * the early file's and the next-page data's `model` (paginate) start: page n's parameters are the first page's with `k`
 * set (the page, or with `params.offset` the items to skip); `model` is for numbered lists, whose pages all send the same
 * parameters in the same order (`pageParams`)
 */
function startOf(cfg: Paginate, f: number): NonNullable<NonNullable<EarlyIR['res']>[number]['sp']> {
  const k = cfg.skipParam ?? cfg.pageParam;
  return { f, k, s: cfg.size, ...(cfg.skipParam ? { o: 1 as const } : {}) };
}

/** From this many candidates, a `<sn-component use>` choice is a lookup table rather than a chain (`finishChoices`). */
export const CHOICE_TABLE = 8;

/** a loop's head, `item in` or `(item, index) in`, as the second pass reads it to unroll the loop (`expandConstants`) */
export const LOOP_HEAD = /^\s*(?:\(\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\)|([A-Za-z_][\w]*))\s+in\s+/;

/**
 * The rows of a loop the first pass rendered (`rowRenderer`), for the second: their markup, as the second pass would
 * have compiled and painted it, and what compiling them would have done besides: the `data-sn` ids their bindings
 * would have taken (dropped with them, but the numbering of what follows counts them), whether the list is compiled
 * (once, at the first row element, for its diagnostics), the conditions and empty lists it folds (SN501 reads them),
 * the component files their instances are expanded from, the resources their bindings read.
 */
export type RenderedRows = { nodes: P5Node[]; idAttrs: Array<{ id: string; dialog: boolean; popover: boolean }>; hrefs: Array<{ el: P5Element; prefixes: HrefPrefix[]; literal: boolean; query?: string[]; src?: string; bound: boolean; origin: Origin | undefined; loc: P5Element['sourceCodeLocation'] }>; empty: P5Node[]; shown: Array<[P5Element, P5Element['attrs']]>; ids: number; list: boolean; folded: string[]; files: string[]; reads: string[]; rootStyled: string[]; late: Array<[P5Element, P5Element['attrs']]>; state: string[]; uses: Array<{ name: string; css: string | null | undefined; rawCss: string | undefined }>; rows: number };

/**
 * What rendered rows' markup stands for, for the second pass's minifier, which minifies the markup its walk compiles
 * (`minify`): a text node a binding wrote (a `<template data-sn-text>` there), an element whose content a binding
 * wrote, a component's root whose tag binds its class, style, attributes or visibility
 */
export const WRITTEN: WeakMap<P5Node, 'text' | 'content' | 'opaque'> = new WeakMap();
/** a rendered row's element from a component with scoped styles, which the minifier leaves as written */
export const SCOPED: WeakSet<P5Element> = new WeakSet();
/** the marks of scoped styles the walk writes after it */
export const MARKS = /^data-sn-[crs]$/;
/** a rendered row's element's marks, written after `prefold`'s writes (`rowRenderer`'s `fill`) */
export const MARKED: WeakMap<P5Element, P5Element['attrs']> = new WeakMap();
/** the first pass: an image in a template that the image pipeline rewrote, with its attributes before (`rowRenderer` renders the image it was) */
export const REWROTE: WeakMap<P5Element, P5Element['attrs']> = new WeakMap();
/** a rendered row's image: the file its `src` is relative to (its component's, or the page's for a `src` a binding wrote), for the second pass's image pipeline */
export const RENDERED_FILE: WeakMap<P5Element, string> = new WeakMap();
/** a choice's case in a `RowRec`: the candidate it renders, its definition's template, its props, the instance's record */
export type PickedCase = { name: string; tid: number; props: unknown; rec?: RowRec[] };

/**
 * A unit's part of `prerender`'s candidates, the same on every page that places it (`BuildUnit.evalCands`): the unit's
 * elements are the first of a page's `tplEls` (placed before its walk, in the unit's order), and of their bindings, in
 * their order, each a value candidate could be but for `fixed` (`k` 0: what `value` asks of a binding in a template,
 * but `fixed`, which reads the page's writes and resources) and each `if` (`k` 1: `decide`'s questions read the page).
 * Left out: a value candidate whose code fails at its first step (`failsFirst`: a definition's props, `$.$p<n>`, read
 * first: 2,229 of a sinter-mail page's 2,250), whose evaluation is FAIL without running it, and a value in a template
 * that is FAIL does nothing. Checked on each page against its `tplEls` (the same elements, the same order) and its codes;
 * null when it does not hold, and the page asks every binding as before (counted)
 */
type UnitCands = { size: number; nodes: NodeDef[]; els: P5Element[]; codes: Array<string | undefined>; list: Array<{ el: P5Element; b: Binding; k: 0 | 1 }> };
export function unitCands(u: BuildUnit, tplEls: Map<NodeDef, P5Element>, fns: string[]): UnitCands | null {
  if (proc?.env.SN_UNIT_CANDS === '0') return null;
  const size = u.placedEls ?? 0;
  if (!size || tplEls.size < size) return null;
  let c = u.evalCands as UnitCands | undefined;
  if (c) {
    // (the page's first elements the unit's, its codes the unit's)
    let i = 0, k = 0, ok = c.size === size;
    for (const [node, el] of tplEls) {
      if (!ok || i === size) break;
      if (node !== c.nodes[i] || el !== c.els[i]) ok = false;
      else for (const b of node.b) if ((b.f === undefined ? undefined : fns[b.f]) !== c.codes[k++]) { ok = false; break; }
      i++;
    }
    if (ok) return c;
    unitFallback('a page whose unit\'s elements or codes are not the unit\'s (the evaluation\'s candidates asked again)');
    return null;
  }
  c = { size, nodes: [], els: [], codes: [], list: [] };
  let i = 0;
  for (const [node, el] of tplEls) {
    if (i++ === size) break;
    c.nodes.push(node);
    c.els.push(el);
    for (const b of node.b) {
      const code = b.f === undefined ? undefined : fns[b.f];
      c.codes.push(code);
      if (code === undefined) continue;
      if (b.k === 'if') { c.list.push({ el, b, k: 1 }); continue; }
      if (b.e) continue;
      // (`value`'s questions of a binding in a template, but `fixed`)
      if (!['text', 'attr', 'class', 'style', 'show'].includes(b.k) || (b.k === 'class' && !b.n) || (b.k === 'text' && el.childNodes.some(isElement)) || b.w?.length) continue;
      if (failsFirst(code)) continue;
      c.list.push({ el, b, k: 0 });
    }
  }
  u.evalCands = c;
  return c;
}
/** a binding `prerender` evaluates: `tpl`, in a template's content, written there only when it can never change; `if`, a condition decided for a second pass; `for`, a loop unrolled in it */
export type EvalCand = { el: P5Element; b: Binding; f: number; tpl?: true; if?: true; for?: true };

/** what the worklist reads of the program, by node, binding and case (`worklist`): asked once per evaluation, or per kept template */
export type WalkMemo = { handlers: Map<Binding, boolean>; paintEls?: Map<NodeDef, P5Element>; caseKeys: Map<NodeDef, Map<string, string> | null>; els: Map<NodeDef, P5Element | undefined>; plans: Map<NodeDef, BindPlan[]>; layouts: Map<NodeDef[], RowLayout> };
export const newWalkMemo = (): WalkMemo => ({ handlers: new Map(), caseKeys: new Map(), els: new Map(), plans: new Map(), layouts: new Map() });

/** the evaluation's compiled functions, by their code */
export type FnTable = { get(code: string): (($: unknown) => unknown) | undefined };

/** the worklist's reading of a binding in a row (`bindPlan`) */
export const SKIP = 0, STOP = 1, PAINTED = 2, CONTROL = 3;
export type BindPlan = { b: Binding; j: number; k: typeof SKIP | typeof STOP | typeof PAINTED | typeof CONTROL; ds: string[]; kn?: boolean; code?: string; paint?: boolean; text?: boolean; key?: string | null; cst?: boolean; cstOf?: object };
/** the candidates of a choice in a row that it does not render: each of `keys` but `picked`, decided false at `prefix` + its key */
type NotRendered = { prefix: string; keys: Map<string, string>; picked: string | null; d: PathRef[] | undefined };
/** a worklist's decision: its key (or its prefix and the template's key, joined where it is committed), its value, its dependencies; or a choice's candidates it does not render */
export type Decided = [string, boolean, PathRef[] | undefined] | [string, string, boolean, PathRef[] | undefined] | NotRendered;
/** a worklist's decisions, a choice's candidates spelled out one by one, in order */
export function* decidedEntries(list: Decided[]): Generator<[string, boolean, PathRef[] | undefined]> {
  for (const e of list) {
    if (Array.isArray(e)) { yield e.length === 4 ? [e[0] + e[1], e[2], e[3]] : e; continue; }
    for (const [name, ck] of e.keys) if (name !== e.picked) yield [e.prefix + ck, false, e.d];
  }
}

/** why `rowRenderer` leaves rows to the second pass (thrown inside it) */
export class NoRender { constructor(readonly why: string) {} }

/** (measurement, stage5-b1.md: what a second pass applies, by kind and place; null when nothing records) */
let APPLIED: Set<string> | null = null;
function applied(kind: string) { APPLIED?.add(kind); }
/** what `rowRenderer` did in this process, by reason, printed at exit with `SN_RENDER_LOG=1` */
export const RENDER_STATS = { rendered: 0, rows: 0, spliced: 0, fallback: new Map<string, { loops: number; rows: number }>() };
let renderLogged = false;
export function renderStat(why: string | null, rows: number) {
  // (the one-pass audit's compile of the old route counts nothing: `secondPass`)
  if (passAuditing) return;
  // (`SN_RENDER_STATS=<file>`: one line per loop, `<reason or rendered>\t<rows>`, so a run of many processes, the suite's, can be summed)
  const file = proc?.env.SN_RENDER_STATS;
  // (under vitest, a third column: the test file and test, so a reason can be traced to its cases)
  const w = (globalThis as { __vitest_worker__?: { filepath?: string; current?: { name?: string } } }).__vitest_worker__;
  if (file) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(file, `${why ?? 'rendered'}\t${rows}${w?.filepath ? `\t${w.filepath.replace(/^.*\/test\//, 'test/')} > ${w.current?.name ?? ''}` : ''}\n`);
  if (why === null) { RENDER_STATS.rendered++; RENDER_STATS.rows += rows; } else {
    const f = RENDER_STATS.fallback.get(why) ?? { loops: 0, rows: 0 };
    f.loops++;
    f.rows += rows;
    RENDER_STATS.fallback.set(why, f);
  }
  if (!renderLogged && proc?.env.SN_RENDER_LOG === '1') {
    renderLogged = true;
    proc.on?.('exit', () => console.error(`sinter render: ${RENDER_STATS.rendered} loops rendered (${RENDER_STATS.rows} rows and instances), ${RENDER_STATS.spliced} spliced; left to the second pass: ${JSON.stringify(Object.fromEntries(RENDER_STATS.fallback))}`));
  }
}

/**
 * the most rows and component instances a page expands at build time, at every depth: compiling the expanded page
 * takes about 0.2 ms each (measured on a generic tree of paragraphs, links and images, in the build and the LSP alike,
 * which compile it on every edit), so the limit keeps a page near 1 s. A tree that would cross it stays a template,
 * with `SN536` at its use
 */
export const EXPANSION_LIMIT = 10_000;

/**
 * whether a component's script may write its root's content (SN543): a DOM-writing property or method, an
 * element made, a template cloned, or its root (`this.root`, `root`) handed to a function or a constructor, which
 * may fill it. A script that only listens, measures or sets attributes and state writes none.
 */
export function scriptMayFill(text: string): boolean {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (/\b(?:innerHTML|outerHTML|innerText|textContent|nodeValue)\s*(?:\+?=|\?\?=)(?!=)|\.(?:append|appendChild|prepend|replaceChildren|replaceWith|insertBefore|insertAdjacentHTML|insertAdjacentElement|insertAdjacentText|setHTMLUnsafe|setHTML|attachShadow|before|after)\s*\(|\b(?:createElement|createElementNS|createTextNode|createDocumentFragment|importNode|cloneNode|createContextualFragment|parseFromString)\s*\(/.test(code)) return true;
  // the root as an argument: `f(this.root)`, `new Chart(root, …)`, `mount(…, this.root)`
  return /[(,]\s*(?:this\.)?root\b(?!\s*\.)/.test(code);
}
