// IR v2: the only contract between compiler and runtime. Plain JSON; every
// expression is an index into the page module's function table.
import { fixedPaths, numberPaths, pruneWrites, type Entry } from './paths.js';

export const IR_VERSION = 2;

/**
 * A dependency or written path. The compiler's IR holds strings (dot-separated, `*` any segment,
 * `{name}` a scope value, `#` a list's structure, `~` marked rows, `**` everything below); the page
 * module's IR (`compactIR`) holds node ids into its path table (`ps`).
 */
export type PathRef = string | number;

/**
 * The page's paths as one trie (IR v2, `ps`): node ids in pre-order, children sorted by name, so
 * every node's subtree follows it. No segment names except special ones; what a written path reaches
 * was decided by the compiler.
 */
export interface PathTable {
  /** parent of each node, -1 for a top-level segment */
  p: number[];
  /** special segments by node: `*`, `#`, `~`, `**`, `{name}` (absent: a plain name) */
  k?: Record<number, string>;
  /** by written node: the dependency nodes it can reach (`paths.ts`, `Entry`); 0 for none, absent at the end */
  r: Array<Entry[] | 0>;
  /** the paths the runtime marks itself (`$locale`, `$url`, `$now`, `$r.<name>`, `$meta.<name>`, `$s<sid>.**`, `$s<sid>.$error`), by name */
  x: Record<string, number>;
  /** dev builds: each node's segment, for the dev module's check that each write marked what it changed (warning 36) */
  n?: string[];
}

/** Literal string parts and function indexes, joined with encodeURIComponent. */
export type UrlTemplate = Array<string | number>;

export interface Paginate {
  mode: 'keyset' | 'numbered' | 'append';
  size: number;
  sizeParam: string;
  /** keyset/append: object literal evaluated with the boundary item as `$.$p` */
  cursor: number | null;
  directionParam: string;
  /** keyset/append: the value sent for each direction, where it differs from the direction's name */
  directionValues?: Partial<Record<'first' | 'prev' | 'next' | 'last', string>>;
  pageParam: string;
  /**
   * `more: 'has_more'`: the path in the response that says whether there are more items in the direction asked for
   * (`hasNext` after `first`, `next` and a page number; `hasPrev` after `prev` and `last`), in place of guessing from a full page
   */
  more?: string;
  /** the number of items to skip, (n - 1) * size: a `numbered: 'offset'` list sends it instead of `pageParam`; keyset, to let `page(name, n)` jump */
  skipParam?: string;
  /** `model: $url.page`: the query parameter that holds the page (numbered lists) */
  model?: string;
  /** with `model`: the function that reads it (`$.$url.page`), where the early file and embedded data read the start page */
  start?: number;
}

export interface ResourceDef {
  /** dev builds: where each function it uses was written in the markup (`"file:line:col"`, by function index) */
  at?: Record<number, string>;
  name: string;
  src: UrlTemplate;
  /** `src` compiled (compile.ts `urlCode`): the function (index) that makes the URL; the page module has it in place of `src` */
  u?: number;
  /** key fields; null for a single-object resource */
  // absent fields (in the page module: `compactIR`) take their default: null, `deps` [], `scope` -1
  key?: string[] | null;
  /** `select`: the path in the response where the data is; null: the response itself */
  select?: string | null;
  total?: string | null;
  /** field, `-field` for descending */
  order?: string | null;
  when?: number | null;
  paginate?: Paginate | null;
  /** state and `$url` paths that `src` and `when` read */
  deps?: PathRef[];
  /** index of the node (in `roots`) whose scope src/when are evaluated in, -1 for page scope */
  scope?: number;
  /** `data-sn` id of an embedded `<script type="application/json">`, or null */
  data?: number | null;
  /**
   * the embedded data is the signed-out answer (an operation whose spec says a token is optional, on an API with a `token`): a
   * server has no visitor's token, so with one stored the page requests it (early, with the token) and does not use the data
   */
  so?: 1;
  /** `cache`: the oldest cached data to show, in ms (0: any age); absent when not cached */
  cache?: number;
  /** `refresh`: reload when this many ms have passed since the last load (whatever caused it) */
  refresh?: number;
  /** `call="ns.fn(args)"`: loaded from an action function instead of `src` (then empty) */
  call?: CallDef;
  /** `each="a in accounts"`: one request per list item (src evaluated with `item` in scope), merged into one collection */
  each?: { item: string; list: number; of?: string };
  /** `then`: handler run after each successful load, with `$result`; `w`: the state paths it writes */
  then?: number;
  w?: PathRef[];
  /** only elements inside `<dialog>`s read it: requested with low priority */
  lo?: 1;
  /** the named OpenAPI schema of its items (`Article`): write-through matches response objects by it */
  sch?: string;
  /** `method="POST"`: loaded with a POST whose JSON body is this function's value (the identity of a load is its URL and body) */
  body?: number;
  /** page module only (`compactIR`): a server-event stream of the page feeds it (an event names it): `$meta.live`, and its stream keeps it current */
  fed?: 1;
  /** a `file:` resource: its value is the page's embedded data (`data`), read at build time; it never loads or changes */
  fx?: 1;
  /** no `key`, and the build knows its value is a list (its `type`, the OpenAPI response at `select`, a `file:` or `content:` list): empty, it is `[]` */
  ls?: 1;
  /** the page only shows it (compiler/shown.ts): a server that wrote the page's content may leave the data out (`-` in its placeholder) */
  sv?: 1;
}

export interface EventDef {
  /** dev builds: where each function it uses was written in the markup (`"file:line:col"`, by function index) */
  at?: Record<number, string>;
  name: string;
  // absent fields (in the page module: `compactIR`) are null
  /** null for an event that only runs `then` */
  resource?: string | null;
  op?: 'upsert' | 'merge' | 'remove' | 'refresh' | null;
  /** what the change writes: the item (`upsert`; absent: the whole payload) or the fields (`merge`) */
  value?: number | null;
  when?: number | null;
  /** `then`: handler run after the change is applied; `w`: the state paths it writes */
  then?: number;
  w?: PathRef[];
}

export interface SyncDef {
  src: UrlTemplate;
  /** `src` compiled, as a resource's `u` */
  u?: number;
  events: EventDef[];
  /** `heartbeat="30s"`: the server sends the `heartbeat` event this often (ms); twice that of silence is a dead connection */
  heartbeat?: number;
  /** index of the node (in `roots`) whose scope `src` and the events' expressions are evaluated in, -1 (or absent) for page scope */
  scope?: number;
}

export type BindingKind =
  | 'text' | 'attr' | 'class' | 'style' | 'show' | 'model' | 'prop'
  | 'for' | 'if' | 'on'
  /** compiler only, before anchors are placed: a `data-sn-else` template; the IR has it as its `if`'s `z` */
  | 'else'
  /** `<sn-component use>`: one anchor that renders the template of the candidate `f` names (`[case, props]`, or null for none), from `c` */
  | 'ch'
  /** a component's script on its root: `f` gives `[its module, its props, the class name]` */
  | 'cmp'
  /** `data-sn-import`: `f` starts loading lazy packages when the element is rendered; nothing is written */
  | 'imp';

export interface Binding {
  /** dev builds: where each function it uses was written in the markup (`"file:line:col"`, by function index) */
  at?: Record<number, string>;
  k: BindingKind;
  /** value / handler function index */
  f?: number;
  /** dependency paths: dot-separated, `*` any segment, `{name}` scope value */
  d?: PathRef[];
  /** event name (`on`), control kind (`model`) */
  n?: string;
  /** action index (`on`), template id (`for`, `if`, `else`) */
  x?: number;
  /** if: the template of its `data-sn-else` branch */
  z?: number;
  /** choice: the template of each case, by the index `f` returns */
  c?: number[];
  /** model setter function index */
  a?: number;
  /** compiler only, before anchors are placed: an if's node index of its `data-sn-else` template */
  y?: number;
  /** handler: paths it may change */
  w?: PathRef[];
  /** model: persist key */
  p?: string;
  /** the expression reads `$el` */
  e?: 1;
  /** the expression reads a loop index, so it re-runs when only the row's position changed */
  i?: 1;
  /** a handler's `data-sn-debounce-<event>` milliseconds; a model's `data-sn-debounce` (its element has no action): it writes after that pause */
  ms?: number;
  /** key filter (`on` for keydown/keyup): the `KeyboardEvent.key` to match, letters in lowercase */
  q?: string;
  /** key filter modifiers: 1 ctrl, 2 alt, 4 shift, 8 meta, 16 mod (Ctrl, or Meta on Apple), 32 Shift does not matter unless named */
  m?: number;
  /**
   * selection (a value binding in a row): the value is `row side === outer side` (`x`: `!==`). `r` and `o` are
   * the sides' functions, `d` the outer side's dependencies the row side does not read. When only those change,
   * the runtime re-evaluates the binding on the rows the comparison matched and matches, not on every row.
   */
  s?: { r: number; o: number; d: PathRef[]; x?: 1 };
  /**
   * style: a group of properties, by index into the IR's `sg` (its names); `f` returns their values in that
   * order, and the runtime writes those that changed. The compiler groups an element's `data-sn-style`
   * entries this way after the build-time passes, which see one binding per property (`groupStyles`).
   */
  g?: number;
  /** the resources of which it shows what a server may have written, their data left out (`ResourceDef.sv`): it waits until they have some */
  sv?: string[];
  /** a ref (`cmp`, `data-sn-ref`): set at mount, also inside a closed dialog, where the other bindings wait */
  r?: 1;
}

export interface NodeDef {
  /** `data-sn` id (roots) */
  id?: number;
  /** child indexes from the template content root (template nodes); an anchor counts as its start comment */
  path?: number[];
  /** the element's tag; `#` for an anchor (`if`, `for`, choice, recursion point): its start comment `<!--sn-->` */
  tag: string;
  /** index of the nearest enclosing node in the same list that opens a state scope, -1 (or absent) for none */
  p?: number;
  /** state scope: initial value function and scope id (`$s<sid>`) */
  state?: number;
  sid?: number;
  /** persist key for the whole state object */
  persist?: string;
  /** the element is a `<dialog>` or inside one of its block, so its bindings wait while that dialog is closed (refs, `Binding.r`, do not) */
  dl?: 1;
  /** the element has a `class` attribute in the source (a class binding's first write on a clone must remove the class), set when it has class bindings */
  cl?: 1;
  b: Binding[];
}

/**
 * The early chunk's part of a page: page nodes (by `data-sn` id) and `data-sn-if` templates with
 * only the bindings that can render before data; function indexes point into the early table.
 */
export interface EarlyIR {
  roots: NodeDef[];
  /** by template id; null for templates the early chunk does not render */
  /** by template id; null for templates the early chunk does not render; `w`: inside `<svg>` or `<math>` (`TemplateDef.w`) */
  templates: Array<{ nodes: NodeDef[]; item?: string; index?: string | null; w?: 1 } | null>;
  /** resources with embedded data the early bindings read (`$r.<name>`): the data element's `data-sn` id and `select` path */
  emb?: Record<string, { id: number; select: string | null; ls?: 1; t?: { s: 'l' | 's'; k: string; h: string; p: string } }>;
  /** resources the early file requests: URL template and `when` (function indexes into the early table; absent: always), scope by index into `roots`, -1 for the page; `q`: a paginated resource's first-page query parameters */
  res?: Array<{
    src: UrlTemplate; when?: number; scope: number; q?: Record<string, string>;
    /** `model` (paginate, numbered): from page 2 on, `q` with `k` set to the page (`o`: the items to skip, `(n - 1) * s`) */
    sp?: { f: number; k: string; s: number; o?: 1 };
    lo?: 1; xo?: 1;
    /** the request settings of the resource's API (`sinter({ apis })`): an index into `as` */
    a?: number;
    /** the operation needs its API's token: with none stored, it is not requested */
    r?: 1;
    /** the resource's name, when the page's draw reads its data (the draw finds its response by it) */
    n?: string;
  }>;
  /**
   * the draw's resources (`EarlyParts.draw`): the data of each, taken from its early request's response by its `select`
   * path (`ls`: a list, `[]` when the path holds nothing); `t`: the token its API needs, as storage and key: with
   * none stored it has no request, and is loaded, empty; `e`: one with a `for`, which the page module starts as an
   * empty list
   */
  dr?: Record<string, { select: string | null; ls?: 1; t?: ['l' | 's', string] } | { e: 1 }>;
  /** the request settings of the page's APIs, once each: credentials, static headers, its token's storage and header */
  as?: Array<{ c?: RequestCredentials; h?: Record<string, string>; t?: { s: 'l' | 's'; k: string; h: string; p: string } }>;
  /** `data-sn-signed-in`: with no token stored (and `f` true), the early script sends the visitor to sign in (index into the early table) */
  si?: Omit<SignedIn, 'a'>;
  /** `data-sn-path` patterns, when a request reads `$url` */
  path?: string[];
  /** the page's array parameters (`IR.urlArrays`), when something early reads `$url` */
  urlArrays?: string[];
  /** helpers the server runs (`IR.cp`), when an early binding calls one: the early script reads their results */
  cp?: Array<[id: number, module: number, name: string]>;
}

export interface TemplateDef {
  /** its index in `templates`: the compiler's; the page module leaves it out (`compactIR`), the runtime has the index */
  id: number;
  nodes: NodeDef[];
  /** its content is inside `<svg>` or `<math>` (foreign content): the head template holds that element, and a row is made of its children */
  w?: 1;
  /** its content is one element and nothing else (a `<tr>`, an `<li>`): a row clones just that, not a fragment */
  o?: 1;
  /**
   * a wrapper: its content is one `if` or choice anchor and nothing else (no state, dialog or `$el`). A fresh row or branch
   * of it has no nodes of its own: no clone and no anchor comments; the anchor's branch stands in its place, and an
   * empty comment while there is none. Rows the early script rendered keep its comments (adopted as they are).
   */
  a?: 1;
  /**
   * a text run: its content is one `<template data-sn-text>` and nothing else. A fresh row or branch of it is one text
   * node, which its binding writes itself (no marks); rows the early script rendered keep their comments.
   */
  tx?: 1;
  /**
   * for: the list is computed (not a path), so what its rows read of the item has no dependency: when the list is
   * evaluated again, the rows it keeps render again (an item may have changed in place)
   */
  dv?: 1;
  /** for: loop variable, index variable, internal index name */
  item?: string;
  index?: string | null;
  ii?: string;
  /** for: explicit key function, or resource key fields */
  key?: number | null;
  keyFields?: string[] | null;
  /** for: function that finds the bound elements of one cloned row: (first content node) => elements, in `nodes` order */
  find?: number;
  /**
   * for, simple templates (value bindings and handlers only, no `$el`): creation function
   * `(first content node, scope, writers) => last values` that finds the elements, evaluates every
   * value binding inline and writes it through the runtime's per-kind writers; null (UNSET) for a
   * binding whose element is missing. The generic path creates rows of templates without one.
   */
  make?: number;
  /**
   * page module only (`compactIR`): a row template with a lookup function whose elements only have value bindings
   * and handlers (no state, model, nested template or dialog); its rows keep no binding objects
   */
  sm?: 1;
  /** page module only (`compactIR`): a binding in its rows, nested templates included, reads a loop index, so a row that only moved re-runs those */
  ri?: 1;
}

/** a local action call: `args` evaluates the arguments (an array), `run(args, ctx)` calls the function */
export interface CallDef {
  args: number;
  run: number;
}

export interface ActionDef {
  /** dev builds: where each function it uses was written in the markup (`"file:line:col"`, by function index) */
  at?: Record<number, string>;
  /** `CALL`: `data-sn-call`, with `call` set and an empty `url` */
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'CALL';
  url: UrlTemplate;
  /** `url` compiled, as a resource's `u` */
  u?: number;
  call?: CallDef;
  // absent fields take their default (the compiler writes only what differs): no body, trigger and
  // so on; the event that triggers it is its `on` binding's
  body?: number | null;
  debounce?: number;
  concurrency: 'block' | 'queue' | 'latest';
  optimistic?: number | null;
  then?: number | null;
  catch?: number | null;
  /** paths `then` and `catch` may change */
  w?: PathRef[];
  /** element is a form (serialize, disable in block mode) */
  form?: boolean;
  /** `data-sn-confirm`: the question asked before the action runs (none when it is falsy) */
  confirm?: number;
  /** `data-sn-encoding="form"`: the body goes as application/x-www-form-urlencoded */
  enc?: 'form';
  /** write-through of the response (absent with `data-sn-write-through="off"`, and for `call`) */
  ap?: ApplyDef;
  /** `data-sn-retry`: the retry policy of a mutation */
  retry?: string;
  /** `data-sn-when`: the action starts only where this holds (asked first, after a debounce) */
  when?: number;
}

/** What a mutation is about and what its response holds, for the `write-through` feature. */
export interface ApplyDef {
  /**
   * provenance: what the URL and body read. `r`: the resource; `v`: the row's name in scope (a loop
   * variable, or a dotted path), when it is a row of that list; `n`: when the row is nested, the lists
   * it is found under at any depth (`['replies']`); `p`: a sub-path inside the item (`['author']`);
   * `s`: the named schema there
   */
  tg: Array<{ r: string; v?: string; p?: string[]; s?: string; n?: string[] }>;
  /** response paths holding an object of a named schema (`''`: the response itself; `a`: an array of them) */
  rs?: Array<{ p: string; s: string; a?: 1 }>;
  /** the request body's wrapper property, when the request schema is `{ wrapper: {…} }` */
  rq?: string;
  /** index in `tg` of the entity the request body describes (its fields are fields of that schema) */
  u?: number;
  /**
   * targets that are nested items (`n` set), apart from `tg`: the nested module applies them, so the
   * write-through module of a page without nested lists is unchanged; `nu`: the one the body describes
   */
  nt?: Array<{ r: string; v?: string; p?: string[]; s?: string; n?: string[] }>;
  nu?: number;
  /** the operation matched an OpenAPI spec (rules that need schemas apply) */
  t?: 1;
}

/**
 * `data-sn-signed-in` (src/signed-in.ts): the page needs a session of the API `a` (`sinter({ apis })` name), whose token
 * is stored at `t` (`l`ocal or `s`ession storage, key); `f` the condition (a function over `$url`; absent: always); `i` the
 * sign-in page, as `loginRedirect` takes it
 */
export interface SignedIn { a: string; t: { s: 'l' | 's'; k: string }; i: string | { to: string; returnUrl?: { allow: string[]; param?: string } }; f?: number }

export interface IR {
  v: 2;
  /** `data-sn-signed-in`: the page needs a session */
  si?: SignedIn;
  /** an action's element has an `id` or bound attributes (`data-sn-attr`): the core keeps the same-id hand-over of a running action (the `TWIN` part) */
  tw?: 1;
  /** a handler calls `closePopover()`: the core keeps it (the `POPOVER` part) */
  po?: 1;
  resources: ResourceDef[];
  /** absent in a page module without streams */
  syncs?: SyncDef[];
  roots: NodeDef[];
  templates: TemplateDef[];
  actions: ActionDef[];
  /** page uses `$now` */
  now?: boolean;
  /** `data-sn-path` patterns; `:name` segments of the first match join `$url` */
  path?: string[];
  /** `$url` parameters bound to a `<select multiple>` or a checkbox with a `value`: lists (repeated keys) */
  urlArrays?: string[];
  /** same-page links (query-links.ts): the `$url` parameters the page reads by name; a click that changes another loads its URL */
  urlReads?: string[];
  /**
   * dev builds: the build formatted text in the page's `<html lang>` (an app that sets no locale, as far as the build
   * could see): the dev module warns (35) when the app's own locale source is another
   */
  lf?: string;
  /** the path table (page module only); without it, paths are strings */
  ps?: PathTable;
  /**
   * helper modules that reach lazy packages, by the index a waiting let passes to `$.$z`: the function that
   * loads each one (its arrival is the path `$lz.<index>`); absent for none
   */
  lm?: number[];
  /**
   * helpers the server runs (`sinter({ compute })`): each compute placeholder's `data-sn` id and the helper whose result
   * it holds, as a waiting let's `$.$q` names it (the `lm` index and the export), and the helper as markup names it
   * (`md.parse`, for dev warning 39: a production page module has none); absent for none
   */
  cp?: Array<[id: number, module: number, name: string, helper?: string]>;
  /** the property names of grouped style bindings (`Binding.g`), each distinct list once */
  sg?: string[][];
  /**
   * the event types the mount listens for at its root (page module only): each handler's, `input` and `change` with
   * a model, `toggle` where a dialog opening has something to render (an element in a dialog, a control that is not
   * a text field); absent for none
   */
  ev?: string[];
}

export type Fn = (scope: any, value?: any) => any;

/**
 * Every function index of the IR, each replaced by what `f` returns for it (return it unchanged to only read them): the
 * fields `validateIR` checks, which this and it keep alike. An object two fields share is visited once. The compiler's
 * last pass renumbers the table with it (compile.ts, `compactTables`); the dev builds' `at` maps are not visited.
 */
export function mapFns(ir: IR, f: (i: number) => number): void {
  const seen = new Set<object>();
  const once = (o: object | null | undefined): o is object => !!o && !seen.has(o) && !!seen.add(o);
  const m = <T extends object>(o: T, ...ks: Array<keyof T>) => { for (const k of ks) if (typeof o[k] == 'number') (o as Record<keyof T, unknown>)[k] = f(o[k] as number); };
  const url = (u: UrlTemplate | undefined) => { if (once(u)) u.forEach((p, i) => { if (typeof p == 'number') u[i] = f(p); }); };
  const call = (c: CallDef | undefined) => { if (once(c)) m(c, 'args', 'run'); };
  for (const r of ir.resources) if (once(r)) {
    m(r, 'u', 'when', 'then', 'body'); url(r.src); call(r.call);
    if (once(r.paginate)) m(r.paginate, 'cursor', 'start');
    if (once(r.each)) m(r.each, 'list');
  }
  for (const s of ir.syncs ?? []) if (once(s)) { m(s, 'u'); url(s.src); for (const e of s.events) if (once(e)) m(e, 'value', 'when', 'then'); }
  const nodes = (ns: NodeDef[]) => { for (const n of ns) if (once(n)) { m(n, 'state'); for (const b of n.b) if (once(b)) { m(b, 'f', 'a'); if (once(b.s)) m(b.s, 'r', 'o'); } } };
  nodes(ir.roots);
  for (const t of ir.templates) if (once(t)) { nodes(t.nodes); m(t, 'key', 'find', 'make'); }
  if (ir.lm) ir.lm = ir.lm.map(f);
  for (const a of ir.actions) if (once(a)) { m(a, 'u', 'when', 'body', 'optimistic', 'then', 'catch', 'confirm'); url(a.url); call(a.call); }
  if (once(ir.si)) m(ir.si, 'f');
}

/** Structural check of an IR against v2; returns problems (empty when valid). */
export function validateIR(ir: unknown, fnCount: number): string[] {
  const errs: string[] = [];
  const o = ir as IR;
  const fn = (v: unknown, at: string, nullable = true) => {
    if (v === null && nullable) return;
    if (v === undefined && nullable) return;
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) >= fnCount) errs.push(`${at}: bad function index ${String(v)}`);
  };
  const url = (u: unknown, at: string) => {
    if (!Array.isArray(u) || !u.length || typeof u[0] !== 'string') { errs.push(`${at}: URL template must start with a literal`); return; }
    u.forEach((p, i) => (typeof p === 'string' ? undefined : fn(p, `${at}[${i}]`, false)));
  };
  if (!o || o.v !== 2) return ['v must be 2'];
  // paths: strings in the compiler's IR, node ids of the table in the page module's
  const count = o.ps?.p.length ?? -1;
  const bad = (d: unknown) => (count < 0 ? typeof d !== 'string' || !d : !Number.isInteger(d) || (d as number) < 0 || (d as number) >= count);
  if (o.ps) {
    if (!Array.isArray(o.ps.p) || o.ps.p.some((x, i) => !Number.isInteger(x) || x < -1 || x >= i)) errs.push('ps.p: parents must come first');
    if (!Array.isArray(o.ps.r) || o.ps.r.length > count) errs.push('ps.r: one entry per node at most');
    if (fixedPaths(o).some((p) => bad(o.ps!.x?.[p]))) errs.push('ps.x: a node for each fixed path');
  }
  for (const k of ['resources', 'syncs', 'roots', 'templates', 'actions'] as const) if (!Array.isArray(o[k])) errs.push(`${k} must be an array`);
  if (errs.length) return errs;
  const names = new Set<string>();
  o.resources.forEach((r, i) => {
    const at = `resources[${i}]`;
    if (!/^[A-Za-z_]\w*$/.test(r.name)) errs.push(`${at}: bad name`);
    if (names.has(r.name)) errs.push(`${at}: duplicate name ${r.name}`);
    names.add(r.name);
    if (r.call) { fn(r.call.args, `${at}.call.args`, false); fn(r.call.run, `${at}.call.run`, false); if (r.src?.length) errs.push(`${at}: a call resource has no src`); }
    else if (r.fx) { if (r.src?.length || r.data == null) errs.push(`${at}: a file resource has no src, and embedded data`); }
    else if (r.u != null) fn(r.u, `${at}.u`, false);
    else url(r.src, `${at}.src`);
    fn(r.when, `${at}.when`); fn(r.then, `${at}.then`);
    for (const d of [...(r.w ?? []), ...(r.deps ?? [])]) if (bad(d)) errs.push(`${at}: bad path`);
    if (r.paginate) {
      if (!['keyset', 'numbered', 'append'].includes(r.paginate.mode)) errs.push(`${at}: bad paginate mode`);
      fn(r.paginate.cursor, `${at}.paginate.cursor`);
      fn(r.paginate.start, `${at}.paginate.start`);
    }
    if (r.each) fn(r.each.list, `${at}.each.list`, false);
  });
  (o.syncs ?? []).forEach((s, i) => {
    if (s.u != null) fn(s.u, `syncs[${i}].u`, false); else url(s.src, `syncs[${i}].src`);
    s.events.forEach((e, j) => {
      const at = `syncs[${i}].events[${j}]`;
      // without a resource and op, the event only runs `then`
      if (e.resource == null && e.op == null) { if (e.then === undefined) errs.push(`${at}: needs a resource or then`); }
      else {
        if (!names.has(e.resource!)) errs.push(`${at}: unknown resource ${e.resource}`);
        if (!['upsert', 'merge', 'remove', 'refresh'].includes(e.op!)) errs.push(`${at}: bad op`);
      }
      fn(e.value, `${at}.value`); fn(e.when, `${at}.when`); fn(e.then, `${at}.then`);
      for (const d of e.w ?? []) if (bad(d)) errs.push(`${at}: bad path`);
    });
  });
  const kinds = new Set(['text', 'attr', 'class', 'style', 'show', 'model', 'prop', 'for', 'if', 'ch', 'on', 'cmp', 'imp']);
  const nodes = (list: NodeDef[], at: string, inTemplate: boolean) => list.forEach((n, i) => {
    const a = `${at}[${i}]`;
    if (inTemplate ? !Array.isArray(n.path) : !Number.isInteger(n.id)) errs.push(`${a}: needs ${inTemplate ? 'path' : 'id'}`);
    if ((n.p ?? -1) >= i) errs.push(`${a}: parent scope must come first`);
    if (n.state !== undefined) { fn(n.state, `${a}.state`, false); if (!Number.isInteger(n.sid)) errs.push(`${a}: state needs sid`); }
    n.b.forEach((b, j) => {
      const ba = `${a}.b[${j}]`;
      if (!kinds.has(b.k)) errs.push(`${ba}: bad kind ${b.k}`);
      if (b.k === 'on') {
        if (!b.n) errs.push(`${ba}: on needs an event name`);
        if (b.x !== undefined) { if (!o.actions[b.x]) errs.push(`${ba}: bad action ${b.x}`); } else fn(b.f, `${ba}.f`, false);
        if (b.q !== undefined && (typeof b.q !== 'string' || !b.q || !/^key(down|up)$/.test(b.n!))) errs.push(`${ba}: bad key filter`);
        if (b.m !== undefined && (!Number.isInteger(b.m) || b.q === undefined)) errs.push(`${ba}: bad key modifiers`);
      } else if (b.k === 'for' || b.k === 'if') {
        if (!o.templates[b.x!]) errs.push(`${ba}: bad template ${b.x}`);
        if (b.z !== undefined && !o.templates[b.z]) errs.push(`${ba}: bad else template ${b.z}`);
        fn(b.f, `${ba}.f`, false);
        if (n.tag !== '#') errs.push(`${ba}: an anchor's tag is #`);
      } else if (b.k === 'ch') {
        if (!Array.isArray(b.c) || !b.c.length || b.c.some((x) => !o.templates[x])) errs.push(`${ba}: a choice needs its templates`);
        fn(b.f, `${ba}.f`, false);
        if (n.tag !== '#') errs.push(`${ba}: an anchor's tag is #`);
      } else fn(b.f, `${ba}.f`, false);
      if (b.g !== undefined && (b.k !== 'style' || !o.sg?.[b.g]?.length || b.n !== undefined)) errs.push(`${ba}: a style group needs its names, and no name of its own`);
      if (b.k === 'model') fn(b.a, `${ba}.a`, false);
      if (b.s !== undefined) {
        if (!['text', 'attr', 'class', 'style', 'show', 'prop'].includes(b.k) || !inTemplate) errs.push(`${ba}: s belongs to a value binding in a template`);
        else { fn(b.s.r, `${ba}.s.r`, false); fn(b.s.o, `${ba}.s.o`, false); if (!Array.isArray(b.s.d) || !b.s.d.length) errs.push(`${ba}: s needs outer paths`); }
      }
      for (const d of [...(b.d ?? []), ...(b.w ?? []), ...(b.s?.d ?? [])]) if (bad(d)) errs.push(`${ba}: bad path`);
    });
  });
  nodes(o.roots, 'roots', false);
  o.templates.forEach((t, i) => {
    // (absent in the page module's)
    if (t.id !== undefined && t.id !== i) errs.push(`templates[${i}]: id must equal its index`);
    nodes(t.nodes, `templates[${i}].nodes`, true);
    fn(t.key, `templates[${i}].key`);
    fn(t.find, `templates[${i}].find`);
    fn(t.make, `templates[${i}].make`);
  });
  (o.lm ?? []).forEach((f, i) => fn(f, `lm[${i}]`, false));
  o.actions.forEach((a, i) => {
    const at = `actions[${i}]`;
    if (!['POST', 'PUT', 'PATCH', 'DELETE', 'CALL'].includes(a.method)) errs.push(`${at}: bad method`);
    if (!['block', 'queue', 'latest'].includes(a.concurrency)) errs.push(`${at}: bad concurrency`);
    if (a.retry !== undefined && (typeof a.retry !== 'string' || !a.retry)) errs.push(`${at}: retry is a policy name`);
    if (a.method === 'CALL') {
      if (!a.call) errs.push(`${at}: CALL needs call`);
      else { fn(a.call.args, `${at}.call.args`, false); fn(a.call.run, `${at}.call.run`, false); }
      if (a.url?.length) errs.push(`${at}: a call action has no url`);
    } else if (a.u != null) fn(a.u, `${at}.u`, false);
    else url(a.url, `${at}.url`);
    for (const k of ['when', 'body', 'optimistic', 'then', 'catch', 'confirm'] as const) fn(a[k], `${at}.${k}`);
    for (const d of a.w ?? []) if (bad(d)) errs.push(`${at}: bad path`);
  });
  if (o.si) fn(o.si.f, 'si.f');
  return errs;
}

/** The templates an anchor binding renders: a `for`'s or `if`'s (with its `else`), a choice's; none for other kinds. */
export const templatesOf = (b: Binding): number[] => (b.k == 'ch' ? b.c! : b.k == 'for' || b.k == 'if' ? (b.z != null ? [b.x!, b.z] : [b.x!]) : []);

const NULLS = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

/**
 * The IR as a page module carries it: resources and stream events without the fields that hold their
 * default (null, `deps` [], `scope` -1), as actions are built (an attribute the page does not write
 * costs no bytes). The runtime reads an absent field as its default; the compiler keeps the full objects.
 * Paths become node ids of the page's path table (`ps`, see `paths.ts`).
 */
const noSrc = <T extends { src: unknown }>({ src: _, ...rest }: T) => rest;
const noUrl = ({ url: _, ...rest }: ActionDef) => rest;
const noId = ({ id: _, ...rest }: TemplateDef) => rest;

export function compactIR(full: IR, o: { names?: boolean } = {}): IR {
  const ir = structuredClone(full);
  // (before the paths are numbered: a path only the writes left out named gets no node)
  pruneWrites(ir);
  const ps = numberPaths(ir, !!o.names);
  const { syncs, ...rest } = ir;
  // what the mount listens for: decided here, so it walks no bindings for it
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)];
  const ev = [...new Set(nodes.flatMap((n) => [
    ...(n.dl ? ['toggle'] : []),
    ...n.b.flatMap((b) => (b.k == 'on' ? [b.n!] : b.k == 'model' ? [...(b.n == 'text' ? [] : ['toggle']), 'input', 'change'] : [])),
  ]))];
  // a template's kind, decided here: the runtime reads a flag where it walked the template's bindings
  const SIMPLE = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'on']);
  const simple = (t: TemplateDef) => t.find != null && t.nodes.every((nd) => !nd.dl && nd.state == null && nd.b.every((b) => SIMPLE.has(b.k)));
  // the templates that read the row's index (`b.i`), or reach one that does: found backwards from those that do, in one walk
  // (a component used inside itself makes a template its own descendant, and every template of a library's dispatch reaches
  // the others: a walk forwards from each template was the square of their number)
  const into = new Map<TemplateDef, TemplateDef[]>(), reads = new Set<TemplateDef>(), todo: TemplateDef[] = [];
  for (const t of ir.templates) for (const nd of t.nodes) for (const b of nd.b) {
    if (b.i && !reads.has(t)) { reads.add(t); todo.push(t); }
    for (const x of templatesOf(b)) { const k = ir.templates[x]!; let l = into.get(k); if (!l) into.set(k, (l = [])); l.push(t); }
  }
  while (todo.length) for (const t of into.get(todo.pop()!) ?? []) if (!reads.has(t)) { reads.add(t); todo.push(t); }
  // the resources a stream feeds: the runtime reads a flag where it searched every stream's events, per resource
  const fed = new Set((syncs ?? []).flatMap((s) => s.events.map((e) => e.resource)));
  return {
    ...rest,
    // a URL template the compiler wrote as code (`u`): the page module has only the code
    resources: ir.resources.map((r) => {
      const { deps, scope, ...rest } = r.u != null ? noSrc(r) : r;
      return { ...NULLS(rest), ...(deps?.length ? { deps } : {}), ...(scope != null && scope >= 0 ? { scope } : {}), ...(fed.has(r.name) ? { fed: 1 } : {}) } as ResourceDef;
    }),
    ...(syncs?.length ? { syncs: syncs.map((s) => ({ ...(s.u != null ? noSrc(s) : s), events: s.events.map((e) => NULLS(e) as EventDef) }) as SyncDef) } : {}),
    actions: ir.actions.map((a) => (a.u != null ? noUrl(a) : a) as ActionDef),
    roots: ir.roots.map(compactNode),
    // a template's absent `index`, `key` and `keyFields` are null; its `id` is its index, which the runtime reads instead
    templates: ir.templates.map((t) => ({ ...NULLS(noId(t)), nodes: t.nodes.map(compactNode), ...(simple(t) ? { sm: 1 } : {}), ...(reads.has(t) ? { ri: 1 } : {}) }) as TemplateDef),
    ps,
    ...(ev.length ? { ev } : {}),
    // the helpers' markup names are for dev warnings only
    ...(ir.cp && !o.names ? { cp: ir.cp.map(([id, m, n]) => [id, m, n] as [number, number, string]) } : {}),
  };
}

/** A node without `p: -1` (no enclosing state scope: absent reads the same). */
const compactNode = (n: NodeDef): NodeDef => {
  if (n.p !== -1) return n;
  const { p: _, ...rest } = n;
  return rest;
};

