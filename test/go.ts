// The redirect pages' script (src/locales.ts `GO_JS`) run in a context as a page runs it: test/locales.test.ts,
// test/page-urls.test.ts.
import { runInNewContext } from 'node:vm';
import { expect } from 'vitest';
import { GO_JS } from '../src/locales.js';

/**
 * A redirect page's script (`GO_JS`, the one file every such page names, never inline) run as its page's
 * `<script src data-sn-*>` runs it: its settings from its element's attributes
 */
export function runGo(html: string, o: { cookie?: string; languages?: string[]; pathname?: string; search?: string; hash?: string; replace: (u: string) => void }): void {
  const tag = /<script src="[^"]+"([^>]*)><\/script>/.exec(html);
  if (!tag) throw new Error('no redirect script');
  expect(html).not.toMatch(/<script>/);
  const un = (v: string) => v.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
  const dataset: Record<string, string> = {};
  for (const m of tag[1]!.matchAll(/data-sn-([\w-]+)="([^"]*)"/g)) dataset['sn' + m[1]![0]!.toUpperCase() + m[1]!.slice(1)] = un(m[2]!);
  runInNewContext(GO_JS, { document: { cookie: o.cookie ?? '', currentScript: { dataset } }, navigator: { languages: o.languages ?? [] }, location: { search: o.search ?? '', hash: o.hash ?? '', pathname: o.pathname ?? '/', replace: o.replace } });
}

