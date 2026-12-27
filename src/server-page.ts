// What a listed page's function calls (`sinter({ embed: { html } })`, experimental, docs/server.md#finished-html-for-chosen-pages):
// the build writes each page as such a function (src/server-html.ts) into its compute module (`sinter-compute.mjs`), which a
// server runs in Node, Bun or Deno. The expressions are the page's own, as the early script calls them (src/early.ts), so what
// is written is what the browser draws; only the writing of a text, an attribute, a branch or a row is here.
import { runJob, type JobNeed } from './compute-key.js';
import { once } from './compute-memo.js';
import { config } from './runtime/config.js';
import { schemesOf, STYLE_BAD, urlAllowed } from './runtime/security.js';

type Scope = Record<string, any>;
/** one of the page's functions, over the scope */
type Fn = ($: Scope) => any;
type Body = (s: Scope) => string;

/** a page as the build writes it */
export interface Page {
  /** the page's language, when it has one */
  lang?: string;
  /** its resources: the placeholder's id, the name, and how the value is read off the answer */
  data: Array<[id: number, name: string, ...JobNeed]>;
  /** the helpers the server runs for it (docs/compute.md): the placeholder's id, how the page calls it, the helper, its arguments, the places in `data` it reads */
  jobs: Array<[id: number, call: string, f: (...a: any[]) => unknown, args: (d: unknown[]) => unknown[], needs: number[]]>;
  /** the placeholders whose data the page only shows, and the places that show it: with all of them written, the data stays out (`-`) */
  shown?: { ids: number[]; roots: number[] };
  /** a calendar date is shown with a time: in the visitor's time zone, as any other */
  timed?: true;
  body: Body;
}
/** what the server says besides the answers: the address's parameters, the resources it has no answer of (their places), and the time zone it was told to use */
interface About { url?: Record<string, string | string[]>; none?: number[]; zone?: string | null }

/** a value only the browser knows, or one whose data the server doesn't have */
const NONE = Symbol('none'), NO_DATA = {};
/** in `<html>`, until the page is written: no text of the data has a `<` */
export const TOLD = '<!--told-->';

let left = false, around = false, marks = true;
let roots: number[] = [], results: Array<{ call: string; args: unknown[]; v: unknown }> = [];
/** for each offset from UTC (minutes) the earliest and the latest of the times in the page (seconds since 1970) */
let times: Array<[offset: number, from: number, to: number]> = [], calendar = false;

/** the time zone last found to be one */
let zoned = '';

const RealDate = Date;
/** `Date` while a page is written: which times it read, for visitors in other time zones; what reads the clock is the browser's */
const SeenDate = function (this: unknown, ...a: unknown[]): unknown {
  if (!new.target || !a.length) left = true;
  if (!new.target) return RealDate();
  const d: Date = new.target === (SeenDate as unknown) ? new (RealDate as any)(...a) : Reflect.construct(RealDate, a, new.target);
  const at = Math.floor(d.getTime() / 1000);
  if (Number.isNaN(at) || (!calendar && typeof a[0] == 'string' && a[0].length == 10)) return d;
  const offset = -d.getTimezoneOffset(), t = times.find((x) => x[0] === offset);
  if (!t) times.push([offset, at, at]); else if (at < t[1]) t[1] = at; else if (at > t[2]) t[2] = at;
  return d;
} as unknown as DateConstructor;
// (its statics are Date's, and any Date is an instance of it)
Object.setPrototypeOf(SeenDate, RealDate);
Object.defineProperty(SeenDate, 'prototype', { value: RealDate.prototype });
SeenDate.now = () => { left = true; return RealDate.now(); };

/** what throws for a name it doesn't have; one of each for all pages: objects with a prototype of their own never share a shape, and every read of theirs is slow */
const asks = (e: () => unknown) => new Proxy({}, { get(_, k) { if (typeof k == 'string') throw e(); } });
const unknown = () => Error('sinter: the browser\'s');
const ASKS = asks(unknown), WAITS = asks(() => NO_DATA);

/** a binding's value; one that throws leaves its place as it is, for the browser to write (but where it waits for data no one has yet) */
const known = (f: Fn, s: Scope): any => { if (around) left = true; try { return f(s); } catch (e) { if (e !== NO_DATA) left = true; return NONE; } };

const CODES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\u00a0': '&nbsp;' };
const esc = (v: unknown): string => { const t = '' + (v as string); return /[&<>"\u00a0]/.test(t) ? t.replace(/[&<>"\u00a0]/g, (c) => CODES[c]!) : t; };
const attr = (name: string, v: string) => ` ${name}="${esc(v)}"`;

/** an element's text; `fixed`: its content when unknown */
export const text = (s: Scope, f: Fn, fixed: string): string => { const v = known(f, s); return v === NONE ? fixed : v == null ? '' : esc(v); };
/** a text without an element: an empty comment holds its place, and one after it keeps the next text apart (`more`) */
export const run = (s: Scope, f: Fn, more: 0 | 1): string => {
  const v = known(f, s), t = v === NONE || v == null ? '' : esc(v);
  return !marks || (t && !more) ? t : t ? t + '<!--.-->' : '<!---->';
};
/** an attribute; `tag`: its element, when the value's scheme is to be checked */
export const set = (s: Scope, f: Fn, name: string, tag: string | 0, fixed: string | null): string => {
  const v = known(f, s);
  if (v === NONE) return fixed == null ? '' : attr(name, fixed);
  if (v == null || v === false) return '';
  const t = v === true ? '' : '' + v;
  // (a path has no scheme to check)
  return tag && t[0] !== '/' && !urlAllowed({ localName: tag } as Element, name, t, 'https:', schemes) ? '' : attr(name, t);
};
const schemes = schemesOf([]);
export const hidden = (s: Scope, f: Fn, fixed: string | null): string => set(s, ($) => !f($), 'hidden', 0, fixed);
export const classes = (s: Scope, fixed: string, more: Array<[string | null, Fn]>): string => {
  const all = new Set(fixed.split(/\s+/).filter(Boolean));
  for (const [n, f] of more) {
    const v = known(f, s);
    if (v === NONE) continue;
    const [name, on] = n == null ? (v?.[0] ? v : []) : [n, v];
    if (name) { if (on) all.add(name); else all.delete(name); }
  }
  return all.size ? attr('class', [...all].join(' ')) : '';
};
export const styles = (s: Scope, fixed: string, more: Array<[string, Fn]>): string => {
  let t = fixed;
  for (const [n, f] of more) {
    const v = known(f, s);
    // (a value is one declaration's, and loads nothing)
    if (v === NONE || v == null || v === false || STYLE_BAD.test(v) || /[;{}]/.test(v)) continue;
    t += (t && !/;\s*$/.test(t) ? ';' : '') + n + ':' + v;
  }
  return t ? attr('style', t) : '';
};
/**
 * What a name is outside a row, a component or a state: a name is set on the page's one scope while its place is written, and
 * set back after it, which is several times faster than a scope of its own for each (`in`: an unknown name would throw)
 */
const had = (s: Scope, name: string): unknown => (name in s ? s[name] : undefined);
/** which branch it is, where it is not the first */
const which = (i: number) => (i && marks ? `<!--${i + 1}-->` : '');
export const iff = (s: Scope, f: Fn, a: Body, b: Body | null): string => { const v = known(f, s); return v === NONE ? '' : v ? a(s) : b ? which(1) + b(s) : ''; };
export const each = (s: Scope, f: Fn, item: string, index: string | null, row: Body): string => {
  const l = known(f, s);
  if (!Array.isArray(l)) return '';
  const was = had(s, item), wasIndex = index && had(s, index), wasProps = had(s, '$pp'), props = item.startsWith('$p');
  let o = '';
  for (let i = 0; i < l.length; i++) {
    s[item] = l[i];
    if (props) s.$pp = l[i];
    if (index) s[index] = i;
    // (the HTML parser would join the texts of two rows)
    o += (o && marks ? '<!--,-->' : '') + row(s);
  }
  s[item] = was;
  if (props) s.$pp = wasProps;
  if (index) s[index] = wasIndex;
  return o;
};
/** a component by its number and props */
export const choice = (s: Scope, f: Fn, cases: Array<[item: string, body: Body]>): string => {
  const v = known(f, s), c = v !== NONE && v ? cases[v[0]] : undefined;
  if (!c) return '';
  const was = had(s, c[0]), wasProps = had(s, '$pp');
  s[c[0]] = s.$pp = v[1];
  const o = which(v[0]) + c[1](s);
  s[c[0]] = was;
  s.$pp = wasProps;
  return o;
};
/** `stored`: the browser may have another value than the first one, for all that is inside */
export const state = (s: Scope, f: Fn, name: string, stored: 0 | 1, body: Body): string => {
  const v = known(f, s), before = around, was = had(s, name);
  if (v === NONE || stored) around = true;
  if (v !== NONE) s[name] = v;
  const o = body(s);
  s[name] = was;
  around = before;
  return o;
};
/** what a component's script renders, from its props */
export const part = (s: Scope, f: Fn, body: Body): string => {
  const v = known(f, s), before = marks;
  if (v === NONE) return '';
  marks = false;
  try { const $ = Object.create(ASKS); $.$r = v; return body($); } finally { marks = before; }
};
/** nothing: a value there is the browser's to write */
export const empty = (s: Scope, f: Fn): string => { const v = known(f, s); if (v !== NONE && v) left = true; return ''; };
/** a place of the page; `own`: some of it is the browser's whatever the data */
export const root = (s: Scope, id: number, own: 0 | 1, body: Body): string => {
  const before = left;
  left = !!own || around;
  const o = body(s);
  if (left) roots.push(id);
  left = before;
  return o;
};

/** a waiting let's wrapper, and its call: the helper itself, once for the same arguments (compiler/early-parts.ts writes them so) */
export const $cw = (f: () => unknown): unknown => f();
export const calls = (jobs: () => Page['jobs']) => (i: number, name: string, a: () => unknown[]): unknown => {
  const call = `${i} ${name}`, j = jobs().find((x) => x[1] === call);
  if (!j) throw unknown();
  return called(call, j[2], a());
};
const called = (call: string, f: (...a: any[]) => unknown, args: unknown[]): unknown => {
  const had = results.find((x) => x.call === call && x.args.length === args.length && x.args.every((v, i) => Object.is(v, args[i])));
  if (had) return had.v;
  const v = f(...args);
  if (v != null && typeof (v as PromiseLike<unknown>).then == 'function') { Promise.resolve(v).catch(() => {}); throw unknown(); }
  results.push({ call, args, v });
  return v;
};
/** whether a token is stored: the browser's */
export const $so = (): never => { throw unknown(); };

/**
 * The page's HTML for the answers `data`, in the order of its resources, and what the server says besides (last). The
 * placeholder of an answer that belongs in the page is left empty: the server writes the answer there as it has it.
 */
export function write(p: Page, data: readonly unknown[], fresh?: boolean): string {
  const about = data[p.data.length] as About, none = new Set(about.none);
  // (a runtime takes a `TZ` it doesn't know for UTC)
  if (about.zone && about.zone !== zoned) { new Intl.DateTimeFormat('en', { timeZone: about.zone }); zoned = about.zone; }
  const base = Object.create(ASKS), $r = Object.create(WAITS), $meta = Object.create(WAITS);
  p.data.forEach(([, name, select, ls], i) => {
    if (none.has(i)) return;
    let v: any = data[i];
    for (const k of select ? select.split('.') : []) v = v?.[k];
    $r[name] = v ?? (ls ? [] : null);
    $meta[name] = Object.assign(Object.create(WAITS), { loading: false, error: null, loadedAt: true });
  });
  Object.assign(base, { $r, $meta, $url: about.url ?? {}, ...(p.lang ? { $locale: p.lang } : {}) });
  left = around = false; marks = true; roots = []; results = []; times = []; calendar = !!p.timed;
  once.next = !!fresh;
  const { lang } = p, locale = config.locale;
  config.locale = lang ? { get: () => lang, set: () => {} } : null;
  globalThis.Date = SeenDate;
  let html: string;
  try { html = p.body(base); } finally { globalThis.Date = RealDate; config.locale = locale; once.next = false; }
  // the page says it all, in the visitors' time zone as far as one can know (the server's was set): once is enough
  const out = p.shown && !none.size && !roots.some((x) => p.shown!.roots.includes(x)) && (!times.length || !!about.zone) ? p.shown.ids : [];
  // the first in the page: placeholders are in its head, and no text of the data has a quote
  const fill = (id: number, t: string) => { const at = `data-sn="${id}"></script>`, i = html.indexOf(at); if (i >= 0) html = html.slice(0, i + at.length - 9) + t + html.slice(i + at.length - 9); };
  for (const [id] of p.data) if (out.includes(id)) fill(id, '-');
  for (const [id, call, f, args, needs] of p.jobs) {
    if (out.includes(id)) { fill(id, '-'); continue; }
    if (needs.some((n) => none.has(n))) continue;
    try { fill(id, runJob((...a) => called(call, f, a), args, needs.map((n) => p.data[n]!.slice(2) as unknown as JobNeed), needs.map((n) => data[n]))?.replace(/</g, '\\u003c') ?? ''); } catch { /* the browser runs it */ }
  }
  // (`*`: without the data the times are made of)
  const zone = times.length ? ` data-sn-zone="${out.length ? '* ' : ''}${times.map((x) => x.join()).join(' ')}"` : '';
  return html.replace(TOLD, ` data-sn-left="${roots.join(' ')}"${zone}`);
}
