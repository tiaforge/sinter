// The unhandled-error path (main's `unhandled`), the rest module's (task 1.12): an `sn-error` event on the target, then
// `onError`. A failed load reaches it through res.ts's `onFail.f`, which this module sets as it loads (its one
// top-level statement; package.json `sideEffects` lists it): a page with resources imports it into its rest module
// (its first-render script without one). A failure before then waits for it (res.ts).
import { cfg } from './api.js';
import type { SinterError } from './req.js';
import { onFail, pages } from './res.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/**
 * An `sn-error` event on `target` (bubbling, cancelable), then, unless a listener prevented it, `onError`. For
 * runtime modules (a failed load, below; an action without `catch`).
 */
export function unhandled(error: SinterError, target: EventTarget, resource?: string): void {
  const ev = new CustomEvent('sn-error', { detail: { error, element: target, resource }, bubbles: true, cancelable: true });
  // the prototype's method: a control named `dispatchEvent` cannot shadow it (a form's); some DOMs refuse it as receiver
  try { EventTarget.prototype.dispatchEvent.call(target, ev); } catch { (target as any).dispatchEvent?.(ev); }
  if (!ev.defaultPrevented) cfg.onError?.(error, target as Element);
  // (the dev module's warning 16, on the page the target is in)
  if (DEV && !ev.defaultPrevented) for (const p of pages.values()) if (p.n == target || p.n.contains(target as Node)) p.dv?.w(16, resource ? ` loading \`${resource}\`` : '', error.message, error);
}

onFail.f = (r, e, pg) => unhandled(e, pg.n as unknown as EventTarget, r.name);
