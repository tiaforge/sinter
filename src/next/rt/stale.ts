// An app module's own `import()` on the next back end (main's call.ts, docs/lazy.md): a chunk that did not load is asked
// for again (lazy.ts `loadError`), so a page a deploy left behind is a stale page (`$error.stale`), not a network error.
// The browser names the module it could not load (Chromium, Firefox). The build wraps each `import()` of an app module in
// the first-render and rest scripts in `imp` (build/stale.ts): a page whose app code has none carries none of this.
import { loadError } from './lazy.js';

/** `import()`'s promise, its failure to load a module as lazy.ts reports a lazy package's. */
export const imp = <M>(p: Promise<M>): Promise<M> => p.catch(async (e: unknown) => {
  const url = e instanceof TypeError ? /dynamically imported module: (\S+)/.exec(e.message)?.[1] : null;
  throw url ? await loadError(e, url) : e;
});
