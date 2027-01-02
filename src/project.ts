// The app's conventional files (helpers, config, early and types modules), found the same
// way by the Vite plugin and by `sinter check`.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseModule, readHelperManifest, type CompileOptions, type Diagnostic, type HelperManifest } from './compiler/index.js';
import { lazyHelpers } from './lazy-build.js';
import { strictOf, type Strict } from './compiler/diagnostics.js';
import type { OpenApiSpec } from './compiler/openapi.js';
import { defaultApiRenamed, resolveApis, type ApiOptions, type ApisDef } from './compiler/apis.js';
import { COMPLEXITY_LIMITS, type ComplexityOptions } from './compiler/complexity.js';
import { eventSenders } from './event-senders.js';
import { changesRequests, changesResponses } from './request-hooks.js';
import { writeComponentTypes } from './components-build.js';
import { componentHtml, findComponents } from './component-files.js';
import { inlineScripts } from './compiler/components.js';
import { typeExports } from './check/index.js';
import { writeNamespaceTypes } from './content-node.js';
import { ownMessagesType } from './library-messages.js';
import { librariesOf, libraries as findLibraries, libraryOf, modulesDir, ownLibrary, type Library } from './libraries.js';
import { appModule, isSelfReference, resolveImport, setAppAliases } from './fold-check.js';

export interface ProjectOptions {
  /** content module: collections for `<sn-resource src="content:…">` (`src/sinter.content.ts`, or `.js`); `false`: none */
  content?: false;
  /**
   * removed (the messages are a content namespace, `inlang()`: docs/messages.md); `false` is accepted and does nothing
   */
  messages?: string | false;
  /** OpenAPI specs (JSON or YAML, inside the root) that resources without `type` are matched against; deprecated: give each API its spec in `apis` */
  openapi?: string | string[];
  /**
   * The APIs the app calls (docs/apis.md): base URL, OpenAPI spec, request settings, and what each
   * endpoint returns. A path on a page (`src="/contacts"`, `data-sn-delete="billing:/invoices/{i.id}"`)
   * is relative to one of them, and must be an operation it declares.
   */
  apis?: Record<string, ApiOptions>;
  /** SN507 (`complex-expression`): `false` turns it off, `{ level: 'error' }` makes it an error; the limits are fixed */
  complexity?: false | { level?: 'warn' | 'error' };
  /**
   * The most rows and component instances a page expands at build time, in all (default 10,000: each costs about
   * 0.2 ms of compile, in the build and in the editor, which compiles on every edit). A list or tree that would cross
   * it renders in the browser, with warning SN536 at it.
   */
  expansionLimit?: number;
  /**
   * SN548: a warning at each alias whose value the compiler cannot follow, which makes the writes of the handlers it
   * reaches everything, and at each helper call whose result, held in state, makes handlers mark state they do not
   * write (docs/diagnostics.md#sn548-untraceable-writes). Off by default.
   */
  explainWrites?: boolean;
  /**
   * SN322: pages that must ship no JavaScript, by their paths relative to the root (`'about.html'`,
   * `'docs/**'`; `*` within one folder, `**` across folders), or `true` for every page. A matched page
   * that needs the runtime fails the build, `sinter check` and the editor; a pattern no page matches too.
   */
  static?: string[] | true;
  /**
   * Swaps (default off; docs/proposals/swap-navigation.md): a link to another page of the app fetches it and
   * swaps its body in, keeping the elements both pages name with `data-sn-permanent` (an audio player that
   * keeps playing). `<html data-sn-swap="off">` takes a page out, `data-sn-swap="off"` on a link takes the link out.
   */
  swap?: boolean;
  /**
   * Packages loaded on first call instead of with the page (docs/lazy.md): every import of one in the
   * app's modules gets async stubs that share one `import()`, so the package is a chunk of its own.
   * Only awaited calls of its exports work (SN324); component scripts that import it load with it.
   */
  lazy?: string[];
  /**
   * Component libraries (docs/libraries.md): packages that ship sinter components as source, in the
   * folder their package.json names (`"sinter": "./sinter"`). The app uses their public components
   * by name, and their helpers through a namespace (`export * as ui from '@acme/ui'`).
   */
  libraries?: string[];
  /**
   * Strict mode (docs/strict.md): warnings fail `vite build`, `sinter check` and pages in the dev
   * server, and runtime warnings show in the dev server's terminal and overlay. `allow` keeps codes
   * warnings, each with the reason: `{ allow: { SN504: 'the legacy API has no types' } }`.
   * `SINTER_STRICT=1` (or `0`) in the environment overrides it.
   */
  strict?: boolean | { allow?: Record<string, string> };
}

export { strictEnv, strictOf, type Strict } from './compiler/diagnostics.js';
export { modulesDir } from './libraries.js';

/** A path pattern of `static`: `**` any folders, `*` within one name, `?` one character. */
export function staticPattern(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*' && pattern[i + 1] === '*') { re += pattern[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += pattern[i + 2] === '/' ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Whether `file` must ship no JavaScript (`static`), and the patterns no page of `pages` matches. */
export function staticPages(root: string, option: ProjectOptions['static']) {
  const rel = (f: string) => relative(root, f).split(sep).join('/');
  const list = option === true ? null : (option ?? []).map((p) => ({ p, re: staticPattern(p.replace(/^\.\//, '')) }));
  return {
    has: (file: string) => list === null || list.some((x) => x.re.test(rel(file))),
    unmatched: (pages: string[]) => (list ?? []).filter((x) => !pages.some((f) => x.re.test(rel(f)))).map((x) => x.p),
  };
}

export interface Project {
  root: string;
  helpers: HelperManifest;
  /** absolute path of the helpers module, or null */
  helpersFile: string | null;
  /** absolute path of the content module, or null */
  contentFile: string | null;
  /** the actions module's functions and namespaces (same shape as helpers) */
  actions: HelperManifest;
  /** absolute path of the actions module, or null */
  actionsFile: string | null;
  /** root-relative URL of the config module (`/src/sinter.config.js`), or null */
  config: string | null;
  /**
   * the config module may change requests (request middleware, `header()`): resources are then
   * requested early by the early file, which hands a response over only for an unchanged request, never by a
   * `<link rel="preload">`, whose response the browser gives a later fetch whatever headers it adds
   */
  changesRequests: boolean;
  /** the config module may change responses (a request middleware other than `onUnauthorized`): no draw (docs/first-paint.md#the-draw) */
  changesResponses: boolean;
  /**
   * the config or early module, or an app module they import, may set a locale source (`configure({ locale })`): the
   * app sets the locale itself, so the page's `<html lang>` is not its locale (docs/expressions.md#built-in-formatters)
   */
  configuresLocale: boolean;
  /** root-relative URL of the early module (`/src/sinter.early.ts`), or null */
  early: string | null;
  /** the generated `src/sinter.components.d.ts` (written when a component has a script), or null */
  componentsTypes: string | null;
  /** absolute path of the types module, or null */
  types: string | null;
  /** reads a file only if it resolves inside the root, symlinks included */
  readFile: (path: string) => string;
  /** the files below a folder inside the root, at any depth (a `file:` glob): not `node_modules`, not dot-folders */
  listFiles: (dir: string) => string[];
  openapi: OpenApiSpec[];
  /** `apis`, resolved (their specs are in `openapi`), or null without `apis` */
  apis: ApisDef | null;
  /** problems loading the specs (SN307) and the APIs (SN329) */
  diagnostics: Diagnostic[];
  /** every component of the app (`src/components/<name>.html`) and the public ones of its libraries: `ComponentName`, the candidates of `<sn-component use>` */
  componentNames: string[];
  /** `libraries`: the component libraries, found */
  libraries: Library[];
  /** the `complexity` option, checked */
  complexity: ComplexityOptions;
  /** `explainWrites` */
  explainWrites: boolean;
  /** the app's modules every page loads (its helpers, actions, config and early modules), where the build reads what events they send */
  modules: string[];
  /** `expansionLimit`, checked, or undefined for the default */
  expansionLimit: number | undefined;
  /** `static`: the pages that must ship no JavaScript (SN322) */
  isStatic: (file: string) => boolean;
  /** `swap`: links swap the next page in */
  swap: boolean;
  /** `lazy`: the packages loaded on first call (docs/lazy.md) */
  lazy: string[];
  /** `strict`, checked, with `SINTER_STRICT` applied */
  strict: Strict;
}

// project() runs for every page and hook; a spec is parsed once per file and text, not each time (the docs are
// only read, so callers share one, and openapi.ts's per-doc caches carry over)
const specs = new Map<string, { text: string; doc: unknown }>();
function parseSpec(file: string, text: string): unknown {
  const hit = specs.get(file);
  if (hit?.text === text) return hit.doc;
  const doc = /\.json$/i.test(file) ? JSON.parse(text) : (createRequire(import.meta.url)('yaml') as typeof import('yaml')).parse(text);
  specs.set(file, { text, doc });
  return doc;
}

/** `sinter({ components })` is the option's old name */
export const COMPONENTS_RENAMED = 'sinter({ components }) is renamed to `libraries`: it lists component libraries, e.g. `libraries: [\'@acme/ui\']`';

/** options that are gone or renamed: each fails naming what replaces it */
export function retiredOptions(options: object): void {
  const o = options as Record<string, unknown>;
  if (o.components !== undefined) throw new Error(COMPONENTS_RENAMED);
  if (o.defaultApi !== undefined) throw new Error(defaultApiRenamed('sinter', o.defaultApi));
  for (const [k, file] of [['helpers', 'sinter.helpers'], ['actions', 'sinter.actions'], ['config', 'sinter.config'], ['early', 'sinter.early'], ['types', 'sinter.types']] as const) {
    if (o[k] !== undefined) throw new Error(`sinter({ ${k} }) is gone: the module is \`src/${file}.ts\` (or \`.js\`), in a component library \`fixtures/${file}.ts\` beside its fixture pages`);
  }
  if (typeof o.content === 'string') throw new Error('sinter({ content }) takes only `false`: the content module is `src/sinter.content.ts` (or `.js`)');
}

export function project(root: string, options: ProjectOptions = {}): Project {
  const find = (given: string | undefined, base: string, exts = ['.js', '.ts']): string | null => {
    const candidates = given ? [given] : exts.map((e) => base + e);
    for (const c of candidates) if (existsSync(resolve(root, c))) return c;
    return null;
  };
  // the component libraries: their files are read wherever they really are (a workspace link)
  const configFile = configFileOf(root);
  const appFound = findComponents(join(root, 'src', 'components'));
  const appComponents = appFound.names;
  retiredOptions(options);
  const libs = findLibraries(root, librariesOf(options.libraries), appComponents, configFile);
  let realRoot: string | undefined;
  const readFile = (path: string): string => {
    const real = realpathSync(path);
    realRoot ??= realpathSync(root);
    if (real !== realRoot && !real.startsWith(realRoot + sep) && !libraryOf(libs.libraries, real)) throw new Error(`outside the project root: ${path}`);
    return readFileSync(real, 'utf8');
  };
  /** below `dir`, inside the root: no `node_modules`, no folder whose name starts with a dot, no link out of the root */
  const listFiles = (dir: string): string[] => {
    realRoot ??= realpathSync(root);
    const out: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const f = `${d.replace(/[\\/]$/, '')}/${e.name}`;
        if (e.isDirectory()) { walk(f); continue; }
        if (e.isFile()) { out.push(f.split(sep).join('/')); continue; }
        // a link: listed when it resolves to a file inside the root (reading it checks again)
        if (e.isSymbolicLink()) {
          let real: string;
          try { real = realpathSync(f); } catch { continue; }
          if (real === realRoot || real.startsWith(realRoot + sep)) out.push(f.split(sep).join('/'));
        }
      }
    };
    const real = realpathSync(dir);
    if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new Error(`outside the project root: ${dir}`);
    walk(dir);
    return out;
  };
  const url = (rel: string) => '/' + rel.split(sep).join('/');

  const manifest = (given: string | undefined, base: string): [HelperManifest, string | null] => {
    const rel = find(given, base);
    const file = rel ? resolve(root, rel) : null;
    if (!rel || !file) return [{ module: null, names: [], namespaces: {} }, null];
    return [readHelperManifest(readFileSync(file, 'utf8'), {
      module: url(rel),
      file,
      readFile,
      // a library's modules: from the root (`/node_modules/@acme/ui/sinter/x.ts`), or by their path when outside it
      moduleOf: (f) => (libraryOf(libs.libraries, f) ? (f.startsWith(resolve(root) + sep) ? url(relative(root, f)) : f) : null),
      resolve: (spec, from) => {
        // a re-export of a configured library is followed like a relative one
        // and so is a package's import of itself by its name (a library's own repository)
        if (libs.libraries.some((l) => spec === l.name || spec.startsWith(l.name + '/')) || isSelfReference(spec, from)) return resolveImport(spec, from, root);
        if (!spec.startsWith('.')) return null;
        const b = resolve(dirname(from), spec);
        for (const q of [b, b.replace(/\.js$/, '.ts'), `${b}.js`, `${b}.ts`]) if (existsSync(q)) return q;
        return null;
      },
    }), file];
  };
  // the project modules are files at fixed names: `src/sinter.*`, or in a component library, beside its fixture pages
  const at = modulesDir(root);
  const [helpers, helpersFile] = manifest(undefined, `${at}/sinter.helpers`);
  const [actions, actionsFile] = manifest(undefined, `${at}/sinter.actions`);
  const contentRel = options.content === false ? null : find(undefined, `${at}/sinter.content`, ['.ts', '.js']);
  const configRel = find(undefined, `${at}/sinter.config`);
  const earlyRel = find(undefined, `${at}/sinter.early`);
  const typesRel = find(undefined, `${at}/sinter.types`, ['.ts', '.d.ts', '.js']);
  const openapi: OpenApiSpec[] = [];
  const diagnostics: Diagnostic[] = [...appFound.problems, ...libs.diagnostics];
  const loadSpec = (rel: string): number | null => {
    const file = resolve(root, rel);
    const fail = (why: string) => { diagnostics.push({ severity: 'error', code: 'SN307', message: `OpenAPI spec \`${rel}\` ${why}`, file, line: 1, col: 1 }); return null; };
    let text: string;
    try { text = readFile(file); } catch (e) { return fail(`cannot be read: ${(e as Error).message}`); }
    let doc: unknown;
    try { doc = parseSpec(file, text); } catch (e) {
      return fail(`is not valid ${/\.json$/i.test(file) ? 'JSON' : 'YAML'}: ${(e as Error).message.split('\n')[0]}`);
    }
    const d = doc as { openapi?: unknown; paths?: unknown } | null;
    if (!d || typeof d.openapi !== 'string' || !/^3\./.test(d.openapi) || typeof d.paths !== 'object') return fail('is not an OpenAPI 3 document (needs `openapi: 3.x` and `paths`)');
    openapi.push({ file, doc });
    return openapi.length - 1;
  };
  const listOf = (v: string | string[] | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  let apis: ApisDef | null = null;
  if (options.apis != null) {
    const r = resolveApis(options, (rel) => (typeof rel === 'string' ? loadSpec(rel) : null), openapi, configFile);
    diagnostics.push(...r.diagnostics);
    apis = r.apis;
  } else {
    for (const rel of listOf(options.openapi)) loadSpec(rel);
    if (options.openapi != null) {
      const file = configFileOf(root);
      diagnostics.push({ severity: 'warning', code: 'SN329', file, line: 1, col: 1,
        message: 'sinter({ openapi }) is deprecated: give the spec to an API, `sinter({ apis: { main: { openapi: … } } })`, and run `npx sinter migrate` (docs/apis.md)' });
    }
  }
  // the built-in messages are gone: the messages are a content namespace (`inlang()`, docs/messages.md)
  if (options.messages !== undefined && options.messages !== false) {
    const file = configFileOf(root);
    diagnostics.push({ severity: 'error', code: 'SN348', file, line: 1, col: 1,
      message: 'sinter({ messages }) is removed: the messages are a content namespace. Export `inlang()` from the content module, with `languages(({ root }) => inlangLocales(\'project.inlang\', root))` (`@tiaforge-ui/sinter/messages/content`), and remove the option; `npx sinter migrate --write` writes it (docs/messages.md)' });
  }
  // `Slot` is the type sinter generates for slots that pass data (`Slot<T>` in a component's props)
  const components = [...appComponents, ...libs.libraries.flatMap((l) => l.public)].sort();
  if (typesRel && components.length) {
    const file = resolve(root, typesRel);
    let exported: string[] = [];
    try { exported = typeExports(readFileSync(file, 'utf8')); } catch { /* unreadable: reported by the check */ }
    if (exported.includes('Slot')) diagnostics.push({ severity: 'error', code: 'SN331', message: 'the types module exports a type named `Slot`, which is sinter\'s: `Slot<T>` in a component\'s props declares a slot that passes `T` to its fill', file, line: 1, col: 1, hint: 'rename the type (`TimeSlot`, `SlotInfo`)' });
  }
  // a library's own repository: its messages' types, for the `m` its modules import
  const self = libs.libraries.find((l) => l.dir === root), words = self && ownMessagesType(self);
  if (words) writeNamespaceTypes(join(self!.folder, 'x'), { namespaces: new Map([['m', words]]) });
  return {
    root, helpers, helpersFile, contentFile: contentRel ? resolve(root, contentRel) : null, actions, actionsFile, readFile, listFiles, openapi, apis, diagnostics, complexity: complexityOf(options.complexity), expansionLimit: expansionLimitOf(options.expansionLimit), explainWrites: explainWritesOf(options.explainWrites), 
    isStatic: staticPages(root, options.static).has, swap: !!options.swap,
    lazy: lazyOf(options.lazy), strict: strictOf(options.strict),
    componentNames: components, libraries: libs.libraries,
    componentsTypes: writeComponentTypes(root, readFile, libs.libraries),
    config: configRel ? url(configRel) : null,
    changesRequests: configRel ? changesRequests(configSource(configRel, readFile(resolve(root, configRel))), resolve(root, configRel), root, readFile) : false,
    changesResponses: configRel ? changesResponses(configSource(configRel, readFile(resolve(root, configRel))), resolve(root, configRel), root, readFile) : false,
    configuresLocale: [configRel, earlyRel].some((rel) => !!rel && configuresLocale(resolve(root, rel), root, readFile)),
    early: earlyRel ? url(earlyRel) : null,
    modules: [helpersFile, actionsFile, configRel && resolve(root, configRel), earlyRel && resolve(root, earlyRel)].filter((f): f is string => !!f),
    types: typesRel ? resolve(root, typesRel) : null,
  };
}

/** One reach of the lazy packages per project: each helper module is scanned once for all its pages. */
const LAZY_REACH = new WeakMap<Project, ReturnType<typeof lazyHelpers>>();
/** The lazy packages' reach through the project's modules (`lazyHelpers`), kept with the project. */
export function lazyReachOf(p: Project): ReturnType<typeof lazyHelpers> {
  let lh = LAZY_REACH.get(p);
  if (!lh) LAZY_REACH.set(p, (lh = lazyHelpers(p.root, p.lazy, undefined, p.libraries)));
  return lh;
}

/**
 * What every compile of the project's pages takes from the project: its helpers, components, libraries, APIs, limits and
 * lazy packages, the same for `sinter check`, the editor, `sinter render` and the build. With `file`, a page: also what
 * only some pages take (`static`, `swap`). Each caller adds its own (`dev`, `check`, its reads, the content, the locale).
 */
export function compileOptionsOf(p: Project, file?: string) {
  return {
    root: p.root, helpers: p.helpers, actions: p.actions, config: p.config, readFile: p.readFile, listFiles: p.listFiles,
    openapi: p.openapi, apis: p.apis, complexity: p.complexity, ...(p.expansionLimit ? { expansionLimit: p.expansionLimit } : {}), ...(p.explainWrites ? { explainWrites: true } : {}),
    componentNames: p.componentNames, libraries: p.libraries, lazy: p.lazy,
    // what the events of a page's modules carry (src/event-senders.ts): the app's, its components' and its own scripts
    eventSenders: (entries: string[], inline: Array<{ name: string; text: string }>) => eventSenders([...p.modules, ...entries], p.root, inline),
    ...(p.lazy.length ? { lazyModule: lazyReachOf(p).reach } : {}),
    ...(file !== undefined && p.isStatic(file) ? { static: true, prerender: true } : {}),
    ...(file !== undefined && p.swap ? { swap: true } : {}),
    // the app sets its locale itself (`configure({ locale })`): the page's `<html lang>` is not its locale
    ...(p.configuresLocale ? { appLocale: true } : {}),
  } satisfies Partial<CompileOptions>;
}

/**
 * A page's options in `sinter check` and the editor: as the build compiles it (`pageOptions`, from the plugin in the Vite
 * config), with the content module for the collections' types; without the plugin, the project's options with what the
 * build's snapshot gives (`fallback`: the helpers with the content namespaces, the collections, the base language).
 * `component`: the file is a component's use (the editor's), compiled as no page. The caller adds its reads, the helpers
 * loaded in Node and `check: true`.
 */
export function checkPageOptionsOf(p: Project, file: string, pageOptions: PageOptions | null, fallback: { helpers: HelperManifest; content: Partial<CompileOptions>; locale: CompileOptions['locale'] | null }, component = false): CompileOptions {
  if (pageOptions) return { ...fallback.content, ...pageOptions(p, file, component) };
  // a component compiled through a use of its own is no page: none of a page's options (`static`), and a page's `swap`
  const own = component ? { ...compileOptionsOf(p), ...(p.swap ? { swap: true } : {}) } : compileOptionsOf(p, file);
  return { ...own, helpers: fallback.helpers, ...fallback.content, file, dev: false, ...(fallback.locale ? { locale: fallback.locale } : {}) };
}

/** What `check()` and `writeSupport()` take from the project, the same for `sinter check`, the editor and the build. */
export function checkOptionsOf(p: Project) {
  return { root: p.root, helpers: p.helpers, actions: p.actions, types: p.types, openapi: p.openapi, libraries: p.libraries, scripts: inlineScriptFiles(p), componentTypes: p.componentsTypes };
}

/** The component files with a top-level `<script>` (the app's and its libraries'): `sinter check` type-checks their scripts. */
export function inlineScriptFiles(p: Pick<Project, 'root' | 'componentNames' | 'libraries' | 'readFile'>): string[] {
  const at = (dir: string) => (n: string) => componentHtml(dir, n);
  const files = [...p.componentNames.filter((n) => !p.libraries.some((l) => l.public.includes(n))).map(at(join(p.root, 'src', 'components'))),
    ...p.libraries.flatMap((l) => [...l.public.map(at(join(l.folder, 'components'))), ...l.internal.map(at(join(l.folder, 'components', 'internal')))])];
  return files.filter((f): f is string => { if (!f) return false; try { return inlineScripts(p.readFile(f)).length > 0; } catch { return false; } });
}

/**
 * What the sinter plugin in a resolved Vite config offers the tools that read the project without building it: its
 * options, a page's source (a page in a language is its source), and `pageOptions`, the options the build compiles a
 * source page with: its language, URLs (`$site`, `$canonical`), content and namespaces' formatters as the build loaded
 * them. `sinter check` and the editor compile with it, so they report what the build does.
 */
export interface PluginApi {
  options?: ProjectOptions;
  source?(file: string): string;
  pageOptions?(p: Project, source: string, component?: boolean): CompileOptions;
}

/** A source page's compile options as the build has them (`PluginApi.pageOptions`). */
export type PageOptions = (p: Project, source: string, component?: boolean) => CompileOptions;

/**
 * The pages (HTML entries) and sinter plugin options from the root's Vite config, and the plugin's `pageOptions` (null
 * without the plugin). Without Vite or entries, `index.html` if it exists.
 */
export async function viteProject(root: string): Promise<{ pages: string[]; options: ProjectOptions; pageOptions: PageOptions | null }> {
  const fallback = () => (existsSync(resolve(root, 'index.html')) ? [resolve(root, 'index.html')] : []);
  let vite: typeof import('vite');
  try {
    vite = await import('vite');
  } catch {
    return { ...withOwnLibrary(root, { pages: fallback(), options: {} }), pageOptions: null };
  }
  const config = await vite.resolveConfig({ root, logLevel: 'silent' }, 'build', 'production');
  // its aliases, for the walks of the app's modules (the lazy packages' reach, prerendering) wherever the project is read
  setAppAliases(root, config.resolve.alias);
  const plugin = config.plugins.find((x) => x.name === 'sinter') as { api?: PluginApi } | undefined;
  // with `localePrefix`, the input is each page once per language: its source, once
  let pages = [...new Set(htmlInputs(buildInput(config.build)).map((f) => plugin?.api?.source?.(resolve(config.root, f)) ?? resolve(config.root, f)))];
  if (!pages.length) pages = fallback();
  const api = plugin?.api;
  return { ...withOwnLibrary(root, { pages, options: api?.options ?? {} }), pageOptions: api?.pageOptions ? (p, file, component) => api.pageOptions!(p, file, component) : null };
}

/**
 * A library's own repository (its package.json has `"sinter"`): it is configured as one of its
 * components' libraries, and without pages of a Vite config its fixture pages are the pages.
 */
function withOwnLibrary(root: string, p: { pages: string[]; options: ProjectOptions }): { pages: string[]; options: ProjectOptions } {
  const own = ownLibrary(root);
  if (!own) return p;
  const options = { ...p.options, libraries: [...new Set([...(p.options.libraries ?? []), own.name])] };
  const onlyIndex = p.pages.length === 1 && p.pages[0] === resolve(root, 'index.html') && own.pages.length;
  return { pages: p.pages.length && !onlyIndex ? p.pages : own.pages, options };
}

/** `expansionLimit`: a whole number of 1 or more */
export function expansionLimitOf(n: number | undefined): number | undefined {
  if (n === undefined) return undefined;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new Error(`sinter: expansionLimit: \`${String(n)}\` is not a whole number of 1 or more (the most rows and component instances a page expands at build time; default 10000)`);
  return n;
}

/** The `explainWrites` option: a boolean. */
export function explainWritesOf(v: unknown): boolean {
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new Error(`sinter({ explainWrites }): takes \`true\` or \`false\`, not ${JSON.stringify(v)}`);
  return v;
}

/** The `complexity` option, refused when it names an unknown limit or level, or a limit is not a number of 0 or more. */
/** The `complexity` option, checked: `false` turns SN507 off, `{ level: 'error' }` makes it an error; the limits are fixed. */
export function complexityOf(c: unknown): ComplexityOptions {
  if (c == null) return {};
  const bad = (m: string): never => { throw new Error(`sinter({ complexity }): ${m}`); };
  if (c === false) return { level: 'off' };
  if (typeof c !== 'object') bad('takes `false` (no SN507) or `{ level: \'error\' }`');
  for (const [k, v] of Object.entries(c as object)) {
    if ((COMPLEXITY_LIMITS as string[]).includes(k)) bad(`\`${k}\` is gone: the limits are fixed, so markup reads alike in every project (docs/expressions.md#what-belongs-in-markup)`);
    if (k !== 'level') bad(`\`${k}\` is not an option; it takes \`level\``);
    if (v === 'off') bad('`level: \'off\'` is `complexity: false`');
    if (v !== 'warn' && v !== 'error') bad(`\`level\` is \`'warn'\` or \`'error'\`, not \`${String(v)}\``);
  }
  return c as ComplexityOptions;
}

/** The `lazy` option, checked: package names (`openpgp`, `@scope/pkg`), not paths. */
export function lazyOf(list: unknown): string[] {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error('sinter({ lazy }): takes a list of package names, e.g. `lazy: [\'openpgp\']`');
  for (const x of list) {
    if (typeof x !== 'string' || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(x)) throw new Error(`sinter({ lazy }): \`${String(x)}\` is not a package name; list packages from node_modules, e.g. \`'openpgp'\` (a subpath such as \`openpgp/lightweight\` is covered by its package)`);
  }
  return [...new Set(list as string[])];
}

/** The names Vite finds its config by, in its order. */
export const VITE_CONFIGS = ['vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs', 'vite.config.cts', 'vite.config.cjs'];
/** The root's Vite config file (`vite.config.js` when there is none: where a diagnostic about the options points). */
export const configFileOf = (root: string): string => resolve(root, VITE_CONFIGS.find((f) => existsSync(resolve(root, f))) ?? 'vite.config.js');
/** A Vite config's build input (Rolldown's option, else Rollup's). */
export const buildInput = (build: unknown) => {
  const b = build as { rollupOptions?: { input?: unknown }; rolldownOptions?: { input?: unknown } } | undefined;
  return b?.rolldownOptions?.input ?? b?.rollupOptions?.input;
};
/** The HTML entries of a build input (a file, a list or a map of them), as written. */
export function htmlInputs(input: unknown): string[] {
  const list = typeof input === 'string' ? [input] : Array.isArray(input) ? input : input && typeof input === 'object' ? Object.values(input) : [];
  return (list as unknown[]).filter((f): f is string => typeof f === 'string' && f.endsWith('.html'));
}

/** The config module's source, refusing what is gone from it: `credentials()`, which `apis.<name>.credentials` does at build time */
function configSource(rel: string, source: string): string {
  if (/\bcredentials\s*\(/.test(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))) {
    throw new Error(`${rel}: \`credentials()\` is gone: the API sets it, \`sinter({ apis: { site: { credentials: 'include' } } })\` (or the API's own name), and early requests keep working`);
  }
  return source;
}

/**
 * The package's exports that are gone or renamed, as an app module imports them: what to write instead, or null.
 * (A missing export alone fails the build without naming its replacement.)
 */
export function retiredExport(source: string): string | null {
  if (/['"]@tiaforge-ui\/sinter\/components['"]/.test(source)) return '`@tiaforge-ui/sinter/components` is gone: a component\'s script extends its base from its own HTML (`import { TaskRingComponent } from \'./task-ring.html\'`), which imports `@tiaforge-ui/sinter/runtime/components` as compiled pages do';
  if (!/\bclearPersisted\b/.test(source) || !/['"]@tiaforge-ui\/sinter['"]/.test(source)) return null;
  return '`clearPersisted()` is renamed to `clearStored()`: it removes the page-load cache and the next-page data as well as the `data-sn-persist` values';
}

/**
 * Whether the module `file`, or an app module it imports (relative, root-absolute or through the app's aliases; not a
 * package), may set a locale source (`configure({ locale })`). Errs toward yes: a `locale` key in any object literal
 * (quoted or not), an assignment to a `.locale`, a `configure()` whose options are not an object literal of plain keys
 * (a spread, a computed key, a variable), and a module that cannot be read or parsed all count.
 */
export function configuresLocale(file: string, root: string, read: (file: string) => string = (f) => readFileSync(f, 'utf8'), seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  let ast: unknown;
  try { ast = parseModule(read(file), file); } catch { return true; }
  const imports: string[] = [], configures = new Set(['configure']);
  const keyName = (k: any) => (k?.type === 'Identifier' ? k.name : k?.type === 'Literal' ? String(k.value) : null);
  const plain = (o: any) => o?.type === 'ObjectExpression' && o.properties.every((p: any) => p.type === 'Property' && !p.computed);
  const sets = (n: any): boolean => {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(sets);
    switch (n.type) {
      case 'Property': if (!n.computed && keyName(n.key) === 'locale') return true; break;
      case 'AssignmentExpression': if (n.left?.type === 'MemberExpression' && (n.left.computed ? keyName(n.left.property) : n.left.property?.name) === 'locale') return true; break;
      case 'CallExpression': {
        const c = n.callee, name = c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property?.name : null;
        if (name && configures.has(name) && !n.arguments.every(plain)) return true;
        break;
      }
      case 'ImportDeclaration': case 'ExportAllDeclaration': case 'ExportNamedDeclaration': case 'ImportExpression':
        if (typeof n.source?.value === 'string' && n.importKind !== 'type' && n.exportKind !== 'type') imports.push(n.source.value);
        // `import { configure as setup } from '@tiaforge-ui/sinter'`
        for (const s of n.specifiers ?? []) if (keyName(s.imported) === 'configure') configures.add(s.local.name);
        break;
    }
    for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end' && k !== 'loc' && sets(n[k])) return true;
    return false;
  };
  if (sets(ast)) return true;
  return imports.some((spec) => {
    const target = appModule(spec, file, root);
    return !!target && !target.includes(`${sep}node_modules${sep}`) && configuresLocale(target, root, read, seen);
  });
}

/** Whether a config module may change requests (`configure({ request })`, `header()`): request-hooks.ts. Errs toward yes. */
export { changesRequests, changesResponses } from './request-hooks.js';
