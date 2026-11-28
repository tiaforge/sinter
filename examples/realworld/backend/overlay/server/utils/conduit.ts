// What a visitor may read: the seeded content (users whose email ends in SEED_DOMAIN: examples/realworld/backend/seed.mjs)
// and their own, nothing of other visitors': their articles, comments, profiles and tags do not exist for anyone else.
// A public demo then shows nobody what a stranger wrote. On by default; CONDUIT_ISOLATE=0 turns it off (the e2e suite's
// cross-user tests read one user's content as another).
//
// One Prisma client extension: every read of articles, comments and tags, and every read of a user by username (a
// profile, a follow), gets the condition; a relation read through an article (its comments) too. Reads by id or email
// (GET /user, signing in) and writes are left as they are: a write to something the viewer cannot read starts with a read
// of it (by slug or username) and stops at its 404.
import { AsyncLocalStorage } from 'node:async_hooks';

export const SEED_DOMAIN = '@seed.conduit.invalid';
const viewer = new AsyncLocalStorage<number>();
const isolate = process.env.CONDUIT_ISOLATE !== '0';

/** Runs a request's handler as the signed-in user `id` (auth-event-handler.ts). */
export const conduitViewer = <T>(id: number, run: () => T): T => viewer.run(id, run);

const visibleUser = () => ({ OR: [{ email: { endsWith: SEED_DOMAIN } }, { id: viewer.getStore() ?? -1 }] });
const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);

/** `where` with `extra` added; a unique field stays at the top, as findUnique needs it. */
function and(where: any, extra: any) {
  if (!where) return extra;
  const list = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return { ...where, AND: [...list, extra] };
}

/** A relation's `select`/`include` entry with a condition on what it lists. */
function scopeRelation(args: any, key: string, extra: () => any) {
  for (const k of ['select', 'include']) {
    const rel = args?.[k]?.[key];
    if (rel === true) args[k][key] = { where: extra() };
    else if (rel && typeof rel === 'object') rel.where = and(rel.where, extra());
  }
}

export function conduitScope<C extends { $extends: (e: any) => any }>(client: C): C {
  if (!isolate) return client;
  return client.$extends({
    name: 'conduit-visibility',
    query: {
      article: {
        $allOperations({ operation, args, query }: any) {
          if (READS.has(operation)) {
            args.where = and(args.where, { author: visibleUser() });
            scopeRelation(args, 'comments', () => ({ author: visibleUser() }));
          }
          return query(args);
        },
      },
      comment: {
        $allOperations({ operation, args, query }: any) {
          if (READS.has(operation)) args.where = and(args.where, { author: visibleUser(), article: { author: visibleUser() } });
          return query(args);
        },
      },
      tag: {
        $allOperations({ operation, args, query }: any) {
          if (READS.has(operation)) args.where = and(args.where, { articles: { some: { author: visibleUser() } } });
          return query(args);
        },
      },
      user: {
        $allOperations({ operation, args, query }: any) {
          if (READS.has(operation) && args?.where?.username != null) args.where = and(args.where, visibleUser());
          return query(args);
        },
      },
    },
  }) as C;
}
