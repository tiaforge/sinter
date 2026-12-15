// @vitest-environment node
// The app code that imports `@tiaforge-ui/sinter` type-checks and builds against the next back end's api.ts as it
// does against main's src/index.ts (docs/proposals/next-backend.md §1.7, task 1.14): RealWorld's config module and
// islands.js, the weather app's config and actions, and a fixture naming every export main has. tsc runs on a
// tsconfig whose `paths` sends the specifier to one or the other; the diagnostics must be none on both. The build
// bundles RealWorld's config module (which imports islands.js) with the specifier aliased to api.ts: no module of
// main's runtime in the output, and its size is recorded.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, type Rollup } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const dir = mkdtempSync(join(tmpdir(), 'sn-api-types-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const apps = ['examples/realworld/src/sinter.config.js', 'examples/realworld/src/islands.js', 'examples/weather/src/sinter.config.js', 'examples/weather/src/sinter.actions.js'].map((f) => join(root, f));

// every export of main's src/index.ts, used as an app would (types checked, not run)
const FIXTURE = `
import {
  configure, apiOf, header, onUnauthorized, loginRedirect, takeReturnUrl, clearStored, SinterError, instance, navigate, signOut,
  date, relative, number, bytes, attrAllowed, styleAllowed,
  type Config, type Middleware, type LoginRedirectOptions, type App, type CallContext, type Transport, type Change, type Meta, type Resource,
} from '@tiaforge-ui/sinter';
const mw: Middleware = header('X-A', () => localStorage.getItem('t'), { origin: 'https://a.example' });
const to: LoginRedirectOptions = { to: '/login', returnUrl: { allow: ['/'], param: 'next' } };
configure({ request: [mw, onUnauthorized(loginRedirect(to))], origins: ['https://a.example'], urlSchemes: ['webcal'], onError: (e: SinterError, el: Element | null) => void [e.status, e.detail, el] });
configure({ fieldErrors: () => null, confirm: (q: string) => q.length > 0, transport: (): Transport | undefined => undefined, sessionProbe: null });
const c: Partial<Config> = {};
configure(c);
// @ts-expect-error not an option
configure({ nope: 1 });
const app = instance(document);
const r: Resource<{ id: number }> = app.resource('items');
const m: Meta = r.meta;
const when: Date | null = m.loadedAt, err = m.error?.message, list: readonly { id: number }[] = r.all();
r.subscribe((ch: Change<{ id: number }>) => ch.resource);
void r.refresh().then(() => r.has('1') && r.get('1')?.id);
const a: App = app;
const ctx = (x: CallContext) => x.request('/x', { method: 'POST', body: {} }).then(() => x.signal.aborted && x.el);
navigate('/a', { replace: true });
signOut(); clearStored();
const s: string | null = apiOf('/api') ?? takeReturnUrl(['/']);
const f: string = date(new Date(), 'long') + relative(0) + number(1) + bytes(2);
const ok: boolean = attrAllowed(document.body, 'href', '/') && styleAllowed('red');
export { when, err, list, a, ctx, s, f, ok };
`;

/** tsc's diagnostics for the apps and the fixture, with the specifier resolved to `target` (`early` only on the next back end). */
function tsc(target: string, extra = ''): string[] {
  const d = mkdtempSync(join(dir, 't-')), fixture = join(d, 'fixture.ts');
  writeFileSync(fixture, FIXTURE + extra);
  // the islands' debug object (RealWorld's e2e reads it) is the app's own global
  writeFileSync(join(d, 'globals.d.ts'), 'interface Window { __conduit_debug__: unknown }\n');
  writeFileSync(join(d, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'es2022', module: 'esnext', moduleResolution: 'bundler', lib: ['es2023', 'dom', 'dom.iterable'], strict: true,
      // RealWorld's middleware parameters have no JSDoc types: implicit any is the app's, not the API's
      noImplicitAny: false, checkJs: true, allowJs: true, noEmit: true, skipLibCheck: true, types: [],
      paths: { '@tiaforge-ui/sinter': [join(root, target)] },
    },
    files: [...apps, fixture, join(d, 'globals.d.ts')],
  }));
  try {
    execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(d, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8' });
    return [];
  } catch (e) {
    return String((e as { stdout?: string }).stdout || e).trim().split('\n');
  }
}

describe('app code against api.ts', () => {
  test("RealWorld's config and islands, weather's config and actions, every export of main: no diagnostics on either back end", () => {
    expect(tsc('src/index.ts')).toEqual([]);
    expect(tsc('src/next/rt/api.ts', "configure({ early: { safe: true } });\nconfigure({ early: { headers: { 'X-Client': 'web' } } });\n")).toEqual([]);
  }, 60_000);

  test('a wrong use is an error against api.ts too (the alias is in force)', () => {
    const out = tsc('src/next/rt/api.ts', "configure({ request: 'x' });\ninstance(document).resource('a').value(1);\n");
    expect(out.join('\n')).toMatch(/fixture\.ts\(\d+,\d+\): error TS2322[\s\S]*fixture\.ts\(\d+,\d+\): error TS2554/);
  }, 60_000);

  test("RealWorld's config module builds with api.ts: none of main's runtime in it; its size recorded", async () => {
    const out = await build({
      configFile: false, logLevel: 'silent', root,
      resolve: { alias: [{ find: /^@tiaforge-ui\/sinter$/, replacement: join(root, 'src/next/rt/api.ts') }] },
      build: { write: false, minify: true, modulePreload: false, rollupOptions: { input: apps[0]! } },
    }) as Rollup.RollupOutput[] | Rollup.RollupOutput;
    const chunks = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).filter((c): c is Rollup.OutputChunk => c.type == 'chunk');
    const ids = chunks.flatMap((c) => c.moduleIds).map((id) => id.slice(root.length + 1));
    expect(ids.filter((id) => id.startsWith('src/') && !/^src\/(next\/rt|shared)\//.test(id))).toEqual([]);
    expect(ids).toContain('src/next/rt/api.ts');
    const gz = chunks.reduce((n, c) => n + gzipSync(c.code, { level: 9 }).length, 0);
    console.log(`RealWorld config + islands with api.ts: ${gz} B gzip -9 (${ids.filter((i) => i.startsWith('src/')).join(', ')})`);
    // configure + instance: the API's share stays small (the request core is most of it)
    expect(gz).toBeLessThan(3000);
  }, 60_000);
});
