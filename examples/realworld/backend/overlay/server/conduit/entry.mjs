// Nitro's runtime entry for the container: the app as a fetch handler, as Nitro's Bun preset calls it
// (nitropack/dist/presets/bun/runtime/bun.mjs), without a server of its own. examples/realworld/backend/server.mjs
// imports it and serves it on the pages' origin, in the same process.
import '#nitro-internal-pollyfills';
import { useNitroApp } from 'nitropack/runtime';

const nitroApp = useNitroApp();

/** @param {Request} req */
export async function fetch(req) {
  const url = new URL(req.url);
  return nitroApp.localFetch(url.pathname + url.search, {
    host: url.hostname,
    protocol: url.protocol,
    headers: req.headers,
    method: req.method,
    redirect: req.redirect,
    body: req.body ? await req.arrayBuffer() : undefined,
  });
}
