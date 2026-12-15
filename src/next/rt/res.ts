// Resources (docs/proposals/next-backend.md §1.5). SIGNATURES ONLY: implemented by task 1.5 (res.ts, res-cache.ts)
// and 1.6 (res-pager.ts). See CONTRACT.md.
import type { Fn, Page } from './core.js';

const todo = (what: string): never => { throw new Error(`sinter: next/res ${what} is not implemented yet (task 1.5)`); };

/** A resource's state as bindings read it: `$.$r.<name>` is `data`, `$.$meta.<name>` is `meta`. */
export interface ResMeta {
  loading: boolean;
  error: unknown;
  /** the count `total` names in the response; absent without one */
  total?: number;
}

/** A resource at run time (what extensions and `instance(doc).resource(name)` see). */
export interface Res {
  name: string;
  /** the data, copy-on-write: a kept row compares by identity */
  data: any;
  meta: ResMeta;
  /** loads again now (the URL as it is now) */
  load(): Promise<void>;
}

/**
 * An extension of one resource (res-cache.ts `cache(…)`, res-pager.ts `pager(…)`, …): called once when the resource
 * is made, it hooks into it. Its shape inside is the extension tracks' (1.5, 1.6) to fix.
 */
export type ResExt = (r: Res, pg: Page) => void;

/** What the generator writes for a resource (from main's `ResourceDef`). */
export interface ResOpts {
  /** the dependency nodes of the URL and `when`: a mark that reaches them loads again if the URL changed */
  d?: number[];
  /** `when`: no request while false */
  w?: Fn;
  /** key fields (`ResourceDef.key`); absent: a single object */
  k?: string[];
  /** `select`: the path in the response where the data is */
  s?: string;
  /** `total`, `order` (`ResourceDef.total` / `order`) */
  t?: string;
  o?: string;
  /** empty, it is `[]` (`ResourceDef.ls`) */
  ls?: 1;
  /** low priority (`ResourceDef.lo`) */
  lo?: 1;
  /** extensions, in order */
  x?: ResExt[];
}

/**
 * Resource `name` of page `pg`: `url` (main's compiled `u`) gives the URL in the page scope. Made once per page (the
 * mount runs twice: the wire pass gets the same one back). Loads at once; marks `$r.<name>` / `$meta.<name>`
 * (`pg.ps.x`) when its data / meta change.
 */
export function resource(pg: Page, name: string, url: Fn, o: ResOpts): Res { return todo(`resource(${name})`); }
