// Vite's HTML step (`vite:build-html`) looks for each page's entry chunk with `Object.values(bundle).find(…)`: every page
// reads every file of the bundle, so its time grows with the square of the pages (Vite 8.3.5, 10,000 pages: over a minute).
// The step is given a view of the bundle instead: it reads every file by its name, as in the bundle, and what
// `Object.values` lists is only the entry chunks of the pages not written yet, in the pages' order, so the one it looks for
// is first or near it. The files are on the view's prototype: names of its own, enumerable or not, are gone through in each
// `Object.values`, which costs what the search did.
//
// Only for a build whose HTML hooks are sinter's own and Vite's (vite.ts, `htmlSkip`): another plugin's hook is given the
// bundle too, and might list its files. sinter's own hooks take the bundle itself (`real`). `SN_HTML_SEARCH=0` turns it off.
import { normalize, posix } from 'node:path';

type Chunk = { type: string; fileName: string; isEntry?: boolean; facadeModuleId?: string | null };
type Bundle = Record<string, unknown>;
type Hook = (this: unknown, options: unknown, bundle: Bundle, isWrite: boolean) => unknown;

/** the search as Vite writes it: a version without it needs no view */
const SEARCH = 'Object.values(bundle).find(';

export interface HtmlSearch {
  /** the bundle behind the view a hook was given (or the bundle it was given) */
  real<T>(bundle: T): T;
  /** a page's HTML is being written: its chunk is found, and leaves the list */
  found(page: string): void;
}

const norm = (id: string) => posix.normalize(id.replace(/\\/g, '/'));

/** Gives `plugin` (`vite:build-html`) the view in its `generateBundle`; null when it does not search as above. */
export function indexHtmlSearch(plugin: { generateBundle?: unknown } | undefined, order: () => readonly string[]): HtmlSearch | null {
  const hook = plugin?.generateBundle as Hook | { handler: Hook } | undefined;
  const run = typeof hook === 'function' ? hook : hook?.handler;
  if (!plugin || !run || !String(run).includes(SEARCH)) return null;
  const views = new WeakMap<object, Bundle>();
  /** the bundle as the step sees it while it runs: its files on the prototype, the chunks left its elements */
  let view: Record<string | number, unknown> | null = null;
  /** by page, its chunk's element in the view */
  const element = new Map<string, number>();
  /** the chunks of the pages written */
  let written: string[] = [];
  const wrapped: Hook = async function (options, bundle, isWrite) {
    const at = new Map(order().map((f, i) => [norm(normalize(f)), i]));
    // (a file named as an array's element would be taken for one)
    if (Object.keys(bundle).some((f) => /^\d+$/.test(f))) return run.call(this, options, bundle, isWrite);
    const mine: Bundle = Object.create({ ...bundle });
    view = mine;
    written = [];
    const entries = (Object.values(bundle) as Chunk[]).filter((c) => c.type === 'chunk' && c.isEntry && c.facadeModuleId && /\.html?$/i.test(c.facadeModuleId)).map((c) => { const id = norm(c.facadeModuleId!); return { id, c, place: at.get(id) ?? at.size }; });
    for (const { id, c } of entries.sort((a, b) => a.place - b.place)) if (!element.has(id)) { mine[element.size] = c; element.set(id, element.size); }
    views.set(mine, bundle);
    try { return await run.call(this, options, mine, isWrite); } finally {
      // it removes the entry chunks it wrote into the pages, once every page is written (`found` made them the view's own)
      if (!element.size) for (const f of written) if (!Object.prototype.hasOwnProperty.call(mine, f)) delete bundle[f];
      view = null;
      element.clear();
    }
  };
  plugin.generateBundle = typeof hook === 'function' ? wrapped : { ...(hook as object), handler: wrapped };
  return {
    real: (bundle) => (bundle && typeof bundle === 'object' ? (views.get(bundle) as typeof bundle | undefined) ?? bundle : bundle),
    found(page) {
      const id = norm(page), i = view ? element.get(id) : undefined;
      if (!view || i === undefined) return;
      written.push((view[i] as Chunk).fileName);
      delete view[i];
      element.delete(id);
      if (!element.size) for (const f of written) Object.defineProperty(view, f, { value: view[f], enumerable: false, configurable: true, writable: true });
    },
  };
}
