// Streams as page code (`<sn-sync>`, src/next/rt/CONTRACT.md "Streams"): one `sync(pg, url, events, heartbeat?)` call
// (rt/sync.ts) per `<sn-sync>`, in its scope (inside the `state()` calls around it, as a resource's: its URL and its
// events' `when`, value and `then` read `$s<sid>`), after the resources and the handlers. The rest module's on a split
// page (a page whose first render has settled connects; the first open reloads what loaded before it, quietly); built
// whole, in the mount's wire pass only (`if (pg.w)`: the mount runs twice).
import type { EventDef } from '../../ir.js';
import type { Cx } from './emit-dom.js';
import { acts } from './emit-act.js';
import { inScope } from './emit-res.js';

const lit = (v: unknown) => JSON.stringify(v);

/** The page's `sync(…)` lines at indent `ind` (none without `<sn-sync>`); `pg` the mount's page parameter, in `cx.im`'s module. */
export function emitSyncs(cx: Cx, pg: () => string, ind: string): string[] {
  // first, the journal of the page's resources (res-optimistic.ts `journal`: events during a load replayed on its response)
  const out: string[] = cx.ir.syncs?.length ? [`${ind}${cx.im.rt('res-optimistic', 'journal')}(${pg()});`] : [];
  for (const s of cx.ir.syncs ?? []) {
    if (s.u == null) throw new Error('sinter: a <sn-sync> without its compiled URL (`SyncDef.u`)');
    const line = `${cx.im.rt('sync', 'sync')}(${pg()}, ${cx.fn(s.u)}, [${s.events.map((e) => event(cx, e)).join(', ')}]${s.heartbeat ? `, ${s.heartbeat}` : ''});`;
    out.push(...(s.scope != null && s.scope >= 0 ? inScope(cx, s.scope, [line], ind) : [ind + line]));
  }
  return out;
}

/** One `<sn-event>` (sync.ts `Ev`). */
function event(cx: Cx, e: EventDef): string {
  const o = [`n: ${lit(e.name)}`];
  if (e.resource) o.push(`r: ${lit(e.resource)}`, `o: ${lit(e.op)}`);
  if (e.value != null) o.push(`v: ${cx.fn(e.value)}`);
  if (e.when != null) o.push(`c: ${cx.fn(e.when)}`);
  if (e.then != null) {
    const f = cx.fn(e.then);
    // (its `$f.upsert(…)` calls: the store functions join `$f`, emit-act.ts `emitHandlers`)
    acts(cx).T.push(f);
    o.push(`t: ${f}`);
  }
  if (e.w?.length) o.push(`w: ${lit(e.w)}`);
  return `{ ${o.join(', ')} }`;
}
