// Content namespaces in the compiler (docs/proposals/messages.md §1): nested ids, folding, the page module's code.
import { expect, test } from 'vitest';
import type { CompileOptions } from '../../src/compiler/index.js';
import { nextCompile } from '../helpers/next-code.js';

const entries = { 'inbox.title': { t: 'Inbox' }, 'inbox.unread': { t: '{n} unread' }, plain: { t: 'Plain' } };
const formatFn = (e: unknown, a: unknown) => (e as { t: string }).t.replace('{n}', String((a as { n?: number } | undefined)?.n ?? ''));
const opts: CompileOptions = {
  file: '/app/index.html', root: '/app', dev: false, prerender: true, moduleSrc: '/m.js', readFile: () => '',
  helpers: { module: null, names: [], namespaces: { m: { module: 'sinter:content/m', members: Object.keys(entries).sort() } } },
  contentNs: { m: { entries, format: '/src/fmt.ts', formatFn } },
};

test('a nested id is one entry: folded over constants, compiled over data with its entry alone', () => {
  const out = nextCompile('<sn-resource name="inbox" src="/api/inbox"></sn-resource><h1 data-sn-text="m.inbox.title()"></h1><p data-sn-text="m.inbox.unread({ n: inbox.n })"></p>', opts);
  expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(out.html).toContain('>Inbox</h1>');
  // the page's code calls the one entry over data, by its nested id's name; the folded one is gone
  expect(out.namespaces).toEqual({ m: ['inbox.unread'] });
  expect(out.fns.join('\n')).toContain('m$inbox$$unread({ n: $.$r.inbox.n })');
  expect(out.code).not.toContain('"Inbox"');
});

// NEXT BUG (phase 5 port, flagged): gen/index.ts `imports` names a namespace member `${ns}$${m}` (`m$inbox.unread`),
// not the compiler's `nsLocal` (`m$inbox$$unread`), so a nested id's entry is never declared: the code calls an
// undefined name. `test.fails` until it is fixed; then make it a plain test.
test.fails('next declares a nested id\'s entry, compiled with its entry alone', () => {
  const out = nextCompile('<sn-resource name="inbox" src="/api/inbox"></sn-resource><h1 data-sn-text="m.inbox.title()"></h1><p data-sn-text="m.inbox.unread({ n: inbox.n })"></p>', opts);
  expect(out.code).toMatch(/import \{ format as [\w$]+ \} from "\/src\/fmt\.ts";/);
  expect(out.code).toMatch(/m\$inbox\$\$unread = /);
  expect(out.code).toContain('{"t":"{n} unread"}');
});

test('a group or a typo in a nested id is SN206, with the ids that start like it', () => {
  const d = (x: string) => nextCompile(`<p data-sn-text="${x}"></p>`, opts).diagnostics.filter((e) => e.code === 'SN206').map((e) => e.message);
  expect(d('m.inbox()')).toEqual([expect.stringMatching(/`m\.inbox` is not .*namespace `m`/)]);
  expect(d('m.inbox.titel()')).toEqual([expect.stringMatching(/`m\.inbox\.titel` is not an entry of namespace `m`.*inbox\.title/)]);
  expect(d('m.plain()')).toEqual([]);
});
