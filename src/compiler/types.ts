// The compiler's contract: what a compile takes (CompileOptions) and what it gives (CompiledParts, CompileResult).
import type { StyleSheet } from './layout.js';
import type { EventSenders } from '../event-senders.js';
import type { ConstantWrite } from './first-paint.js';
import type { RemoteConfig } from '../remote.js';
import type { ImageHost, ImageResult } from './images.js';
import type { ComplexityOptions } from './complexity.js';
import type { FoldVerdict } from '../fold-check.js';
import type { ApisDef } from './apis.js';
import type { OpenApiSpec } from './openapi.js';
import type { Code, Diagnostic } from './diagnostics.js';
import type { CheckUnit } from './check-unit.js';
import type { SourceMap } from './sourcemap.js';
import type { EarlyIR, IR } from '../ir.js';
import type { RenderedRows } from './compile.js';

export interface HelperOrigin { module: string; name: string }

export interface HelperManifest {
  /** import specifier of the helpers module, or null */
  module: string | null;
  names: string[];
  /** where a re-exported helper is declared (`export { x } from './lib.js'`, `export * from`): the early chunk imports it from there */
  from?: Record<string, HelperOrigin>;
  namespaces: Record<string, { module: string; members: string[]; from?: Record<string, HelperOrigin>; type?: string }>;
}

/**
 * What a `<html data-sn-for>` template's pages read of the list they are built over: a page that reads only its own
 * entry (`page.value`) stays as it is when another entry changes.
 */
export interface ListTrack {
  /** the list's resource name and `src` (`content:posts`, `file:./posts/*.md`), and for a glob the folder it lists */
  list?: { name: string; src: string; glob?: { dir: string; match: string } };
  /** the `file:` and `content:` resources, by name, whose value a page was written from or holds */
  read: Set<string>;
}

/** a `file:` glob's (or a collection's) list as a build keeps it: the entries, their files, and what building it reported */
export interface GlobList {
  value: unknown[];
  files: string[];
  said: Array<{ attr: string; code: Code; message: string; at: number }>;
  values?: Array<{ file: string; json: string }>;
}

export interface CompileOptions {
  file: string;
  root: string;
  readFile: (path: string) => string;
  /**
   * The files below a folder, at any depth, as absolute `/`-separated paths, for a `file:` glob. The project's skips
   * `node_modules` and folders whose name starts with a dot, and lists nothing outside the root. Throws when the folder
   * does not exist.
   */
  listFiles?: (dir: string) => string[];
  /**
   * `<html data-sn-for>` (docs/static-pages.md#a-page-per-entry): the entry this compile writes, and the path it is written
   * at (the page's pattern filled from it). Without it, a page with `<html data-sn-for>` is compiled as its template, its
   * entry the list's first (`sinter check`, the editor, and the build's look at it, which lists its entries: `pages`).
   */
  page?: { value: unknown; path: string; key?: string };
  /**
   * Builds that keep pages (src/incremental.ts): filled by every compile given this object, which is one template's
   * entries' (what a kept walk evaluated once counts for all of them).
   */
  track?: ListTrack;
  /**
   * Axes (docs/proposals/axes.md): `data-sn-for` on `<html>` (or a layout's) lists, before the page's own entries, that
   * the page is built over, outer first (`tenant in tenants; post in posts`). This compile's value of each, and the path
   * segment it writes the page under (after the language's). Without it, each axis is its list's first entry and the
   * compile lists every axis's entries (`axes`).
   */
  axes?: Array<{ value: unknown; key: string; segment: string | null }>;
  /**
   * Builds: the lists some page is built over (their `src`: `content:tenants`). A link in a row of a loop over one
   * (`<template data-sn-for="t in tenants"><a href="/shop/">`) goes to that row's entry's page (docs/proposals/axes.md
   * §5): the compiler marks it with `data-sinter-pt`, which the build's link pass reads and removes.
   */
  axisLists?: readonly string[];
  /**
   * Builds: this page's URL at each value of each axis it is built over, by the list's `src` and the value's key
   * (`{ 'content:tenants': { acme: 'https://acme-shop.com/de/about/', demo: '/de/demo/about/' } }`): `axisUrl(tenants, key)`
   */
  axisUrls?: Record<string, Record<string, string>>;
  /**
   * Builds: the page's point's prefixes, most specific first, each with the paths of the pages under it, without it
   * (`[{ prefix: 'de/acme', pages: [the tenants' pages] }, { prefix: 'de', pages: [the shared ones] }]`): a link
   * template's literal start that names one is written under its prefix (docs/proposals/axes.md §5; a template always
   * starts with one, SN207, and a URL that comes whole from data is left as written)
   */
  points?: ReadonlyArray<{ prefix: string; pages: readonly string[] }>;
  /**
   * Builds: where a `<html data-sn-for>` template's first pass is kept, so its other entries are not walked again
   * (`fromTemplate`). The compiles that share one must differ only in what each entry changes: `page`, `foldLog`,
   * `urls`, `moduleSrc`, `paintCss`, `images` and `locale.urls`. Cleared with the build's reads.
   */
  templates?: Map<string, unknown>;
  /** (docs/proposals/compile-once.md, (5)): a build's shared definitions, recorded on one page and linked into the next */
  definitions?: Map<string, unknown>;
  /** builds: the first passes' definitions, compiled once per build and placed on each page (`units.ts`) */
  units?: Map<string, unknown>;
  /**
   * Builds: each component file as it was read and kinded (`componentFile`), for every compile of the build: its text, its
   * kind, its script and styles beside it (files do not change during a build). Each compile takes a copy of its own,
   * which it marks as it expands the component. Cleared with the build's reads.
   */
  componentCache?: Map<string, unknown>;
  /**
   * The content module's collections (docs/resources.md#collections), loaded before the compile: each list and its key,
   * by name. Absent: none loaded (`sinter check` and the editor read them from the build's snapshot). `collectionsError`:
   * why loading failed (dev), reported where a page reads a collection.
   */
  collections?: ReadonlyMap<string, { key: string; value: readonly unknown[] }>;
  /**
   * Collections loaded per axis (`collection({ per: [tenants] })`): the collections each is loaded per, and its list at
   * each combination of their entries' keys (`\0`-joined); a page reads the one of its point, its axes' items (and its
   * language, for a `languages()` collection among them)
   */
  perCollections?: ReadonlyMap<string, { key: string; per: string[]; values: ReadonlyMap<string, readonly unknown[]> }>;
  collectionsError?: string;
  /** the content module, absolute: `sinter check` types a `content:` resource without `type` from its loader */
  contentModule?: string;
  /** the result's HTML is not read (a page's description: its paths, what it requests ahead): embedded values are not serialized into it */
  describeOnly?: boolean;
  /**
   * builds: the `file:` lists already built, by their glob, key, order, drafts, mode and language, with what they reported
   * (their files do not change during a build); every page that reads one gets it and its diagnostics from here. With it, a
   * result's `files` leaves out the ones a glob lists, which its `globs` name. `values`: each entry's value as the type check
   * reads it, once a page with `type` asks
   */
  globCache?: Map<string, GlobList>;
  helpers: HelperManifest;
  dev: boolean;
  /** URL the injected `<script type="module">` loads the page module from */
  moduleSrc?: string;
  /** app configuration module imported before mount (e.g. `/src/sinter.config.js`) */
  config?: string | null;
  /** also return a check unit for `sinter check`, and warn about resources without `type` */
  check?: boolean;
  /** parsed OpenAPI specs: resources without `type` are matched against them */
  openapi?: OpenApiSpec[];
  /** `sinter({ apis })`, resolved: paths are relative to them and must be operations they declare (their specs are in `openapi`) */
  apis?: ApisDef | null;
  /** the actions module (`data-sn-call`, `<sn-resource call>`), same shape as helpers */
  actions?: HelperManifest;
  /** `sinter({ lazy })`: the packages `data-sn-import` and `data-sn-preload` may name (`true`: any, for testing) */
  lazy?: readonly string[] | true;
  /**
   * how a component's script (by its module, `/src/components/x.ts`) loads apart from the page bundle, or null when
   * it is in it (docs/lazy.md). `lazy`: the lazy packages it reaches through its imports, which it loads with. `of`:
   * the component library in `lazy` it is a script of, which keeps it out of the page bundle whatever it imports
   */
  lazyScript?: (module: string) => { lazy: string[]; of?: string } | null;
  /**
   * the lazy packages a module that declares helpers reaches through its imports (by the module's specifier as
   * the manifest has it), or none: its helpers wait for it, in a `data-sn-let` (docs/lazy.md#helpers-that-wait)
   */
  lazyModule?: (module: string) => string[];
  /**
   * the helpers module as loaded in Node (helpers-node.ts), for helper calls over build-time constants; null when it
   * could not be loaded (nothing folds). Absent: not loaded (the testing module, a compile without a project)
   */
  helperValues?: Record<string, unknown> | null;
  /** per helper (`fmt`, `ns$member`), whether its calls may run at build time, and why not (fold-check.ts): for SN322 */
  helperFold?: ReadonlyMap<string, FoldVerdict>;
  /**
   * per helper (`fmt`, `ns$member`), per parameter, where its module writes into it (helper-writes.ts), with the place
   * as `file:line:col`: a call that gives page data to such a parameter is SN214
   */
  helperWrites?: ReadonlyMap<string, ReadonlyArray<{ what: string; place: string } | null>>;
  /**
   * a build: each distinct call that ran at build time and gave plain data (once per page), its arguments (another
   * call's result by its id) and its result (`resultKey`, or `#` and its hash), which the build runs again in a fresh copy of the helpers
   * module at its end. `id` counts the page's calls from 0, again when the page starts afresh
   */
  foldLog?: (key: string, args: FoldArg[], result: string, id: number) => void;
  /** SN507: limits for expressions too complex for markup, and the level (default `warn`) */
  complexity?: ComplexityOptions;
  /** write bindings whose value is a build-time constant (literal state, no helpers) into the HTML */
  prerender?: boolean;
  /**
   * the app's config may change requests (middleware, `header()`): nothing is requested before the
   * page module (an early request lacks what the middleware adds: refused, then sent again), unless the spec says the
   * operation is public or answered with cookies
   */
  changesRequests?: boolean;
  /**
   * the app sets a locale source itself (`configure({ locale })` in its config or early module, `project.ts`
   * `configuresLocale`): the page's `<html lang>` is not its locale
   */
  appLocale?: boolean;
  /**
   * Content namespaces (docs/proposals/messages.md §1): by name, the entries a page may call as `ns.id(args)` in the
   * page's language (or at its point), and how they are formatted: `format`, a formatter module whose
   * `format(entry, args, locale)` makes the value (absolute, or a package), or null for the built-in `{param}` text;
   * `formatFn` that function, for the build to fold a call over constants; `runtime`, the module whose state app code
   * reads (the built-in messages'). The namespace is in the helpers manifest with its entries' ids as its members.
   */
  contentNs?: Record<string, { entries: Record<string, unknown>; format: string | null; formatFn?: (entry: unknown, args: unknown, locale: string | null) => unknown; runtime?: string; export?: string; module?: string; inlineFn?: (entry: unknown) => string | null }>;
  /**
   * the early chunk: a second, render-blocking page entry that runs the app's early module and
   * the bindings outside templates whose inputs exist before any data has loaded. `module`: the
   * app's early module (`/src/sinter.early.ts`) or null; `src`: where the page loads the early
   * entry from, injected before the page module (the Vite plugin injects it itself in builds)
   */
  early?: { module: string | null; src?: string | null };
  /** static `<img>` become `<picture>` with optimized variants (docs/images.md); the adapter encodes them */
  images?: ImageHost;
  /** images from the API: an `<img>` whose `src` is bound to data gets a `srcset` of the resizing service's URLs (docs/images.md, step 2) */
  remoteImages?: RemoteConfig;
  /**
   * other origins whose resources (a literal `https://` origin in `src`) are preloaded or requested
   * early like same-origin ones, as `configure({ origins })` allows them at runtime; without
   * credentials, as the request layer sends cross-origin requests
   */
  origins?: string[];
  /** the early module runs as a classic script in the head, started by `observe` (see `@tiaforge-ui/sinter/runtime/early`); with `early.src`, its tag is classic */
  observe?: boolean;
  /** with `observe`: the early file draws what its requests' data shows before the page module mounts (`EarlyParts.draw`); default true */
  draw?: boolean;
  /**
   * with `draw`: a helper a package provides (`md.parse`) may be drawn too. The draw then takes it from outside
   * (`CompileResult.earlyDrawPackages`), as the page module's own copy; else no draw calls one
   */
  drawPackages?: boolean;
  /**
   * builds: the text of a comment (`<!--headMark-->`) the compiler writes in the head where the head scripts go,
   * which the Vite plugin replaces with them (src/vite.ts) once the bundle names them: after the leading `<meta>`s,
   * the values the early script reads and the preconnect and preload links, before the first stylesheet, module
   * preload or script (`injectScript`). Taken from the page's tree, so no text inside an element can be the place.
   */
  headMark?: string;
  /**
   * builds served by a server that fills embedded data (sinter-axum): every resource whose request
   * only the page's URL decides gets a placeholder in the head, so it is neither preloaded nor
   * requested early; not `call`, `each`, or `early="off"` (a request a middleware changes)
   */
  embed?: boolean;
  /** with `embed`: keep the page's early parts (`CompileResult.earlyParts`), from which its server template is made (src/server-html.ts) */
  earlyParts?: boolean;
  /** with `earlyParts`: whether a component's script, by its early renderer's module, does nothing until its props change (`ServerPart.idle`) */
  idle?: (earlyRenderer: string) => boolean;
  /**
   * with `embed`: helpers a server runs (`sinter({ compute })`, docs/compute.md), as markup names them (`'md.parse'`,
   * `'initials'`): a waiting let's call of one over embedded data and constants gets a placeholder for its result
   */
  compute?: readonly string[];
  /** internal: false when a page whose path is a pattern has nothing else to run, so it gets no canonical link (`compileParts`) */
  canonicalLink?: false;
  /** the module whose default export is the app's `prefetch` feature (every page's description), added to the page's features */
  prefetch?: string | null;
  /**
   * internal (a build that decides `prefetch` once every page has compiled): the result can be given its page module
   * again with another `prefetch` (`moduleWith`)
   */
  prefetchLater?: true;
  /** also return where each function in `fns` was written (`CompiledParts.sources`), for the page module's source map */
  sourcemap?: boolean;
  /** where the app's components are (default `<root>/src/components`): `<name>.html` is the component `<name>` */
  components?: string;
  /**
   * the component libraries (`sinter({ libraries })`, docs/libraries.md): a tag with a library's prefix
   * is its component, from `<folder>/components/` (public) or `<folder>/components/internal/`
   */
  libraries?: readonly CompileLibrary[];
  /** where the app's layouts are (default `<root>/src/layouts`): `<name>.html` is the layout `<name>`, a page's only tag */
  layouts?: string;
  /** Vite's `base`, which the pages' URLs start with (default `/`); for SN515 */
  base?: string;
  /**
   * `sinter({ site })`: `$site` (the site's root URL), the page's `$canonical` (null for a page whose path
   * is a pattern: computed in the browser from `origin`), and `link` to write the canonical link into a
   * page that has none (docs/static-pages.md#canonical-urls)
   */
  urls?: { site: string; canonical: string | null; origin: string };
  /**
   * `localePrefix`: the page in one language (`name`). The page's
   * `data-sn-path` patterns get its prefix after `base`; `localeUrl(l)` is the page's URL in language `l`, from
   * `urls` (null for a page whose paths all have parameters: from the browser's path); the page module records
   * the language in the `locale` cookie (docs/static-pages.md#languages). `list` and `pages` (the site's languages and
   * its page paths without a language): a link template's literal start and the API's `signIn` that name one of the
   * site's pages are written in the page's language (`inLanguage`). `prefix: false`: a build without `localePrefix`,
   * whose one language is the messages' base: its text and `$locale` as here, its paths, `<html lang>` and links as
   * written, no `localeUrl()` and no `locale` cookie
   */
  locale?: { name: string; urls: Record<string, string> | null; base: string; list?: string[]; pages?: readonly string[]; prefix?: false; paths?: Record<string, string> };
  /**
   * internal, set by `compileParts` for its second pass: the `data-sn-if` templates (by `file:offset`)
   * whose condition the first pass found constant (state nothing writes), and its value
   */
  decided?: Map<string, boolean>;
  /**
   * internal, set by `compileParts` for its second pass: the `data-sn-for` templates (by `file:offset`
   * and the components they are in) whose list the first pass found constant, and its length: each is
   * unrolled into one row per item, the item (its value, as a literal) and index given to each as constants
   */
  unrolled?: Map<string, unknown[]>;
  /**
   * internal, set by `compileParts` for its second pass: the state fields (`file:offset#field`) the first
   * pass's decided `data-sn-if`s and unrolled loops read, for `fixedState`
   */
  frozen?: Set<string>;
  /**
   * internal, set by `compileParts` for its second pass: the build-time constant resources nothing can write and their
   * values as the browser reads them (`foldValues`), whose small primitive reads the second pass writes into the code
   * (`PageInfo.folds`), so the page embeds less of them, or none
   */
  folds?: Map<string, unknown>;
  /**
   * internal, set by `compileParts` for its second pass: the bindings the first pass found constant for good, by
   * the attribute that wrote them (`file:offset|uses|attribute`, and `#k` for row k of an unrolled loop), with what
   * each writes. The second pass writes them into the markup before the layout and the images (`prefold`)
   */
  constants?: Map<string, ConstantWrite[]>;
  /** the most rows and component instances a page expands at build time, in all (default `EXPANSION_LIMIT`; `sinter({ expansionLimit })`) */
  expansionLimit?: number;
  /** `sinter({ explainWrites })`: SN548 names each alias that makes handlers' writes impossible to follow */
  explainWrites?: boolean;
  /**
   * What the events the page's modules can send carry (src/event-senders.ts): the app's modules (the project's entries)
   * and these, through every import. Without it, no event's `$event` is followed: a DOM event's may be any object, and so
   * may an event's detail (`compile()` and `render()` read no modules; the Vite plugin and `sinter check` pass it).
   */
  eventSenders?: (entries: string[], inline: Array<{ name: string; text: string }>) => EventSenders;
  /** internal, set by `compileParts` for its second pass: the trees the first found over the limit (`SN536` again, there) */
  overLimit?: Map<string, number>;
  /**
   * internal, set by `compileParts` for its second pass: the rows of unrolled loops the first pass rendered from its
   * compiled templates (`rowRenderer`), by the loop's key (as `unrolled`): spliced in, not compiled again
   */
  rendered?: Map<string, RenderedRows>;
  /** internal, likewise: why the first pass did not render each loop or choice it decided (counted where the second pass compiles it, `renderStat`) */
  unrendered?: Map<string, { why: string; rows: number }>;
  /**
   * the page must ship no JavaScript (`sinter({ static })`): each thing that runs in the browser is
   * `SN322` where it was written. Needs `prerender`, which leaves out what can never change.
   */
  static?: boolean;
  /**
   * links swap the next page in around the elements both pages keep (`sinter({ swap: true })`,
   * docs/proposals/swap-navigation.md): a kept element (`data-sn-permanent`) is then a reason to ship JavaScript
   */
  swap?: boolean;
  /** with `swap`: the module of the swap's stub and the build's list of pages (swap-build.ts), which a page that swaps imports */
  swapList?: string | null;
  /** every component of the app: the candidates of `<sn-component use>` a helper chooses (default: the components the page names) */
  componentNames?: string[];
  /** the module the page module imports for a component's scoped styles (`CompiledParts.styles`), so the bundler puts them in the page's stylesheet */
  componentCss?: (name: string) => string;
  /**
   * the stylesheets the page loads, in order: the boxes they fix size images (as `images.styles`) and
   * the space a list's rows take before its data arrives (docs/first-paint.md#reserved-space)
   */
  styles?: StyleSheet[];
  /**
   * builds: remove the author's comments, and white space that shows nothing, from the page's markup before it is
   * compiled (minify.ts). White space only with the page's stylesheets (`minify.styles`, else `styles`); with
   * none given, comments only.
   */
  minify?: boolean | { styles?: StyleSheet[] };
  /** builds: the module the page module imports for the page's generated first-paint rules (`CompiledParts.paint`), which the adapter serves */
  paintCss?: string;
  /** a font family's `line-height: normal` as a multiple of its size, from the font files the build has (fonts-build.ts) */
  normalLineHeight?: (family: string) => number | null;
  /** the width of `0` (`1ch`) in a web font, as a multiple of its size, from its files (font-metrics.ts); null when they were not read */
  zeroWidth?: (family: string) => number | null;
}

/** A place in the markup: `file`, 1-based line and column. */
export interface SourcePos { file: string; line: number; col: number }

/**
 * Where a compiled function was written: the start of the expression (or of its element). `parts`:
 * expressions the compiler inlined into a function it wrote, each at `at` for `len` characters of its code.
 */
export interface FnSource extends SourcePos { parts?: Array<SourcePos & { at: number; len: number }> }

/** With `sourcemap`: the source of each function in a table (null: generated, nothing in the markup), and the files' text. */
export interface FnSources { fns: Array<FnSource | null>; content: Record<string, string> }

export interface CompileResult {
  html: string;
  /** the parts of the core its page module uses (`coreParts`, src/core-parts.ts); absent for a static page */
  core?: string[];
  /** builds: the page has handlers for what a visitor does before it mounts: a head script keeps that (src/taps.ts) */
  taps?: true;
  /**
   * builds: the page's request module (early.ts `ask`), where its early requests can leave from a script of their own; `early`
   * then holds none of them
   */
  earlyAsk?: string;
  /** with `CompileOptions.earlyParts`: what the early script draws */
  earlyParts?: EarlyParts;
  /** the parts of the early runtime its early file uses (`earlyRuntimeParts`, src/runtime/early-flags.ts); absent without an early file */
  earlyRuntime?: string[];
  /** the page loads query-links: its Speculation Rules leave out its own URLs with another query */
  sameLinks?: true;
  /** the page module; with `static`, the HTML does not load it */
  module: string;
  /** why the page needs the runtime (empty: nothing runs in the browser) */
  runtime: RuntimeReason[];
  /** with `prerender`, nothing on the page runs in the browser: the HTML has no script of sinter's, and links the stylesheets the module imports */
  static?: true;
  /** the scoped styles of the components the page uses (the adapter serves them at `componentCss(name)`) */
  styles: Array<{ name: string; css: string }>;
  /** lazy packages the page fetches with itself (`data-sn-preload`): the build writes their modulepreload links */
  preload: string[];
  /** component scripts that load apart from the page: the module, the lazy packages it loads with, and the lazy library it is a script of */
  lazyScripts?: Array<{ module: string; lazy: string[]; of?: string }>;
  /** with `sourcemap`: the page module's source map, from each function back to the markup (null-free; absent when nothing maps) */
  map?: SourceMap;
  /** with `sourcemap`: the early module's source map */
  earlyMap?: SourceMap;
  diagnostics: Diagnostic[];
  /** the files the page was made from; in a build (`globCache`) those a glob lists are named by `globs` alone */
  files: string[];
  /**
   * `<html data-sn-for>`: the variable, the list, the pattern, and each entry with the path it fills (compiled as the
   * template: no `page` option). A build writes one page per entry.
   */
  pages?: { name: string; of: string; pattern: string; entries: Array<{ value: unknown; path: string; key: string }> };
  /**
   * a compile without `axes`: each axis the page is built over (its item's name, its list, the list's `src`, which names
   * it across pages) and the list's entries
   */
  axes?: Array<{ name: string; of: string; src: string; entries: Array<{ value: unknown; key: string }> }>;
  /** the content namespaces the page was compiled with, at its point (the entries its app modules call are read there) */
  contentNs?: CompileOptions['contentNs'];
  /** @internal the embedded values, by id, whose JSON `compileParts` writes into the page */
  json?: Map<number, unknown>;
  /** @internal a first pass's diagnostics about the page as it ends, for when no second pass follows */
  lateDiagnostics?: Diagnostic[];
  /** the folders `file:` globs list, and the pattern below each their files match (dev: an added or removed file reloads the page) */
  globs?: Array<{ dir: string; match: string }>;
  /** with `check: true` */
  check?: CheckUnit;
  /** with `early`: the page's early module, or null when the page has nothing to run early */
  early?: string | null;
  /** with `early`: the page's draw module (docs/first-paint.md#the-draw), an `async` script after the head scripts; absent when none */
  earlyDraw?: string;
  /**
   * with `drawPackages`: what `earlyDraw` takes from packages. The code names the n-th `__SN_PKG_<n>__`, which the build
   * writes as a promise of that export
   */
  earlyDrawPackages?: Array<{ module: string; name: string }>;
  /** the built-in message keys the page calls (markup only; modules are collected by the adapter); absent without built-in messages */
  messages?: string[];
  /** with `images` */
  images?: ImageResult;
  /** with `paintCss`: the rules of the page's reserved space (the placeholders of lists whose data comes later), empty when none */
  paint?: string;
  /** the paginated lists over late data that hold no space, and why (the Vite plugin prints them) */
  unheld?: Array<{ file: string; line: number; col: number; why: string }>;
  /** the boxes whose following siblings stay invisible while their list's first rows load (the Vite plugin prints them) */
  waits?: Array<{ file: string; line: number; col: number; what: string; widths: string }>;
  /** every width the page asks the resizing service for (`remoteImages`) */
  remoteWidths?: number[];
  /** what another page needs to request this page's data ahead (null: nothing) */
  prefetch: PrefetchParts | null;
  /** the page's embedded-data placeholders, for a server that fills them (`sinter-embed.json`) */
  embed: EmbedSlot[];
  /** helpers the server runs (`compute`): the page's jobs, each with its placeholder, last in the head */
  compute?: ComputeCall[];
  /** the page's `data-sn-path` patterns */
  path: string[];
  /** the page's array parameters (`IR.urlArrays`): the server reads them as lists */
  urlArrays?: string[];
  /** `<html data-sn-prefetch="off">`: no other page prefetches or prerenders this one */
  /** origins of resources that could be requested early but are not in `origins` */
  unlistedOrigins?: string[];
  prefetchOff?: true;
  /** what the page does as it loads besides reading (`CompiledParts.loadEffect`); absent: nothing */
  loadEffect?: string;
  /** the names of the page's kept elements (`data-sn-permanent`), in document order */
  permanent?: string[];
  /** where each kept element was written (file, offset, a hash of its source): one markup across the pages, for those that bind */
  keptSource?: Record<string, string>;
  /** the kept elements that bind */
  keptBound?: string[];
  /** `<html data-sn-swap="off">`: links to this page load it */
  swapOff?: true;
}

/** What the early chunk runs: the bindings that can render before data, and what they import. */
export interface EarlyParts {
  ir: EarlyIR;
  fns: string[];
  /** with `sourcemap` */
  sources?: FnSources;
  /** helper names and namespace members the early bindings call */
  helpers: string[];
  namespaces: Record<string, string[]>;
  /** the built-in formatters the early bindings call (EARLY_FORMATTERS), imported from the package */
  formatters?: string[];
  /** the early renderers of the components whose uses render early (their `cmp` bindings): by local name, the module */
  renderers?: Record<string, string>;
  /** the calls the server runs (`ir.cp`), as the page's functions have them */
  jobs?: Array<{ id: number; code: string }>;
  /** an app without languages: the page's literal `<html lang>`, the locale of the formatters and `$locale` (`$lang`) */
  lang?: string;
  /** with `CompileOptions.earlyParts`: the page's language, and the imports its functions need on a server (src/server-html.ts) */
  server?: { lang?: string; imports: string };
  /** with `CompileOptions.earlyParts`: the placeholders of data the page only shows, and the places that show it (shown.ts) */
  shown?: { ids: number[]; roots: number[] };
  /**
   * nothing early but data the HTML preloads, which the draw renders: no script in the head (it would hold the first paint for
   * nothing). The draw's file takes the responses itself, once the page is parsed, and the page module waits for none of it
   */
  alone?: true;
  /**
   * the draw (docs/first-paint.md#the-draw): the bindings the page's draw file renders again over the data of the early
   * requests (`ir.dr`) once their responses arrive, before the page module mounts: rows, the branches over that data;
   * with the helpers, formatters and renderers it calls
   */
  draw?: { ir: Pick<EarlyIR, 'roots' | 'templates' | 'dr' | 'cp'>; fns: string[]; helpers: string[]; namespaces: Record<string, string[]>; formatters?: string[]; renderers?: Record<string, string> };
}

/**
 * What another page needs to request this page's data ahead (the `prefetch` feature): its
 * `data-sn-path` patterns and the resources whose request only `$url` decides. Function indexes
 * point into `fns`.
 */
export interface PrefetchParts {
  path: string[];
  /**
   * a paginated resource's first page: `q` its parameters (`firstParams`), and with `model` (paginate) `sp`, the page the
   * link's URL names, as the early file reads it (`startOf`): from page 2 on, `q` with `k` set to the page (`o`: the items to skip)
   */
  res: Array<{ u: number; i?: string; t?: string; k?: 1; q?: Record<string, string>; sp?: { k: string; s: number; o?: 1 } }>;
  fns: string[];
  /** the URL helpers its functions call (`$hv`, `$hq`, `$href`, `withParams`, `toPage`), from the prefetch module */
  uses: string[];
  /** helper names and namespace members the functions call */
  helpers: string[];
  namespaces: Record<string, string[]>;
  /** the page's array parameters (`IR.urlArrays`) */
  a?: string[];
  /** `data-sn-signed-in`: where its API's token is stored, and the condition (index into `fns`): signed out, nothing is requested ahead */
  g?: { t: { s: 'l' | 's'; k: string }; f?: number };
}

/**
 * One embedded-data placeholder (`data-sn-resource`), for a server that fills it per request (a
 * middleware: `sinter-embed.json`). `id`: the `data-sn` id the build gives the `<script>`. `src`:
 * the resource's URL template when only literals and plain `$url.<name>` reads make it up (`{ url:
 * name }`), else null and the server must produce the data itself (`call`, `each` too). `when`:
 * the resource has a condition the server cannot evaluate. `query`: a paginated resource's first
 * page, the parameters the pager sends for it (`firstParams`), set on the template's URL as the
 * runtime sets them (`withParams`), in this order. `start`: its `model` (paginate) parameter; from page 2
 * on, the parameters are `query` of `start` with `key` set to the page (with `skip`, to
 * `(page - 1) * size`), as the pager's `pageParams` writes them.
 */
/**
 * A `when` a server can evaluate: a `$url` value is present and not empty (`{ url }`), equal or not
 * to a string (`eq`, `ne`; an absent value equals nothing), and `not`, `and`, `or` over those.
 */
export type EmbedCond = { url: string; eq?: string; ne?: string } | { not: EmbedCond } | { and: EmbedCond[] } | { or: EmbedCond[] };

/**
 * A call of a helper the server runs (`sinter({ compute })`, docs/compute.md): its placeholder's `data-sn` id, the
 * helper, and how its arguments are made from the data of the page's resources.
 */
export interface ComputeCall {
  id: number;
  /** the helper as markup names it (`md.parse`) */
  helper: string;
  /** the module that declares it, as the helpers manifest names it, and its export */
  module: string;
  export: string;
  /** the resources it reads, in the order it reads them: each one's name, and how its value is read off its JSON (`select`; `ls`: `[]` for none) */
  needs: Array<{ resource: string; select: string | null; ls?: 1 }>;
  /** its arguments, as an arrow function over `d`, the values of `needs` in that order: `(d) => [d[0].body]` */
  args: string;
  /** the call as markup writes it, for the build's log: `md.parse(article.body)` */
  text: string;
}

export interface EmbedSlot {
  id: number;
  resource: string;
  src: Array<string | { url: string }> | null;
  /** the resource's `when`, as a condition a server evaluates, or `true` when only the browser can */
  when?: true | EmbedCond;
  query?: Array<[string, string]>;
  start?: { url: string; key: string; size: number; skip?: true; query: Array<[string, string]> };
  /** the static headers of the resource's API (`sinter({ apis })`): the server sends them with its request */
  headers?: Record<string, string>;
}

/** Why a page needs the runtime: what runs in the browser, and where it was written. */
export interface RuntimeReason { what: string; file: string; line: number; col: number }

export interface CompiledParts {
  html: string;
  /**
   * internal (`prefetchLater`): what another page can request ahead for this one as its description gives it
   * (`describeOnly`: `prefetch`), read off the first pass's walk, which compiles a branch as a template as a
   * description does (the result's `prefetch` comes from the pass whose decided branches are page markup); or why it
   * is not read there
   */
  firstPrefetch?: { parts: PrefetchParts | null } | { why: string };
  /**
   * why the page needs the runtime, in document order; empty when nothing on it runs in the browser (with
   * `prerender`: then the page gets no script, and its stylesheets are linked: see `static`)
   */
  runtime: RuntimeReason[];
  /** with `prerender`, nothing on the page runs in the browser: no page module, no early script */
  static?: true;
  ir: IR;
  fns: string[];
  /**
   * with `prerender`: the state fields (`$s<sid>.<field>`) the build used as constants (written into the
   * HTML, a branch decided, a loop unrolled), their bindings gone: writing one at run time changes nothing
   * on the page. Testing's `state(el).update()` refuses them.
   */
  fixedState?: string[];
  /** with `sourcemap` */
  sources?: FnSources;
  features: string[];
  /** helper names imported from the helpers module or the core */
  helpers: { user: string[]; builtin: string[] };
  namespaces: Record<string, string[]>;
  /** action functions called, as written: `archive`, `pgp.decrypt` */
  calls: string[];
  diagnostics: Diagnostic[];
  files: string[];
  /**
   * `<html data-sn-for>`: the variable, the list, the pattern, and each entry with the path it fills (compiled as the
   * template: no `page` option). A build writes one page per entry.
   */
  pages?: { name: string; of: string; pattern: string; entries: Array<{ value: unknown; path: string; key: string }> };
  /**
   * a compile without `axes`: each axis the page is built over (its item's name, its list, the list's `src`, which names
   * it across pages) and the list's entries
   */
  axes?: Array<{ name: string; of: string; src: string; entries: Array<{ value: unknown; key: string }> }>;
  /** the content namespaces at the page's point, where one is loaded per axis (its entries the point's) */
  contentNs?: CompileOptions['contentNs'];
  /** @internal the embedded values, by id, whose JSON `compileParts` writes into the page */
  json?: Map<number, unknown>;
  /** @internal a first pass's diagnostics about the page as it ends, for when no second pass follows */
  lateDiagnostics?: Diagnostic[];
  /** the folders `file:` globs list, and the pattern below each their files match (dev: an added or removed file reloads the page) */
  globs?: Array<{ dir: string; match: string }>;
  /** with `check: true` */
  check?: CheckUnit;
  /** with `early`: the early chunk's bindings, or null when none can run early */
  early?: EarlyParts | null;
  /** with `images` */
  images?: ImageResult;
  /** with `paintCss`: the rules of the page's reserved space, empty when none */
  paint?: string;
  /** the paginated lists over late data that hold no space, and why */
  unheld?: Array<{ file: string; line: number; col: number; why: string }>;
  /** the boxes whose following siblings wait for their list's first rows */
  waits?: Array<{ file: string; line: number; col: number; what: string; widths: string }>;
  /** the resizing service's config, when a bound image uses it (the page module creates `$ri` from it) */
  remote?: RemoteConfig;
  /** every width the page asks the service for */
  remoteWidths?: number[];
  /** what another page needs to request this page's data ahead; null when no request is decided by the URL alone */
  prefetch: PrefetchParts | null;
  /** the page's embedded-data placeholders, in document order */
  embed: EmbedSlot[];
  /** helpers the server runs (`compute`): the page's jobs, each with its placeholder */
  compute?: ComputeCall[];
  /** `<html data-sn-prefetch="off">` */
  prefetchOff?: true;
  /**
   * what the page does as it loads besides reading data and rendering it, the first the build found (`loadEffects()`);
   * absent: nothing, so `prefetch: { html: { prerender: 'auto' } }` may prerender it (its app modules permitting)
   */
  loadEffect?: string;
  /** the names of the page's kept elements (`data-sn-permanent`), in document order */
  permanent?: string[];
  /** where each kept element was written, and those that bind: one markup across the pages */
  keptSource?: Record<string, string>;
  keptBound?: string[];
  /** `<html data-sn-swap="off">`: links to this page load it */
  swapOff?: true;
  /** an app without languages: the page's literal `<html lang>`, the locale of the formatters and `$locale` (`$lang`) */
  lang?: string;
  /** origins of resources that could be requested early but are not in `origins` */
  unlistedOrigins?: string[];
  /** the scoped styles of the components the page uses, by component */
  styles: Array<{ name: string; css: string }>;
  /** the scripts of the components the page uses: the module, its class `export` imported as `local`; `lazy`: the packages it loads with */
  scripts: Array<{ name: string; module: string; local: string; export: string; lazy?: string[]; of?: string }>;
  /** lazy packages the page module loads itself (`data-sn-import`): the package, and its loader's local name */
  lazy: Array<{ spec: string; local: string }>;
  /**
   * helper modules that reach lazy packages and that a `data-sn-let` of the page calls: loaded whole when first
   * needed, with the packages (`lazy`), as `local`; `ir.lm` holds the functions that load them, by index
   */
  lazyHelpers: Array<{ module: string; local: string; lazy: string[] }>;
  /** lazy packages the page fetches with itself (`data-sn-preload`) */
  preload: string[];
}
/** a logged call's argument: a value, or the result of the page's call `r` (a parse passed on), replayed from that call */
export type FoldArg = { v: unknown } | { r: number };

/** A component library, as the compiler needs it (see `Library` in `src/libraries.ts`). */
export interface CompileLibrary {
  name: string;
  /** the package's folder, as diagnostics name its files relative to it */
  dir: string;
  /** the app-shaped folder its package.json names */
  folder: string;
  prefix: string | null;
  public: string[];
  internal: string[];
  /** its types module: type names in its components' props and slots resolve against it */
  types: string | null;
}

/** what other pages read of a page before it compiles (`pageHead`) */
export type PageHead = { path: string[]; prefetchOff: boolean; swapOff: boolean };
