// `sn-progress`: how much of an upload is sent. A page with a handler for it sends an action's `FormData` body
// through XMLHttpRequest, since fetch does not tell; the event goes to the action's element. The request is the one the
// middleware chain made, and everything around it (origins, tokens, retries, errors) is the request layer's. Loaded only
// by pages with such a handler.
import type { App, Feature } from './runtime/app.js';
import { SinterError } from './runtime/config.js';
import { defaultEnv, type Env } from './runtime/env.js';
import { TIMEOUT } from './runtime/request.js';

/** the status codes of a response without a body, which `new Response()` takes only with null */
const EMPTY = /^(204|205|304)$/;

/**
 * Sends `req` and resolves with its response, as fetch does; `sent` hears each part of the body that left. The time
 * limit starts again with each: it is for a body that stands still, and for the answer after the last part.
 */
async function send(req: Request, env: Env, sent: (loaded: number, total: number) => void): Promise<Response> {
  const body = await req.blob();
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(), stop = () => x.abort();
    let timer: unknown, late = false;
    const wait = () => { env.clearTimeout(timer); timer = env.setTimeout(() => { late = true; stop(); }, TIMEOUT, 'timeout'); };
    x.open(req.method, req.url);
    x.responseType = 'blob';
    x.withCredentials = req.credentials == 'include';
    // (the body's `Content-Type`, with its boundary, is among them)
    req.headers.forEach((v, k) => x.setRequestHeader(k, v));
    x.upload.onprogress = (e) => { wait(); sent(e.loaded, e.total); };
    x.onload = () => {
      const headers = new Headers();
      for (const l of x.getAllResponseHeaders().trim().split(/[\r\n]+/)) { const i = l.indexOf(':'); if (i > 0) headers.append(l.slice(0, i), l.slice(i + 1).trim()); }
      ok(new Response(EMPTY.test('' + x.status) ? null : x.response as Blob, { status: x.status, statusText: x.statusText, headers }));
    };
    x.onerror = () => no(new TypeError('Failed to fetch'));
    x.onabort = () => no(late ? new SinterError(0, null, 'request timed out') : new DOMException('', 'AbortError'));
    x.onloadend = () => { env.clearTimeout(timer); req.signal.removeEventListener('abort', stop); };
    req.signal.addEventListener('abort', stop);
    if (req.signal.aborted) return x.onabort(null as never);
    wait();
    x.send(body);
  });
}

const feature: Feature = {
  name: 'progress',
  install(app: App) {
    let gone = false;
    app.addCleanup(() => { gone = true; });
    app.ext.progress = (el) => (req) => {
      // a test's fetch, and credentials XMLHttpRequest cannot leave out: sent as any request, with no events
      if (app.env.fetch != defaultEnv.fetch || req.credentials == 'omit') return app.env.fetch(req);
      return send(req, app.env, (loaded, total) => {
        if (!gone) el().dispatchEvent(new CustomEvent('sn-progress', { detail: { loaded, total }, bubbles: true, cancelable: true }));
      });
    };
  },
};
export default feature;
