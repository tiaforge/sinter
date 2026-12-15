// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's pagination (sinter's paginate.ts, its pager as it is): imported only by pages with a paginated
// resource, whose resource options carry it as `pager`. Keyset, numbered and append lists, moved by `page()`; with
// `model` the URL is the single source: `page()` writes the parameter and the pager follows it.
import { sub, X, SinterError, tell } from './rt.js';
import { withParams } from '../runtime/url.js';
import { base, firstParams, pageParams, toPage } from '../runtime/pages.js';

export const pager = {
  toPage,
  /**
   * one resource's pager. `l`: what it needs of the resource: `$`, `o` (its def), `meta`, `all()` (its items),
   * `load(move)`, `url()` (null while `when` is false), `busy()` (a load running), `failed(error)`
   */
  make(l) {
    const cfg = l.o.paginate, m = l.meta;
    // (`pgfree` on: every pager of the page follows the URL, `model`, and none moves by itself: no `move`, nothing of it)
    let move = globalThis.__snNo_pgfree ? null : { dir: cfg.mode === 'numbered' ? 'page' : 'first', page: 1, params: firstParams(cfg), from: null, to: null };
    let requested = 1, failed = false;
    const param = () => toPage(l.$.$url[cfg.model]);
    const at = (n) => ({ dir: 'page', page: n, params: pageParams(cfg, n), from: null, to: null });
    const write = (n, kind) => X.loc.set(cfg.model, n > 1 ? '' + n : null, kind);
    const pageOf = (target, from, pages) => {
      if (target == 'last' && pages == null) { globalThis.__snNo_dev && globalThis.__snNo_env || tell(30, [l.o.name], () => globalThis.__snNo_env || console.warn(`sinter: page(${l.o.name}, 'last') needs a known total`)); return null; }
      return Math.max(1, Math.floor(typeof target == 'number' ? target : target == 'first' ? 1 : target == 'prev' ? from - 1 : target == 'next' ? from + 1 : pages));
    };
    const toUrl = (target) => {
      if (globalThis.__snNo_pgmodel || l.url() == null) return;
      const from = failed ? m.page ?? 1 : requested, pages = m.pages ?? null;
      if (target == 'prev' ? from <= 1 : target == 'next' && (pages != null ? from >= pages : l.busy() || !m.hasNext)) return;
      let n = pageOf(target, from, pages);
      if (n == null) return;
      if (pages != null) n = Math.min(n, pages);
      if (n == requested && n == param()) { if (failed) l.load(at(n)); return; }
      write(n, 4);
    };
    return {
      /** after each load: whether it failed */
      settled(ok) { failed = !ok; },
      reset(why = 2) {
        if (globalThis.__snNo_pgmodel || (!globalThis.__snNo_pgfree && !cfg.model)) {
          move = cfg.mode === 'numbered' ? at(1) : { dir: 'first', page: 1, params: firstParams(cfg), from: null, to: null };
          return;
        }
        // the first URL after mount restores the URL's page, Back and Forward load it; any other change of the
        // resource's URL (a filter) starts at page 1, a replace
        const fresh = why == 2 && !X.loc?.back;
        if (fresh && param() > 1) write(1, 1);
        move = at(fresh ? 1 : param());
      },
      follow(n) {
        if ((globalThis.__snNo_pgfree || cfg.model) && l.url() != null && n != requested) l.load(at(n));
      },
      current() {
        if (!globalThis.__snNo_pgmodel && (globalThis.__snNo_pgfree || cfg.model)) return at(param());
        if (!globalThis.__snNo_pgappend && cfg.mode === 'append' && move.dir !== 'first') {
          // a reload reloads everything loaded so far in one request
          return { dir: 'all', page: 1, params: base(cfg, 'first', Math.max(cfg.size, l.all().length)), from: null, to: null };
        }
        return move;
      },
      /** the request URL of move `mv` */
      request(u, mv) {
        if (globalThis.__snNo_pgfree || cfg.model) requested = mv.page;
        return withParams(u, mv.params);
      },
      appends: (mv) => !globalThis.__snNo_pgappend && cfg.mode === 'append' && mv?.dir === 'next',
      go(target) {
        const why = typeof target == 'number'
          ? !globalThis.__snNo_pgkey && cfg.mode != 'numbered' && !cfg.skipParam && 'keyset pagination cannot jump to a page number; add `jump: true` to paginate'
          : !['first', 'prev', 'next', 'last'].includes(target) && 'not a direction';
        if (why) {
          const e = new SinterError(null, target, `page(${l.o.name}, ${JSON.stringify(target)}): ${why}`);
          console.warn('sinter: ' + e.message);
          return l.failed(e);
        }
        // (a page whose pagers all follow the URL: only that)
        if (globalThis.__snNo_pgfree || cfg.model) return toUrl(target);
        if (target == 'prev' ? !m.hasPrev : target == 'next' && !m.hasNext) return;
        const items = l.all();
        const cursor = (item) => {
          if (l.o.cursor == null || item === undefined) return {};
          const out = {}, c = l.o.cursor(sub(l.$, { $p: item }));
          // like a URL template's query parameters: null and undefined fields are left out
          for (const [k, v] of Object.entries(c ?? {})) if (v != null) out[k] = String(v);
          return out;
        };
        const from = m.from ?? null, to = m.to ?? null;
        let mv;
        if (cfg.mode === 'numbered') {
          const n = pageOf(target, m.page ?? 1, m.pages ?? null);
          if (n == null) return;
          mv = { dir: 'page', page: n, params: pageParams(cfg, n), from, to };
        } else if (typeof target === 'number') {
          // the server skips (n - 1) pages; prev and next continue by cursor from there
          let n = pageOf(target, 1, null);
          if (m.pages != null) n = Math.min(n, m.pages);
          mv = { dir: 'page', page: n, params: pageParams(cfg, n), from, to };
        } else {
          if (cfg.mode === 'append' && target !== 'next') return;
          const c = target === 'next' ? cursor(items[items.length - 1]) : target === 'prev' ? cursor(items[0]) : {};
          mv = { dir: target, page: 1, params: { ...c, ...base(cfg, target) }, from, to };
        }
        l.load(mv);
      },
      /** sinter's `received`: the items' positions and whether there is more either way, into `meta` */
      received(items, total, mo, more) {
        if (!globalThis.__snNo_pgfree && mo.dir !== 'all') move = mo;
        const n = items.length, size = cfg.size, full = more ?? n >= size;
        const pages = total != null ? Math.max(1, Math.ceil(total / size)) : null;
        let from = null, to = null, hasPrev = false, hasNext = false;
        if (mo.dir == 'page') {
          from = n ? (mo.page - 1) * size + 1 : 0;
          to = n ? from + n - 1 : 0;
          hasPrev = mo.page > 1;
          hasNext = more ?? (pages != null ? mo.page < pages : full);
          m.page = mo.page;
        } else if (globalThis.__snNo_pgkey) ; else if (mo.dir == 'first') { from = n ? 1 : 0; to = n; hasNext = full; }
        else if (mo.dir == 'all') { from = n ? 1 : 0; to = n; hasNext = more ?? m.hasNext ?? full; }
        else if (mo.dir == 'next') {
          if (cfg.mode === 'append') { const all = l.all().length; from = all ? 1 : 0; to = all; hasNext = full; }
          else { from = n && mo.to != null ? mo.to + 1 : n ? null : 0; to = n ? (from != null ? from + n - 1 : null) : 0; hasPrev = true; hasNext = full; }
        } else if (mo.dir == 'prev') {
          hasNext = true;
          if (!full) { from = n ? 1 : 0; to = n; }
          else { to = mo.from != null ? mo.from - 1 : null; from = to != null ? to - n + 1 : null; hasPrev = more ?? (from == null || from > 1); }
        } else {
          if (total != null) { to = total; from = total - n + 1; hasPrev = from > 1; }
          else hasPrev = full;
        }
        // keyset with jumps: the page that holds the last item shown
        if (!globalThis.__snNo_pgkey && cfg.skipParam && mo.dir !== 'page') m.page = to != null ? Math.max(1, Math.ceil(to / size)) : null;
        Object.assign(m, { pages, from, to, hasPrev, hasNext });
      },
    };
  },
};
