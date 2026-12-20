// Resources as page code (docs/proposals/next-backend.md §1.5, src/next/rt/CONTRACT.md "Resources"): each
// `<sn-resource>` one `resource(pg, name, url, opts)` call at the top of the mount, before any binding that reads
// `$r.<name>` / `$meta.<name>`; its URL function (main's compiled `u`), `when`, dependencies (path-table node ids), key,
// select, total, order, list flag, low priority (read only in dialogs) and its extensions, each imported only by the
// pages that use it: `call` (res-call.ts, a resource an action function feeds), `pager` / `append` (res-pager.ts),
// `cache` (res-cache.ts), `refresh` (res-refresh.ts), `post` (res-post.ts, `method="POST"`), `each` (res-each.ts, `for`),
// `versions` (res-refresh.ts: every resource of a page with a stream or a `refresh`).
// A page that requests from an API with a token imports req-token.ts (the token header; a GET that needs it is not sent
// signed out, `R.so`, and the resource is loaded, empty).
//
// A resource declared inside a `data-sn-state` element (`ResourceDef.scope`) reads its state: it is made inside the
// `state()` calls of that element and the state elements around it, the same calls the element's own code makes
// (CONTRACT.md: `state` makes the object once per element), so the URL and `when` read `$s<sid>` and the reload's
// effect has that scope. Every resource is made before any binding runs; a scope whose state inits read a resource
// another scope declares is made after that one.
//
// Embedded data (`data-sn-resource`, `embed: true`'s placeholders) is the extension `embed(id)` (res-embed.ts), last but
// the page-load cache (which reads no entry when it stored data, task F).
// A `file:` resource (`fx`) is embedded data that never loads (`fixed`). A resource a stream feeds (`fed`) loads as
// any other; its stream (`<sn-sync>`, phase 3) is the page's own later part.
import type { ApisDef } from '../../compiler/apis.js';
import type { NodeDef, ResourceDef } from '../../ir.js';
import { stateInit, type Cx } from './emit-dom.js';
import { RT, type RtModule } from './imports.js';
import { acts } from './emit-act.js';

const lit = (v: unknown) => JSON.stringify(v);

/** The literal start of a compiled URL function (`($) => "/api/articles" + …`, `($) => $href(["/a/", 0], …)`), or null. */
export function urlStart(fn: string): string | null {
  const m = /^\(\$\) => \(?(?:\$href\(\[)?("(?:[^"\\]|\\.)*")/.exec(fn);
  return m ? (JSON.parse(m[1]!) as string) : null;
}

/**
 * Whether a request whose URL starts with `start` (null: not known) may go to an API with a token: the API whose base
 * the URL starts with, the longest, as req.ts's `apiFor`; a base the literal start leaves open (`/ap` + a value) may be
 * any; the page's own origin (`''`) takes any URL no other base does.
 */
export function tokenApi(apis: ApisDef | null | undefined, start: string | null): boolean {
  const all = apis?.list ?? [];
  if (!all.some((a) => a.token)) return false;
  if (start == null) return true;
  let best: (typeof all)[number] | null = null, open = false;
  for (const a of all) {
    const b = a.base;
    if (b.length > start.length && b.startsWith(start)) { open ||= !!a.token; continue; }
    if ((b == '' || (start.startsWith(b) && (start.length == b.length || /[/?#]/.test(start[b.length]!)))) && b.length >= (best?.base.length ?? -1)) best = a;
  }
  return open || !!best?.token;
}

/** Whether a request with method `m` (null: any) whose URL starts with `start` (null: not known) may call an operation that issues the API's token (`token.from`). */
function issues(apis: ApisDef | null | undefined, m: string | null, start: string | null): boolean {
  return (apis?.list ?? []).some((a) => Object.keys(a.token?.from ?? {}).some((k) => {
    const [km, kp] = k.split(' '), op = (a.base + kp).split('{')[0]!;
    return (m == null || km == m) && (start == null || start.startsWith(op) || op.startsWith(start));
  }));
}

/**
 * What the page's actions need of the token modules (side-effect imports, task 1.10): req-token.ts where a request may
 * go to an API with a token (its header), req-token-issue.ts where one may call an operation that issues the token
 * (sign-in, sign-up, a profile update: the token in its response is stored). A `call` action's function may send anything.
 */
export function actionTokens(cx: Cx, apis: ApisDef | null | undefined): void {
  for (const a of cx.ir.actions) {
    const start = a.call || a.u == null ? null : urlStart(cx.fns[a.u]!);
    if (tokenApi(apis, start)) (cx.ri ?? cx.im).side(RT + 'req-token');
    if (issues(apis, a.call ? null : a.method, start)) (cx.ri ?? cx.im).side(RT + 'req-token-issue');
  }
}

/**
 * The resources' code (lines at indent `ind`): those of the page's scope first, then those of each state scope inside
 * the state calls around them. `pg`: the mount's page parameter.
 */
/** Whether resource `r` takes what another page prefetched for it (rt/res-ahead.ts), next-page data `ahead` on (GenOpts.ahead). */
export const takesAhead = (ahead: true | readonly string[] | undefined, r: ResourceDef): boolean =>
  !!ahead && (ahead === true || ahead.includes(r.name)) && !r.call && !r.each && r.body == null && !r.fx && r.data == null && r.paginate?.mode != 'append';

export function emitResources(cx: Cx, pg: () => string, apis: ApisDef | null | undefined, ind: string): string[] {
  const res = cx.ir.resources;
  if (!res.length) return [];
  const rt = (mod: RtModule, name: string) => cx.im.rt(mod, name);
  const byScope = new Map<number, Group>();
  let token = false;
  for (const r of res) {
    // a dev build: rt/dev.ts's extension first (frozen items, warnings 13, 14, 19)
    const x: string[] = cx.dev ? [rt('dev', 'res')] : [];
    let url: string;
    if (r.call) {
      url = cx.fn(r.call.args);
      x.push(`${rt('res-call', 'call')}(${cx.fn(r.call.run)})`);
      // (the function's own requests go through req.ts: the token's header too, if an API has one)
      token ||= tokenApi(apis, null);
    } else {
      if (r.u == null) throw new Error(`sinter: resource \`${r.name}\` has no compiled URL (\`ResourceDef.u\`)`);
      url = cx.fn(r.u);
      token ||= tokenApi(apis, urlStart(cx.fns[r.u]!));
      // `for="a in accounts"` (res-each.ts): the extension loads one URL per item (the URL reads the item)
      if (r.each) { x.push(`${rt('res-each', 'each')}(${url}, ${cx.fn(r.each.list)}, ${lit(r.each.item)}${r.each.of ? `, ${lit(r.each.of)}` : ''})`); url = 'null'; }
    }
    // an ordered resource sorts in the app's locale (locale.ts, main's store), first, so it sorts what the other
    // extensions store (an appended page too)
    if (r.order) x.push(rt('locale', 'ordered'));
    // `method="POST"` (res-post.ts): its body joins the URL, and the load is the POST
    if (r.body != null) x.push(`${rt('res-post', 'post')}(${cx.fn(r.body)})`);
    if (r.paginate) x.push(pagerCall(cx, r.paginate));
    if (r.cache != null && r.data == null) x.push(r.cache ? `${rt('res-cache', 'cacheFor')}(${r.cache})` : rt('res-cache', 'cache'));
    // without `cache`, Back and Forward restore what the page showed as it was left (main's back.ts): not `call`, `for`,
    // `method="POST"`, `file:`, embedded or `append`
    // (res-back.ts: at the mount on a page with a `cache` resource, which has res-cache.ts already; else in the rest
    // module, `Cx.backs`)
    else if (!r.call && !r.each && r.body == null && !r.fx && r.data == null && r.paginate?.mode != 'append') {
      if (res.some((d) => d.cache != null && d.data == null)) x.push(rt('res-back', 'back'));
      else (cx.backs ??= []).push(r.name);
    }
    // next-page data (rt/res-ahead.ts): what another page prefetched for this request, after the cache's (newer)
    if (takesAhead(cx.ahead, r)) x.push(rt('res-ahead', 'ahead'));
    // `refresh` (res-refresh.ts): before `then`, whose `ok` it calls for an unchanged response
    if (r.refresh != null) x.push(`${rt('res-refresh', 'refresh')}(${r.refresh})`);
    // on a page with a stream or a `refresh`, every load of a URL checks the version (main's versions: reloads are a
    // matter of course there); not `call`, `for`, `method="POST"` or `file:`
    if ((cx.ir.syncs?.length || res.some((d) => d.refresh != null)) && !r.call && !r.each && r.body == null && !r.fx) x.push(rt('res-refresh', 'versions'));
    // `then` (exec.ts): after each load that stored a response (`afterOwn`: code that calls no `$f` function)
    if (r.then != null) {
      const f = cx.fn(r.then);
      acts(cx).T.push(f);
      x.push(`${rt('exec', /\$\.\$f\b/.test(cx.fns[r.then]!) ? 'after' : 'afterOwn')}(${f}${r.w?.length ? `, ${lit(r.w)}` : ''})`);
    }
    // embedded data (res-embed.ts), last but the cache: the other extensions hear it as a load; an optional token's signed-out
    // answer (`so`) is not used while a token is stored (req-token.ts `si`)
    if (r.data != null) x.push(`${rt('res-embed', 'embed')}(${r.data}${r.so ? `, ${rt('req-token', 'si')}` : ''})`);
    // a `file:` resource (`fx`): that data is a constant read at build time, never loaded (res-embed.ts `fixed`)
    if (r.fx) x.push(rt('res-embed', 'fixed'));
    // with embedded data, the page-load cache after it (task F): once it stored, no entry is read (main's rule)
    if (r.cache != null && r.data != null) x.push(`${rt('res-cache', 'cacheEmbedded')}(${r.cache || ''})`);
    const o: string[] = [];
    // `model: $url.<m>`: the URL's page parameter is a dependency too (CONTRACT.md, Pagers)
    const m = r.paginate?.model != null ? cx.ir.ps.x[`$url.${r.paginate.model}`] : undefined;
    const d = m != null && !r.deps?.includes(m) ? [...(r.deps ?? []), m] : r.deps;
    if (d?.length) o.push(`d: ${lit(d)}`);
    if (r.when != null) o.push(`w: ${cx.fn(r.when)}`);
    if (r.key) o.push(`k: ${lit(r.key)}`);
    if (r.select) o.push(`s: ${lit(r.select)}`);
    if (r.total) o.push(`t: ${lit(r.total)}`);
    if (r.order) o.push(`o: ${lit(r.order)}`);
    if (r.ls) o.push('ls: 1');
    if (r.lo) o.push('lo: 1');
    if (x.length) o.push(`x: [${x.join(', ')}]`);
    const line = `${rt('res', 'resource')}(${pg()}, ${lit(r.name)}, ${url}, {${o.length ? ` ${o.join(', ')} ` : ''}});`;
    const s = r.scope ?? -1;
    let l = byScope.get(s);
    if (!l) byScope.set(s, (l = { names: [], lines: [] }));
    l.names.push(r.name);
    l.lines.push(line);
  }
  // (a side-effect import: req-token.ts hooks into req.ts as it loads)
  if (token) cx.im.side(RT + 'req-token');
  // resources whose URLs can be the same share one request (req-dedupe.ts): two whose URL code is the same but for the
  // query (main shares any two). Embedded ones too: they load later (a stream's first open reloads both at once:
  // Caley's contacts and address books, two requests without it)
  const paths = res.flatMap((r) => (r.call || r.u == null || r.fx ? [] : [cx.fns[r.u]!.replace(/ \+ \$hq\(.*$|\?[^"]*"/, '')]));
  if (paths.some((p, i) => paths.indexOf(p) != i)) cx.im.side(RT + 'req-dedupe');
  const out = (byScope.get(-1)?.lines ?? []).map((l) => ind + l);
  // each state scope's resources inside its state calls; a scope whose state objects are made from a resource (an init
  // reads `$r.<name>` / `$meta.<name>`) after the scopes that make it, where they can be ordered so (else in page order)
  const todo = [...byScope].filter(([s]) => s >= 0).sort((a, b) => a[0] - b[0]);
  while (todo.length) {
    // (a resource no group still to come makes counts as made: the page's own, or one a later task generates)
    const pending = new Set(todo.flatMap(([, g]) => g.names));
    const i = Math.max(0, todo.findIndex(([s]) => [...initReads(cx, s)].every((n) => !pending.has(n))));
    const [[s, g]] = todo.splice(i, 1) as [[number, Group]];
    out.push(...inScope(cx, s, g.lines, ind));
  }
  return out;
}

interface Group { names: string[]; lines: string[] }

/** The state roots around root `i` and itself, outermost first. */
function chainOf(cx: Cx, i: number): NodeDef[] {
  const chain: NodeDef[] = [];
  for (let j = i; j >= 0; j = cx.ir.roots[j]!.p ?? -1) if (cx.ir.roots[j]!.state != null) chain.unshift(cx.ir.roots[j]!);
  return chain;
}

/** The resources the state inits around root `i` read (`$.$r.<name>`, `$.$meta.<name>` in their code). */
function initReads(cx: Cx, i: number): Set<string> {
  const out = new Set<string>();
  for (const nd of chainOf(cx, i)) for (const m of cx.fns[nd.state!]!.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_]\w*)/g)) out.add(m[1]!);
  return out;
}

/** `pager(…)`, `append(…)` (res-pager.ts) or `keyset(…)` (res-keyset.ts; CONTRACT.md "Pagers") for a resource's `paginate`. */
function pagerCall(cx: Cx, p: NonNullable<ResourceDef['paginate']>): string {
  const o: string[] = [`z: ${p.size}`, `l: ${lit(p.sizeParam)}`];
  if (p.mode != 'numbered') {
    if (p.cursor == null) throw new Error(`sinter: a ${p.mode} list without its cursor (\`Paginate.cursor\`)`);
    const dv = p.directionValues ?? {}, dirs = p.mode == 'append' ? ['first', 'next'] as const : ['first', 'prev', 'next', 'last'] as const;
    o.push(`c: ${cx.fn(p.cursor)}`, `d: ${lit([p.directionParam, ...dirs.map((k) => dv[k] ?? k)])}`);
    // `jump: true` (res-keyset.ts): the parameter of the items to skip
    if (p.mode == 'keyset' && p.skipParam) o.push(`j: ${lit(p.skipParam)}`);
  } else {
    o.push(p.skipParam ? `p: ${lit(p.skipParam)}, o: 1` : `p: ${lit(p.pageParam)}`);
    if (p.model) o.push(`m: ${lit(p.model)}`);
  }
  if (p.more) o.push(`y: ${lit(p.more)}`);
  return p.mode == 'keyset' ? `${cx.im.rt('res-keyset', 'keyset')}({ ${o.join(', ')} })` : `${cx.im.rt('res-pager', p.mode == 'append' ? 'append' : 'pager')}({ ${o.join(', ')} })`;
}

/** `lines` inside the state calls of root `i` and the state roots around it, outermost first. */
export function inScope(cx: Cx, i: number, lines: string[], ind: string): string[] {
  const chain = chainOf(cx, i);
  const open = chain.map((nd, d) => `${ind}${'  '.repeat(d)}${cx.im.rt('scope', 'state')}(${cx.im.rt('dom', 'root')}(${nd.id}), ${nd.sid}, ${stateInit(cx, nd)}, () => {`);
  const close = chain.map((_, d) => `${ind}${'  '.repeat(chain.length - 1 - d)}});`);
  return [...open, ...lines.map((l) => `${ind}${'  '.repeat(chain.length)}${l}`), ...close];
}
