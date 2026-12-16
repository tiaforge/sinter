// The draw module (docs/proposals/next-backend.md §2.3, decision D-draw): a page's first frame as straight-line DOM
// code, from the same plan the paint pass runs (the IR, the page's functions, the same template HTML as the module's
// `T`). It reads the first frame's data (state inits, `$url`, embedded resource data), clones the templates and writes
// their values with dom.ts's value writers (what the paint pass writes, compared the same way), with no scope objects
// of the runtime, effects, marks or list reconciliation: a branch is the template its condition picks, a list a loop
// over its items. Each template instance it clones is recorded in creation order (`sn$q`: `{ t, h, n }`, the template
// id, its HTML and the instance's top nodes, the paint pass's clone order), so the runtime's paint pass adopts the
// drawn nodes in place of cloning (CONTRACT.md "The draw module").
//
// What it does not cover gives no draw module (`Draw.code` null, `Draw.reason` saying what): the page keeps its paint
// pass alone. test/next/gen/draw.test.ts compares the drawn DOM with the paint pass's, byte for byte, for every fixture.
import { runtimeApi, type ApisDef } from '../../compiler/apis.js';
import type { Binding, NodeDef, ResourceDef } from '../../ir.js';
import { reachable, type Cx } from './emit-dom.js';
import type { Imports } from './imports.js';
import { tokenApi, urlStart } from './emit-res.js';

/** A page's draw module, or why it has none. */
export interface Draw {
  /** the module (see `DrawIn.format`), or null: the page keeps its paint pass alone */
  code: string | null;
  /** why there is none */
  reason?: string;
}

/** What the draw emitter reads (gen/index.ts gives it). */
export interface DrawIn {
  ir: Cx['ir'];
  fns: string[];
  /** template HTML by id, as the page module's `T` (null: a template the page cannot render) */
  templates: Array<string | null>;
  im: Imports;
  name(base: string): string;
  apis?: ApisDef | null;
  /** the imports and declarations of what functions `used` call (gen/index.ts `imports`), into `im` */
  calls(used: number[]): string[];
  /** setup lines before the resources (`$lang`), written with `im` */
  setup: string[];
  /** `module`: `export default function draw(root)`; `function`: a body that returns it (`new Function('sn$im', code)`) */
  format: 'module' | 'function';
  /** the page's CSS branches are in its HTML (`[data-sn-v]`): removed first, as the mount's `unvary()` */
  unvary?: boolean;
}

class Skip extends Error {}

/** Stops the draw emitter: the page gets no draw module, `what` the reason. */
export const skipDraw = (what: string): never => { throw new Skip(what); };

const lit = (v: unknown) => JSON.stringify(v);

/**
 * The draw module of a page, or null with the reason. The module's function `draw(root = document)` draws into the
 * page's roots under `root` and returns the instances it drew (also `globalThis.sn$q`).
 */
export function emitDraw(d: DrawIn): Draw {
  try {
    return { code: emit(d) };
  } catch (e) {
    if (e instanceof Skip) return { code: null, reason: e.message };
    throw e;
  }
}

function emit(d: DrawIn): string {
  const { ir, fns, im } = d;
  const no = (what: string): never => { throw new Skip(what); };
  if (ir.syncs?.length) no('server-event streams');
  if (ir.now) no('`$now`');
  if (fns.some((f) => /\$\.\$now\b/.test(f))) no('`$now`');
  if (fns.some((f) => /\$\.\$locale\b/.test(f))) no('`$locale`');
  if (fns.some((f) => /\$\.\$d\(/.test(f))) no('folded values (`$.$d`)');
  const dom = (n: string) => im.rt('dom', n);
  const used = new Set<number>();
  const F = (i: number) => { used.add(i); let n = fname.get(i); if (!n) fname.set(i, (n = d.name(`f${i}`))); return n; };
  // module-level names avoid every identifier of the page's functions (they are module-level too); the draw
  // function's own locals cannot shadow what those read
  const L: Record<string, string> = { R: 'R', K: 'K', A: 'A', S: 'S', Q: 'Q', C: 'C', L: 'L', W: 'W', E: 'E' };
  for (const n of ['T', 'M', 'c', 'fw', 'so', 'at', 'col', 'same', 'path', 'draw', 'done', 'go', 'ee']) L[n] = d.name(n);
  const fname = new Map<number, string>();
  const ids = reachable(ir), helpers = new Set<string>();
  const need = (h: string) => { helpers.add(h); return L[h] ?? h; };

  /** A value function `i` in scope `s` (with `$el` `e` for a value that reads it). */
  const val = (b: Binding, s: string, e: string) => (b.e ? `${F(b.f!)}({ __proto__: ${s}, $el: ${e} })` : `${F(b.f!)}(${s})`);

  /** One binding's statement in scope `s`, its node `e`; null for none (a handler). */
  const binding = (nd: NodeDef, b: Binding, s: string, e: string): string | null => {
    const w = (wr: string, ...a: string[]) => `try { ${dom(wr)}(${[e, val(b, s, e), ...a].join(', ')}); } catch {}`;
    switch (b.k) {
      case 'text': return w('setText', ...(b.n == '+' && nd.tag != '#' ? ['"+"'] : []));
      case 'attr': return w('setAttr', lit(b.n));
      case 'class': return w('setClass', lit(b.n ?? ''));
      case 'style': return w('setStyle', lit(b.g != null ? ir.sg![b.g] : b.n));
      case 'show': return w('setShow');
      case 'prop': return w('setProp', lit(b.n));
      case 'if': need('A'); return `${L.A}(${e}, () => ${val(b, s, e)} ? ${b.x} : ${b.z ?? -1}, ${s});`;
      case 'ch': {
        need('A');
        const names = b.c!.map((t) => ir.templates[t]!.item ?? '$pp');
        return `${need('C')}(${e}, ${lit(b.c)}, ${lit(names)}, () => ${val(b, s, e)}, ${s});`;
      }
      case 'for': {
        const t = ir.templates[b.x!]!;
        return `${need('L')}(${e}, ${b.x}, () => ${val(b, s, e)}, ${lit(t.item)}, ${lit(t.index ?? 0)}, ${lit(t.ii ?? `$i${b.x}`)}, ${s});`;
      }
      case 'on': return null;
      // a component's script (components.ts: its instance connects after the paint) or a ref: nothing drawn
      case 'cmp': return null;
      // `data-sn-import`'s loads are the runtime's; a reserved space's placeholder (compiler/space.ts) removes itself
      case 'imp': return b.e ? `try { ${val(b, s, e)}; } catch {}` : null;
      case 'model':
        if (b.p != null) no('persisted models');
        return `try { ${need('W')}(${e}, ${lit(b.n)}, ${val(b, s, e)}); } catch {}`;
      default: return no(`\`${b.k}\` bindings`);
    }
  };

  /** The code of a node list (roots, or a template's nodes), nested by state scope, in scope `s0`. */
  const nodes = (list: NodeDef[], el: (nd: NodeDef) => string, s0: string, ind: string): string[] => {
    const inner = new Map<number, number[]>();
    list.forEach((nd, i) => { const p = nd.p ?? -1; let l = inner.get(p); if (!l) inner.set(p, (l = [])); l.push(i); });
    const block = (p: number, s: string, ind: string): string[] => (inner.get(p) ?? []).flatMap((i) => node(i, s, ind));
    const node = (i: number, s: string, ind: string): string[] => {
      const nd = list[i]!;
      if (nd.persist) no('persisted state (`data-sn-persist`)');
      // handlers' models first, as emit-act.ts `handlerCalls` puts them, then the bindings in order
      const bs = [...nd.b.filter((b) => b.k == 'model'), ...nd.b.filter((b) => b.k != 'model')];
      if (nd.state == null && !bs.some((b) => b.k != 'on')) return block(i, s, ind);
      const e = d.name('e'), out = [`${ind}{`, `${ind}  const ${e} = ${el(nd)};`];
      let s1 = s;
      if (nd.state != null) {
        s1 = d.name('$');
        out.push(`${ind}  const ${s1} = ${need('S')}(${e}, ${nd.sid}, ${F(nd.state)}, ${s});`);
      }
      for (const b of bs) { const c = binding(nd, b, s1, e); if (c) out.push(`${ind}  ${c}`); }
      out.push(...block(i, s1, ind + '  '), `${ind}}`);
      return out;
    };
    return block(-1, s0, ind);
  };

  // templates: a make function each (`M[t]`), its nodes found from the clone's first node (dom.ts `at`)
  const makes: string[] = [];
  for (const t of ids) {
    const def = ir.templates[t]!;
    if (d.templates[t] == null) continue;
    const body = nodes(def.nodes, (nd) => `${dom('at')}(n, ${lit(nd.path)})`, '$', '    ');
    if (body.length) makes.push(`  ${L.M}[${t}] = (n, $) => {`, '    try {', ...body.map((l) => '  ' + l), '    } catch {}', '  };');
  }

  // resources (res.ts, res-embed.ts): in the paint pass's order, those in state scopes inside their states
  const res = resources(d, F, need, no, L.R);
  const roots = nodes(ir.roots, (nd) => `${L.R}(${nd.id})`, '$', '  ');
  const setupUrl = urlSetup(d);
  const guard = ir.si ? [`  { let k; try { k = ${ir.si.t.s == 's' ? 'sessionStorage' : 'localStorage'}.getItem(${lit(ir.si.t.k)}) || null; } catch { k = null; } try { if (!k${ir.si.f != null ? ` && ${F(ir.si.f)}($)` : ''}) return ${L.Q}; } catch {} }`] : [];

  const fnLines = [...used].sort((a, b) => a - b).map((i) => `const ${fname.get(i)} = ${fns[i]};`);
  const decl = d.calls([...used]);
  const T = d.templates.map((x, i) => (ids.includes(i) ? x : null));
  const W = ids.filter((t) => ir.templates[t]!.w);
  const pre = prelude(d, L, helpers, W);

  const body = [
    `function ${L.draw}(root = document) {`,
    `  const ${L.Q} = (self.sn$q = []), $ = {}, sel = [];`,
    ...pre.inner,
    ...(d.unvary ? ['  for (const e of root.querySelectorAll("[data-sn-v]:not([data-sn-h])")) e.remove();'] : []),
    ...d.setup.map((l) => '  ' + l),
    ...setupUrl,
    // `data-sn-signed-in` (signed-in.ts `guard`): signed out, the visitor goes to sign in and nothing is drawn
    // (with a condition: when it holds; a condition that throws keeps the page)
    ...guard,
    ...makes,
    ...res,
    ...roots,
    ...(helpers.has('W') ? ['  for (const f of sel) f();'] : []),
    `  return ${L.Q};`,
    '}',
    ...(d.format == 'module' ? run(L, ir.ev ?? [], hasHandlers(ir)) : [`return ${L.draw};`]),
  ];
  const head = [...im.lines(d.format), `const ${L.T} = [${T.map((x) => (x == null ? '' : lit(x))).join(', ').replace(/(, )+$/, '')}];`, ...decl, ...fnLines, ...pre.outer];
  return [...head, ...body, ''].join('\n');

  /** `$url` (url.ts's own `url()` on a page-like object: the scope gets the same object). */
  function urlSetup(d: DrawIn): string[] {
    const u = ir.ps.x.$url;
    if (u == null && !fns.some((f) => /\$\.\$url\b/.test(f))) return [];
    return [`  ${d.im.rt('url', 'url')}({ $ }${ir.path?.length || ir.urlArrays?.length ? `, ${lit(ir.path ?? [])}` : ''}${ir.urlArrays?.length ? `, ${lit(ir.urlArrays)}` : ''});`];
  }
}

/** Whether a page has handlers (events.ts `listen` runs: the early events' queue is taken). */
const hasHandlers = (ir: DrawIn['ir']): boolean => [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])].some((nd) => nd.b.some((b) => b.k == 'on' || b.k == 'model'));

/**
 * A build's draw module runs itself (CONTRACT.md "Draw pass"): early events queued (`sn$e`, a page with handlers), the
 * drawing once the document is parsed (`readystatechange`, a frame loop as a fallback), once.
 */
function run(L: Record<string, string>, ev: string[], handlers: boolean): string[] {
  const { draw, done, go, ee } = L as Record<'draw' | 'done' | 'go' | 'ee', string>;
  return [
    ...(handlers ? [`const ${ee} = (self.sn$e = []);`, `${ee}.f = (e) => ${ee}.push(e);`, `for (const t of ${lit([...new Set(['click', ...ev])])}) document.addEventListener(t, ${ee}.f, true);`] : []),
    `let ${done} = 0;`,
    `const ${go} = () => { if (!${done} && document.readyState != "loading") { ${done} = 1; ${draw}(); } };`,
    `document.addEventListener("readystatechange", ${go});`,
    `requestAnimationFrame(function f() { if (!${done}) document.readyState == "loading" ? requestAnimationFrame(f) : ${go}(); });`,
    `${go}();`,
    `export default ${draw};`,
  ];
}

/**
 * The resources' code: each sets `$.$r[name]` and `$.$meta[name]` as res.ts leaves them after the paint pass's first
 * run: its embedded data (res-embed.ts: select, key dedupe, order), else loading (a URL) or not (no URL, `when` false).
 */
function resources(d: DrawIn, F: (i: number) => string, need: (h: string) => string, no: (w: string) => never, R: string): string[] {
  const { ir, fns } = d;
  if (!ir.resources.length) return [];
  const out: string[] = [];
  const byScope = new Map<number, string[]>();
  const order: number[] = [];
  for (const r of ir.resources) {
    if (r.paginate?.mode == 'keyset') no('keyset pagination');
    if (r.paginate && r.call) no('a paginated `call` resource');
    // (a `then` runs when data comes: in the first frame only from embedded data or the page-load cache)
    if (r.then != null && (r.data != null || r.cache != null)) no('a resource\'s `then` over embedded or cached data');
    if (r.each || r.fx || r.refresh != null || r.body != null) no('`each`, `file:`, `refresh` or POST resources');
    if (!r.call && r.u == null) no(`resource \`${r.name}\` without a URL`);
    if (r.order && fns.some((f) => /\$\.\$locale\s*=(?!=)/.test(f))) no('`order` with `$locale` writes');
    // (a `call` resource's "URL" is its arguments: res-call.ts; it never takes a token)
    const tok = r.call ? null : token(d, r);
    const o: string[] = [];
    if (r.when != null) o.push(`w: ${F(r.when)}`);
    if (r.key) o.push(`k: ${lit(r.key)}`);
    if (r.select) o.push(`s: ${lit(r.select)}`);
    if (r.total) o.push(`t: ${lit(r.total)}`);
    if (r.order) o.push(`o: ${lit(r.order)}`);
    if (r.ls) o.push('ls: 1');
    if (r.data != null) o.push(`e: ${r.data}`);
    if (tok) o.push(`a: ${tok}`);
    if (r.cache != null) o.push(`c: ${r.cache || 0}`);
    if (r.paginate) {
      // res-pager.ts: `pager` (numbered: its page from `$url.<model>`) or `append`; the URL gets their parameters
      const p = r.paginate, dv = p.directionValues ?? {};
      o.push(`g: ${lit(p.mode == 'append' ? { a: 1, z: p.size, l: p.sizeParam, d: [p.directionParam, dv.first ?? 'first'], ...(p.more ? { y: p.more } : {}) }
        : { z: p.size, l: p.sizeParam, p: p.skipParam ?? p.pageParam, ...(p.skipParam ? { o: 1 } : {}), ...(p.model ? { m: p.model } : {}), ...(p.more ? { y: p.more } : {}) })}`);
    }
    if (r.so && r.data != null) { if (!tok) no('an optional token\'s signed-out data without its API'); o.push('so: 1'); }
    // (the features the draw's resource code needs, prelude `E`)
    for (const [f, on] of [['g', r.paginate], ['a', tok], ['e', r.data != null], ['c', r.cache != null], ['o', r.order && r.data != null]] as const) if (on) need('E:' + f);
    const s = r.scope ?? -1;
    if (!byScope.has(s)) { byScope.set(s, []); order.push(s); }
    byScope.get(s)!.push(`${need('E')}(${lit(r.name)}, ${F(r.call ? r.call.args : r.u!)}, { ${o.join(', ')} }, $);`);
  }
  out.push(...(byScope.get(-1) ?? []).map((l) => '  ' + l));
  // (state scopes in root order, as emit-res.ts does when no init reads a later resource)
  for (const s of order.filter((x) => x >= 0).sort((a, b) => a - b)) {
    const chain: NodeDef[] = [];
    for (let j = s; j >= 0; j = ir.roots[j]!.p ?? -1) if (ir.roots[j]!.state != null) chain.unshift(ir.roots[j]!);
    for (const nd of chain) if (/\$\.\$(?:r|meta)\./.test(fns[nd.state!]!)) no('a state init that reads a resource');
    let sc = '$';
    const lines: string[] = ['  {'];
    for (const nd of chain) {
      const n = d.name('$');
      lines.push(`    const ${n} = ${need('S')}(${R}(${nd.id}), ${nd.sid}, ${F(nd.state!)}, ${sc});`);
      sc = n;
    }
    lines.push(...byScope.get(s)!.map((l) => '    ' + l.replace(/, \$\);$/, `, ${sc});`)), '  }');
    out.push(...lines);
  }
  return out;
}

/** The token of the API resource `r` requests from, as `{ s, k, b, r }` code (`so`: signed out), or null for none. */
function token(d: DrawIn, r: ResourceDef): string | null {
  const start = urlStart(d.fns[r.u!]!);
  if (!tokenApi(d.apis, start)) return null;
  const list = d.apis?.list ?? [];
  // the API the URL's literal start names (the longest base it starts with, as req.ts `apiFor`)
  let best: (typeof list)[number] | null = null;
  for (const a of list) if (start != null && (a.base == '' || start.startsWith(a.base)) && a.base.length >= (best?.base.length ?? -1)) best = a;
  if (!best?.token || list.some((a) => a != best && a.token && start != null && a.base.startsWith(start))) throw new Skip('a resource whose API the URL does not settle');
  const t = runtimeApi(best).t!;
  return lit({ s: t.s, k: t.k, b: best.base, ...(t.r ? { r: t.r } : {}) });
}

/** The helper functions the body uses (`L` their names): those inside `draw` (`inner`, they read `root` / `Q`) and the module's (`outer`). */
function prelude(d: DrawIn, L: Record<string, string>, h: Set<string>, W: number[]): { inner: string[]; outer: string[] } {
  const inner: string[] = [], outer: string[] = [];
  const dom = (n: string) => d.im.rt('dom', n);
  // roots: elements by `data-sn`, anchors by `<!--sn N-->`; an id found twice is no root (dom.ts `root`)
  inner.push(
    `  const r = [], w = document.createTreeWalker(root, 128), pr = (a, n) => { r[+a] = +a in r ? void 0 : n; };`,
    `  for (const e of root.querySelectorAll("[data-sn]")) pr(e.getAttribute("data-sn"), e);`,
    `  for (let n, a; (n = w.nextNode());) if ((a = /^sn (\\d+)$/.exec(n.data))) pr(a[1], n);`,
    `  const ${L.R} = (id) => r[id];`,
  );
  // a template's clone (dom.ts `clone`), recorded; foreign content gives its element's children
  outer.push(
    `const ${L.M} = [], ${L.c} = [], ${L.fw} = new Set(${lit(W)});`,
  );
  inner.push(
    `  const ${L.K} = (t) => {`,
    `    let x = ${L.c}[t];`,
    `    if (!x) { const e = document.createElement("template"); e.innerHTML = ${L.T}[t]; x = e.content; if (${L.fw}.has(t)) x = x.firstChild; ${L.c}[t] = x; }`,
    `    const n = x.childNodes.length == 1 ? x.firstChild.cloneNode(true) : x.cloneNode(true).firstChild;`,
    `    ${L.Q}.push(t, n, n.parentNode ? n.parentNode.lastChild : n);`,
    `    return n;`,
    `  };`,
  );
  if (h.has('A') || h.has('C') || h.has('L')) {
    // an anchor: what is between its comments goes, the template's clone made and put before its end (if.ts)
    inner.push(
      `  const ${L.A} = (a, t, $) => {`,
      `    if (typeof t == "function") try { t = t(); } catch { return; }`,
      // (a template of the rest module: the paint pass's anchor keeps what it shows and waits, if.ts)
      `    if (t >= 0 && ${L.T}[t] == null) return;`,
      `    const z = ${dom('endOf')}(a);`,
      `    while (a.nextSibling != z) a.nextSibling.remove();`,
      `    if (t >= 0) { const n = ${L.K}(t); ${L.M}[t]?.(n, $); ${dom('put')}(n, z); }`,
      `  };`,
    );
  }
  if (h.has('C')) inner.push(
    // a choice (if.ts `choice`): the case's scope has its props under the case template's item name, and `$pp`
    `  const C = (a, c, n, f, $) => {`,
    `    let v; try { v = f(); } catch { return; }`,
    `    if (!v) return ${L.A}(a, -1, $);`,
    `    const s = Object.create($); s.$pp = s[n[v[0]] ?? "$pp"] = v[1];`,
    `    ${L.A}(a, c[v[0]], s);`,
    `  };`,
  );
  if (h.has('L')) inner.push(
    // a list's first run (list.ts): a row per item in a child scope with the item, index and internal index, made in
    // item order, then put before the end
    `  const L = (a, t, f, i, x, ii, $) => {`,
    `    let xs; try { xs = Array.from(f() ?? []); } catch { return; }`,
    `    const z = ${dom('endOf')}(a), ns = xs.map((v, j) => {`,
    `      const s = Object.create($); s[i] = v; if (i[1] == "p") s.$pp = v; if (x) s[x] = j; s[ii] = j;`,
    `      const n = ${L.K}(t); ${L.M}[t]?.(n, s); return n;`,
    `    });`,
    `    for (const n of ns) ${dom('put')}(n, z);`,
    `  };`,
  );
  if (h.has('S')) {
    // a state scope (scope.ts): its object made once per element, a throwing init `{}`
    outer.push(`const ${L.so} = new WeakMap();`);
    inner.push(`  const ${L.S} = (e, sid, f, $) => { let v = ${L.so}.get(e); if (!v) { try { v = f($); } catch { v = {}; } ${L.so}.set(e, v); } const s = Object.create($); s["$s" + sid] = v; return s; };`);
  }
  if (h.has('W')) inner.push(
    // a model's value written to its control (model.ts `write`); a <select>'s again at the end (its options rendered)
    `  const W = (el, k, v, again) => {`,
    `    const has = (x) => Array.isArray(v) && v.map(String).includes(x);`,
    `    if (k == "checkbox") el.checked = Array.isArray(v) ? has(el.value) : !!v;`,
    `    else if (k == "radio") el.checked = v != null && "" + v == el.value;`,
    `    else if (k == "multi") for (const o of el.options) o.selected = has(o.value);`,
    `    else if (k == "number" ? (v == null || v === "" ? el.value !== "" : el.value === "" || +el.value != +v) : el.value != (v ?? "")) el.value = v ?? "";`,
    `    if (!again && (k == "select" || k == "multi")) sel.push(() => W(el, k, v, 1));`,
    `  };`,
  );
  if (h.has('E')) {
    // a resource's first run (res.ts, res-embed.ts)
    outer.push(
      `const ${L.at} = (p, v) => (p ? p.split(".").reduce((x, k) => x?.[k], v) : v);`,
    );
    // (only the code of the features the page's resources use: `F` the features, tagged lines left out otherwise)
    const F = new Set([...h].filter((x) => x.startsWith('E:')).map((x) => x.slice(2)));
    if (F.has('o')) outer.push(`let ${L.col};`);
    const x = (...ls: Array<string | [string, string]>) => ls.flatMap((l) => (typeof l == 'string' ? [l] : [...l[0]].every((f) => F.has(f)) ? [l[1]] : []));
    inner.push(...x(
      `  const E = (name, u, o, s) => {`,
      `    const meta = { loading: false, error: null, loadedAt: null }, empty = o.k || o.ls ? [] : null;`,
      `    ($.$r ??= {})[name] = empty; ($.$meta ??= {})[name] = meta;`,
      `    let url; try { url = o.w && !o.w(s) ? null : u(s); } catch { url = null; }`,
      ['g', `    const g = o.g; let q = 1;`],
      ['g', `    if (g) {`],
      ['g', `      Object.assign(meta, { pages: null, from: null, to: null, hasPrev: false, hasNext: false });`],
      ['g', `      if (!g.a) { meta.page = 1; q = g.m ? Math.max(parseInt($.$url[g.m]) || 1, 1) : 1; }`],
      ['g', `      if (url != null) url += (url.includes("?") ? "&" : "?") + new URLSearchParams(g.a ? { [g.l]: g.z, [g.d[0]]: g.d[1] } : { [g.p]: g.o ? (q - 1) * g.z : q, [g.l]: g.z });`],
      ['g', `    }`],
      ['a', `    const tok = o.a && (() => { try { return (o.a.s == "s" ? sessionStorage : localStorage).getItem(o.a.k) || null; } catch { return null; } })();`],
      ['e', `    const t = o.e != null && (root.ownerDocument ?? root).head?.querySelector(\`script[data-sn="\${o.e}"]\`)?.textContent?.trim();`],
      ['e', `    if (t && url != null && !(o.so && tok != null)) {`],
      ['e', `      let b; try { b = JSON.parse(t); } catch { b = E; }`],
      ['e', `      if (b !== E) {`],
      ['e', `        let v = ${L.at}(o.s, b);`],
      ['e', `        if (o.k || o.ls) {`],
      ['e', `          v = Array.isArray(v) ? v : [];`],
      ['e', `          if (o.k) v = [...new Map(v.map((x) => [o.k.map((f) => x[f]).join("\\x1f"), x])).values()];`],
      ['o', `          if (o.o) { const f = o.o.replace(/^-/, ""), g = o.o[0] == "-" ? -1 : 1; v.sort((p, q) => { const x = p[f], y = q[f]; return x == null || y == null ? +(x == null) - +(y == null) : g * (typeof x == "string" && typeof y == "string" ? (${L.col} ??= new Intl.Collator(void 0, { numeric: true })).compare(x, y) : +(x > y) - +(x < y)); }); }`],
      ['e', `        }`],
      ['e', `        const n = o.t && ${L.at}(o.t, b);`],
      ['e', `        $.$r[name] = v ?? null;`],
      ['e', `        if (o.t) meta.total = n == null ? null : +n;`],
      ['e', `        meta.loadedAt = new Date();`],
      ['eg', `        if (g) {`],
      ['eg', `          const k = $.$r[name].length, p = meta.total != null ? Math.max(1, Math.ceil(meta.total / g.z)) : null, y = g.y && b ? !!${L.at}(g.y, b) : null;`],
      ['eg', `          if (g.a) Object.assign(meta, { pages: p, from: +!!k, to: k, hasNext: y ?? k >= g.z });`],
      ['eg', `          else { const f = k ? (q - 1) * g.z + 1 : 0; Object.assign(meta, { page: q, pages: p, from: f, to: k ? f + k - 1 : 0, hasPrev: q > 1, hasNext: y ?? (p != null ? q < p : k >= g.z) }); }`],
      ['eg', `        }`],
      ['e', `        return;`],
      ['e', `      }`],
      ['e', `    }`],
      // the page-load cache (res-cache.ts): an entry not too old shows while the load runs
      ['c', `    if (o.c != null && url) try {`],
      ['c', `      const c = JSON.parse(sessionStorage.getItem("sn:c:" + JSON.stringify([url, o.s ?? null, o.t ?? null])));`],
      ['c', `      if (c && !(o.c && Date.now() - c.t > o.c)) { $.$r[name] = c.items; if (o.t && meta.total !== c.total) meta.total = c.total; }`],
      ['c', `    } catch {}`],
      // no URL: no load (the first run's URL is null as before); signed out of a token it needs: loaded empty
      `    if (url == null) return;`,
      ['a', `    if (o.a && tok == null && (!o.a.r || o.a.r.some((p) => ${L.same}(p, ${L.path}(o.a.b, url))))) { $.$r[name] = empty; if (o.t) meta.total = null; meta.loadedAt = new Date(); return; }`],
      `    meta.loading = true;`,
      `  };`,
    ));
    if (F.has('a')) outer.push(
      `const ${L.same} = (op, p) => { const a = op.split("/"), b = p.split("/"); return a.length == b.length && a.every((w, j) => w[0] == "{" || w == b[j]); };`,
      `const ${L.path} = (b, u) => new URL(u, location.href).href.slice(new URL(b || "/", location.href).href.replace(/\\/$/, "").length).split(/[?#]/)[0] || "/";`,
    );
  }
  return { inner, outer };
}
