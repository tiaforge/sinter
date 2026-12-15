// Embedded data (docs/first-paint.md#embedded-data; main's loader `start()`): a resource whose data the served page
// carries, `<script type="application/json" data-sn-resource="<name>" data-sn="<id>">` in `<head>` (a server fills the
// placeholders of `sinter({ embed: true })`, or the page has the data itself). The extension stores it as the
// resource is made, in the mount's paint pass, as a load that worked (`r.b`: select, keys, order, total, loaded; then
// the extensions' `ok`, so `then`, a pager's meta and the page-load cache hear it) and sets the resource's URL to the
// one it stands for: res.ts's first load then finds the URL unchanged and sends nothing. Ignored, so the page requests
// it as usual: a placeholder that is empty or blank (the server did not fill it), JSON that does not parse (warned),
// one outside `<head>` (not found: an injected element cannot pose as the server's), `when` false, and the signed-out
// answer of an operation whose token is optional while a token is stored (`si`, req-token.ts: the page requests it
// with the token). Last in the resource's extensions: the others hook in before it stores.
import type { Page } from './core.js';
import type { ResExt } from './res.js';

/** The extension: `id` the placeholder's `data-sn`; `si` (an optional token's signed-out answer): whether a URL's token is stored. */
export const embed = (id: number, si?: (u: string) => boolean): ResExt => (r, pg) => {
  const n = pg.n as Node, u = r.w(),
    t = (n.ownerDocument ?? (n as Document)).head?.querySelector(`script[data-sn="${id}"]`)?.textContent?.trim();
  if (!t || u == null || si?.(u)) return;
  let b;
  try { b = JSON.parse(t); } catch { return console.warn(`sinter: embedded data for \`${r.name}\` is not valid JSON; ignored`); }
  r.u = u;
  r.b(b);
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
