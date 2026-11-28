// The RealWorld container: the app's pages and the API itself, the official Nitro backend (backend/setup.mjs), in the
// same Bun process on the same origin: the browser calls it at /api.
//
// CONDUIT_AUTH picks the app's build and how a visitor stays signed in:
// - `token` (.build/token): the SPA, served as a static host serves it: the app keeps the API's token in localStorage and
//   asks the API for every page's data itself, as the RealWorld spec's SPA clients do (the suite's `spa` mode);
// - `cookie` (.build/cookie): the pages through @tiaforge-ui/sinter/server, which calls the API in-process for each
//   page's data and puts it in the page. Signing in, signing up and saving the settings also set an HttpOnly session
//   cookie with the token, which this server turns into the API's `Authorization: Token …` for every /api request that
//   has none, the layer's own included: every page's data, the reader's own, is in the page. GET /api/users/logout
//   clears it and goes home (the app's sign-out navigates there: signedOutUrl, src/sinter.helpers.js).
//
//   bun backend/server.mjs        PORT (8080), HOST (0.0.0.0), CONDUIT_AUTH (cookie), CONDUIT_ISOLATE (1),
//                                 DIST (the build; default .build/<auth>: backend/build.sh), DATA (the database file)
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { embed } from '@tiaforge-ui/sinter/server';
import { gzip } from '../../../bench/gzip.mjs';
import { prepare, purge } from './seed.mjs';

const here = import.meta.dirname;
const AUTH = process.env.CONDUIT_AUTH ?? 'cookie';
if (AUTH !== 'cookie' && AUTH !== 'token') throw new Error(`CONDUIT_AUTH is token or cookie, not ${AUTH}`);
const dir = resolve(process.env.DIST ?? join(here, '..', '.build', AUTH));
const backend = resolve(process.env.BACKEND ?? join(here, 'nitro', '.output'));
const data = resolve(process.env.DATA ?? join(tmpdir(), 'conduit.db'));
const port = Number(process.env.PORT ?? 8080), hostname = process.env.HOST ?? '0.0.0.0';

// a new database and a new signing key at every start: nothing outlives the process, the tokens it issued neither
prepare(data, join(backend, 'schema.sql'));
process.env.DATABASE_URL = `file:${data}`;
process.env.JWT_SECRET ??= randomBytes(32).toString('base64url');
setInterval(() => { const n = purge(data); if (n) console.log(`purged ${n} visitor account(s) older than a day`); }, 60 * 60 * 1000).unref();
const { fetch: nitro } = await import(join(backend, 'server', 'index.mjs'));

// --- the session cookie (cookie mode)
const SESSION = 'conduit_session';
const ISSUES = new Set(['POST /api/users/login', 'POST /api/users', 'PUT /api/user']);
const cookieOf = (req, name) => req.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const sessionCookie = (token) => token
  ? `${SESSION}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 24 * 60 * 60}`
  : `${SESSION}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function api(req) {
  if (AUTH === 'token') return nitro(req);
  const url = new URL(req.url), op = `${req.method} ${url.pathname.replace(/\/+$/, '')}`;
  if (op === 'GET /api/users/logout') return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': sessionCookie(null) } });
  const session = cookieOf(req, SESSION);
  if (session && !req.headers.has('authorization')) {
    const headers = new Headers(req.headers);
    headers.set('authorization', `Token ${session}`);
    req = new Request(req, { headers });
  }
  const res = await nitro(req);
  let set = null;
  if (ISSUES.has(op) && res.ok) set = sessionCookie((await res.clone().json())?.user?.token ?? null);
  else if (res.status === 401 && session) set = sessionCookie(null); // a token the API no longer takes
  if (!set) return res;
  const headers = new Headers(res.headers);
  headers.append('set-cookie', set);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// --- the build's files: hashed assets cached for good, everything else revalidated. A page's paths are the build's
// _redirects rules (`/article/:slug  /article  200`: the page layer follows them itself; the SPA's files here)
const rules = (() => {
  try {
    return readFileSync(join(dir, '_redirects'), 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).filter(([f, t, code]) => f && !f.startsWith('#') && t && code === '200')
      .map(([from, to]) => [new RegExp(`^${from.replace(/:[^/]+/g, '[^/]+')}/?$`), to]);
  } catch { return []; }
})();
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
async function files(req) {
  let path = normalize(decodeURIComponent(new URL(req.url).pathname));
  if (path.includes('..')) return new Response(null, { status: 400 });
  path = rules.find(([re]) => re.test(path))?.[1] ?? path;
  // a page without data is a file here, by its path as static hosts serve it (/login: login.html)
  let file = join(dir, path);
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch {
    try { await stat(file += '.html'); } catch { return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }); }
  }
  try {
    return new Response(await readFile(file), { headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });
  } catch { return new Response('Not found', { status: 404 }); }
}

const app = (req) => (new URL(req.url).pathname.startsWith('/api/') ? api(req) : files(req));

// the API's own answer when it has no data for a page (a 404 for an article that is gone, a 401): left to the browser,
// which asks and shows it as the SPA does, instead of a page cut off at its data (the layer's failure)
const orBrowser = async (r) => {
  if (!r.url) return null;
  const cookie = r.request.headers.get('cookie');
  const res = await app(new Request(new URL(r.url, r.request.url), { headers: cookie ? { cookie } : {}, signal: r.signal }));
  return res.ok ? res : null;
};

let handler = app;
if (AUTH === 'cookie') {
  const sinter = await embed({
    dir,
    timeout: 800,
    data: {
      article: orBrowser, comments: orBrowser, profile: orBrowser, articles: orBrowser, feed: orBrowser, tags: orBrowser,
      // the signed-in user: with no session cookie, nobody, and the page knows it in its first frame
      user: async (r) => {
        if (!cookieOf(r.request, SESSION)) return Response.json({ user: null });
        return (await orBrowser({ ...r, url: '/api/user' })) ?? Response.json({ user: null });
      },
      // the profile's list: ?author=… on its own tab, ?favorited=… on its favorites (a ternary the build cannot describe)
      'profile.html:articles': (r) => {
        const user = r.params.username;
        if (!user) return null;
        const by = r.params.tab == 'favorites' ? 'favorited' : 'author';
        const offset = (Math.max(1, parseInt(r.params.page ?? '', 10) || 1) - 1) * 10;
        return orBrowser({ ...r, url: `/api/articles?${by}=${encodeURIComponent(user)}&offset=${offset}&limit=10` });
      },
    },
  });
  handler = sinter.wrap(app);
}

Bun.serve({ port, hostname, fetch: async (req) => gzip(req, await handler(req)) });
console.log(`RealWorld (${AUTH}) on http://${hostname}:${port}, API in-process, database ${data}`);
