// The build with an API's `token` (docs/apis.md#a-token): its operations are requested by the early script (the head
// file's) with the token, never preloaded by a link, and not embedded; `configure({ request })` no longer makes that
// API late (other APIs keep the rule); the page's code installs the token module; nothing of the token but its
// storage key is written.
import { describe, expect, test } from 'vitest';
import type { CompileOptions } from '../../src/compiler/index.js';
import { nextCode } from '../helpers/next-code.js';
import { resolveApis, type ApiOptions } from '../../src/compiler/apis.js';
import type { OpenApiSpec } from '../../src/compiler/openapi.js';
import { TOKEN_SPEC } from '../fixtures/token-spec.js';

const OTHER = {
  openapi: '3.0.3', info: { title: 'o', version: '1' }, servers: [{ url: '/other' }],
  paths: { '/stats': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object' } } } } } } } },
};

function apisOf(apis: Record<string, ApiOptions & { openapi?: unknown }>) {
  const openapi: OpenApiSpec[] = [];
  const r = resolveApis({ apis: Object.fromEntries(Object.entries(apis).map(([k, v]) => [k, k === 'main' ? { ...v, default: true } : v])) as Record<string, ApiOptions> }, (doc) => (openapi.push({ file: '/app/spec.json', doc }), openapi.length - 1), openapi, '/app/vite.config.js');
  return { apis: r.apis!, openapi, diagnostics: r.diagnostics };
}

const MAIN = { openapi: TOKEN_SPEC as unknown as string, defaults: { 'GET /user': { select: 'user' }, 'GET /articles': { select: 'articles', key: 'slug' } }, token: { storage: 'local:jwt' as const, scheme: 'Token', from: { 'POST /users/login': 'user.token' } } };
const PAGE = `<!doctype html><html><head></head><body>
  <sn-resource name="user" src="/user"></sn-resource>
  <sn-resource name="articles" src="/articles"></sn-resource>
  <sn-resource name="stats" src="other:/stats" type="any"></sn-resource>
  <template data-sn-if="$meta.user.loadedAt && !user"><a href="/login">Sign in</a></template>
  <ul><template data-sn-for="a in articles" data-sn-key="a.slug"><li data-sn-text="a.slug"></li></template></ul>
  <p data-sn-text="stats"></p>
</body></html>`;

/** the page as a build generates it (split, draw, the head's early code): the parts, its modules, its head */
function build(o: Partial<CompileOptions> = {}, apis: Record<string, ApiOptions & { openapi?: unknown }> = { main: MAIN, other: { openapi: OTHER as unknown as string } }, page = PAGE) {
  const a = apisOf(apis);
  expect(a.diagnostics).toEqual([]);
  const opts: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: null, names: [], namespaces: {} }, prerender: true, apis: a.apis, openapi: a.openapi, origins: ['https://api.example.com'], ...o } as CompileOptions;
  const n = nextCode(page, opts, { split: true, draw: true, shareT: true, early: { guard: true } });
  const out = { ...n.parts, code: n.code, draw: n.page.draw ?? '', head: n.page.early! };
  expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  // each request the head's script makes, by its resource's name (a preloaded one, `p`, and a late one, `l`, are not)
  const res = (n.parts.prefetch?.res ?? []).filter((r) => !r.p && !r.l).map((r) => ({ ...r, name: r.n! })), as = n.parts.prefetch?.as ?? [];
  expect(n.page.early!.early).toEqual(res.map((r) => r.name));
  return { out, res, as, preloads: n.page.early!.links.flatMap((l) => /rel="preload" as="fetch"[^>]* href="([^"]+)"/.exec(l)?.[1] ?? []) };
}

describe('an API with a token', () => {
  test('its operations are requested early with the token (those that need it marked), never preloaded; another API is preloaded', () => {
    const { res, as, preloads } = build();
    expect(preloads).toEqual(['/other/stats']);
    const t = { s: 'l', k: 'jwt', h: 'Authorization', p: 'Token ' };
    // one table of the API's settings; each request names it, and says whether it needs the token
    expect(res.map((r) => [r.name, r.a, r.r ?? null])).toEqual([['user', 0, 1], ['articles', 0, null]]);
    expect(as).toEqual([{ t }]);
  });

  test('a request middleware no longer makes it late; another API keeps that rule', () => {
    const { res, preloads } = build({ changesRequests: true });
    expect(preloads).toEqual([]);
    expect(res.map((r) => r.name)).toEqual(['user', 'articles']);
  });

  test('embedding: the server has no token, so none of its operations gets a placeholder', () => {
    const { out } = build({ embed: true });
    expect((out.embed ?? []).map((s) => s.resource)).toEqual(['stats']);
  });

  test('embedding: an operation whose token is optional gets a placeholder for the signed-out answer, requested early only with a token', () => {
    // GET /articles: no credentials, or the token (`[{}, { Token: [] }]`): a signed-in visitor's answer may differ
    const spec = structuredClone(TOKEN_SPEC) as any;
    spec.paths['/articles'].get.security = [{}, { Token: [] }];
    const apis = { main: { ...MAIN, openapi: spec as unknown as string }, other: { openapi: OTHER as unknown as string } };
    const { out, res } = build({ embed: true, changesRequests: true }, apis);
    // the token's own operation is still not embedded; the other API's is
    expect((out.embed ?? []).map((s) => s.resource).sort()).toEqual(['articles', 'stats']);
    expect((out.ir.resources.find((r) => r.name === 'articles') as any).so).toBe(1);
    // the draw module reads the embedded rows only while no token is stored
    expect(out.draw).toMatch(/E\("articles", [^\n]*so: 1/);
    expect(out.draw).toContain('!(o.so && tok != null)');
    expect(res.map((r) => r.name)).toContain('user');
    // without the spec saying so, nothing changes
    const plain = build({ embed: true });
    expect((plain.out.embed ?? []).map((s) => s.resource)).toEqual(['stats']);
  });

  // NEXT GAP (phase 5 port, flagged): main's early file requested such an operation early when a token is stored (the
  // signed-in visitor's own answer); next's head script does not (`parts.prefetch` has no entry for the embedded
  // resource), so a signed-in visitor's answer is requested by the page's code, later. `test.fails` until it is.
  test.fails('embedding: an operation whose token is optional is requested early when a token is stored', () => {
    const spec = structuredClone(TOKEN_SPEC) as any;
    spec.paths['/articles'].get.security = [{}, { Token: [] }];
    const { res } = build({ embed: true, changesRequests: true }, { main: { ...MAIN, openapi: spec as unknown as string }, other: { openapi: OTHER as unknown as string } });
    expect(res.map((r) => [r.name, r.r ?? null])).toEqual([['user', 1], ['articles', 1]]);
  });

  test('the page\'s code installs the token module; the draw module reads whether one is stored', () => {
    const { out } = build();
    expect(out.code).toContain('import "@tiaforge-ui/sinter/next/req-token";');
    expect(out.code).toContain('"t":{"s":"l","k":"jwt","h":"Authorization","p":"Token "');
    expect(out.draw).toContain('localStorage.getItem("jwt")');
    // and the head's script: the token's operation only with one stored
    expect(out.head.script).toContain('localStorage.getItem("jwt")');
  });

  test('a signIn path or loginRedirect\'s options: the page\'s API table carries it for the token module', () => {
    const path = build({}, { main: { ...MAIN, token: { ...MAIN.token, signIn: '/login' } }, other: { openapi: OTHER as unknown as string } }).out;
    expect(path.code).toContain('"i":"/login"');
    const { out } = build({}, { main: { ...MAIN, token: { ...MAIN.token, signIn: { to: '/login', returnUrl: { allow: ['/'], param: 'next' } } } }, other: { openapi: OTHER as unknown as string } });
    expect(out.code).toMatch(/"i":\{[^}]*"\/login"/);
  });

  test('nothing of the token is written into the HTML; the bundle and the head\'s script name only its storage key', () => {
    const { out } = build();
    expect(out.html).not.toContain('jwt');
    expect(out.html).not.toContain('Token');
    expect(out.code).toContain('"k":"jwt"');
    expect(out.head.script).toContain('"jwt"');
  });

  test('an app without a token: no token module, and middleware makes its APIs late as before', () => {
    const { out, res, preloads } = build({ changesRequests: true }, { main: { ...MAIN, token: undefined } as ApiOptions, other: { openapi: OTHER as unknown as string } });
    expect(out.code).not.toContain('req-token');
    expect(out.code).not.toContain('"t":{');
    expect([res, preloads]).toEqual([[], []]);
  });
});

describe('`token` in the config', () => {
  const fail = (token: unknown) => apisOf({ main: { openapi: TOKEN_SPEC as unknown as string, token: token as never } }).diagnostics.map((d) => d.message);
  test('the header, the scheme and the operations that need it come from the spec', () => {
    const t = apisOf({ main: { openapi: TOKEN_SPEC as unknown as string, token: { storage: 'session:jwt' } } }).apis.list[0]!.token!;
    expect(t).toEqual({ storage: 'session', key: 'jwt', header: 'Authorization', scheme: '', from: {}, required: ['GET /user', 'GET /feed', 'POST /articles/{slug}/favorite'] });
    const bearer = apisOf({ main: { openapi: { ...OTHER, components: { securitySchemes: { b: { type: 'http', scheme: 'bearer' } } } } as unknown as string, token: { storage: 'local:t' } } }).apis.list[0]!.token!;
    expect([bearer.header, bearer.scheme, bearer.required]).toEqual(['Authorization', 'Bearer', []]);
    // no spec: given, or `Authorization: Bearer` for every operation
    const none = apisOf({ main: { base: '/v1', operations: { 'GET /me': {} }, token: { storage: 'local:t' } } }).apis.list[0]!.token!;
    expect([none.header, none.scheme, none.required]).toEqual(['Authorization', 'Bearer', null]);
  });
  test('mistakes are SN329 with the fix', () => {
    expect(fail({ storage: 'jwt' })[0]).toContain("`main.token.storage` is `'local:<key>'` (localStorage) or `'session:<key>'`");
    expect(fail({ storage: 'local:t', from: { 'POST /nope': 'token' } })[0]).toContain('`main.token.from` names `POST /nope`, which is no operation of the API `main`');
    expect(fail({ storage: 'local:t', required: ['GET /nope'] })[0]).toContain('`main.token.required` names `GET /nope`');
    expect(fail({ storage: 'local:t', signIn: 'https://evil.example/' })[0]).toContain('`main.token.signIn` is a same-origin path');
    expect(fail({ storage: 'local:t', cookie: true })[0]).toContain('`main.token.cookie` is not a token setting');
    expect(fail({ storage: 'local:t', scheme: 'Two words' })[0]).toContain('`main.token.scheme` is the word before the token');
  });
});
