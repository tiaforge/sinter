// Lazy packages and lazy component scripts, the runtime side (docs/lazy.md): one cached `import()`
// per package or script. A failed load is not cached, so the next call tries again, and it is
// reported as an `$error`: when the build gave the chunk's URL, the URL is requested again to tell a
// stale page (a deploy removed the chunk: `stale`) from the network (`status: 0`) and from a module
// that threw (`status: null`). The build side is `lazy-build.ts`.
import { SinterError } from './runtime/config.js';

/**
 * A loader: `load()` imports once and caches the module. `file`: the chunk's URL relative to `base`
 * (the loader's own module), or null when it is not known (dev).
 */
export function lazy<M>(load: () => Promise<M>, file: string | null, base: string): () => Promise<M> {
  let p: Promise<M> | null = null;
  // the build writes a relative URL (`./x.js`) over its mark; anything else is no URL. (The runtime holds no copy
  // of the mark itself, which a minifier could turn into something the build's patch would match.)
  const url = file && file[0] == '.' ? new URL(file, base).href : null;
  return () => (p ??= load().catch(async (e: unknown) => {
    p = null;
    throw await loadError(e, url);
  }));
}

/**
 * A component script that loads with lazy packages (docs/lazy.md): the script's module and the
 * packages' loaders, at once; resolves to the class. The components feature starts the instance
 * once it has it (`l` marks such a loader).
 */
export function later(load: () => Promise<unknown>, pkgs: Array<() => Promise<unknown>>, file: string | null, base: string): (() => Promise<unknown>) & { l: 1 } {
  return Object.assign(lazy(() => Promise.all([load(), ...pkgs.map((p) => p())]).then(([m]) => m), file, base), { l: 1 as const });
}

/** The `$error` of a failed load: stale (a 404 or 410, or a host's HTML page), the network, or what the module threw. */
export async function loadError(e: unknown, url: string | null): Promise<SinterError> {
  if (e instanceof SinterError) return e;
  // (a classic script's loader names the file it could not load)
  url = (e as { url?: string } | null)?.url ?? url;
  const said = e instanceof Error ? e.message : String(e);
  if (url) {
    let r: Response;
    try { r = await fetch(url, { cache: 'no-store' }); } catch { return new SinterError(0, null, `could not load ${url}: the network failed`, null); }
    const type = r.headers.get('content-type') ?? '';
    if (r.status == 404 || r.status == 410 || (r.ok && !/javascript|ecmascript/i.test(type))) {
      return new SinterError(null, null, 'this page is out of date: reload it', null, true);
    }
    if (!r.ok) return new SinterError(r.status, null, `could not load ${url}: ${r.status}`, null);
  }
  return new SinterError(null, e, said, said || null);
}
