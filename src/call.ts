// Action functions (`data-sn-call`, `<sn-resource call>`): runs one with its context (`signal`,
// `request`, `el`), counted as busy while it runs (the testing module's settle), and turns what it
// throws into an `$error`. Loaded only by pages with such an action or resource.
import type { App, CallContext, Feature } from './runtime/app.js';
import { SinterError } from './runtime/config.js';
import { loadError } from './lazy.js';

const feature: Feature = {
  name: 'call',
  install(app: App) {
    // an action's signal aborts when the page is hidden (pagehide); a resource passes its own
    let hide = new AbortController();
    app.addCleanup(app.env.listen('pagehide', () => { hide.abort(); hide = new AbortController(); }));
    app.ext.call = {
      async run(f, args, el, signal, retry) {
        app.busy++;
        // the action's retry policy goes to each request the function sends, each with its own Idempotency-Key: the
        // function itself runs once (it may do more than send, and its requests differ)
        // what a resource's function sends loads data, whatever its method: it has the time limit (`read`)
        // while it is inside a request, the request layer counts it (and knows when it only waits between tries)
        const request = async (u: string, i?: Parameters<CallContext['request']>[1]) => {
          app.busy--;
          try { return await app.req.send(u, { ...retry, ...i, read: !!signal }); } finally { app.busy++; }
        };
        const ctx: CallContext = { signal: signal ?? hide.signal, request, el };
        try { return await app.fns[f]!(args, ctx); }
        catch (e) {
          // an `import()` of the app's that failed: the browser names the module (Chromium, Firefox), which is
          // asked for again, to tell a page a deploy left behind (`stale`) from the network (lazy.ts)
          const url = e instanceof TypeError ? /dynamically imported module: (\S+)/.exec(e.message)?.[1] : null;
          throw url ? await loadError(e, url) : e;
        } finally { app.busy--; }
      },
      // SinterErrors as they are, anything else with status null
      error(e) {
        if (e instanceof SinterError) return e;
        const detail = (e instanceof Error ? e.message : typeof e == 'string' ? e : '') || null;
        return new SinterError(null, e, detail ?? String(e), detail);
      },
    };
  },
};
export default feature;
