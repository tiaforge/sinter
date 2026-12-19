// @vitest-environment node
// Resources in generated page modules (src/next/gen/emit-res.ts, task 1.8): what each `<sn-resource>` becomes, where
// it is made (first; inside the state scopes it reads), which runtime modules a page imports for them (res, res-call,
// res-cache, req-token: only those it uses), and how the generator tells a request to an API with a token.
import { describe, expect, test } from 'vitest';
import type { ApisDef } from '../../../src/compiler/apis.js';
import { tokenApi, urlStart } from '../../../src/next/gen/emit-res.js';
import { generatePage, type GenOpts } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts } from './fixtures.js';

const gen = (name: string, o: GenOpts = {}) => generatePage(compileFixture(name), { todo: 'skip', ...fixtureOpts(name), ...o });
const rt = (out: { imports: string[] }) => out.imports.filter((s) => s.startsWith('@tiaforge-ui/sinter/next/')).map((s) => s.slice(25));
/** an `ApisDef` with the given bases, those in `token` with a token */
const apis = (bases: Record<string, string>, token: string[] = []): ApisDef => ({
  defaultApi: null,
  list: Object.entries(bases).map(([name, base]) => ({ name, base, specs: [], shapes: {}, ...(token.includes(name) ? { token: { storage: 'local', key: 'jwt', header: 'Authorization', scheme: 'Bearer', from: {}, required: null } } : {}) })) as ApisDef['list'],
});

describe('resources as page code', () => {
  test('a RealWorld-like list: made first, its options as CONTRACT.md has them, inside the state scope its URL reads', () => {
    const out = gen('articles'), code = out.code!;
    // the page's own scope first, then the state scope's, before every template and binding
    const lines = code.split('\n');
    const first = lines.findIndex((l) => /resource\(pg, "user"/.test(l));
    expect(lines[first - 2]).toMatch(/^page1\(PS, T, \(pg\) => \{$/);
    // the API table first (main's `$apis(...)`): the token API and the page's own
    expect(lines[first - 1]).toBe('  $apis([{"n":"main","b":"/api","t":{"s":"l","k":"jwt","h":"Authorization","p":"Token ","r":["/user"]}},{"n":"site","b":""}]);');
    expect(lines[first]).toBe('  resource(pg, "user", ($) => "/api/user", { x: [cache] });');
    expect(lines[first + 1]).toBe("  state(root(0), 0, ($) => ({ tag: '', page: 1 }), () => {");
    expect(lines[first + 2]).toBe('    resource(pg, "articles", ($) => "/api/articles" + $hq([["tag", ($.$s0.tag)], ["offset", (($.$s0.page - 1) * 10)], "limit=10"]), { d: [17,18], k: ["slug"], s: "articles", t: "articlesCount", o: "-createdAt", x: [ordered, cacheFor(300000)] });');
    // read only in a dialog: low priority
    expect(lines[first + 3]).toBe('    resource(pg, "tags", ($) => "/api/tags", { s: "tags", lo: 1, x: [back] });');
    expect(lines[first + 4]).toBe('  });');
    expect(code.indexOf('resource(')).toBeLessThan(code.indexOf('tpl('));
    // the state's init: the scope's own call and the resources' (each writes it: the mount's code, run once per pass)
    expect(code.match(/state\(root\(0\), 0, \(\$\) => \(\{ tag: '', page: 1 \}\), /g)).toHaveLength(2);
    // the API has a token: req-token.ts hooks in; the cache (and Back's restore, for `tags`) is imported, the call is not
    expect(rt(out)).toEqual(['core', 'dom', 'list', 'scope', 'req-token', 'api', 'fail', 'res', 'res-cache', 'res-back', 'res-cache-write', 'res-return', 'events', 'handlers', 'helpers', 'locale', 'focus', 'dialog']);
    expect(code).toContain('import "@tiaforge-ui/sinter/next/req-token";');
    expect(out.todo.join()).not.toMatch(/resource|1\.8/);
  });

  test('a single object with `when`, a `call` resource and a typed filter: restored on Back (`backs`), no token module', () => {
    const out = gen('single'), code = out.code!;
    expect(code).toContain('resource(pg, "article", ($) => "/api/articles/" + $hv(($.$s0.slug)), { d: [17], w: ($) => ($.$s0.slug), s: "article" });');
    // (no `cache` on the page: Back and Forward restore it after the resources, in the rest module when split)
    expect(code).toContain('backs(["article","hits"], pg);');
    // the arguments' function in place of the URL, the call extension first; the action imported as main imports it
    expect(code).toContain('resource(pg, "digest", ($) => ([$.$s0.slug, \'hex\']), { d: [17], w: ($) => ($.$s0.slug), x: [call(($a, $c) => $a$crypto$sha256(...$a, $c))] });');
    expect(code).toContain('import { sha256 as $a$crypto$sha256 } from "/src/crypto.ts";');
    // (fail.ts for its effect: a failed load's `sn-error`; no APIs configured, no table)
    expect(rt(out)).toEqual(['core', 'dom', 'scope', 'fail', 'res', 'res-call', 'res-back', 'res-cache-write', 'res-return', 'events', 'model', 'handlers', 'helpers']);
    expect(code).toContain('import "@tiaforge-ui/sinter/next/fail";');
  });

  test('a page without resources imports no resource module (its page parameter is for its handlers)', () => {
    const out = gen('lists');
    expect(out.code).toMatch(/^page\(PS, T, \(pg\) => \{\n  listen\(pg, /m);
    expect(rt(out).filter((m) => /^re[sq]/.test(m))).toEqual([]);
  });

  test('`function` form: the token module asked for its effect', () => {
    const code = gen('articles', { format: 'function' }).code!;
    expect(code).toContain('sn$im("@tiaforge-ui/sinter/next/req-token");');
    expect(code).toMatch(/^return page1\(PS, T, \(pg\) => \{$/m);
  });

  test('req-token.ts only where a request may go to an API with a token', () => {
    const contacts = (a: ApisDef | null) => rt(gen('contacts', { apis: a })).includes('req-token');
    expect(contacts(null)).toBe(false);
    expect(contacts(apis({ main: '/api', site: '' }, ['main']))).toBe(true);
    expect(contacts(apis({ auth: '/auth', site: '' }, ['auth']))).toBe(false);
    // a `call` resource's function may send to any API
    expect(rt(gen('single', { apis: apis({ auth: '/auth', site: '' }, ['auth']) }))).toContain('req-token');
    expect(rt(gen('single', { apis: apis({ auth: '/auth', site: '' }) }))).not.toContain('req-token');
  });

  test('the build\'s origins without APIs (the weather app): `$apis([], origins)`, or its requests are refused', () => {
    expect(gen('single', { origins: ['https://api.example'] }).code).toContain('$apis([], ["https://api.example"]);');
    expect(gen('single').code).not.toContain('$apis(');
  });

  test('an action function the page calls needs the actions manifest', () => {
    expect(() => gen('single', { actions: undefined })).toThrow(/action function `crypto\.sha256`.*opts\.actions/);
  });

  test('pagers: numbered with `model: $url.page` (its node in `d`), append; `url()` first; $lang and the date tables', () => {
    const out = gen('home'), code = out.code!, ir = compileFixture('home').ir;
    const page = ir.ps!.x['$url.page']!;
    expect(code).toMatch(/^page1\(PS, T, \(pg\) => \{\n  \$apis\(\[.*\]\);\n  url\(pg\);\n  writes\(pg\);\n  \$lang\("en"\);\n  resource\(pg, "articles"/m);
    const articles = code.split('\n').find((l) => l.includes('resource(pg, "articles"'))!;
    expect(articles).toContain('x: [pager({ z: 10, l: "limit", p: "offset", o: 1, m: "page" }), cache]');
    expect(JSON.parse(/d: (\[[\d,]*\])/.exec(articles)![1]!)).toContain(page);
    expect(code).toContain('x: [append({ z: 20, l: "limit", c: ($) => ({ before: $.$p.id }), d: ["direction","first","next"] })]');
    // `date` reads the build's tables in the page's language: not imported, made by `$dates`
    expect(code).toMatch(/^const date = \$dates\("en", \{ long: \[/m);
    expect(code).not.toMatch(/import \{[^}]*\bdate\b[^}]*\} from "@tiaforge-ui\/sinter\/next\/helpers"/);
    expect(rt(out)).toEqual(['core', 'dom', 'list', 'url', 'url-write', 'req-token', 'api', 'fail', 'res', 'res-pager', 'res-page', 'res-cache', 'res-cache-write', 'res-return', 'helpers', 'focus']);
    expect(out.todo).toEqual([]);
  });

  test('$lang only on a page that formats; the API table only on a page that requests', () => {
    expect(gen('lists').code).not.toMatch(/\$lang|\$apis/);
    // RealWorld's sign-in page in German: the table's `signIn` is the page's language's (localSignIn)
    const out = gen('home', { locale: { name: 'de', urls: null, base: '/', prefix: true, list: ['en', 'de'], pages: ['/login'] } as never }).code!;
    expect(out).toContain('$lang("de");');
    expect(out).toMatch(/"i":"\/de\/login"/);
    expect(out).toMatch(/^const date = \$dates\("de", /m);
  });

  test('every resource is made before any binding; a scope whose state a resource makes after that resource', () => {
    const code = gen('scopes').code!;
    const at = (s: string) => code.indexOf(s);
    // the earlier root's text reads `items` and `one`, declared in the last state scope: made before it
    expect(at('resource(pg, "items"')).toBeLessThan(at('txt(root(0)'));
    // the first scope's state init reads `one`: its state calls (and `two`) come after `one` is made
    expect(at('resource(pg, "one"')).toBeLessThan(at('state(root(1), 0, '));
    expect(at('state(root(1), 0, ')).toBeLessThan(at('resource(pg, "two"'));
  });

  test('what a later task generates is named; keyset pagination is res-keyset.ts\'s', () => {
    expect(gen('messages').todo).not.toContain('keyset pagination (`paginate: { keyset }`) (not planned yet)');
    expect(gen('messages').code).toMatch(/keyset\(\{ z: \d+, l: "\w+", c: /);
    expect(() => generatePage(compileFixture('messages'), { ...fixtureOpts('messages') })).not.toThrow();
  });
});

describe('the generator\'s reading of URLs', () => {
  test('urlStart: the literal start of a compiled URL function', () => {
    expect(urlStart('($) => "/api/user"')).toBe('/api/user');
    expect(urlStart('($) => "/api/articles/" + $hv(($.slug))')).toBe('/api/articles/');
    expect(urlStart('($) => $href(["/a/\\"b", 0, "?x"], [$.y])')).toBe('/a/"b');
    expect(urlStart('($) => ([$.a])')).toBeNull();
  });

  test('tokenApi: the longest base, a base the start leaves open, the page\'s origin', () => {
    const a = apis({ main: '/api', v2: '/api/v2', ext: 'https://x.example', site: '' }, ['v2']);
    expect(tokenApi(a, '/api/v2/users')).toBe(true);
    expect(tokenApi(a, '/api/users')).toBe(false);
    expect(tokenApi(a, '/api/v2')).toBe(true);
    // `/api/v` + a value may be `/api/v2/…`
    expect(tokenApi(a, '/api/v')).toBe(true);
    expect(tokenApi(a, '/api/v3')).toBe(false);
    expect(tokenApi(a, 'https://x.example/q')).toBe(false);
    expect(tokenApi(a, null)).toBe(true);
    expect(tokenApi(apis({ site: '' }, ['site']), '/anything')).toBe(true);
    expect(tokenApi(apis({ main: '/api' }), null)).toBe(false);
    expect(tokenApi(null, '/api')).toBe(false);
  });
});
