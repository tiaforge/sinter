// A component library's messages (docs/libraries.md#words): `messages/<language>.json` in its folder, in the format of
// the app's own message files, every id under the library's prefix (`{ "ui": { "close": "Close" } }`). They join the
// app's messages, the namespace `m`, so a library calls `m.ui.close()` in its markup and modules as an app calls its
// own, and everything that holds for the app's messages (one language per page, only the ones called are shipped)
// holds for them. The app's message files may hold any of them too, in any language: the app's text wins.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from './compiler/diagnostics.js';
import type { LoadedContent } from './content-node.js';
import { messagesType } from './messages/content.js';
import type { Message } from './messages/format.js';
import { flatten } from './messages/parse.js';

const MODULE = '@tiaforge-ui/sinter/messages', FORMAT = '@tiaforge-ui/sinter/messages/format';
type Entry = { id: string; m: Message };
type Texts = Record<string, Message>;

export interface LibraryMessages {
  /** the language whose file holds every message: what a language without one falls back to last */
  base: string;
  /** each language's messages by id, the prefix included */
  texts: Record<string, Texts>;
  files: string[];
}
type WithMessages = { name: string; prefix: string | null; messages: LibraryMessages | null };

/** the library's message files, or null when it has none; what is wrong in them as SN337 */
export function readLibraryMessages(name: string, prefix: string | null, folder: string, diagnostics: Diagnostic[]): LibraryMessages | null {
  const dir = join(folder, 'messages');
  if (!prefix || !existsSync(dir)) return null;
  const langs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  if (!langs.length) return null;
  const fail = (lang: string, message: string, hint?: string) => {
    diagnostics.push({ severity: 'error', code: 'SN337', message: `\`${name}\`: messages/${lang}.json: ${message}`, file: join(dir, `${lang}.json`), line: 1, col: 1, ...(hint ? { hint } : {}) });
  };
  const base = langs.includes('en') ? 'en' : langs[0]!, texts: Record<string, Texts> = {};
  for (const l of langs) {
    texts[l] = {};
    try {
      for (const [id, m] of flatten(JSON.parse(readFileSync(join(dir, `${l}.json`), 'utf8')) as Record<string, unknown>, `messages/${l}.json`)) texts[l]![id] = m;
    } catch (e) { fail(l, String((e as Error)?.message ?? e).split('\n')[0]!); }
    const off = Object.keys(texts[l]!).filter((id) => !id.startsWith(`${prefix}.`));
    if (off.length) fail(l, `${list(off)} ${off.length > 1 ? 'are' : 'is'} not under \`${prefix}\`, the prefix the library owns`, `put its messages in one group: \`{ "${prefix}": { … } }\``);
  }
  for (const l of langs) for (const p of wrongTexts(texts[l]!, texts[base]!, `messages/${base}.json`)) if (l !== base) fail(l, p);
  return { base, texts, files: langs.map((l) => join(dir, `${l}.json`)) };
}

const list = (ids: string[]) => ids.slice(0, 5).map((x) => `\`${x}\``).join(', ') + (ids.length > 5 ? `, … (${ids.length})` : '');
const inputs = (m: Message): string[] => [...('p' in m ? m.p : m.v.flatMap(([, p]) => p)).flatMap((x) => (typeof x === 'string' ? [] : [x.v])), ...('s' in m ? m.s.map((x) => x.n) : [])];

/** what is wrong with texts written for a library's messages: one it does not have, a placeholder it gives no value for */
function wrongTexts(own: Texts, base: Texts, where: string): string[] {
  const out: string[] = [], gone = Object.keys(own).filter((id) => !base[id]);
  if (gone.length) out.push(`${list(gone)} ${gone.length > 1 ? 'are' : 'is'} not in ${where}`);
  for (const [id, m] of Object.entries(own)) {
    const given = base[id] && inputs(base[id]), odd = given ? [...new Set(inputs(m))].filter((x) => !given.includes(x)) : [];
    if (odd.length) out.push(`\`${id}\` uses ${odd.map((x) => `\`{${x}}\``).join(', ')}, which the library gives no value for${given!.length ? ` (it gives ${[...new Set(given)].map((x) => `\`{${x}}\``).join(', ')})` : ''}`);
  }
  return out;
}

/**
 * A library's texts for one of the site's languages: its own file's, over its parents' (`de` for `de-AT`) as far as the
 * site does not have them as languages itself (their turn comes in the chain, with the app's texts for them); for the
 * site's base language, over the library's base.
 */
function textsFor(lib: LibraryMessages, lang: string, siteBase: string, site: readonly string[]): Texts {
  const order = [lang];
  for (let p = lang.replace(/-?[^-]*$/, ''); p && !site.includes(p); p = p.replace(/-?[^-]*$/, '')) order.push(p);
  if (lang === siteBase) order.push(lib.base);
  return Object.assign({}, ...order.reverse().map((l) => lib.texts[l]));
}

const merged = (libs: LibraryMessages[], lang: string, base: string, site: readonly string[], own: readonly Entry[]): Entry[] => {
  const all: Texts = Object.assign({}, ...libs.map((l) => textsFor(l, lang, base, site)));
  for (const e of own) all[e.id] = e.m;
  return Object.entries(all).map(([id, m]) => ({ id, m }));
};
const shipping = (libs: readonly WithMessages[]) => libs.filter((l): l is WithMessages & { prefix: string; messages: LibraryMessages } => !!l.messages);

/**
 * The content with the libraries' messages in its namespace `m`, made when the app has none. `locales`: the site's
 * languages where the content module declares none; `taken`: the helpers module has a namespace `m`.
 */
export function withLibraryMessages(content: LoadedContent | null, libraries: readonly WithMessages[], o: { locales?: readonly string[]; taken?: boolean }): LoadedContent | null {
  const libs = shipping(libraries);
  if (!libs.length) return content;
  const c: LoadedContent = content ?? { collections: new Map(), perLocale: new Map(), error: null, files: [], languages: null, perPoint: new Map(), namespaces: new Map() };
  c.files = [...c.files, ...libs.flatMap((l) => l.messages.files)];
  // (the app's own messages are not known: its error is the one to report)
  if (c.error) return c;
  const problems: string[] = [], who = libs.map((l) => `\`${l.name}\``).join(', ');
  const say = `${who} ${libs.length > 1 ? 'have' : 'has'} messages (docs/libraries.md#words), which are called \`m\``;
  const mine = [...c.namespaces].find(([, d]) => d.module === MODULE);
  if (o.taken) problems.push(`${say}, and the helpers module exports a namespace \`m\`: give that one another name`);
  else if (mine && mine[1].name !== 'm') problems.push(`${say}, and the app's \`inlang()\` names its messages \`${mine[1].name}\`: leave its \`namespace\` out`);
  else if (!mine && [...c.namespaces.values()].some((d) => d.name === 'm')) problems.push(`${say}, and the content module has a namespace \`m\` of its own: give that one another name`);
  const name = mine?.[0] ?? '(the libraries\' messages)';
  const site = c.languages?.list ?? o.locales ?? [], base = c.languages?.base ?? site[0] ?? libs[0]!.messages.base;
  const messages = libs.map((l) => l.messages);
  const check = (own: readonly Entry[], lang: string) => {
    for (const l of libs) {
      const texts = Object.fromEntries(own.filter((e) => e.id === l.prefix || e.id.startsWith(`${l.prefix}.`)).map((e) => [e.id, e.m]));
      for (const p of wrongTexts(texts, l.messages.texts[l.messages.base]!, `the messages of \`${l.name}\`, whose prefix \`${l.prefix}\` is`)) problems.push(`the app's messages (${lang}): ${p}`);
    }
  };
  const points = c.perPoint.get(name);
  if (points) {
    // loaded per axis: the point's language is its `languages()` entry's key
    const at = points.per.findIndex((n) => c.collections.get(n)?.key === 'tag');
    for (const [k, own] of points.values) {
      const lang = (at >= 0 && k.split('\0')[at]) || base;
      check(own as Entry[], lang);
      // (a point has no chain of languages: what its language lacks is the base's)
      const entries = new Map([...merged(messages, base, base, site, []), ...merged(messages, lang, base, [], own as Entry[])].map((e) => [e.id, e]));
      points.values.set(k, [...entries.values()]);
    }
  } else if (site.length) {
    for (const l of site) {
      if (!c.perLocale.has(l)) c.perLocale.set(l, new Map());
      const own = (c.perLocale.get(l)!.get(name)?.value ?? []) as Entry[];
      check(own, l);
      c.perLocale.get(l)!.set(name, { key: 'id', value: merged(messages, l, base, site, own) });
    }
  } else c.collections.set(name, { key: 'id', value: merged(messages, base, base, site, []) });
  const all = (points ? [...points.values.values()][0] : c.perLocale.get(base)?.get(name)?.value ?? c.collections.get(name)?.value) as Entry[] | undefined;
  c.namespaces.set(name, { name: 'm', format: FORMAT, module: MODULE, type: messagesType(all ?? []) });
  if (problems.length) c.error = problems.join('\n');
  return c;
}

type Manifest = { namespaces: Record<string, { module: string; members: string[]; type?: string }> };
type ContentNs = Record<string, { entries: Record<string, unknown>; format: string | null }>;

/** The same for `sinter check` and the editor, which run no loaders: the libraries' files beside what the build's snapshot has (none yet, or an older one). */
export function checkedLibraryMessages<H extends Manifest>(libraries: readonly WithMessages[], helpers: H, contentNs?: ContentNs): { helpers: H; contentNs?: ContentNs } {
  const libs = shipping(libraries), own = helpers.namespaces.m;
  // (a namespace `m` of the helpers module: the build says what to do about it)
  if (!libs.length || (own && contentNs?.m?.format !== FORMAT)) return { helpers, ...(contentNs ? { contentNs } : {}) };
  const entries: Record<string, unknown> = {};
  for (const l of libs) for (const [id, m] of Object.entries(l.messages.texts[l.messages.base]!)) entries[id] = { id, m };
  Object.assign(entries, contentNs?.m?.entries);
  return {
    helpers: { ...helpers, namespaces: { ...helpers.namespaces, m: { module: 'sinter:content/m', members: Object.keys(entries).sort(), type: messagesType(Object.values(entries) as Entry[]) } } },
    contentNs: { ...contentNs, m: { entries, format: FORMAT } },
  };
}

/** a library's own messages as a loaded namespace, for the types its modules are checked with in its own repository */
export const ownMessagesType = (lib: WithMessages): { name: string; format: string; module: string; type: string } | null =>
  (lib.messages ? { name: 'm', format: FORMAT, module: MODULE, type: messagesType(Object.entries(lib.messages.texts[lib.messages.base]!).map(([id, m]) => ({ id, m }))) } : null);
