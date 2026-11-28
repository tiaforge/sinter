// How each implementation is served: a static build by serveStatic (world.mjs), one with a server (SvelteKit) by
// its own Node process, whose server-side fetches go to the world's plain-HTTP API with no proxy.
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { IMPLEMENTATIONS } from './implementations.mjs';
import { serveAxum } from '../axum.mjs';
import { serveStatic } from './world.mjs';

// sinter's page for each path, as in examples/realworld's vite.config.js (bench/realworld/serve.mjs does the same)
const SINTER_ROUTES = [[/^\/(tag\/[^/]+)?$/, 'index'], [/^\/login$/, 'login'], [/^\/register$/, 'register'], [/^\/settings$/, 'settings'], [/^\/editor(\/[^/]+)?$/, 'editor'], [/^\/article\/[^/]+$/, 'article'], [/^\/profile\/[^/]+(\/favorites)?$/, 'profile']];
export const SINTER_DIST = resolve(import.meta.dirname, '../../../examples/realworld/dist');

// `impl.env`: the server's own variables; `impl.apiEnv`: the variable it reads the API's base from (REALWORLD_API, the
// harness's edit, by default). It runs in its directory (Backtick serves ./public).
function node(dir, impl, w) {
  return async () => {
    const port = 30000 + Math.floor(Math.random() * 20000);
    const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', ORIGIN: `http://127.0.0.1:${port}`, ...impl.env, [impl.apiEnv ?? 'REALWORLD_API']: w.apiHttp };
    for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
    const child = spawn(process.execPath, [join(dir, impl.server)], { cwd: dir, env, stdio: ['ignore', 'ignore', 'inherit'] });
    for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } }
    return { url: `http://127.0.0.1:${port}/`, close: async () => child.kill() };
  };
}

const REALWORLD = resolve(import.meta.dirname, '../../../examples/realworld');
/** the container's server in one of its modes, on a fresh database (isolation on, as deployed) */
function container(auth) {
  return async () => {
    const port = 30000 + Math.floor(Math.random() * 20000);
    const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', CONDUIT_AUTH: auth, DATA: join(REALWORLD, '.build', `bench-${auth}-${port}.db`) };
    for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete env[k];
    const child = spawn('bun', [join(REALWORLD, 'backend', 'server.mjs')], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/api/tags`); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } }
    return { url: `http://127.0.0.1:${port}/`, close: async () => child.kill() };
  };
}
/** the container's own data: its pages at the seed's article and author */
export const CONTAINER_PATHS = { '/article/article-25': '/article/data-in-the-page', '/profile/author1': '/profile/ada' };

/** name → () => Promise<{ url, close }> */
export function apps(work, w, sinterDist = SINTER_DIST) {
  const out = { sinter: () => serveStatic({ dist: sinterDist, routes: SINTER_ROUTES }) };
  // the same app with its data in the page: the SINTER_EMBED=1 build (examples/realworld/dist-embed) behind sinter-axum's
  // example server (../axum.mjs; its binary: cargo build --release --features upstream --example realworld), which
  // fetches each page's data from the world's plain-HTTP API, as a server reaches its API
  out['sinter + sinter-axum'] = () => serveAxum({ dist: 'dist-embed', api: w.apiHttp.replace(/\/api$/, '') });
  // the RealWorld container (examples/realworld/backend: backend/setup.mjs and backend/build.sh first): its own API, the
  // official Nitro backend, in-process on the pages' origin, with its own seeded data (CONTAINER_PATHS); not the world's API
  for (const auth of ['cookie', 'token']) out[`sinter container (${auth})`] = container(auth);
  for (const impl of IMPLEMENTATIONS) {
    out[impl.name] = impl.server ? node(join(work, impl.dir), impl, w) : () => serveStatic({ dist: join(work, impl.dir, impl.dist) });
  }
  return out;
}
