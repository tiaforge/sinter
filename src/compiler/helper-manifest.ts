// A helpers module's export names, read statically (`readHelperManifest`), and the parser that reads them and other
// modules (`parseModule`: acorn, with TypeScript syntax for `.ts` files). index.ts exports both. A leaf: it imports none
// of the compiler's passes.
import * as acorn from 'acorn';
import { tsPlugin } from '@sveltejs/acorn-typescript';
import type { HelperManifest, HelperOrigin } from './types.js';

/**
 * Reads a helpers module's export names statically. `export * as m from './x.js'`
 * becomes a namespace whose members are read from `x.js` the same way. `export * from './y.js'`
 * re-exports (e.g. paraglide's message index) are followed, relative paths only.
 */
export function readHelperManifest(
  source: string,
  options: {
    module: string; file: string; readFile: (path: string) => string; resolve?: (spec: string, from: string) => string | null;
    /**
     * the specifier of a module inside a package the helpers re-export (a component library): members declared
     * past the package's entry are imported, checked for folding and for lazy packages, from their own module
     */
    moduleOf?: (file: string) => string | null;
  },
): HelperManifest {
  const manifest: HelperManifest = { module: options.module, names: [], namespaces: {} };
  const resolve = options.resolve ?? ((spec: string, from: string) => (spec.startsWith('.') ? joinPath(from, spec) : null));
  const read = (file: string): ModuleExports | null => {
    try { return exportsOf(options.readFile(file), file); } catch { return null; }
  };
  /** the module's own value exports plus those of its `export *` re-exports, transitively; `origin`: name → declaring file and name */
  const valueNames = (file: string, exports: ModuleExports, seen: Set<string>, origin?: Map<string, { file: string; name: string }>): string[] => {
    const names = new Set(exports.names);
    for (const n of exports.names) {
      if (origin?.has(n)) continue;
      const re = exports.named.get(n), at = re && re.spec.startsWith('.') ? resolve(re.spec, file) : null;
      origin?.set(n, at ? { file: at, name: re!.name } : { file, name: n });
    }
    for (const spec of exports.reexports) {
      const path = spec.startsWith('.') ? resolve(spec, file) : null;
      if (!path || seen.has(path)) continue;
      seen.add(path);
      const sub = read(path);
      if (sub) for (const n of valueNames(path, sub, seen, origin)) names.add(n);
    }
    return [...names].sort();
  };
  const top = exportsOf(source, options.file);
  const own = new Map<string, { file: string; name: string }>();
  manifest.names = valueNames(options.file, top, new Set([options.file]), own);
  const fromOf = (origin: Map<string, { file: string; name: string }>, file: string, spec: string) => {
    const from: Record<string, HelperOrigin> = {};
    for (const [n, o] of origin) if (o.file !== file) from[n] = { module: joinPath(spec, relPath(file, o.file)), name: o.name };
    return Object.keys(from).length ? from : null;
  };
  /** a package's members by their declaring modules, as `moduleOf` names them */
  const packageFrom = (origin: Map<string, { file: string; name: string }>, file: string, moduleOf: (f: string) => string | null) => {
    const from: Record<string, HelperOrigin> = {};
    for (const [n, o] of origin) { const m = o.file !== file ? moduleOf(o.file) : null; if (m) from[n] = { module: m, name: o.name }; }
    return Object.keys(from).length ? from : null;
  };
  const topFrom = fromOf(own, options.file, options.module);
  if (topFrom) manifest.from = topFrom;
  for (const [ns, spec] of top.namespaces) {
    const path = resolve(spec, options.file);
    const exports = path ? read(path) : null;
    const origin = new Map<string, { file: string; name: string }>();
    const members = path && exports ? valueNames(path, exports, new Set([path]), origin) : [];
    const modSpec = spec.startsWith('.') ? joinPath(options.module, spec) : spec;
    manifest.namespaces[ns] = { module: modSpec, members };
    // members declared in a re-exported module (a barrel such as paraglide's message index makes a
    // namespace object; importing past it keeps the early chunk to what it calls)
    const from = !path ? null : spec.startsWith('.') ? fromOf(origin, path, modSpec) : options.moduleOf ? packageFrom(origin, path, options.moduleOf) : null;
    if (from) manifest.namespaces[ns]!.from = from;
  }
  return manifest;
}

interface ModuleExports {
  /** value exports declared or listed in the module itself */
  names: string[];
  /** `export * as ns from 'spec'` */
  namespaces: Array<[string, string]>;
  /** `export * from 'spec'` */
  reexports: string[];
  /** `export { name as exported } from 'spec'`, by exported name */
  named: Map<string, { spec: string; name: string }>;
}

/** acorn extended with TypeScript syntax, for `.ts` helper and namespace modules (and the LSP's extract refactoring) */
let tsParser: typeof acorn.Parser | null = null;

export function parseModule(source: string, file: string): acorn.Program {
  const options: acorn.Options = { ecmaVersion: 'latest', sourceType: 'module' };
  if (!/\.[cm]?tsx?$/.test(file)) return acorn.parse(source, options);
  tsParser ??= acorn.Parser.extend(tsPlugin() as never);
  return tsParser.parse(source, options) as acorn.Program;
}

// the helpers and actions manifests are read for every page and hook: a module is parsed once per file and text
const exportsCache = new Map<string, { source: string; exports: ModuleExports }>();

/** Value exports only: type-only exports (`export type`, `export interface`, `export { type X }`) are skipped. */
function exportsOf(source: string, file: string): ModuleExports {
  const hit = exportsCache.get(file);
  if (hit?.source === source) return hit.exports;
  const exports = parseExports(source, file);
  exportsCache.set(file, { source, exports });
  return exports;
}

function parseExports(source: string, file: string): ModuleExports {
  const ast = parseModule(source, file);
  const names: string[] = [];
  const namespaces: Array<[string, string]> = [];
  const reexports: string[] = [];
  const named = new Map<string, { spec: string; name: string }>();
  const typeOnly = (n: unknown) => (n as { exportKind?: string }).exportKind === 'type';
  for (const st of ast.body) {
    if (typeOnly(st)) continue;
    if (st.type === 'ExportNamedDeclaration') {
      const d = st.declaration;
      if (d?.type === 'FunctionDeclaration' && d.id) names.push(d.id.name);
      else if (d?.type === 'ClassDeclaration' && d.id) names.push(d.id.name);
      else if ((d?.type as string) === 'TSEnumDeclaration') names.push((d as unknown as { id: { name: string } }).id.name);
      else if (d?.type === 'VariableDeclaration') {
        for (const v of d.declarations) if (v.id.type === 'Identifier') names.push(v.id.name);
      }
      for (const s of st.specifiers) {
        if (typeOnly(s)) continue;
        const exported = s.exported.type === 'Identifier' ? s.exported.name : String(s.exported.value);
        if (exported !== 'default') names.push(exported);
        const local = s.local.type === 'Identifier' ? s.local.name : String(s.local.value);
        if (st.source && exported !== 'default' && local !== 'default') named.set(exported, { spec: String(st.source.value), name: local });
      }
    } else if (st.type === 'ExportAllDeclaration' && st.exported) {
      const ns = st.exported.type === 'Identifier' ? st.exported.name : String(st.exported.value);
      namespaces.push([ns, String(st.source.value)]);
    } else if (st.type === 'ExportAllDeclaration') {
      reexports.push(String(st.source.value));
    }
  }
  return { names: [...new Set(names)].sort(), namespaces, reexports, named };
}

/** `to` relative to the directory of `from` (both absolute, `/`-separated), as `./x.js` or `../y/x.js` */
function relPath(from: string, to: string): string {
  const a = from.split('/').slice(0, -1), b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.length - i;
  return (up ? '../'.repeat(up) : './') + b.slice(i).join('/');
}

function joinPath(from: string, spec: string): string {
  const dir = from.slice(0, from.lastIndexOf('/') + 1);
  const out: string[] = [];
  for (const seg of (dir + spec).split('/')) {
    if (seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/');
}
