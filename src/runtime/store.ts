// The store's types (a resource as the app sees it: src/index.ts `Resource`) and the helpers the runtime's store
// shares (src/lean/rt.ts): a resource holds a base (what the server last confirmed) and ordered optimistic layers;
// readers see base + layers.
import { BAD_KEY } from './keys.js';

export type Change<T = any> =
  | { resource: string; op: 'upsert'; item: T }
  | { resource: string; op: 'merge'; key: string; fields: Partial<T> }
  | { resource: string; op: 'remove'; key: string }
  | { resource: string; op: 'refresh' };

export type Op =
  | { op: 'upsert'; item: any }
  | { op: 'merge'; key: string; fields: any }
  | { op: 'remove'; key: string };

export interface Meta {
  loading: boolean;
  /** as `$error`: `message` is the server's words, else the HTTP status; `detail` the server's words or null */
  error: { status: number | null; body: unknown; message: string; detail: string | null } | null;
  /** when the server last answered, as a `Date` (like `$now`); null before the first load */
  loadedAt: Date | null;
  total: number | null;
  /** the server-event stream(s) feeding this resource: null when none does, else the worst state among them */
  live: 'connecting' | 'open' | 'retrying' | null;
  page?: number | null;
  pages?: number | null;
  from?: number | null;
  to?: number | null;
  hasPrev?: boolean;
  hasNext?: boolean;
}

export interface ResourceOptions {
  key: string[] | null;
  order: string | null;
  locale?: () => string | undefined;
  warn?: (code: number, ...args: unknown[]) => void;
  /** applied to every stored item (dev builds freeze them) */
  prep?: <T>(item: T) => T;
  /** hand out frozen lists (dev builds) */
  freeze?: boolean;
  /** a single-object resource the build knows is a list (a list of strings has no key): empty, it reads `[]`, not null */
  list?: 1;
}

/** The public store handle (`app.resource(name)`), plus the hooks loaders and features use. */
export interface Resource<T extends object = any> {
  readonly name: string;
  readonly meta: Meta;
  readonly key: string[] | null;
  readonly isCollection: boolean;
  get(key: string | T): T | undefined;
  has(key: string | T): boolean;
  all(): readonly T[];
  /** what expressions see: the ordered array, or the single object (null when absent; `[]` for a list without `key`) */
  value(): readonly T[] | T | null;
  replace(items: T[] | T | null): void;
  upsert(item: T): void;
  merge(key: string | T, fields: Partial<T>): void;
  remove(key: string | T): void;
  /** `hint`: a server event's payload; an `each` resource reloads only the source it names */
  refresh(hint?: object): Promise<void>;
  subscribe(fn: (change: Change<T>) => void): () => void;
  keyOf(item: string | T): string;
  /**
   * Loads in flight: writes made while a load runs are replayed on top of its response,
   * so a stale response cannot undo them. `startLoad` returns a mark for `endLoad`.
   */
  startLoad(): number;
  endLoad(mark: number, loaded: boolean): void;
  addLayer(ops: Op[]): number;
  /** optimistic layers whose request has not settled (tests; markup reads an element's own `aria-busy`) */
  waiting(): number;
  /** the rollback: the layer's changes are gone */
  dropLayer(id: number): void;
  /** the request succeeded: the layer goes into the base, in order (after the older layers settle) */
  commitLayer(id: number): void;
  setTotal(total: number | null): void;
  /** what the server last confirmed, without optimistic layers (in arrival order) */
  base(): { items: T[] | T | null; total: number | null };
  /** while set, upsert/merge/remove are recorded instead of applied */
  recording: Op[] | null;
  loader: { refresh(hint?: object): Promise<void>; url?(): string | null } | null;
  onDirty(what: 'data' | 'meta'): void;
}

/** The value at the dotted `path` inside `body` (`a.b`), undefined past a missing step; `body` itself for no path. */
export const pick = (path: string | null | undefined, body: unknown): any => (path ? path.split('.').reduce((x: any, k) => x?.[k], body) : body);

/** Copies own enumerable fields, dropping keys that could pollute prototypes. */
export function clean<T>(obj: T): T {
  if (!obj || typeof obj != 'object' || Array.isArray(obj)) return obj;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) if (!BAD_KEY.test(k)) out[k] = (obj as Record<string, unknown>)[k];
  return out as T;
}

/** One collator per locale: constructing one is costly in some engines. */
const collators = new Map<string, Intl.Collator>();
export const collator = (l = '') => collators.get(l) ?? (collators.set(l, new Intl.Collator(l || undefined, { numeric: true })), collators.get(l)!);
