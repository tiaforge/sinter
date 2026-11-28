// The API this app calls (`sinter({ apis })`, docs/apis.md): its base is the spec's server
// (https://api.realworld.show/api), so pages write paths (`src="/articles"`) checked against the spec;
// its origin is allowed on every page, and its resources are requested before the page module. What
// each endpoint returns is said once, here, and the JWT the API issues: kept in localStorage, sent as
// `Authorization: Token …` (the spec's `Token` scheme), stored from the responses that issue it.
//
// The container (backend/server.mjs) serves the API on the pages' own origin and builds the app twice:
// - CONDUIT_API=/api: the API's base instead of the spec's server;
// - CONDUIT_AUTH=cookie: the API answers to a session cookie (an HttpOnly one its server sets when it issues a token), so
//   every operation that takes the token is cookie-secured instead (the spec's `Token` scheme moved into the cookie, in a
//   copy of the spec under .sinter/): sinter preloads and requests them early with no token, and the server layer puts their
//   answers, the reader's own, into the page. The token stays configured for what reads it in the app: the pages that need
//   a session (`data-sn-signed-in`) and signing out; no request carries it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const AUTH = process.env.CONDUIT_AUTH ?? 'token';
if (AUTH !== 'token' && AUTH !== 'cookie') throw new Error(`CONDUIT_AUTH is token or cookie, not ${AUTH}`);

function cookieSpec() {
  const dir = new URL('./.sinter/', import.meta.url), file = new URL('openapi.cookie.yml', dir);
  const spec = readFileSync(new URL('./openapi.yml', import.meta.url), 'utf8');
  const header = '      name: Authorization\n      in: header\n';
  if (spec.split(header).length !== 2) throw new Error('openapi.yml: the Token scheme is not `name: Authorization, in: header` once');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, spec.replace(header, '      name: conduit_session\n      in: cookie\n'));
  return '.sinter/openapi.cookie.yml';
}

export const apis = {
  realworld: {
    openapi: AUTH === 'cookie' ? cookieSpec() : 'openapi.yml',
    ...(process.env.CONDUIT_API ? { base: process.env.CONDUIT_API } : {}),
    token: {
      storage: 'local:jwtToken',
      scheme: 'Token',
      // where a button's 401 (favorite, follow, delete) and a page that needs a session (`data-sn-signed-in`) send a
      // signed-out visitor; the suite expects `/login` itself (a link's way back is its own `?next=`, article.html)
      signIn: '/login',
      from: { 'POST /users/login': 'user.token', 'POST /users': 'user.token', 'PUT /user': 'user.token' },
    },
    defaults: {
      'GET /user': { select: 'user' },
      'GET /articles': { select: 'articles', total: 'articlesCount', key: 'slug' },
      'GET /articles/feed': { select: 'articles', total: 'articlesCount', key: 'slug' },
      'GET /articles/{slug}': { select: 'article' },
      'GET /articles/{slug}/comments': { select: 'comments', key: 'id' },
      'GET /profiles/{username}': { select: 'profile' },
      'GET /tags': { select: 'tags' },
    },
  },
};
