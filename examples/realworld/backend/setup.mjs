// The API the container serves beside the pages: the official RealWorld backend (realworld-apps/
// nitro-prisma-zod-realworld-example-app, Nitro + Prisma + SQLite), at an exact commit, with a few edits that each must
// match exactly once (a changed upstream file fails here instead of building something else):
// - a runtime entry that exports `fetch` (overlay/server/conduit/entry.mjs) instead of starting a server: server.mjs calls the
//   API in-process, through sinter's server layer, on the pages' own origin;
// - the Prisma client scoped to what the viewer may see (overlay/server/utils/conduit.ts, CONDUIT_ISOLATE);
// - its auth handler naming the viewer for that scope;
// - its path parameters decoded: it looks `/api/profiles/tia%40example.com` up as written, so a username (an email address,
//   a space) or an article's slug (`C++`) that a client has to encode was a 404.
// Then its own install (bun, from its lockfile), the Prisma client, the build, and the schema as SQL (from its
// schema.prisma: its one migration is older than the schema, and its `make setup` pushes the schema too).
//   node backend/setup.mjs            (examples/realworld; needs git and bun)
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const NITRO = {
  repo: 'https://github.com/realworld-apps/nitro-prisma-zod-realworld-example-app.git',
  commit: '80a168e455e78cb6f8c17f2d87af4a9ff3616b35',
};
const here = import.meta.dirname, dir = join(here, 'nitro');
const run = (cmd, cwd = dir, opts = {}) => execFileSync(cmd[0], cmd.slice(1), { cwd, stdio: ['ignore', 'inherit', 'inherit'], ...opts });

const EDITS = [
  ['nitro.config.ts', 'preset: "bun",', 'preset: "bun",\n  // the container calls the API in-process (examples/realworld/backend/server.mjs)\n  entry: "./conduit/entry.mjs",'],
  ['server/utils/prisma.ts', '_prisma = new PrismaClient({ adapter });', '_prisma = conduitScope(new PrismaClient({ adapter }));'],
  ['server/auth-event-handler.ts', 'return handler(event, {auth});', 'return conduitViewer(auth.id, () => handler(event, {auth}));'],
];

if (!existsSync(dir)) run(['git', 'clone', '-q', NITRO.repo, 'nitro'], here);
run(['git', 'fetch', '-q', 'origin', NITRO.commit]);
run(['git', 'checkout', '-q', '--force', NITRO.commit]);
run(['git', 'clean', '-qfdx', '-e', 'node_modules']);
for (const [file, from, to] of EDITS) {
  const path = join(dir, file), text = readFileSync(path, 'utf8'), n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`${file}: expected one match of ${JSON.stringify(from)}, found ${n}`);
  writeFileSync(path, text.replace(from, to));
}
// every route's `getRouterParam(event, 'username')`, in either quotes
let decoded = 0;
for (const f of readdirSync(join(dir, 'server/routes'), { recursive: true })) {
  if (!f.endsWith('.ts')) continue;
  const path = join(dir, 'server/routes', f), text = readFileSync(path, 'utf8');
  const out = text.replace(/getRouterParam\(event, (['"]\w+['"])\)/g, (_, name) => (decoded++, `getRouterParam(event, ${name}, { decode: true })`));
  if (out !== text) writeFileSync(path, out);
}
if (decoded !== 12) throw new Error(`server/routes: expected 12 path parameters to decode, found ${decoded}`);
cpSync(join(here, 'overlay'), dir, { recursive: true });
run(['bun', 'install', '--frozen-lockfile']);
run(['bun', 'x', 'prisma', 'generate']);
run(['bun', 'run', 'build']);
writeFileSync(join(dir, '.output', 'schema.sql'), execFileSync('bun', ['x', 'prisma', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'], { cwd: dir, encoding: 'utf8' }));
console.error(`backend: ${join(dir, '.output')}`);
