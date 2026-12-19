// @vitest-environment node
// packages/create: `npm create sinter` copies the template; its demo API answers as the
// pages expect; the template builds with both checkers on and fails on the typos its README names.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../src/vite.js';
import { resolvedBackend } from '../src/next/backend.js';

const repo = resolve(import.meta.dirname, '..');
const bin = join(repo, 'packages/create/index.js');
const tmp = mkdtempSync(join(tmpdir(), 'sinter-create-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs the scaffolder in `tmp`. */
const create = (...args: string[]) => execFileSync(process.execPath, [bin, ...args], { cwd: tmp, encoding: 'utf8', env: { ...process.env, npm_config_user_agent: 'npm/11' } });

test('copies the template, restores .gitignore and names the package after the directory', () => {
  const out = create('My App');
  const dir = join(tmp, 'My App');
  expect(readdirSync(dir).sort()).toEqual(['.gitignore', 'AGENTS.md', 'CLAUDE.md', 'README.md', 'index.html', 'mocks.json', 'package.json', 'server', 'src', 'task.html', 'tsconfig.json', 'vite.config.js']);
  expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name).toBe('my-app');
  expect(out).toContain('cd "My App"\n  npm install\n  npm run dev');
  expect(() => create('My App')).toThrow();
});

test('the template\'s mocks.json (`npm run render`) answers what the pages load, with tasks shaped as the Task type', () => {
  const t = join(repo, 'packages/create/template');
  const mocks = JSON.parse(readFileSync(join(t, 'mocks.json'), 'utf8')) as Record<string, unknown>;
  expect(JSON.parse(readFileSync(join(t, 'package.json'), 'utf8')).scripts.render).toBe('sinter render index.html --api mocks.json');
  // the routes index.html and task.html request
  expect(Object.keys(mocks)).toEqual(expect.arrayContaining(['GET /api/tasks', 'GET /api/tasks/t1']));
  const fields = [...readFileSync(join(t, 'src/sinter.types.ts'), 'utf8').match(/interface Task \{([^}]*)\}/)![1]!.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]).sort();
  for (const task of [...(mocks['GET /api/tasks'] as object[]), mocks['GET /api/tasks/t1'] as object]) expect(Object.keys(task).sort()).toEqual(fields);
});

test('the template asks for the version of sinter this repo is at', () => {
  const pkg = (p: string) => JSON.parse(readFileSync(join(repo, p), 'utf8'));
  const { version } = pkg('package.json');
  expect(pkg('packages/create/package.json').version).toBe(version);
  // a scoped package is published private unless it says otherwise
  expect(pkg('packages/create/package.json').publishConfig).toEqual({ access: 'public' });
  expect(pkg('packages/create/template/package.json').dependencies['@tiaforge-ui/sinter']).toBe(`^${version}`);
});

describe('the demo API', () => {
  let server: ViteDevServer;
  let base: string;
  beforeAll(async () => {
    const { default: api } = await import(join(repo, 'packages/create/template/server/api.js'));
    server = await createServer({ configFile: false, root: tmp, logLevel: 'silent', plugins: [api()], server: { port: 0 } });
    await server.listen();
    base = `http://localhost:${(server.httpServer!.address() as { port: number }).port}`;
  });
  afterAll(() => server?.close());

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };

  test('creates, changes and deletes tasks, and streams each change', async () => {
    const events: string[] = [];
    const stream = new AbortController();
    const reading = fetch(base + '/api/events', { signal: stream.signal }).then(async (res) => {
      const decoder = new TextDecoder();
      for await (const chunk of res.body!) events.push(decoder.decode(chunk));
    }).catch(() => {});

    const all = await call('GET', '/api/tasks');
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThan(0);

    const created = await call('POST', '/api/tasks', { title: '  Ship it ' });
    expect(created).toMatchObject({ status: 201, body: { title: 'Ship it', done: false, notes: '' } });
    const id = created.body.id;
    expect(await call('PATCH', `/api/tasks/${id}`, { done: true, notes: 'n' })).toMatchObject({ status: 200, body: { id, done: true, notes: 'n' } });
    expect(await call('POST', '/api/tasks', { title: ' ' })).toMatchObject({ status: 422 });
    expect(await call('DELETE', `/api/tasks/${id}`)).toEqual({ status: 204, body: null });
    expect(await call('GET', `/api/tasks/${id}`)).toMatchObject({ status: 404 });

    await new Promise((r) => setTimeout(r, 50));
    stream.abort();
    await reading;
    const text = events.join('');
    expect(text).toContain(`event: task_updated\ndata: {"task":{"id":"${id}","title":"Ship it"`);
    expect(text).toContain(`event: task_removed\ndata: {"id":"${id}"}`);
  });

  test('"fail next change": the next change is refused, reads are not, and only once', async () => {
    const [first] = (await call('GET', '/api/tasks')).body;
    expect((await call('POST', '/api/fail-next')).status).toBe(204);
    expect((await call('GET', '/api/tasks')).status).toBe(200);
    expect(await call('PATCH', `/api/tasks/${first.id}`, { done: !first.done })).toMatchObject({ status: 503, body: { message: expect.any(String) } });
    expect((await call('PATCH', `/api/tasks/${first.id}`, { done: !first.done })).status).toBe(200);
  });
});

// temper is a devDependency of the repo, for this build
const temperDir = join(repo, 'node_modules/@tiaforge-ui/temper');

test('the template turns strict mode on, and tells agents to keep it on', () => {
  expect(readFileSync(join(repo, 'packages/create/template/vite.config.js'), 'utf8')).toContain('sinter({ strict: true })');
  expect(readFileSync(join(repo, 'packages/create/template/AGENTS.md'), 'utf8')).toContain('Do not turn `strict` off');
});

describe('the template builds', () => {
  const dir = join(tmp, 'built');
  const src = resolve(repo, 'src');
  const alias = [
    { find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` },
    { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` },
    { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` },
  ];

  beforeAll(() => {
    create('built');
    const modules = join(dir, 'node_modules');
    mkdirSync(join(modules, '@tiaforge-ui'), { recursive: true });
    symlinkSync(temperDir, join(modules, '@tiaforge-ui/temper'));
    symlinkSync(repo, join(modules, '@tiaforge-ui/sinter'));
    symlinkSync(join(repo, 'node_modules/typescript'), join(modules, 'typescript'));
  });

  const run = async (edit?: [string, string]) => {
    const page = join(dir, 'index.html');
    const original = readFileSync(page, 'utf8');
    if (edit) {
      expect(original).toContain(edit[0]);
      writeFileSync(page, original.replace(edit[0], edit[1]));
    }
    try {
      const { default: temper } = await import(join(temperDir, 'lib/vite.js'));
      const { default: api } = await import(join(dir, 'server/api.js'));
      const input = { index: join(dir, 'index.html'), task: join(dir, 'task.html') };
      await build({
        configFile: false, root: dir, logLevel: 'silent', appType: 'mpa',
        plugins: [sinter({ typecheck: true, strict: true }), temper(), api()],
        resolve: { alias },
        build: { outDir: join(dir, 'dist'), emptyOutDir: true, rollupOptions: { input } },
      });
    } finally {
      writeFileSync(page, original);
    }
  };

  test('`npm run check` runs TypeScript on the app\'s own modules first, and the template passes it', () => {
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.check).toBe('tsc --noEmit && sinter check && temper check .');
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).devDependencies.typescript).toBeTruthy();
    // `sinter check` leaves the app's src/*.ts to it (sinter's types are its built dist/, as installed):
    // a fresh clone has no dist/, so the declarations are built first (a couple of seconds)
    if (!existsSync(join(repo, 'dist/index.d.ts'))) execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '-p', join(repo, 'tsconfig.build.json')], { cwd: repo });
    const tsc = spawnSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', dir], { cwd: dir, encoding: 'utf8' });
    expect(tsc.stdout + tsc.stderr).toBe('');
    expect(tsc.status).toBe(0);
  }, 60_000);

  test('with both checkers on', async () => {
    await run();
    // task.html is a directory's index (task/index.html at /task/); task.html redirects there
    // (the next back end also writes the inline scripts' hashes for a server's CSP: .sinter/csp.json, docs/security.md)
    const next = resolvedBackend() == 'next';
    expect(readdirSync(join(dir, 'dist')).sort()).toEqual([...(next ? ['.sinter'] : []), '_redirects', 'assets', 'index.html', 'task', 'task.html']);
    if (next) expect(readdirSync(join(dir, 'dist/.sinter'))).toEqual(['csp.json']);
    expect(readFileSync(join(dir, 'dist/_redirects'), 'utf8')).toContain('/task.html  /task/  301');
  }, 60_000);

  test.each([
    ['t.title', 't.titel', /SN208[^\n]*Property 'titel' does not exist on type 'Task'. Did you mean 'title'\?/],
    ['visible(tasks, q, show)', 'visible(tasks, qq, show)', /SN201[^\n]*`qq` is not defined here. Did you mean `q`\?/],
    ['data-tm-icon="trash-2" data-tm-variant="ghost"', 'data-tm-icon="trash-2" data-tm-variant="danger"', /TM101 data-tm-variant="danger" is not valid. Did you mean data-tm-tone="danger"\?/],
  ])('the README\'s typo %s → %s fails the build', async (from, to, message) => {
    await expect(run([from, to])).rejects.toThrow(message);
  }, 60_000);
});
