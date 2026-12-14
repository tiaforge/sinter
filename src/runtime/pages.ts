// The query parameters a paginated resource sends for a page: shared by the pager, the early file
// and the compiler (preloads, sinter-embed.json), so all of them write the same request.
import type { Paginate } from '../ir.js';

type Cfg = Omit<Paginate, 'cursor' | 'start'>;
type Dir = 'first' | 'prev' | 'next' | 'last';
/** a lean page's build flag `pgkey`: its pagers are all numbered (no direction, no keyset); off elsewhere */
const numberedOnly = () => !!(globalThis as { __snNo_pgkey?: boolean }).__snNo_pgkey;

/** the page size, and the direction where the mode has one */
export function base(cfg: Cfg, dir: Dir | null, size = cfg.size): Record<string, string> {
  const p: Record<string, string> = { [cfg.sizeParam]: String(size) };
  if (!numberedOnly() && dir) p[cfg.directionParam] = cfg.directionValues?.[dir] ?? dir;
  return p;
}

/**
 * Page `n` (1-based) by number: a numbered list sends `params.page`, or with `numbered: 'offset'`
 * the number of items to skip; keyset (with `params.offset`) sends the skip with the `first` direction.
 */
export function pageParams(cfg: Cfg, n: number): Record<string, string> {
  if (numberedOnly() || cfg.mode === 'numbered') return cfg.skipParam ? { [cfg.skipParam]: String((n - 1) * cfg.size), ...base(cfg, null) } : { [cfg.pageParam]: String(n), ...base(cfg, null) };
  return { [cfg.skipParam!]: String((n - 1) * cfg.size), ...base(cfg, 'first') };
}

/**
 * The query parameters of the first page, as the pager sends them on the first load (and after a
 * `src` change); with `model` (paginate), the page the URL names (`pageParams`) from page 2 on.
 */
export function firstParams(cfg: Cfg): Record<string, string> {
  return numberedOnly() || cfg.mode === 'numbered' ? pageParams(cfg, 1) : base(cfg, 'first');
}

/** a `model` (paginate) parameter as a page: a whole number from 1 (`"3"`, `3`), anything else page 1 */
export function toPage(v: unknown): number {
  const n = typeof v == 'number' ? Math.floor(v) : Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
