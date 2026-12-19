// Embedded data (docs/first-paint.md#embedded-data; main's loader `start()`): a resource whose data the served page
// carries, `<script type="application/json" data-sn-resource="<name>" data-sn="<id>">` in `<head>` (a server fills the
// placeholders of `sinter({ embed: true })`, or the page has the data itself). The extension stores it as the
// resource is made, in the mount's paint pass, as a load that worked (select, keys, order, total, loaded; then
// the extensions' `ok`, so `then` and a pager's meta hear it; the page-load cache, after it, sees it loaded) and sets
// the resource's URL to the one it stands for: res.ts's first load then finds the URL unchanged and sends nothing. Ignored, so the page requests
// it as usual: a placeholder that is empty or blank (the server did not fill it), JSON that does not parse (warned),
// one outside `<head>` (not found: an injected element cannot pose as the server's), `when` false, and the signed-out
// answer of an operation whose token is optional while a token is stored (`si`, req-token.ts: the page requests it
// with the token). Last in the resource's extensions but the page-load cache's: the others hook in before it stores.
import type { Page } from './core.js';
import { now } from './env.js';
import { at, sort, type ResExt } from './res.js';

/** The extension: `id` the placeholder's `data-sn`; `si` (an optional token's signed-out answer): whether a URL's token is stored. */
export const embed = (id: number, si?: (u: string) => boolean): ResExt => (r, pg) => {
  const n = pg.n as Node, u = r.w(),
    t = (n.ownerDocument ?? (n as Document)).head?.querySelector(`script[data-sn="${id}"]`)?.textContent?.trim();
  if (!t || u == null || si?.(u)) return;
  let b, d, o = r.o;
  try { b = JSON.parse(t); } catch { return console.warn(`sinter: embedded data for \`${r.name}\` is not valid JSON; ignored`); }
  // (res.ts's load, as it stores a response: here, not shared with it, so a page without embedded data pays nothing)
  d = at(o.s, b);
  if (o.k || o.ls) {
    d = Array.isArray(d) ? d : [];
    if (o.k) d = [...new Map(d.map((x: any) => [o.k!.map((f) => x[f]).join('\x1f'), x])).values()];
    sort(o, d);
  }
  r.meta.error = null;
  r.meta.loadedAt = new Date(now());
  // (older than a stream the first module opened: sync.ts reloads it at its first open)
  (r as { e?: 1 }).e = 1;
  const v = o.t && at(o.t, b);
  r.u = u;
  r.set((d ??= null), v == null ? null : +v);
  for (const f of r.ok) f(b, d);
};

/**
 * A `file:` resource (after `embed`): its embedded value is a constant the build read, so it never loads, reloads or
 * refreshes, and `$meta.<name>.loadedAt` stays null (the server never answered; main's rule). Without its value in the
 * page (the build folded every read of it) it stays empty.
 */
export const fixed: ResExt = (r) => {
  r.meta.loadedAt = null;
  r.c = r.load = () => Promise.resolve();
};

/**
 * Folded values (main's `$.$d`): a state init's value the build computed and the page embeds as JSON
 * (`<script type="application/json" data-sn="<id>">`, in the head or at the end of the body, before the page's
 * script); `$.$d(id)` parses it, a copy per read (each state its own), undefined when it is not there.
 */
export const fold = (pg: Page) => {
  const n = pg.n as Node;
  pg.$.$d = (id: number) => { try { return JSON.parse((n.ownerDocument ?? (n as Document)).querySelector(`[data-sn="${id}"]`)!.textContent!); } catch { /* none */ } };
};
