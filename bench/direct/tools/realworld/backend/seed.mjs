// The container's database: made fresh at every start (the file is removed first), from the backend's schema
// (nitro/.output/schema.sql, backend/setup.mjs), with the seeded authors, articles, tags and comments below, the only
// content every visitor sees (overlay/server/utils/conduit.ts). Visitors' accounts get the time they were made, and
// `purge()` removes those older than a day, with everything they wrote (the schema's cascades).
// Bun's SQLite, before Nitro opens the file.
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync, rmSync } from 'node:fs';

export const SEED_DOMAIN = '@seed.conduit.invalid';
const DAY = 24 * 60 * 60;

const AUTHORS = [
  { username: 'ada', bio: 'Builds small web apps and measures them.' },
  { username: 'linus', bio: 'Writes about HTML, HTTP and the first paint.' },
];

const ARTICLES = [
  {
    author: 'ada', title: 'Pages first, scripts second', tags: ['html', 'sinter'],
    description: 'What a sinter page sends before any script runs.',
    body: `A sinter page is HTML first. The build compiles each page's bindings and writes what it already knows into the
file: the layout, the links, the text that needs no data.

## What the first frame holds

- the page's own markup, with its styles
- every binding the build could resolve
- placeholders for the data, sized so nothing moves when it comes in

The page module arrives afterwards and takes over the elements that are already there. Nothing is rendered twice.`,
    comments: [{ author: 'linus', body: 'The part about sizing the placeholders is the one people skip. It is the whole difference in CLS.' }],
  },
  {
    author: 'linus', title: 'Data in the page', tags: ['server', 'sinter', 'performance'],
    description: 'Why the server layer writes the API answers into the HTML.',
    body: `When a page's data comes from an API, the browser asks for it after it has the page. On a phone that is one more
round trip before the content shows.

The server layer asks first. It makes the same requests the page would make, in the same order, and writes the answers
into the placeholders while the head of the page is already on its way.

\`\`\`js
const sinter = await embed({ dir: 'dist' });
Bun.serve({ fetch: sinter.wrap(app.fetch) });
\`\`\`

Signed in, the session cookie comes with the page request, so the answers are the reader's own.`,
    comments: [
      { author: 'ada', body: 'And without the layer the same build still works: the browser makes those requests itself.' },
      { author: 'linus', body: 'Right, it is optional. The pages do not change.' },
    ],
  },
  {
    author: 'ada', title: 'Measuring the whole visit', tags: ['performance', 'lighthouse'],
    description: 'Every page of the app under the same conditions, signed out and signed in.',
    body: `A score for the home page says little about the article page, or about a reader who is signed in.

So the benchmark audits every page: the feed, a tag, an article, a profile, the forms, and the signed-in views of
each, every implementation built from source and served on one machine against the same API.

| page | what it waits for |
| --- | --- |
| home | the article list |
| article | the article and its comments |
| profile | the profile and its articles |

The median of several runs, with their range, because one run proves nothing.`,
    comments: [],
  },
  {
    author: 'linus', title: 'Forms without a framework', tags: ['html', 'forms'],
    description: 'Sign-in, settings and the editor as plain forms with a little state.',
    body: `The editor, the settings and the sign-in pages are forms. Their fields bind to state, the submit sends the
request the form names, and the server's errors show in a list beside them.

1. The form's \`action\` is the API operation.
2. Each field is a model of the state.
3. A failed send fills \`$error\`; the page decides where it shows.

There is no form library: the form element already does most of the work.`,
    comments: [{ author: 'ada', body: 'I like that the error list is just markup reading `$error`.' }],
  },
];

/** A new database at `file`, with the schema and the seed. */
export function prepare(file, schemaFile) {
  for (const f of [file, `${file}-journal`, `${file}-wal`, `${file}-shm`]) if (existsSync(f)) rmSync(f);
  const db = new Database(file, { create: true });
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(schemaFile, 'utf8'));
  // when each visitor's account was made (not in the backend's schema: its client never reads it)
  db.exec(`ALTER TABLE "User" ADD COLUMN "conduitCreatedAt" INTEGER NOT NULL DEFAULT 0;
    CREATE TRIGGER "conduit_user_created" AFTER INSERT ON "User" BEGIN
      UPDATE "User" SET "conduitCreatedAt" = unixepoch() WHERE "id" = NEW."id";
    END;`);
  const user = db.prepare('INSERT INTO "User" ("email", "username", "password", "bio") VALUES (?, ?, ?, ?) RETURNING "id"');
  // no password signs in to a seeded account: '!' is not a bcrypt hash
  const ids = Object.fromEntries(AUTHORS.map((a) => [a.username, user.get(`${a.username}${SEED_DOMAIN}`, a.username, '!', a.bio).id]));
  const tagId = (name) => db.prepare('INSERT INTO "Tag" ("name") VALUES (?) ON CONFLICT ("name") DO UPDATE SET "name" = excluded."name" RETURNING "id"').get(name).id;
  const start = Date.UTC(2026, 10, 2);
  ARTICLES.forEach((a, i) => {
    const at = new Date(start + i * 3 * 86400000).toISOString();
    const slug = a.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const { id } = db.prepare('INSERT INTO "Article" ("slug", "title", "description", "body", "createdAt", "updatedAt", "authorId") VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING "id"')
      .get(slug, a.title, a.description, a.body, at, at, ids[a.author]);
    for (const t of a.tags) db.prepare('INSERT INTO "_ArticleToTag" ("A", "B") VALUES (?, ?)').run(id, tagId(t));
    a.comments.forEach((c, j) => {
      const cat = new Date(start + i * 3 * 86400000 + (j + 1) * 3600000).toISOString();
      db.prepare('INSERT INTO "Comment" ("body", "createdAt", "updatedAt", "articleId", "authorId") VALUES (?, ?, ?, ?, ?)').run(c.body, cat, cat, id, ids[c.author]);
    });
  });
  db.close();
}

/** Removes the visitors whose account is older than a day, with what they wrote, favorited and followed. */
export function purge(file) {
  const db = new Database(file);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    const { changes } = db.prepare(`DELETE FROM "User" WHERE "email" NOT LIKE ? AND "conduitCreatedAt" < unixepoch() - ?`).run(`%${SEED_DOMAIN}`, DAY);
    // the tags only their articles had (nobody could see them, but they would pile up)
    if (changes) db.exec('DELETE FROM "Tag" WHERE "id" NOT IN (SELECT "B" FROM "_ArticleToTag")');
    return changes;
  } finally { db.close(); }
}
