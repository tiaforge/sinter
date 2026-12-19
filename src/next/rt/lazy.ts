// Lazy packages, lazy component scripts and lets that wait for a lazy helper module, on the next back end (docs/lazy.md;
// main's src/lazy.ts and src/lets.ts, the same behaviour). Imported only by pages that use one of them, and by the
// loader modules the build generates for a lazy package (`/@sinter/lazy/<package>.js`, which import
// `@tiaforge-ui/sinter/runtime/lazy`: under the next back end, this module). Each loader is one cached `import()`; the
// build makes every dynamic import a chunk of its own, never part of the first-render script (src/next/build/plugin.ts).
//
// Lets: a `data-sn-let` entry or a prop that calls a helper of a module reaching a lazy package compiles to
// `$.$w(() => …)`, the helper read as `$.$z(index, name)`. Until the module has arrived the value is `undefined`; its
// arrival marks `$lz.<index>`, a dependency of every let that waits for it. A failed load takes the unhandled-error
// path, once.
import { mark, type Fn, type Page } from './core.js';
import { SinterError } from './req.js';
import { unhandled } from './fail.js';

/** loads running (render() waits for them: its `busy`) */
export const L = { b: 0 };

/**
 * A loader: `load()` imports once and caches the module; a failed load is not cached, so the next call tries again,
 * and it rejects with an `$error` (`loadError`). `file`: the chunk's URL relative to `base`, or null when not known:
 * then the one the browser names in its error (`failed`; the build gives the package's loader none).
 */
export function lazy<M>(load: () => Promise<M>, file?: string | null, base?: string): () => Promise<M> {
  let p: Promise<M> | null = null;
  // (a relative URL, `./x.js`, is the chunk's: anything else is no URL)
  const url = file && file[0] == '.' && base ? new URL(file, base).href : null;
  return () => (p ??= load().catch(async (e: unknown) => {
    p = null;
    throw await loadError(e, url ?? failed(e));
  }));
}

/**
 * A component script, or a helper module, that loads with lazy packages: the module and the packages' loaders at
 * once; resolves to the module (`l` marks such a loader for components.ts; `u` reports its failure).
 */
export function later(load: () => Promise<unknown>, pkgs: Array<() => Promise<unknown>>, file?: string | null, base?: string): (() => Promise<unknown>) & { l: 1; u: (e: unknown, el: Element) => void } {
  return Object.assign(lazy(() => Promise.all([load(), ...pkgs.map((p) => p())]).then(([m]) => m), file, base), {
    l: 1 as const, u: (e: unknown, el: Element) => unhandled(e as SinterError, el),
  });
}

/**
 * The module a failed `import()` could not load, as the browser names it (Chromium, Firefox: `… dynamically imported
 * module: <url>`), else null.
 */
export const failed = (e: unknown): string | null => e instanceof TypeError ? /dynamically imported module: (\S+)/.exec(e.message)?.[1] ?? null : null;

/** The `$error` of a failed load: stale (a 404 or 410, or a host's HTML page), the network, or what the module threw. */
export async function loadError(e: unknown, url: string | null): Promise<SinterError> {
  if (e instanceof SinterError) return e;
  const said = e instanceof Error ? e.message : String(e);
  if (url) {
    let r: Response;
    try { r = await fetch(url, { cache: 'no-store' }); } catch { return new SinterError(0, null, `could not load ${url}: the network failed`, null); }
    const type = r.headers.get('content-type') ?? '';
    if (r.status == 404 || r.status == 410 || (r.ok && !/javascript|ecmascript/i.test(type))) return new SinterError(null, null, 'this page is out of date: reload it', null, true);
    if (!r.ok) return new SinterError(r.status, null, `could not load ${url}: ${r.status}`, null);
  }
  return new SinterError(null, e, said, said || null);
}

/** thrown by `$z` while a lazy helper module is on its way: the let is `undefined` until then */
const WAIT = Symbol();

/**
 * The page's lets that wait (`$.$w`, `$.$z`): `lm[i]` loads helper module `i` (main's `IR.lm` functions). Once per
 * page (the mount's second pass finds them).
 */
export function lets(pg: Page, lm: Fn[]): void {
  const $ = pg.$;
  if ($.$z) return;
  /** the module once it has arrived, 1 while it loads, 2 after it failed */
  const mods: unknown[] = [];
  $.$w = (f: () => unknown) => {
    try { return f(); } catch (err) { if (err !== WAIT) throw err; return undefined; }
  };
  $.$z = (i: number, name: string) => {
    const m = mods[i];
    if (m && typeof m == 'object') return (m as Record<string, unknown>)[name];
    if (m == null) {
      mods[i] = 1;
      L.b++;
      Promise.resolve().then(() => lm[i]!(null)).then(
        (v) => { mods[i] = v ?? {}; const n = pg.ps.x['$lz.' + i]; if (n != null) mark(pg, n); },
        async (e) => { mods[i] = 2; if (!pg.x) unhandled(await loadError(e, null), pg.n as unknown as EventTarget); },
      ).finally(() => { L.b--; });
    }
    throw WAIT;
  };
}
