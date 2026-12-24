// Declaration elements: resources (an API's, a file's, a collection's, an axis's), streams and events, and the
// page's language and entries they are read with.
import { deref, propertyNames, namedSchema, matchOperation, matchResource, queryNames, walk, type Method, type OpenApiMatch } from './openapi.js';
import { isArrayType } from './components.js';
import { devAtOf, locOf, typeLast, expr, guarded, devAt } from './walk.js';
import { report, pageSpec, callExpr } from './positions.js';
import type { CheckResource, TypeRef } from './check-unit.js';
import { attr, setAttr, isElement, type P5Element, type P5Parent, type P5Node } from './dom.js';
import { encodedBody, apiCheck, urlTemplate } from './bindings.js';
import { didYouMean, suggest, type Code } from './diagnostics.js';
import { apiOf } from './apis.js';
import { isContentSource, isFileSource, buildTimeAttrProblem, BUILD_TIME_ATTRS, PAGE_ENTRY, isGlob, sortList, FILE_ATTRS, fileAttrProblem, FILE_ENTRY, setPath, fileEntry, fileValue, filePath } from './files.js';
import type { Paginate, ResourceDef, UrlTemplate, EventDef } from '../ir.js';
import { STORE_FNS, type LoopEntry } from './expr.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import type { CompileOptions, GlobList } from './types.js';
import { deepFreeze } from './plain-data.js';
import { normalize } from './file-paths.js';
import type { Compiler, Ctx } from './compile.js';
import { paginateParams } from './ir-pieces.js';
import { DURATION, duration, PAGINATE_OLD, RESOURCE_ATTRS, ITEMS_RENAMED, RETIRED, EVENT_ATTRS } from './markup-names.js';

export function resource(cx: Compiler, el: P5Element, ctx: Ctx) {
  cx.remove.push(el);
  const name = attr(el, 'name');
  if (!name || !cx.page.resources.has(name) || cx.resourceEls.get(name) !== el) return;
  if (ctx.tid >= 0) return;
  if (attr(el, PAGE_ENTRY) !== undefined && el === cx.pagesDecl?.entry) return entryResource(cx, el, name, ctx.stateIdx);
  const axis = cx.axisDecls.findIndex((d) => d.entry === el);
  if (axis >= 0) return axisResource(cx, el, name, ctx.stateIdx, axis);
  if (isFileSource(attr(el, 'src'))) return fileResource(cx, el, name, ctx.stateIdx);
  if (isContentSource(attr(el, 'src'))) return contentResource(cx, el, name, ctx.stateIdx);
  for (const a of el.attrs) {
    if (a.name === 'each') report(cx, el, a.name, 'SN101', '`each` is renamed to `for`, as in `data-sn-for`: `<sn-resource name="mailboxes" for="a in accounts" src="/api/mailboxes?account={a.id}">`', 0);
    else if (BUILD_TIME_ATTRS.includes(a.name)) report(cx, el, a.name, 'SN332', buildTimeAttrProblem(a.name), 0);
    else if (a.name === 'items') report(cx, el, a.name, 'SN101', ITEMS_RENAMED, 0);
    else if (!RESOURCE_ATTRS.includes(a.name) && !PAGINATE_OLD.includes(a.name)) report(cx, el, a.name, 'SN101', `\`${a.name}\` is not an attribute of \`<sn-resource>\`.${didYouMean(a.name, RESOURCE_ATTRS)}`, 0);
  }
  const earlyAttr = attr(el, 'early');
  if (earlyAttr != null && earlyAttr !== 'off') report(cx, el, 'early', 'SN401', '`early` takes only `off`', 0);
  if (earlyAttr === 'off') cx.noEarly.add(name);
  const info = cx.page.resources.get(name)!;
  const hasCall = attr(el, 'call') != null;
  if (hasCall && attr(el, 'src') != null) report(cx, el, 'call', 'SN102', 'a resource loads from `src` or from `call`, not both', 0);
  else if (!hasCall && attr(el, 'src') == null) report(cx, el, null, 'SN401', `resource \`${name}\` needs a \`src\` (or a \`call\`)`, 0);
  if (hasCall) {
    for (const a of ['paginate', 'for', 'cache']) {
      if (attr(el, a) != null) report(cx, el, a, 'SN401', `\`${a}\` does not combine with \`call\` in v0.2`, 0);
    }
  }
  const deps = new Set<string>();
  // `when`: `src`, `call` and `body` are evaluated only where it holds (the runtime asks it first), so `sinter check`
  // narrows them by it (`when="ref"` and `src="/t?id={ref.id}"` with a `ref` that may be null)
  const whenText = attr(el, 'when');
  const wScope = whenText != null && whenText.trim() ? guarded(cx, ctx.scope, `(${whenText})`) : ctx.scope;
  // `for="a in accounts"`: src is evaluated once per list item, with the item in scope
  let each: ResourceDef['each'];
  let srcScope = wScope;
  const eachAttr = attr(el, 'for');
  if (eachAttr != null) {
    const m = /^\s*([A-Za-z_$][\w$]*)\s+in\s+/.exec(eachAttr);
    if (!m) report(cx, el, 'for', 'SN401', '`for` takes `item in list`, e.g. `a in accounts`', 0);
    else {
      const list = expr(cx, el, 'for', ctx.scope, { mode: 'value' }, eachAttr.slice(m[0].length), m[0].length);
      const listExpr = cx.lastExpr;
      for (const d of list.deps) deps.add(d);
      const loop: LoopEntry = { name: m[1]!, kind: 'item', alias: null, resource: list.resource };
      if (cx.checking) {
        cx.frameOf.set(loop, cx.checkFrames.length);
        cx.checkFrames.push({ kind: 'loop', item: m[1]!, index: null, init: listExpr, loc: locOf(cx, el, 'for', eachAttr.indexOf(m[1]!)) });
      }
      srcScope = { ...wScope, loops: [...ctx.scope.loops, loop] };
      if (list.ok) each = { item: m[1]!, list: cx.fn(list.code), ...(list.resource ? { of: list.resource } : {}) };
      cx.features.add('for');
      if (!info.key) report(cx, el, 'for', 'SN401', 'a `for` resource is a collection: it needs `key`, with a field that tells the sources apart', 0);
      for (const a of ['paginate', 'total', 'cache']) {
        if (attr(el, a) != null) report(cx, el, a, 'SN401', `\`${a}\` does not combine with \`for\`: the items come from several requests`, 0);
      }
    }
  }
  const src = hasCall ? [] : urlTemplate(cx, el, 'src', srcScope, {}, deps);
  const srcPath = cx.lastPath;
  // `method="POST"`: an endpoint that loads data with a request body (search, reports); its body is a value, reloaded when it changes
  const methodAttr = attr(el, 'method')?.trim();
  const post = methodAttr === 'POST';
  if (methodAttr != null && !post) report(cx, el, 'method', 'SN401', '`method` takes `POST`; a resource is loaded with GET without the attribute', 0);
  if (attr(el, 'body') != null && !post) report(cx, el, 'body', 'SN102', '`body` needs `method="POST"`: a GET request has no body', 0);
  if (post) {
    if (hasCall) report(cx, el, 'method', 'SN102', '`method` is for a resource with `src`', 0);
    for (const a of ['cache', 'paginate', 'for']) {
      if (attr(el, a) != null) report(cx, el, a, 'SN401', a === 'cache' ? '`cache` does not combine with `method="POST"`: a cached search or report would outlive the request that asked for it' : `\`${a}\` does not combine with \`method="POST"\``, 0);
    }
    // started by the page module only: not preloaded, requested early, prefetched or embedded
    cx.noEarly.add(name);
  }
  const call = hasCall ? callExpr(cx, el, 'call', wScope, deps) : null;
  let when: number | null = null;
  if (attr(el, 'when') != null) {
    const r = expr(cx, el, 'when', ctx.scope, { mode: 'value', cond: true });
    when = cx.fn(r.code);
    for (const d of r.deps) deps.add(d);
  }
  let paginate: Paginate | null = null;
  const mode = attr(el, 'paginate');
  // the old attributes: the object they become, once (on the first one written)
  const old = PAGINATE_OLD.find((a) => attr(el, a) != null);
  if (old && !/^\s*(keyset|offset|append)\s*$/.test(mode ?? '')) {
    report(cx, el, old, 'SN101', `\`${old}\` is a key of \`paginate\` now, one object literal: \`paginate="{ keyset: { before: $item.id }, size: 20 }"\` (docs/pagination.md)`, 0);
  }
  const spec = pageSpec(cx, el);
  if (spec) {
    if (!info.key) report(cx, el, 'paginate', 'SN401', 'a paginated resource needs `key`', 0);
    // the server's names: the resource's own, over its API's, over the defaults
    const src = attr(el, 'src')?.trim() ?? '';
    const via = cx.opts.apis && src && !isFileSource(src) && !isContentSource(src) ? apiOf(cx.opts.apis, src) : null;
    const wire = via && 'api' in via ? via.api.paginate : undefined;
    const params = { ...wire?.params, ...spec.params }, directions = spec.directions || wire?.directions ? { ...wire?.directions, ...spec.directions } : null;
    let cursor: number | null = null;
    if (spec.cursor) {
      const r = expr(cx, el, 'paginate', ctx.scope, { mode: 'value', payload: true, payloadAs: '$item' }, spec.cursor.text, spec.cursor.at);
      typeLast(cx, { payload: { kind: 'item', resource: name } });
      cursor = cx.fn(r.code);
    }
    paginate = {
      mode: spec.mode, size: spec.size, sizeParam: params.size ?? 'limit', cursor,
      directionParam: params.direction ?? 'direction', pageParam: params.page ?? 'page',
    };
    // the items to skip, named by `params.offset`: a numbered list sends them instead of the page number with
    // `numbered: 'offset'`, a keyset list to jump (`jump`); naming the parameter alone switches nothing
    if (spec.skip) paginate.skipParam = params.offset ?? 'offset';
    if (spec.jump) paginate.skipParam = params.offset ?? 'offset';
    if (directions && spec.mode !== 'numbered') paginate.directionValues = directions;
    const more = spec.more ?? wire?.more;
    if (more) paginate.more = more;
    // `model: $url.page`: the list's page lives in the URL, read at load and written back on every move
    if (spec.model) {
      const pm = spec.model.name;
      const at = (m: string, code: Code = 'SN401') => report(cx, el, 'paginate', code, m, spec.model!.at);
      if (!pm || cx.page.pathParams.has(pm)) {
        at(pm ? `\`model\` takes a URL query parameter such as \`$url.page\`; \`$url.${pm}\` is a path parameter (\`data-sn-path\`)` : '`model` takes a URL parameter such as `$url.page`', 'SN203');
      } else if ([...deps].some((d) => d === '$url' || d === `$url.${pm}` || d.startsWith(`$url.${pm}.`))) {
        at(`\`$url.${pm}\` is this resource's page (\`model\`), and its \`src\` or \`when\` reads it too: each page would reset the list; read another parameter there`);
      } else {
        // the read is the compiled `$url.<name>`, where the early file, preloads and embedded data read the start page
        paginate.start = cx.fn(`($) => ($.$url.${pm})`);
        paginate.model = pm;
        deps.add(`$url.${pm}`);
        cx.pageModels.push({ name: pm, report: (m) => at(m, 'SN203') });
        cx.page.writesUrl = true;
      }
    }
    cx.features.add('paginate');
  }
  let cache: number | undefined;
  const cacheAttr = attr(el, 'cache');
  if (cacheAttr != null) {
    const age = cacheAttr.trim() === '' ? 0 : duration(cacheAttr, null);
    if (age === null) report(cx, el, 'cache', 'SN401', `\`cache\` takes the maximum age, ${DURATION}, or no value for any age`, 0);
    else {
      cache = age;
      cx.features.add('cache');
    }
  }
  // `refresh="30s"`: reloaded once this long has passed since its last load, of any cause
  let refresh: number | undefined;
  const refreshAttr = attr(el, 'refresh');
  if (refreshAttr != null) {
    const ms = duration(refreshAttr, null) ?? 0;
    if (duration(refreshAttr, null) === null) report(cx, el, 'refresh', 'SN401', `\`refresh\` takes the longest time between loads, ${DURATION}`, 0);
    else if (ms < 1000) report(cx, el, 'refresh', 'SN401', '`refresh` must be at least `1s`', 0);
    else {
      refresh = ms;
      cx.features.add('refresh');
    }
  }
  // `then`: a handler run after each successful load, with what it loaded as `$result`
  let then: { f: number; w: string[] } | null = null;
  if (attr(el, 'then') != null) {
    // a resource loaded for its `then` is used, whether or not the handler reads `$result`
    cx.page.resources.get(name)!.used = true;
    const r = expr(cx, el, 'then', ctx.scope, { mode: 'handler', magic: ['$result'], noElement: 'sn-resource' });
    typeLast(cx, { resultType: { kind: 'resource', resource: name } });
    if (r.ok) then = { f: cx.fn(r.code), w: r.writes };
  }
  const order = attr(el, 'order');
  // `sinter({ apis })`: the operation the path calls, and what the config says it returns (said once)
  const target = cx.opts.apis && !hasCall ? apiCheck(cx, el, 'src', post ? 'post' : 'get', srcPath, paginate ? paginateParams(paginate, spec?.cursor?.text) : []) : null;
  if (target) cx.apiOfResource.set(name, target.api);
  const shape = target?.shape ?? null;
  const shaped = (a: 'select' | 'total' | 'key' | 'type'): string | null => {
    const v = attr(el, a)?.trim(), c = shape?.[a];
    if (c != null && v != null) {
      const where = `\`${target!.api.name}.${target!.match.spec === target!.api.specs[target!.api.specs.length - 1] && cx.opts.openapi![target!.match.spec]!.config ? 'operations' : 'defaults'}\``;
      if (v === c) report(cx, el, a, 'SN518', `\`${a}\` of \`GET ${target!.match.path}\` is configured as \`${c}\` (${where}): remove it here`, 0);
      else report(cx, el, a, 'SN330', `\`${a}\` of \`GET ${target!.match.path}\` is \`${c}\` (${where}), not \`${v}\`: every page reads one shape from an endpoint`, 0, 'remove the attribute, or change the configured value');
    }
    return c ?? v ?? null;
  };
  const select = shaped('select'), total = shaped('total');
  shaped('key');
  const type = shaped('type');
  // an operation the config declares has no schema: its type is the config's
  const generated = target ? !!cx.opts.openapi![target.match.spec]!.config : false;
  const openapi = type || hasCall || generated ? null : openapiMatch(cx, el, src, select, total, target?.match, post ? 'post' : 'get', paginate?.more);
  if (!post && !hasCall) {
    const m = target?.match ?? (!cx.opts.apis && cx.opts.openapi?.length ? matchResource(cx.opts.openapi, src) : null);
    if (m && 'path' in m && m.auth) cx.authOf.set(name, m.auth);
  }
  // its API's token: needed when the config's list (from the spec, or the config's own; none: every operation) names it;
  // signed out, such a GET is not sent (a POST resource is sent all the same)
  const tk = target?.api.token;
  if (tk && !post && (!tk.required || tk.required.includes(`GET ${target!.match.path}`))) cx.needsToken.add(name);
  let body: number | null = null;
  if (post && attr(el, 'body') != null) {
    const m = target?.match ?? (!cx.opts.apis && cx.opts.openapi?.length ? matchOperation(cx.opts.openapi, src, 'post') : null);
    const r = expr(cx, el, 'body', wScope, { mode: 'value' });
    encodedBody(cx, el, 'body', r.ast);
    if (m && 'request' in m && m.request != null) typeLast(cx, { returns: { kind: 'openapi', spec: m.spec, schema: m.request } });
    for (const d of r.deps) deps.add(d);
    if (r.ok) body = cx.fn(r.code);
  }
  const sch = openapi && 'schema' in openapi ? namedSchema(cx.opts.openapi![openapi.spec]!.doc, openapi.schema) : null;
  if (openapi && 'schema' in openapi) cx.itemSchema.set(name, { spec: openapi.spec, schema: sch?.array ? (openapi.schema as { items: unknown }).items : openapi.schema });
  // a list of objects without `key` is one object holding the array: nothing can change one of its items
  if (openapi && 'schema' in openapi && !info.key && !each) {
    const doc = cx.opts.openapi![openapi.spec]!.doc;
    const list = deref(doc, openapi.schema);
    const item = list?.type === 'array' ? deref(doc, list.items) : null;
    const fields = item ? propertyNames(doc, item) : [];
    if (item && (item.type === 'object' || fields.length)) {
      const at = select;
      report(cx, el, attr(el, 'select') != null ? 'select' : 'name', 'SN517', `\`${openapi.label}\` returns a list${at ? ` at \`${at}\`` : ''}: resource \`${name}\` has no \`key\`, so it is one object holding the list`, 0,
        `add \`key\` with the field that identifies an item${fields.length ? ` (its items have ${fields.map((f) => `\`${f}\``).join(', ')})` : ''}; a list that is only read can stay as it is`);
    }
    if (list?.type === 'array') cx.listTyped.set(name, `\`${openapi.label}\` returns a list${select ? ` at \`${select}\`` : ''}`);
  }
  // `type="Comment[]"`: what a change to one item of it does is SN542's (`checkListWrites`)
  const t = type?.replace(/\s*\|\s*(?:null|undefined)\b/g, '').trim();
  if (t && !info.key && !each && (/\[\]$/.test(t) || /^(?:Readonly)?Array\s*</.test(t))) cx.listTyped.set(name, `its \`type\` is \`${type!.trim()}\``);
  if (cx.checking) {
    const r: CheckResource = { name, type, loc: locOf(cx, el, type ? 'type' : null), nameLoc: locOf(cx, el, 'name') };
    if (openapi && 'schema' in openapi) r.openapi = openapi;
    if (call) r.call = { name: call.name, select };
    if (paginate?.mode === 'keyset' && !paginate.skipParam) r.directions = true;
    cx.checkResources.push(r);
    // a resource fed by an action is typed by the action's result
    if (!type && !r.openapi && !r.call) {
      const hint = target
        ? `\`GET ${target.match.path}\` has no JSON response type: add \`type\` for it in \`${target.api.name}.${generated ? 'operations' : 'defaults'}\``
        : openapi && 'closest' in openapi
        ? `no OpenAPI GET operation matches \`src\`${openapi.closest ? ` (closest path: \`${openapi.closest}\`)` : ''}; add \`type="…"\`, or \`type="any"\` to leave it unchecked`
        : 'add `type="…"` with a type from the types module, or `type="any"` to leave it unchecked';
      report(cx, el, null, 'SN504', `resource \`${name}\` has no type: expressions using it are not checked`, 0, hint);
    }
  }
  cx.resources.push({
    ...(cx.opts.dev && then ? devAtOf(cx, [then.f]) : {}),
    name, src, key: info.key, select, total,
    order: order ? order.trim() : null, when, paginate, deps: [...deps].sort(), scope: ctx.stateIdx, data: null,
    ...(cache !== undefined ? { cache } : {}),
    ...(refresh !== undefined ? { refresh } : {}),
    ...(each ? { each } : {}),
    ...(call ? { call: { args: call.args, run: call.run } } : {}),
    ...(then ? { then: then.f, ...(then.w.length ? { w: then.w } : {}) } : {}),
    ...(sch ? { sch: sch.name } : {}),
    ...(body != null ? { body } : {}),
    // no key, and a list by its type or the OpenAPI response at `select` (a list of strings has no key): empty, it is `[]`
    ...(!info.key && !each && (type ? isArrayType(type) : !!openapi && 'schema' in openapi && deref(cx.opts.openapi![openapi.spec]!.doc, openapi.schema)?.type === 'array') ? { ls: 1 as const } : {}),
  });
  cx.declAt.set(cx.resources[cx.resources.length - 1]!, el);
}

/** `fields="sku,name"`: the fields of each entry that browser code gets (`fileJson`), or null; a malformed list is SN332 */
function fieldsOf(cx: Compiler, el: P5Element, reporting = true): string[] | null {
  const v = attr(el, 'fields');
  if (v === undefined) return null;
  const list = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (reporting && (!list.length || list.some((x) => !/^[A-Za-z_$][\w$]*$/.test(x)))) report(cx, el, 'fields', 'SN332', '`fields` lists the fields of each entry the browser gets, separated by commas: `fields="slug,title"`', 0);
  return list;
}

/**
 * The page's one locale: its language with `localePrefix` or `languages()`; in an app that sets no locale itself
 * (`ownLang`), its literal `<html lang>`. `$locale` and the built-in formatters read it, at build and in the browser.
 */
export function pageLocale(cx: Compiler): string | undefined {
  return cx.opts.locale?.name ?? ownLang(cx);
}

/** an app without languages and without `configure({ locale })`: the page's literal `<html lang>` (`$lang`) */
export function ownLang(cx: Compiler): string | undefined {
  return cx.opts.locale || cx.opts.appLocale ? undefined : cx.htmlLocale;
}

/**
 * `<html data-sn-for="post in posts">` (on the page's `<html>`, or its layout's tag): the page once per entry of a
 * build-time list the page declares, at its `data-sn-path` pattern filled from the entry. The entry is an internal
 * resource beside the list, so it is page scope, folds and is typed as any resource. With `page` the compile writes
 * that entry at its path; without it, the template, with the list's first entry.
 */
export function pagesOf(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  const html = doc.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'html');
  if (html && attr(html, 'data-sn-pages') !== undefined) {
    report(cx, html, 'data-sn-pages', 'SN101', `\`data-sn-pages\` ${RETIRED['data-sn-pages']}`, 0);
    html.attrs = html.attrs.filter((a) => a.name !== 'data-sn-pages');
  }
  const all = html && attr(html, 'data-sn-for');
  if (!html || all === undefined) return;
  html.attrs = html.attrs.filter((a) => a.name !== 'data-sn-for');
  // outer lists first (`tenant in tenants; post in posts`): each but the page's own entries is an axis. The last is the
  // page's entries when the page has a pattern to fill from it (`data-sn-path="/blog/:slug"`), else an axis too
  const items = all.split(';').map((x) => x.trim()).filter(Boolean);
  const own = /\/:/.test(attr(html, 'data-sn-path') ?? '');
  const axisItems = own ? items.slice(0, -1) : items;
  for (const it of axisItems) if (!axisOf(cx, doc, html, it, all)) return;
  if (!own) return;
  const v = items.at(-1) ?? '';
  const m = /^\s*([A-Za-z_$][\w$]*)\s+in\s+([A-Za-z_$][\w$]*)\s*$/.exec(v);
  if (!m) { report(cx, html, 'data-sn-for', 'SN340', '`data-sn-for` on `<html>` takes `<name> in <list>`, e.g. `post in posts`, where `posts` is a `file:` resource of this page', 0); return; }
  const [, name, of] = m as unknown as [string, string, string];
  if (STORE_FNS.includes(name) || name.startsWith('$')) { report(cx, html, 'data-sn-for', 'SN340', `\`${name}\` cannot name the entry: it is ${name.startsWith('$') ? 'a magic name' : 'a store function'}`, v.indexOf(name)); return; }
  const pattern = (attr(html, 'data-sn-path') ?? '').trim();
  const pats = pattern.split(/\s+/).filter(Boolean);
  if (pats.length !== 1 || !/\/:/.test(pats[0]!)) { report(cx, html, 'data-sn-for', 'SN340', `\`data-sn-for\` on \`<html>\` needs \`data-sn-path\` with exactly one pattern to fill from each entry, e.g. \`data-sn-path="/blog/:slug"\`${pattern ? ` (it is \`${pattern}\`)` : ''}`, 0); return; }
  // the list: a top-level `<sn-resource>` of the page with a `file:` glob (not inside a template or a component)
  let list: P5Element | null = null;
  const find = (p: P5Parent) => { for (const c of p.childNodes) { if (!isElement(c) || list) continue; if (c.tagName === 'template') continue; if (c.tagName === 'sn-resource' && attr(c, 'name') === of) { list = c; return; } find(c); } };
  find(doc);
  const el = list as P5Element | null;
  if (!el) { report(cx, html, 'data-sn-for', 'SN340', `\`${of}\` is not a resource of this page: \`data-sn-for\` on \`<html>\` takes a list the page declares, outside any template (\`<sn-resource name="${of}" src="file:/content/posts/*.md">\`)`, v.indexOf(of)); return; }
  const src = attr(el, 'src') ?? '';
  if (!isContentSource(src) && (!isFileSource(src) || !isGlob(src.trim().slice('file:'.length)))) { report(cx, html, 'data-sn-for', 'SN340', `\`${of}\` is not a build-time list: \`data-sn-for\` on \`<html>\` takes a \`file:\` glob (\`file:/content/posts/*.md\`) or a collection (\`content:posts\`), whose entries the build knows`, v.indexOf(of)); return; }
  // the entry: an internal resource right after the list, so the list is read first
  const entry = parse5.defaultTreeAdapter.createElement('sn-resource', parse5.html.NS.HTML, [{ name: 'name', value: name }, { name: PAGE_ENTRY, value: of }]);
  const parent = el.parentNode as P5Parent;
  parent.childNodes.splice(parent.childNodes.indexOf(el) + 1, 0, entry);
  (entry as { parentNode: P5Parent }).parentNode = parent;
  const o = cx.origins.get(el);
  if (o) cx.origins.set(entry, o);
  // a page per entry is written at its own path: a fixed one, as any page with an exact `data-sn-path`
  if (cx.opts.page) setAttr(html, 'data-sn-path', cx.opts.page.path);
  cx.pagesDecl = { name, of, pattern: pats[0]!, html, entry };
}

/**
 * A collection loaded per axis (`per`), at this page's point: for each collection it is loaded per, the key of the
 * page's item of the axis over it (a `content:` list), or its language for a `languages()` one; undefined for one that
 * is not, or a point the page cannot name (no axis over a collection it is loaded per: SN342)
 */
function perCollection(cx: Compiler, cname: string): { key: string; value: readonly unknown[]; point: string } | undefined {
  const pc = cx.opts.perCollections?.get(cname);
  if (!pc) return undefined;
  const keys: string[] = [];
  for (const n of pc.per) {
    const d = cx.axisDecls.find((x) => attr(cx.resourceEls.get(x.of)!, 'src')?.trim() === `content:${n}`);
    const item = d ? cx.fileData.get(d.name)?.value as Record<string, unknown> | undefined : undefined;
    const k = d ? cx.opts.collections?.get(n)?.key : undefined;
    if (item && k) { keys.push(String(item[k])); continue; }
    const tags = cx.opts.collections?.get(n)?.value as Array<{ tag?: unknown }> | undefined;
    if (tags?.length && tags.every((t) => typeof t?.tag === 'string') && cx.opts.locale) { keys.push(cx.opts.locale.name); continue; }
    return { key: pc.key, value: [], point: '' };
  }
  return { key: pc.key, value: pc.values.get(keys.join('\0')) ?? [], point: keys.join('\0') };
}

/** the compile's content namespaces (`contentNs`), each at the page's point */
export function contentNs(cx: Compiler): NonNullable<CompileOptions['contentNs']> {
  const out: NonNullable<CompileOptions['contentNs']> = { ...cx.opts.contentNs };
  // one loaded per axis (`per: [tenants]`): its entries at the page's point
  for (const [ns, spec] of Object.entries(out)) {
    const at = spec.export ? perCollection(cx, spec.export) : undefined;
    if (!at) continue;
    const entries: Record<string, unknown> = {};
    for (const e of at.value as Array<Record<string, unknown>>) entries[String(e[at.key])] = e;
    out[ns] = { ...spec, entries };
  }
  return out;
}

/**
 * One axis of `data-sn-for` on `<html>` (`tenant in tenants`): a build-time list the page (or its layout) declares, and
 * its item, an internal resource beside the list as a page per entry's entry is. False when it is wrong (SN340).
 */
function axisOf(cx: Compiler, doc: DefaultTreeAdapterMap['document'], html: P5Element, item: string, all: string): boolean {
  const m = /^\s*([A-Za-z_$][\w$]*)\s+in\s+([A-Za-z_$][\w$]*)\s*$/.exec(item);
  if (!m) { report(cx, html, 'data-sn-for', 'SN340', `\`data-sn-for\` on \`<html>\` takes \`<name> in <list>\`, several separated by \`;\` (\`tenant in tenants; post in posts\`), where each list is a build-time resource of the page`, all.indexOf(item)); return false; }
  const [, name, of] = m as unknown as [string, string, string];
  if (STORE_FNS.includes(name) || name.startsWith('$')) { report(cx, html, 'data-sn-for', 'SN340', `\`${name}\` cannot name an item: it is ${name.startsWith('$') ? 'a magic name' : 'a store function'}`, all.indexOf(item)); return false; }
  let list: P5Element | null = null;
  const find = (p: P5Parent) => { for (const c of p.childNodes) { if (!isElement(c) || list) continue; if (c.tagName === 'template') continue; if (c.tagName === 'sn-resource' && attr(c, 'name') === of) { list = c; return; } find(c); } };
  find(doc);
  const el = list as P5Element | null;
  const src = el ? attr(el, 'src') ?? '' : '';
  if (!el || (!isContentSource(src) && (!isFileSource(src) || !isGlob(src.trim().slice('file:'.length))))) {
    report(cx, html, 'data-sn-for', 'SN340', `\`${of}\` is not a build-time list of this page: an axis of \`data-sn-for\` on \`<html>\` takes a collection (\`<sn-resource name="${of}" src="content:${of}">\`) or a \`file:\` glob, declared outside any template`, all.indexOf(of));
    return false;
  }
  const entry = parse5.defaultTreeAdapter.createElement('sn-resource', parse5.html.NS.HTML, [{ name: 'name', value: name }, { name: PAGE_ENTRY, value: of }]);
  const parent = el.parentNode as P5Parent;
  parent.childNodes.splice(parent.childNodes.indexOf(el) + 1, 0, entry);
  (entry as { parentNode: P5Parent }).parentNode = parent;
  const o = cx.origins.get(el);
  if (o) cx.origins.set(entry, o);
  cx.axisDecls.push({ name, of, html, entry });
  return true;
}

/**
 * A link in rows of loops over axis lists (`axisLists`): `data-sinter-pt` names each list's entry (its `src` and key,
 * the nearest row's for a list), for the build's link pass, which sends the link to that entry's page.
 */
export function markAxisLink(cx: Compiler, el: P5Element) {
  const at = new Map<string, string>();
  for (let x: P5Node | null = el; x; x = (x as { parentNode: P5Node | null }).parentNode) {
    for (let r = isElement(x) ? cx.rowOf.get(x) : undefined; r; r = r.up) {
      // the list itself, or any list whose item is one of its entries (`tenants.filter(…)`, a let over it)
      const hit = axisEntryOf(cx, r.list.trim(), r.value);
      if (hit && !at.has(hit.src)) at.set(hit.src, hit.key);
    }
  }
  if (at.size && !el.attrs.some((a) => a.name === 'data-sinter-pt')) el.attrs.push({ name: 'data-sinter-pt', value: [...at].map(([s, k]) => `${encodeURIComponent(s)} ${encodeURIComponent(k)}`).join(' ') });
}

/** a row's item as an entry of an axis list: that list's `src` and the entry's key; by the loop's list, else by its value */
export function axisEntryOf(cx: Compiler, list: string, value: unknown): { src: string; key: string } | null {
  if (!cx.axisListsOf) {
    cx.axisListsOf = new Map();
    for (const [name, el] of cx.resourceEls) {
      const src = attr(el, 'src')?.trim(), v = cx.fileData.get(name)?.value;
      cx.opts.track?.read.add(name);
      if (src && cx.opts.axisLists!.includes(src) && Array.isArray(v)) cx.axisListsOf.set(name, { src, json: new Set(v.map((e) => JSON.stringify(e))), key: cx.page.resources.get(name)?.key ?? ['key'] });
    }
  }
  const keyOf = (l: { key: string[] }) => l.key.map((f) => String((value as Record<string, unknown>)?.[f])).join('/');
  const own = /^[A-Za-z_$][\w$]*$/.test(list) ? cx.axisListsOf.get(list) : undefined;
  if (own) return { src: own.src, key: keyOf(own) };
  const j = JSON.stringify(value);
  for (const l of cx.axisListsOf.values()) if (l.json.has(j)) return { src: l.src, key: keyOf(l) };
  return null;
}

/** an axis's item: this compile's value (`axes`), or its list's first entry, listing the entries for the build */
function axisResource(cx: Compiler, el: P5Element, name: string, scope: number, i: number) {
  const d = cx.axisDecls[i]!;
  const list = cx.fileData.get(d.of)?.value;
  const entries = Array.isArray(list) ? list : [];
  // a compile given the outer axes' values only (the build lists an inner list at each outer value): this one's entries
  if (!cx.opts.axes?.[i]) {
    const keyOf = cx.page.resources.get(d.of)?.key ?? ['key'];
    cx.axesOut[i] = { name: d.name, of: d.of, src: attr(cx.resourceEls.get(d.of)!, 'src')!.trim(), entries: entries.map((e) => ({ value: e, key: keyOf.map((f) => String((e as Record<string, unknown>)?.[f])).join('/') })) };
  }
  const value = cx.opts.axes?.[i] ? cx.opts.axes[i]!.value : entries[0] ?? null;
  const id = cx.nextId++;
  const listEl = cx.resourceEls.get(d.of);
  cx.fileData.set(name, { id, value, at: d.html, fields: listEl ? fieldsOf(cx, listEl, false) : null, content: !!listEl && isContentSource(attr(listEl, 'src')) });
  cx.embedded.set(name, id);
  cx.page.resources.get(name)!.used = true;
  const listInfo = cx.page.resources.get(d.of);
  if (listInfo) listInfo.used = true;
  if (cx.checking) cx.checkResources.push({ name, type: null, loc: locOf(cx, el, null), nameLoc: locOf(cx, d.html, 'data-sn-for'), item: d.of });
  cx.resources.push({ name, src: [], key: null, select: null, total: null, order: null, when: null, paginate: null, deps: [], scope, data: null, fx: 1 });
  cx.declAt.set(cx.resources[cx.resources.length - 1]!, el);
}

/** a `file:` path with an axis's item in it (`file:/content/{tenant.key}/posts/*.md`): this point's value there */
function axisPath(cx: Compiler, src: string): string {
  if (!cx.axisDecls.length) return src;
  return src.replace(/\{\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\}/g, (x, n: string, f: string) => {
    const i = cx.axisDecls.findIndex((d) => d.name === n);
    if (i < 0) return x;
    const v = cx.fileData.get(n)?.value as Record<string, unknown> | undefined;
    const at = v?.[f];
    return typeof at === 'string' || typeof at === 'number' ? String(at) : x;
  });
}

/**
 * `<sn-resource src="content:posts">`: a collection of the content module, a constant list as a `file:` glob is (`fx`),
 * its key the collection's unless `key` is given, sorted by `order` here. `drafts` and `select` are the loader's
 * business. Without collections (`sinter check`, the editor), an empty list.
 */
function contentResource(cx: Compiler, el: P5Element, name: string, scope: number) {
  const info = cx.page.resources.get(name)!;
  for (const a of el.attrs) if (!FILE_ATTRS.includes(a.name) || a.name === 'drafts' || a.name === 'select') {
    const why = a.name === 'drafts' ? '`drafts` is a `file:` glob\'s; a collection leaves its drafts out in its loader (`ctx.files(glob, { drafts })`, `ctx.command`)'
      : a.name === 'select' ? '`select` picks a part of a value; a collection is a list already'
      : a.name === 'items' ? ITEMS_RENAMED
      : fileAttrProblem(a.name, FILE_ATTRS.filter((x) => x !== 'drafts' && x !== 'select')).replace(/a `file:` resource/g, 'a `content:` resource');
    report(cx, el, a.name, RESOURCE_ATTRS.includes(a.name) || a.name === 'drafts' || a.name === 'select' ? 'SN332' : 'SN101', why, 0);
  }
  const src = attr(el, 'src')!.trim(), cname = src.slice('content:'.length), at = attr(el, 'src')!.indexOf(cname);
  const known = cx.opts.collections;
  const c = perCollection(cx, cname) ?? known?.get(cname);
  if (known && !c) {
    if (cx.opts.collectionsError) report(cx, el, 'src', 'SN342', `\`${cname}\`: the content module did not load its collections: ${cx.opts.collectionsError.split('\n')[0]}`, at);
    else {
      const near = suggest(cname, known.keys());
      report(cx, el, 'src', 'SN342', `\`${cname}\` is not a collection of the content module${known.size ? ` (it has ${[...known.keys()].map((k) => `\`${k}\``).join(', ')})` : ' (it exports none)'}`, at, near ? `did you mean \`content:${near}\`?` : 'export it from `src/sinter.content.ts`: `export const ' + cname + ' = collection({ key, load })`');
    }
  }
  if (!info.key) info.key = [c?.key ?? (attr(el, 'key')?.trim() || 'id')];
  // the list as this page reads it (sorted in its language): built once per build, frozen, shared by every page
  const order = attr(el, 'order')?.trim() || null, lang = cx.opts.locale?.name ?? cx.pageLang;
  const cacheKey = ['content', cname, order, lang, (c as { point?: string } | undefined)?.point ?? ''].join('\0');
  let kept = c ? cx.opts.globCache?.get(cacheKey) : undefined;
  if (c && !kept) {
    kept = { value: deepFreeze(order ? sortList([...c.value], order, lang) : [...c.value]), files: [], said: [] };
    cx.opts.globCache?.set(cacheKey, kept);
  }
  const value: unknown[] = kept?.value ?? (c ? (order ? sortList([...c.value], order, lang) : [...c.value]) : []);
  const id = cx.nextId++;
  cx.fileData.set(name, { id, value, at: el, fields: fieldsOf(cx, el), content: true });
  cx.embedded.set(name, id);
  if (cx.checking) {
    const type = attr(el, 'type')?.trim() || null;
    const typed = !type && cx.opts.contentModule ? { content: { module: cx.opts.contentModule, name: cname } } : {};
    cx.checkResources.push({ name, type: type ? `(${type})[]` : null, loc: locOf(cx, el, type ? 'type' : null), nameLoc: locOf(cx, el, 'name'), ...typed });
    if (!type && !cx.opts.contentModule) report(cx, el, null, 'SN504', `resource \`${name}\` has no type: expressions using it are not checked`, 0, 'add `type="…"`, one entry\'s type from the types module, or `type="any"` to leave it unchecked');
  }
  cx.resources.push({ name, src: [], key: info.key, select: null, total: null, order: null, when: null, paginate: null, deps: [], scope, data: null, fx: 1, ...(info.key ? {} : { ls: 1 as const }) });
  cx.declAt.set(cx.resources[cx.resources.length - 1]!, el);
}

/** `<html data-sn-for>`: the entry, a constant (`fx`) beside its list; as the template, the list's entries and their paths */
function entryResource(cx: Compiler, el: P5Element, name: string, scope: number) {
  const d = cx.pagesDecl!;
  const list = cx.fileData.get(d.of)?.value;
  const entries = Array.isArray(list) ? list : [];
  const track = cx.opts.track;
  if (track && !track.list) { const g = cx.globOf.get(d.of); track.list = { name: d.of, src: attr(cx.resourceEls.get(d.of)!, 'src')?.trim() ?? '', ...(g ? { glob: g } : {}) }; }
  if (!cx.opts.page) {
    // each entry's path: every `:param` from the entry's field of that name, one path segment (as the sitemap encodes it)
    const out: Array<{ value: unknown; path: string; key: string }> = [];
    // its key: what pairs an entry with its translation in another language's list (`localePrefix`)
    const keyOf = cx.page.resources.get(d.of)?.key ?? ['slug'];
    const seen = new Map<string, string>();
    for (const e of entries) {
      const rec = (e ?? {}) as Record<string, unknown>;
      const what = typeof rec.path === 'string' ? `\`${rec.path.slice(1)}\`` : 'an entry';
      let bad: string | null = null;
      const path = d.pattern.replace(/:([A-Za-z_$][\w$]*)/g, (_, k: string) => {
        const x = rec[k];
        if (typeof x !== 'string' && typeof x !== 'number') bad ??= `has no \`${k}\` to fill \`:${k}\` (a string or a number)`;
        const t = String(x ?? '');
        if (!bad && (t === '' || t === '.' || t === '..' || t.includes('/'))) bad = `has \`${k}\` \`${t}\`, which is not one path segment`;
        return encodeURIComponent(t);
      });
      if (bad) { report(cx, d.html, 'data-sn-for', 'SN340', `${what} ${bad}: each entry fills \`${d.pattern}\``, 0); continue; }
      const prev = seen.get(path);
      if (prev) { report(cx, d.html, 'data-sn-for', 'SN340', `${what} and ${prev} would both be \`${path}\``, 0); continue; }
      seen.set(path, what);
      out.push({ value: e, path, key: keyOf.map((k) => String(rec[k])).join('\u001f') });
    }
    cx.pagesOut = { name: d.name, of: d.of, pattern: d.pattern, entries: out };
  }
  const value = cx.opts.page ? cx.opts.page.value : entries[0] ?? null;
  const id = cx.nextId++;
  const listEl = cx.resourceEls.get(d.of);
  cx.fileData.set(name, { id, value, at: d.html, fields: listEl ? fieldsOf(cx, listEl, false) : null, content: !!listEl && isContentSource(attr(listEl, 'src')) });
  cx.embedded.set(name, id);
  cx.page.resources.get(name)!.used = true;
  // the list is read: by the build, for its entries, whatever the page reads of it
  const listInfo = cx.page.resources.get(d.of);
  if (listInfo) listInfo.used = true;
  if (cx.checking) cx.checkResources.push({ name, type: null, loc: locOf(cx, el, null), nameLoc: locOf(cx, d.html, 'data-sn-for'), item: d.of });
  cx.resources.push({ name, src: [], key: null, select: null, total: null, order: null, when: null, paginate: null, deps: [], scope, data: null, fx: 1 });
  cx.declAt.set(cx.resources[cx.resources.length - 1]!, el);
}

/**
 * `<sn-resource src="file:./post.md">` (files.ts): the file read at build time, or with a glob every file it matches as
 * a list, sorted by `order` and without drafts in a build; its value embedded in the head, a resource that never loads
 * (`fx`). Only `name`, `src`, `type`, `select`, `key`, `order` and `drafts` apply (SN332).
 */
function fileResource(cx: Compiler, el: P5Element, name: string, scope: number) {
  const info = cx.page.resources.get(name)!;
  for (const a of el.attrs) if (!FILE_ATTRS.includes(a.name)) report(cx, el, a.name, RESOURCE_ATTRS.includes(a.name) ? 'SN332' : 'SN101', a.name === 'items' ? ITEMS_RENAMED : fileAttrProblem(a.name), 0);
  const written = axisPath(cx, attr(el, 'src')!), at = written.indexOf('file:');
  // `{$locale}`: each language's build reads its own folder (`localePrefix`); `sinter check` and the editor, the base one
  const lang = /\{\s*\$locale\s*\}/;
  if (lang.test(written) && !cx.opts.locale) report(cx, el, 'src', 'SN332', '`{$locale}` in a `file:` path needs `sinter({ localePrefix })`: each language\'s build reads its own folder there; without it, the language is the visitor\'s, picked in the browser', written.search(lang));
  const src = cx.opts.locale ? written.replace(new RegExp(lang.source, 'g'), cx.opts.locale.name) : written;
  const where = lang.test(src) ? { error: '' } : filePath(src, cx.origins.get(el)?.file ?? cx.opts.file, cx.opts.root);
  const top = normalize(cx.opts.root).replace(/\/$/, '');
  const relOf = (f: string) => f.slice(top.length + 1);
  /** one file's text, or the problem (SN332) */
  const read = (path: string): string | null => {
    let text: string | null = null, outside = false;
    // the project's readFile refuses a path whose real place (a symlink) is outside the root
    try { text = cx.opts.readFile(path); } catch (e) { outside = /outside the project root/.test(String((e as Error)?.message)); }
    cx.files.add(path);
    if (text == null) report(cx, el, 'src', 'SN332', outside ? `\`${src.trim()}\` is a link to a file outside the project root (\`${relOf(path)}\`): a \`file:\` source reads the project's own files` : `\`${src.trim()}\`: no such file in the project (\`${relOf(path)}\`)`, at);
    return text;
  };
  let value: unknown = null, list = false, shared: GlobList | null = null;
  if ('error' in where) { if (where.error) report(cx, el, 'src', 'SN332', where.error, at); }
  else if (!where.glob) {
    const text = read(where.path);
    if (text != null) {
      const v = fileValue(text, where.path);
      if ('error' in v) report(cx, el, 'src', 'SN332', v.error, at);
      else value = v.value;
    }
  } else {
    list = true;
    const { dir, match } = where.glob;
    cx.fileGlobs.push({ dir, match: match.source });
    cx.globOf.set(name, { dir, match: match.source });
    // the finished list (entries, drafts left out, keys checked, sorted), and what it reported: kept for the build, since
    // every page of a `<html data-sn-for>` template reads the same list, and building it per page grew with their square
    const drafts = attr(el, 'drafts')?.trim() || null, order = attr(el, 'order')?.trim() || null, keyAttr = attr(el, 'key')?.trim() || null;
    const key = info.key ?? ['slug'];
    const lang = cx.opts.locale?.name ?? cx.pageLang;
    const cacheKey = [dir, match.source, drafts, order, key.join(','), keyAttr ? 1 : 0, cx.opts.dev ? 1 : 0, lang, src.trim()].join('\0');
    let kept = cx.opts.globCache?.get(cacheKey);
    if (!kept) {
      const said: Array<{ attr: string; code: Code; message: string; at: number }> = [];
      const say = (a: string, code: Code, message: string, o: number) => said.push({ attr: a, code, message, at: o });
      let found: string[] = [];
      try { found = cx.opts.listFiles ? cx.opts.listFiles(dir) : []; } catch { found = []; }
      const files = found.filter((f) => f.startsWith(dir.replace(/\/$/, '') + '/') && match.test(f.slice(dir.replace(/\/$/, '').length + 1))).sort();
      if (!cx.opts.listFiles) say('src', 'SN332', 'a `file:` glob needs the project\'s files listed; this compile has none (`listFiles`)', at);
      else if (!files.length) say('src', 'SN539', `\`${src.trim()}\` matches no file (\`${relOf(dir) || '.'}\` has none that match): the list is empty`, at);
      let entries: Array<Record<string, unknown>> = [];
      for (const f of files) {
        let text: string | null = null, outside = false;
        try { text = cx.opts.readFile(f); } catch (e) { outside = /outside the project root/.test(String((e as Error)?.message)); }
        if (text == null) { say('src', 'SN332', outside ? `\`${src.trim()}\` is a link to a file outside the project root (\`${relOf(f)}\`): a \`file:\` source reads the project's own files` : `\`${src.trim()}\`: no such file in the project (\`${relOf(f)}\`)`, at); continue; }
        const e = fileEntry(text, f, dir, cx.opts.root);
        if ('error' in e) { say('src', 'SN332', e.error, at); continue; }
        entries.push(e.value);
      }
      // drafts: an entry whose named field is `true` is left out of a build, and kept in dev (as written, by command)
      if (drafts && !cx.opts.dev) entries = entries.filter((e) => e?.[drafts] !== true);
      // the key: a glob's entries have a `slug` each, which is unique (two entries with one key are an error)
      const seen = new Map<string, string>();
      for (const e of entries) {
        const k = key.map((f) => String(e[f])).join(', ');
        const prev = seen.get(k);
        if (prev !== undefined) say(keyAttr ? 'key' : 'src', 'SN332', `two files have the ${keyAttr ? `key \`${k}\`` : `slug \`${k}\``}: \`${prev}\` and \`${String(e.path).slice(1)}\`${keyAttr ? '' : '; give one of them a `slug` of its own, or a `key` that tells them apart'}`, 0);
        else seen.set(k, String(e.path).slice(1));
      }
      // sorted once, here: the page's language decides how strings compare, as the visitor's does for a live resource
      kept = { value: deepFreeze(order ? sortList(entries, order, lang) : entries), files, said };
      cx.opts.globCache?.set(cacheKey, kept);
    }
    // (a build has them from the glob, `globs`: every page of a template listing them grew with the square of the entries)
    if (!cx.opts.globCache) for (const f of kept.files) cx.files.add(f);
    for (const x of kept.said) report(cx, el, x.attr, x.code, x.message, x.at);
    value = kept.value;
    shared = kept;
  }
  const isMd = !('error' in where) && !where.glob && /\.(md|markdown)$/i.test(where.path);
  // drafts: an entry whose named field is `true` is left out of a build, and kept in dev (as written, by command)
  const drafts = attr(el, 'drafts')?.trim() || null;
  if (drafts && !list) report(cx, el, 'drafts', 'SN332', '`drafts` leaves entries out of a list; this `file:` source is one file (a glob gives a list: `file:./posts/*.md`)', 0);
  const order = attr(el, 'order')?.trim() || null;
  if (order && !Array.isArray(value) && value !== null && !(attr(el, 'select'))) report(cx, el, 'order', 'SN332', '`order` sorts a list; this value is not one (a glob gives a list, and `select` picks one out of a JSON file)', 0);
  if (list && attr(el, 'select')) report(cx, el, 'select', 'SN332', '`select` picks a part of one JSON file; a glob is a list already', 0);
  if (isMd && attr(el, 'select')) report(cx, el, 'select', 'SN332', '`select` picks a part of one JSON file; a markdown file is one entry', 0);
  // the key: a glob's entries have a `slug` each, which is unique (two entries with one key are an error)
  const key = info.key ?? (list ? ['slug'] : null);
  if (!info.key && key) info.key = key;
  const select = attr(el, 'select')?.trim() || null;
  if (select && typeof value === 'string') report(cx, el, 'select', 'SN332', '`select` picks a part of one JSON file; this file is text', 0);
  // sorted once, here: the page's language decides how strings compare, as the visitor's does for a live resource
  if (order && !list && Array.isArray(value)) value = sortList(value, order, cx.opts.locale?.name ?? cx.pageLang);
  else if (order && select && value && typeof value === 'object') {
    const at = select.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], value);
    if (Array.isArray(at)) value = setPath(value, select.split('.'), sortList(at, order, cx.opts.locale?.name ?? cx.pageLang));
  }
  const id = cx.nextId++;
  cx.fileData.set(name, { id, value, at: el, fields: fieldsOf(cx, el) });
  cx.embedded.set(name, id);
  if (cx.checking) {
    const type = attr(el, 'type')?.trim() || null;
    // a markdown file: its frontmatter's type (`type`) and the `body` sinter writes; a glob: one entry's, and the fields
    // sinter writes beside it (`slug`, `dir`, `path`, and `body` of a markdown or text file); JSON entries need `type`
    const bodied = list ? !/\.json\b/i.test(src) : isMd;
    const adds = [list ? FILE_ENTRY : null, bodied ? '{ body: string }' : null].filter(Boolean).join(' & ') || null;
    // with `type`, each file's own value must fit it: written into the check at that file (a body as `""`: its text is no type)
    let values: Array<{ file: string; json: string }> = [];
    const blank = (v: unknown) => (bodied && v && typeof v === 'object' && !Array.isArray(v) && 'body' in v ? { ...v, body: '' } : v);
    // (a glob's: written once a build, as the list is)
    if (type && shared) values = shared.values ??= (value as Array<Record<string, unknown>>).map((e) => ({ file: `${top}${String(e.path)}`, json: JSON.stringify(blank(e)) }));
    else if (type && !('error' in where) && !list && value !== null && typeof value === 'object') {
      const picked = select ? select.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], value) : value;
      if (picked !== undefined) values.push({ file: where.path, json: JSON.stringify(blank(picked)) });
    }
    const fileInfo = list || isMd || values.length ? { file: { list, adds, values } } : {};
    cx.checkResources.push({ name, type: type ?? (!list && !isMd && typeof value === 'string' ? 'string' : null), loc: locOf(cx, el, type ? 'type' : null), nameLoc: locOf(cx, el, 'name'), ...fileInfo });
    const md = bodied;
    if (!type && typeof value !== 'string' && !md) report(cx, el, null, 'SN504', `resource \`${name}\` has no type: expressions using it are not checked`, 0, 'add `type="…"` with a type from the types module, or `type="any"` to leave it unchecked');
  }
  // a JSON list without `key` (at `select`): `[]` when empty, as a loaded one
  const listed = Array.isArray(select ? select.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], value) : value);
  cx.resources.push({ name, src: [], key: info.key, select, total: null, order: null, when: null, paginate: null, deps: [], scope, data: null, fx: 1, ...(!info.key && listed ? { ls: 1 as const } : {}) });
  cx.declAt.set(cx.resources[cx.resources.length - 1]!, el);
}

/**
 * What would load or write a `file:` resource (SN332), once the page is compiled: a store function that names it
 * (`refresh`, `upsert`, `page`), a change through one of its items (`patch`, `remove`: `names`), write-through, a
 * stream event.
 */
export function fileUses(cx: Compiler, names?: { el: P5Element; attr: string; at: number; fn: string; names: string[] }) {
  const file = (n: string) => cx.fileData.has(n.split('>')[0]!);
  if (names) {
    const f = names.names.find(file);
    if (f) report(cx, names.el, names.attr, 'SN332', `\`${names.fn}()\` changes \`${f}\`, a \`file:\` resource: it is a constant, read at build time`, names.at);
    return;
  }
  for (const n of cx.fileData.keys()) {
    const el = cx.resourceEls.get(n)!;
    const q = n.replace(/[$]/g, '\\$');
    const store = new RegExp(`\\$\\.\\$f\\.(refresh|upsert|page|patch|remove)\\([^)]*["']${q}["']`);
    const m = cx.fns.map((c) => store.exec(c)).find(Boolean);
    if (m) report(cx, el, 'name', 'SN332', `\`${m[1]}()\` would load or change \`${n}\`, a \`file:\` resource: it is a constant, read at build time`, 0);
    if (cx.actions.some((a) => a.ap?.tg.some((t) => t.r === n) || a.ap?.nt?.some((t) => t.r === n))) report(cx, el, 'name', 'SN332', `an action's response would be written through to \`${n}\`, a \`file:\` resource, which is a constant: add \`data-sn-write-through="off"\` to the action`, 0);
    for (const s of cx.syncs) if (s.events.some((e) => e.resource === n)) report(cx, el, 'name', 'SN332', `an \`<sn-event>\` changes \`${n}\`, a \`file:\` resource, which is a constant`, 0);
  }
}

/** Matches a resource against the OpenAPI specs; checks `select`, `total`, paginate's `more` and query parameter names. */
function openapiMatch(cx: Compiler, el: P5Element, src: UrlTemplate, select: string | null, total: string | null, matched?: OpenApiMatch, method: Method = 'get', more?: string): { spec: number; label: string; schema: unknown } | { closest: string | null } | null {
  const specs = cx.opts.openapi;
  if (!specs?.length) return null;
  const m = matched ?? (method === 'get' ? matchResource(specs, src) : matchOperation(specs, src, method));
  if ('closest' in m) return m;
  const doc = specs[m.spec]!.doc;
  const label = `${method.toUpperCase()} ${m.path}`;
  let schema = m.body;
  if (schema == null) return { closest: m.path };
  for (const [field, path] of [['select', select], ['total', total], ['more', more]] as const) {
    if (!path) continue;
    const w = walk(doc, m.body, path);
    if ('missing' in w) {
      report(cx, el, field === 'more' ? 'paginate' : field, 'SN308', `the response of \`${label}\` has no \`${w.missing}\`.${didYouMean(w.missing, w.have)}`, 0,
        w.have.length ? `it has ${w.have.map((h) => `\`${h}\``).join(', ')}` : undefined);
      if (field === 'select') return { closest: m.path };
    } else if (field === 'select') schema = w.schema;
  }
  const raw = attr(el, 'src') ?? '';
  // a configured API checked the query (SN327)
  if (!matched) for (const q of queryNames(src)) {
    if (m.query.includes(q)) continue;
    const at = raw.indexOf(q + '=', raw.indexOf('?'));
    report(cx, el, 'src', 'SN505', `\`${label}\` declares no query parameter \`${q}\`.${didYouMean(q, m.query)}`, Math.max(at, 0));
  }
  return { spec: m.spec, label, schema };
}

export function sync(cx: Compiler, el: P5Element, ctx: Ctx) {
  cx.remove.push(el);
  if (ctx.tid >= 0) { report(cx, el, null, 'SN102', '`<sn-sync>` cannot be inside a `<template>`', 0); return; }
  for (const a of el.attrs) if (a.name !== 'src' && a.name !== 'heartbeat') report(cx, el, a.name, 'SN101', `\`${a.name}\` is not an attribute of \`<sn-sync>\``, 0);
  // `heartbeat="30s"`: how often the server sends the `heartbeat` event; twice that of silence reconnects
  let heartbeat: number | undefined;
  const hbAttr = attr(el, 'heartbeat');
  if (hbAttr != null) {
    const ms = duration(hbAttr, null);
    if (ms === null) report(cx, el, 'heartbeat', 'SN401', `\`heartbeat\` takes how often the server sends the \`heartbeat\` event, ${DURATION}`, 0);
    else if (ms < 1000) report(cx, el, 'heartbeat', 'SN401', '`heartbeat` must be at least `1s`', 0);
    else heartbeat = ms;
  }
  const src = urlTemplate(cx, el, 'src', ctx.scope);
  // a stream of a configured API is an operation it declares (`operations`, as specs rarely describe streams)
  if (cx.opts.apis) apiCheck(cx, el, 'src', 'get', cx.lastPath);
  const events: EventDef[] = [];
  for (const c of el.childNodes) {
    if (!isElement(c)) {
      if (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim()) report(cx, el, null, 'SN102', '`<sn-sync>` may only contain `<sn-event>` elements', 0);
      continue;
    }
    if (c.tagName !== 'sn-event') { report(cx, c, null, 'SN102', '`<sn-sync>` may only contain `<sn-event>` elements', 0); continue; }
    const ev = event(cx, c, ctx);
    if (ev) { devAt(cx, ev, [ev.then]); events.push(ev); }
  }
  cx.syncs.push({ src, events, ...(heartbeat ? { heartbeat } : {}), ...(ctx.stateIdx >= 0 ? { scope: ctx.stateIdx } : {}) });
  cx.declAt.set(cx.syncs[cx.syncs.length - 1]!, el);
  cx.features.add('sse');
}

/**
 * The payload type an untyped `<sn-event>` most likely has, for SN506's hint: \`value="incident"\` on a resource
 * typed \`Incident[]\` is \`{ incident: Incident }\`; anything else gets the shape with a placeholder.
 */
function payloadTypeHint(cx: Compiler, el: P5Element, resource: string | null): string {
  const resEl = resource ? cx.resourceEls.get(resource) : undefined;
  const written = (resEl && attr(resEl, 'type')?.trim()) || null;
  const itemType = written && written !== 'any' ? (/^(.+)\[\]$/.exec(written)?.[1] ?? /^(?:Readonly)?Array<(.+)>$/.exec(written)?.[1] ?? null) : null;
  const item = attr(el, 'op')?.trim() === 'upsert' ? attr(el, 'value')?.trim() : undefined;
  const field = item ? /^\$event\.([A-Za-z_$][\w$]*)$/.exec(item)?.[1] : undefined;
  if (field) return `{ ${field}: ${itemType ?? '…'} }`;
  return '{ id: number; … }';
}

function event(cx: Compiler, el: P5Element, ctx: Ctx): EventDef | null {
  for (const a of el.attrs) {
    if (a.name === 'fallback') report(cx, el, a.name, 'SN101', '`fallback` is gone: write the refresh as a second event of the same name, each with its `when`: `<sn-event name="person_updated" resource="people" op="upsert" value="person" when="person">` and `<sn-event name="person_updated" resource="people" op="refresh" when="!person">` (docs/recipes/partial-events.html)', 0);
    else if (a.name === 'item' || a.name === 'set') report(cx, el, a.name, 'SN101', `\`${a.name}\` is renamed to \`value\`, the value the change writes: the item for \`op="upsert"\`, the fields for \`op="merge"\``, 0);
    else if (!EVENT_ATTRS.includes(a.name)) report(cx, el, a.name, 'SN101', `\`${a.name}\` is not an attribute of \`<sn-event>\`.${didYouMean(a.name, EVENT_ATTRS)}`, 0);
  }
  const name = attr(el, 'name');
  const resource = attr(el, 'resource') ?? null;
  const op = (attr(el, 'op') ?? null) as EventDef['op'];
  if (!name) { report(cx, el, null, 'SN401', '`<sn-event>` needs `name`', 0); return null; }
  // with `then`, an event may only run its handler
  const only = resource === null && op === null && attr(el, 'then') != null;
  if (!only && (!resource || !cx.page.resources.has(resource))) {
    report(cx, el, 'resource', 'SN301', `resource \`${resource ?? ''}\` is not declared on this page.${didYouMean(resource ?? '', cx.page.resources.keys())}`, 0);
    return null;
  }
  if (!only && (!op || !['upsert', 'merge', 'remove', 'refresh'].includes(op))) {
    const was = { patch: 'merge', refetch: 'refresh' }[op as string];
    report(cx, el, 'op', 'SN401', was ? `\`op="${op}"\` is renamed to \`op="${was}"\`` : '`op` is `upsert`, `merge`, `remove` or `refresh`', 0);
    return null;
  }
  if (resource && op && op !== 'refresh' && !cx.page.resources.get(resource)!.key) {
    (cx.page.listWrites ??= []).push({ name: resource, fn: op, report: (code, m, h) => report(cx, el, 'op', code, m, 0, h) });
  }
  const scope = ctx.scope;
  // `value` and `then` run only where `when` holds (sse.ts asks it first), so `sinter check` narrows them by it
  const whenText = attr(el, 'when');
  const inner = whenText != null && whenText.trim() ? guarded(cx, scope, `(${whenText})`) : scope;
  const typeAttr = attr(el, 'type')?.trim() || null;
  const payloadType: TypeRef | null = typeAttr && typeAttr !== 'any' ? { kind: 'ts', text: typeAttr, loc: locOf(cx, el, 'type') } : null;
  if (cx.checking && !typeAttr && ['value', 'when', 'then'].some((n) => attr(el, n) != null)) {
    report(cx, el, null, 'SN506', `event \`${name}\` has no type: expressions reading its payload are not checked`, 0,
      `add \`type="${payloadTypeHint(cx, el, resource)}"\`, the payload's fields (a type from the types module may be named), or \`type="any"\` to leave it unchecked`);
  }
  let writes: string[] = [];
  const fnOf = (n: string, object = false) => {
    if (attr(el, n) == null) return null;
    const r = expr(cx, el, n, n === 'when' ? scope : inner, n === 'then' ? { mode: 'handler', payload: true, payloadState: true, noElement: 'sn-event' } : { mode: 'value', payload: true, payloadState: true });
    writes = r.writes;
    typeLast(cx, {
      payload: payloadType,
      ...(!resource || n !== 'value' ? {} : { returns: { kind: 'item', resource, ...(op === 'merge' ? { partial: true } : {}) } }),
    });
    if (object && r.ast && r.ast.type !== 'ObjectExpression') report(cx, el, n, 'SN401', `\`${n}\` must be an object literal`, 0);
    return cx.fn(r.code);
  };
  // `value`: what the change writes, the item (`upsert`, default the whole payload) or the fields (`merge`)
  const value = fnOf('value', op === 'merge');
  if (value !== null && op !== 'upsert' && op !== 'merge') report(cx, el, 'value', 'SN102', '`value` applies to `op="upsert"` (the item) and `op="merge"` (the fields)', 0);
  if (op === 'merge' && value === null) report(cx, el, null, 'SN401', '`op="merge"` needs `value`, the fields it merges: `value="{ flags }"`', 0);
  const when = fnOf('when');
  const then = fnOf('then');
  return {
    name, resource, op, value: op === 'upsert' || op === 'merge' ? value : null, when,
    ...(then !== null ? { then, ...(writes.length ? { w: writes } : {}) } : {}),
  };
}
