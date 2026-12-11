// Lean back end (gate 0 prototype), forked from bench/direct/plugin.mjs. Differences: sinter's own modules (swap,
// prefetch, cache, fields, transition) are not installed (platform navigation); a root lists the templates it renders,
// so it binds as soon as the parser has passed it and them; after the build each page's modules become one classic
// script, put in the head before the stylesheets (`head: 'block'`, the page renders as it is parsed) or loaded `async`.
// Prototype: a second back end for sinter. sinter's Vite plugin compiles each page as always (markup rewritten,
// IR, expression functions); this plugin then replaces the page module, which handed the IR to the core to interpret,
// with direct DOM code for each root, template, binding and resource, against ./rt.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rt.js');
/** the runtime's optional parts: a page imports those its IR uses, so the bundler keeps the rest out of its chunks */
const OPT = (f) => path.join(path.dirname(RT), f);
const PKG = '@tiaforge-ui/sinter';

/** the id of a page's later module */
const LATER = 'sn-direct-later/';

export default function lean(options = {}) {
  options = { later: false, ...options };
  /** each page's later module: its code, by id */
  const later = new Map();
  const report = options.report ?? ((file, r) => console.log(`direct: ${file}: ${r.unsupported.length ? 'UNSUPPORTED ' + r.unsupported.join(', ') : 'all supported'}`));
  return [
    {
      // the app's own imports of the package (its config module's `configure`) get the direct runtime
      name: 'sinter-direct:resolve',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === PKG && importer && !importer.includes('/@sinter/')) return RT;
        if (id === PKG + '/runtime/components') return RT;
        // sinter's swap (swap-run.js) finds the page's app through the core's `instance`: this runtime's adapter instead
        // and the feature modules it reuses (fields.js) its `STATE`
        if (id === './runtime/app.js' && importer && /[\\/]dist[\\/](swap-run|fields)\.js$/.test(importer)) return RT;
        // a page's later module (what its closed dialogs need)
        if (id.startsWith(LATER)) return '\0' + id;
      },
      load(id) {
        if (id.startsWith('\0' + LATER)) return later.get(id.slice(1));
      },
    },
    {
      name: 'sinter-direct',
      enforce: 'post',
      transform(code, id) {
        // the app's own modules: whether they install token handling or declare APIs (app-wide flags)
        if (id.startsWith(process.cwd() + path.sep) && !id.includes('node_modules') && /\.[cm]?[jt]s$/.test(id)) {
          if (code.includes('$tokens')) APP.tokens = true;
          if (code.includes('$apis')) APP.apis = true;
        }
        if (!/@sinter\/.*\.html\.js$/.test(id) || !code.includes('const ir = ')) return;
        // (sinter's page modules install the APIs and tokens sinter({ apis }) declares)
        if (code.includes('$tokens')) APP.tokens = true;
        if (code.includes('$apis')) APP.apis = true;
        const key = LATER + id.replace(/^.*@sinter\//, '').replace(/\.html\.js$/, '').replace(/\W+/g, '_') + '.js';
        const out = generate(code, this.parse(code), options.later === false ? null : { key });
        if (out.later) later.set(key, out.later);
        if (options.dump && out.later) fs.writeFileSync(path.join(options.dump, id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.later.js'), out.later);
        report(id.replace(/^.*@sinter\//, ''), out);
        FLAGS.set(id.replace(/^.*@sinter\//, '').replace(/\.js$/, ''), out.no);
        if (options.dump) fs.writeFileSync(path.join(options.dump, id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.js'), out.code);
        return { code: out.code, map: null };
      },
    },
    {
      // each page's entry and what it imports statically or dynamically: one classic script (IIFE) per page
      name: 'sinter-lean:classic',
      apply: 'build',
      enforce: 'post',
      config: () => ({ build: { modulePreload: false } }),
      async writeBundle(out, bundle) {
        if (options.classic === false) return;
        const dir = out.dir, req = createRequire(path.join(process.cwd(), 'package.json'));
        const { rolldown } = await import(req.resolve('rolldown'));
        const crypto = await import('node:crypto');
        const used = new Set();
        for (const f of Object.keys(bundle).filter((f) => f.endsWith('.html'))) {
          const file = path.join(dir, f);
          let html = fs.readFileSync(file, 'utf8');
          const m = /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>\s*/.exec(html);
          if (!m) continue;
          const src = m[1], entry = path.join(dir, src.replace(/^(\.\/|\/)/, '').replace(/^.*?assets\//, 'assets/'));
          const define = { 'import.meta.url': 'document.baseURI' };
          if (process.env.LEAN_DEBUG) console.log("flags", f, [...FLAGS.keys()]);
          for (const k of ['tokens', 'apis']) if (!APP[k]) define['globalThis.__snNo_' + k] = 'true';
          for (const k of FLAGS.get(f) ?? []) define['globalThis.__snNo_' + k] = 'true';
          const b = await rolldown({ input: entry, logLevel: 'silent', transform: { define } });
          const { output } = await b.generate({ format: 'iife', codeSplitting: false, minify: true });
          await b.close();
          // web fonts after `load` (fonts.afterLoad: the build moved the page's swap faces to `<noscript data-sn-fonts>`)
          const code = (html.includes('data-sn-fonts') ? FONTS : '') + output[0].code;
          const name = path.basename(entry).replace(/-[\w-]{8}\.js$/, '') + '-c-' + crypto.createHash('sha256').update(code).digest('base64url').slice(0, 8) + '.js';
          fs.writeFileSync(path.join(dir, 'assets', name), code);
          const tag = `<script src="${src.replace(/[^/]+$/, name)}"${options.head == 'async' ? ' async' : ''}></script>`;
          html = html.replace(m[0], '').replace(/<link rel="modulepreload"[^>]*>\s*/g, '')
          // sinter's own head scripts (the view-transition hold of the swap): the page's script renders, nothing to hold
          html = html.replace(/<script src="[^"]*-head-[\w-]{8}\.js"><\/script>\s*/g, '');
          // before the stylesheets: its requests start at once, and a stylesheet before it would hold it
          // (not one in a `<noscript>`: the fonts' stylesheet for a visitor without scripts)
          const at = options.head == 'async' ? -1 : html.replace(/<noscript\b[\s\S]*?<\/noscript>/gi, (m) => ' '.repeat(m.length)).search(/<link rel="stylesheet"/);
          html = at >= 0 && at < html.indexOf('</head>') ? html.slice(0, at) + tag + html.slice(at) : html.replace('</head>', tag + '</head>');
          if (options.viewTransitions !== false) html = html.replace('</head>', '<style>@view-transition{navigation:auto}</style></head>');
          fs.writeFileSync(file, html);
          used.add(entry);
        }
        // the ES chunks the pages were made of are not loaded any more
        if (options.keepModules !== true) for (const [f, c] of Object.entries(bundle)) if (c.type == 'chunk') { fs.rmSync(path.join(dir, f), { force: true }); fs.rmSync(path.join(dir, f + '.map'), { force: true }); }
      },
    },
  ];
}

/** per page (`index.html`): the runtime flags it turns off */
const FLAGS = new Map();
/** app-wide: what the app's own modules turn on */
const APP = { tokens: false, apis: false };

/** src/early.ts `fonts`, written small: the page's deferred faces after `load`, or 2 s after the first paint, or at once when cached */
const FONTS = `(()=>{let d=document,n=d.querySelector("noscript[data-sn-fonts]"),h=n&&n.getAttribute("data-sn-fonts"),k=0,a=()=>{if(k++)return;let l=d.createElement("link");l.rel="stylesheet";n.hasAttribute("crossorigin")&&(l.crossOrigin="");l.href=h;l.onload=()=>setTimeout(()=>d.fonts.ready.then(()=>{try{localStorage["sn-fonts"]=h}catch{}}),100);n.after(l)};if(!h)return;try{if(localStorage["sn-fonts"]==h)return a()}catch{}addEventListener("load",a);try{new PerformanceObserver((_,o)=>{o.disconnect();setTimeout(a,2e3)}).observe({type:"paint",buffered:!0})}catch{}})();`;

/** the page module's parts: its imports, the IR, the expression functions' sources */
function parts(code, ast) {
  const imports = [], runtimeNames = new Set(), other = [], dropped = [], features = [], declared = [];
  let ir, fns, kept = '[]';
  for (const st of ast.body) {
    const src = code.slice(st.start, st.end);
    if (st.type == 'ImportDeclaration') {
      const from = st.source.value;
      if (from == PKG + '/runtime' || from == PKG + '/runtime/token') {
        for (const s of st.specifiers) if (s.type == 'ImportSpecifier') runtimeNames.add(s.imported.name);
      } else if (from.startsWith(PKG + '/runtime')) {
        // a feature module (a default import, the core's): left out; named imports (the lazy loader) kept
        const named = st.specifiers.filter((s) => s.type == 'ImportSpecifier');
        if (named.length) imports.push(`import { ${named.map((s) => code.slice(s.start, s.end)).join(', ')} } from ${JSON.stringify(from)};`);
        else dropped.push(from);
      } else if (from === PKG || from.startsWith(PKG + '/')) {
        imports.push(src); // another entry of the package: kept as it is
      } else if (from == '/@sinter/swap.js' || from == '/@sinter/prefetch.js') {
        // platform navigation: no swap, no data prefetch
      } else imports.push(src);
    } else if (st.type == 'VariableDeclaration' && st.declarations[0].id.name == 'ir') {
      const init = st.declarations[0].init;
      ir = JSON.parse(code.slice(init.start, init.end));
    } else if (st.type == 'VariableDeclaration' && st.declarations[0].id.name == 'fns') {
      fns = st.declarations[0].init.elements.map((e) => code.slice(e.start, e.end));
    } else if (/^\s*(await (parsed|rendered)\(\)|mount\()|\$boot|\$page|sinter\.swapping|sinter\.pages/.test(src)) {
      // the core's start: replaced (the names the page keeps across swaps, `data-sn-permanent`, are read from it)
      const k = /kept: (\[[^\]]*\])/.exec(src);
      if (k) kept = k[1];
    } else {
      other.push(src);
      // the names it declares at the top: the page's later module imports those it uses
      const ids = (p) => (!p ? [] : p.type == 'Identifier' ? [p.name] : p.type == 'ObjectPattern' ? p.properties.flatMap((q) => ids(q.value ?? q.argument))
        : p.type == 'ArrayPattern' ? p.elements.flatMap(ids) : p.type == 'AssignmentPattern' ? ids(p.left) : p.type == 'RestElement' ? ids(p.argument) : []);
      if (st.type == 'VariableDeclaration') for (const d of st.declarations) declared.push(...ids(d.id));
      else if ((st.type == 'FunctionDeclaration' || st.type == 'ClassDeclaration') && st.id) declared.push(st.id.name);
    }
  }
  return { imports, runtimeNames, other, ir, fns, dropped, features, kept, declared };
}

/** sinter's feature modules this runtime does itself (`select` is a speed-up it has no need of); any other is reported */
const FEATURES_OK = new Set(['fields', 'cache', 'back', 'transition', 'options', 'navigate', 'call', 'typing', 'nested', 'sse', 'components', 'confirm', 'debounce', 'for', 'form', 'keys', 'lets', 'location', 'models', 'optimistic', 'paginate', 'persist', 'query-links', 'select', 'signed-in', 'write-through']);

/** sinter's feature modules installed unchanged on the adapter (what they need of an app, it has) */
const REUSE = new Set(['fields', 'cache', 'back', 'options', 'navigate', 'transition']);

const RUNTIME_OK = new Set(['mount', 'parsed', 'rendered', '$hq', '$hv', '$k', '$origins', '$apis', '$tokens', '$lang', '$dates', 'date']);

function generate(code, ast, lz) {
  const { imports, runtimeNames, other, ir, fns, dropped, features, kept, declared } = parts(code, ast);
  const unsupported = new Set();
  const no = (what) => unsupported.add(what);
  for (const n of runtimeNames) if (!RUNTIME_OK.has(n)) no('runtime:' + n);
  for (const k of ['cp']) if (ir[k] && (!Array.isArray(ir[k]) || ir[k].length)) no('ir.' + k);

  const rt = new Set(['page', 'boot']), rtL = new Set();
  // what is generated now goes to the page's later module (its closed dialogs' bindings and templates)
  let late = false;
  // an expression function's place in the generated code: a mark, replaced at the end by its source where it is used
  // once (no name ships), by its name where it is used more than once
  const F = (i) => `\u0001${i}\u0002`;
  /** what the page's bindings use of the runtime's optional paths (FLAGS) */
  const use = new Set();
  const R = (name) => { (late ? rtL : rt).add(name); return name; };
  const J = JSON.stringify;
  // the optional modules this page needs: file -> names it takes from it (an empty set: imported for its hooks)
  const opt = new Map(), optL = new Map();
  const M = (file, name) => { const o = late ? optL : opt; if (!o.has(file)) o.set(file, new Set()); if (name) o.get(file).add(name); return name; };
  const lines = [];
  let versioned = false;
  for (const d of dropped) {
    { const f = d.replace(/^.*\/runtime\//, ''); if (f == 'versions') versioned = true; else if (!FEATURES_OK.has(f)) no('feature ' + f); }
  }

  // the nearest state of each node (its `$s<sid>`): an action's failure shows in that state's `$error`
  const near = (nodes, i, outer) => {
    for (let k = i; k != null && k >= 0; k = nodes[k].p) if (nodes[k].state != null) return '$s' + nodes[k].sid;
    return outer;
  };
  const tplOuter = [];
  const anchors = (nodes, outerOf) => nodes.forEach((nd, i) => {
    for (const b of nd.b) for (const x of [b.x, b.z].filter((x) => x != null && b.k != 'on')) tplOuter[x] ??= near(nodes, i, outerOf);
  });
  anchors(ir.roots, null);
  ir.templates.forEach((t, id) => anchors(t.nodes, tplOuter[id] ?? null));
  /** arguments without the trailing ones that say nothing (`0`) */
  const trim = (a) => { while (a.length && a.at(-1) === '0') a.pop(); return a; };

  /** one binding as the runtime's table has it: `[binder, argument...]`; `err` the state its actions report to */
  function binding(b, err) {
    // an expression that reads its element (`$el`): the binder through `E`, which adds it to the scope
    const w = (name, ...args) => `[${b.e ? R('E') + ', ' : ''}${R(name)}, ${args.join(', ')}]`;
    if (b.ms && b.k != 'on') no('debounced model');
    switch (b.k) {
      case 'text': return w('text', F(b.f));
      case 'attr': return w('attr', J(b.n), F(b.f));
      case 'class': return w('cls', J(b.n), F(b.f));
      case 'show': return w('show', F(b.f));
      case 'prop': return w('prop', J(b.n), F(b.f));
      case 'style':
        if (b.g != null) return w('styles', J(ir.sg[b.g]), F(b.f));
        return w('style', J(b.n), F(b.f));
      case 'model':
        use.add('m:' + b.n);
        return `[${R('model')}, ${J(b.n)}, ${F(b.f)}, ${F(b.a)}${b.p ? ', ' + J(b.p) : ''}]`;
      case 'on': {
        if (b.x != null) {
          const a = ir.actions[b.x], o = [`method: ${J(a.method)}`];
          if (a.call) o.push(`call: { args: ${F(a.call.args)}, run: ${F(a.call.run)} }`);
          else if (a.u != null) o.push(`url: ${F(a.u)}`); else no('action without compiled url');
          for (const k of ['body', 'then', 'catch', 'optimistic', 'confirm', 'when']) if (a[k] != null) o.push(`${k}: ${F(a[k])}`);
          if (a.optimistic != null) use.add('undo');
          if (a.enc) o.push('enc: 1');
          if (a.retry) o.push(`retry: ${J(a.retry)}`);
          if (a.form) o.push('form: 1');
          // sinter's form module, for the actions that serialize their form or encode their body
          if (!a.call && (a.enc || (a.form && a.body == null && a.method != 'DELETE'))) o.push(`fm: ${M('rt-form.js', 'forms')}`);
          // (`queue`, the default: what the runtime does for any other value)
          if (a.concurrency != 'queue') o.push(`concurrency: ${J(a.concurrency)}`);
          if (a.ap) o.push(`ap: ${J(a.ap)}`);
          if (err) o.push(`err: ${J(err)}`);
          if (a.debounce != null) no('action.debounce');
          if (b.q != null) no('action with key filter');
          return `[${R('action')}, ${J(b.n)}, { ${o.join(', ')} }]`;
        }
        if (b.q != null) use.add('keys');
        if (b.ms) use.add('debounce');
        const extra = b.q != null || b.ms ? `, ${J(b.q ?? null)}, ${b.m ?? 0}${b.ms ? ', ' + b.ms : ''}` : '';
        return `[${R('on')}, ${J(b.n)}, ${F(b.f)}${extra}]`;
      }
      case 'if': {
        const rest = `${b.x}${b.z != null ? ', ' + b.z : ''}`;
        if (b.e) return `(el, S) => ${R('when')}(el, S, (S) => ${F(b.f)}(${R('sub')}(S, { $el: el })), ${rest})`;
        return `[${R('when')}, ${F(b.f)}, ${rest}]`;
      }
      case 'for': {
        const t = ir.templates[b.x];
        const key = t.key != null ? F(t.key) : t.keyFields?.length ? J(t.keyFields) : '0';
        const rest = trim([String(b.x), key, J(t.item), t.index ? J(t.index) : '0', t.ii ? J(t.ii) : '0']).join(', ');
        if (b.e) return `(el, S) => ${R('list')}(el, S, (S) => ${F(b.f)}(${R('sub')}(S, { $el: el })), ${rest})`;
        return `[${R('list')}, ${F(b.f)}, ${rest}]`;
      }
      case 'cmp':
        return w('component', F(b.f) + (err ? `, ${J(err)}` : ''));
      case 'imp':
        return w('imp', F(b.f));
      default:
        no('binding:' + b.k);
        return '0';
    }
  }

  /** a node as the table has it: `[where, (1: an anchor,) its state, binding...]`; in a closed dialog (`dl`), the bindings are made when it first opens (refs at once) */
  function node(nd, where, err, root) {
    const now = [], later = [];
    if (nd.state != null) now.push(`[${R('st')}, ${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`);
    for (const b of nd.b) if (!(nd.dl && !b.r)) now.push(binding(b, err));
    // a root in a closed dialog, where the page has a later module: its bindings are there, here their number
    const was = late;
    if (root && split) late = true;
    for (const b of nd.b) if (nd.dl && !b.r) later.push(binding(b, err));
    late = was;
    if (later.length) use.add('dialog');
    if (later.length && root && split) now.push(`[${R('dlg')}, ${lateRoots.push(`[${later.join(', ')}]`) - 1}]`);
    else if (later.length) now.push(`[${R('dlg')}, [${later.join(', ')}]]`);
    return `[${[where, ...(nd.tag == '#' ? ['1'] : []), ...now].join(', ')}]`;
  }

  // the later module: the bindings of the roots in closed dialogs, and the templates only those reach. The page loads
  // it at the user's first sign (or when such a dialog opens), so a page that is only looked at never does
  const reach = (bs, seen) => {
    for (const b of bs) for (const x of b.k == 'on' ? [] : [b.x, b.z]) if (x != null && !seen.has(x)) { seen.add(x); for (const nd of ir.templates[x].nodes) reach(nd.b, seen); }
    return seen;
  };
  const eagerT = reach(ir.roots.flatMap((nd) => nd.b.filter((b) => !(nd.dl && !b.r))), new Set());
  const lateT = new Set([...reach(ir.roots.flatMap((nd) => nd.b.filter((b) => nd.dl && !b.r)), new Set())].filter((x) => !eagerT.has(x)));
  const split = !!lz && ir.roots.some((nd) => nd.dl && nd.b.some((b) => !b.r));
  const lateRoots = [], lateTpl = [];

  // templates: each its nodes (after a 1 where it has state: its scope is its own)
  const tpl = ir.templates.map((t, id) => {
    if (t.w) no('svg template');
    late = split && lateT.has(id);
    const ns = t.nodes.map((nd, i) => node(nd, J(nd.path), near(t.nodes, i, tplOuter[id] ?? null)));
    const src = `[${[...(t.nodes.some((nd) => nd.state != null) ? ['1'] : []), ...ns].join(',\n    ')}],`;
    if (!late) return '  ' + src;
    late = false;
    lateTpl.push(`  ${id}: ${src}`);
    return '  0,';
  });

  // the page: state, resources, then the roots' bindings
  if (ir.si) lines.push(`${R('signedIn')}($, ${J(ir.si)}${ir.si.f != null ? ', ' + F(ir.si.f) : ''});`);
  const states = ir.roots.filter((nd) => nd.state != null).map((nd) => `[${R('st')}, ${nd.sid}, ${F(nd.state)}${nd.persist ? ', ' + J(nd.persist) : ''}]`);
  if (states.length) lines.push(`${R('roots')}($, [[-1, ${states.join(', ')}]]);`);
  // the resources: what sinter's own modules read of a def (the IR's), and what this runtime loads them with
  const defs = ir.resources.map((r) => {
    const o = [`name: ${J(r.name)}`];
    const put = (k, v) => o.push(`${k}: ${v}`);
    if (r.sch) put('sch', J(r.sch));
    if (r.u != null) put('url', F(r.u));
    else if (!r.call) no('resource without compiled src');
    if (r.when != null) put('when', F(r.when));
    if (r.call) put('call', `{ args: ${F(r.call.args)}, run: ${F(r.call.run)} }`);
    if (r.select) put('select', J(r.select));
    if (r.then != null) put('then', F(r.then));
    if (r.key || r.ls) put('list', 1);
    if (r.key) put('key', J(r.key));
    if (r.order) put('order', J(r.order));
    if (r.total) put('total', J(r.total));
    if (r.paginate) { put('paginate', J(r.paginate)); M('rt-pager.js', 'pager'); }
    if (versioned && !r.call && !r.each) M('rt-versions.js', 'versions');
    if (r.paginate?.cursor != null) put('cursor', F(r.paginate.cursor));
    if (r.data != null) put('data', r.data);
    if (r.so) put('so', 1);
    if (r.fed) put('fed', 1);
    if (r.cache != null) put('cache', J(r.cache));
    if (r.each) put('each', `{ item: ${J(r.each.item)}, list: ${F(r.each.list)} }`);
    for (const k of ['refresh', 'body', 'fx']) if (r[k] != null) no('resource.' + k);
    return `  { ${o.join(', ')} },`;
  });
  if (ir.resources.length) {
    const a = trim([opt.get('rt-versions.js') ? 'versions' : '0', opt.get('rt-pager.js') ? 'pager' : '0']);
    lines.push(`${R('resources')}($${a.map((x) => ', ' + x).join('')});`);
  }
  const rootNodes = [], needs = [];
  ir.roots.forEach((nd, i) => {
    if (!nd.b.length) return;
    // (a root's state is made before the resources, above)
    rootNodes.push(node({ ...nd, state: null }, nd.id, near(ir.roots, i, null), true));
    needs.push([...reach(nd.b, new Set())]);
  });
  if (rootNodes.length) lines.push(`${R('roots')}($, [\n    ${rootNodes.join(',\n    ')},\n  ]${needs.some((n) => n.length) ? ', ' + J(needs) : ''});`);
  // streams
  for (const sy of ir.syncs ?? []) {
    const evs = sy.events.map((e) => `{ ${[`name: ${J(e.name)}`, e.resource ? `resource: ${J(e.resource)}, op: ${J(e.op)}` : '', ...['value', 'when', 'then'].filter((k) => e[k] != null).map((k) => `${k}: ${F(e[k])}`)].filter(Boolean).join(', ')} }`);
    lines.push(`${M('rt-sse.js', 'sync')}($, ${F(sy.u)}, [${evs.join(', ')}]${sy.heartbeat ? ', ' + sy.heartbeat : ''});`);
    // (`scope`: a root node's, which adds its state; every root's state is on `$` too, `$.$s<sid>`)
  }

  // typing: a write to `$url` the compiler marks as typed (2) or a number field's burst (3)
  const typed = fns.some((f) => /\$u\("[^"]*",[^;]*?,\s*[23]\)/.test(f));
  // nested lists: write-through into them, or a handler naming one (`comments>replies`)
  if ((ir.actions ?? []).some((a) => a.ap?.nt) || fns.some((f) => /\$f\.(merge|remove|upsert)\(\[[^\]]*>/.test(f))) M('rt-nested.js');
  // a page that writes `$url` from its handlers: the event types it binds (whose outermost one says push or replace)
  const urlWrites = fns.some((f) => /\$u\(/.test(f));
  // the `$f` functions its expressions name, `$url` history where it writes `$url` or reads links' parameters, lazy lets
  const fnNames = [...new Set(fns.flatMap((f) => [...f.matchAll(/\$f\.([A-Za-z]\w*)/g)].map((m) => m[1])))].sort();
  const fnObj = `{ ${fnNames.map((n) => `${n}: ${R('F_' + n)}`).join(', ')} }`;
  const hist = urlWrites || ir.urlReads ? `${R('history')}(${ir.urlReads ? J(ir.urlReads) : 'null'}, ${typed ? M('rt-typing.js', 'typing') : 'null'}, ${urlWrites && ir.ev?.length ? J(ir.ev) : 'null'})` : '';
  const lzy = ir.lm?.length ? `${R('lazy')}([${ir.lm.map((i) => F(i)).join(', ')}])` : '';
  const pageLine = `const $ = page(${J(ir.path ?? [])}, ${J(ir.urlArrays ?? [])}, ${fnObj}${hist || lzy ? ', ' + (hist || 'null') : ''}${lzy ? ', ' + lzy : ''});`;
  const names = [...rt].sort();
  const body = [
    `const DEFS = [\n${defs.join('\n')}\n];`,
    `const TS = [\n${tpl.join('\n')}\n];`,
    // the page mounts at `boot`: at once on a load, or when a swap brings it in (sinter's own contract, swap-run.ts)
    `boot(DEFS, TS, () => {\n${[pageLine, ...lines].map((l) => '  ' + l).join('\n')}\n});`,
  ].join('\n');
  const lateBody = split ? `  t: {\n${lateTpl.join('\n')}\n  },\n  r: [\n  ${lateRoots.join(',\n  ')},\n  ],` : '';
  const runtimeImports = [...runtimeNames].filter((n) => RUNTIME_OK.has(n) && (n.startsWith('$') || n == 'date'));
  // the expression functions: one used once goes where it is used, the others keep a name
  // (one both modules use is the page's, which exports it)
  const count = (s) => { const u = new Map(); for (const m of s.matchAll(/\u0001(\d+)\u0002/g)) u.set(+m[1], (u.get(+m[1]) ?? 0) + 1); return u; };
  const uses = count(body), usesL = count(lateBody);
  for (const i of usesL.keys()) if (uses.has(i)) { uses.set(i, 2); usesL.set(i, 2); }
  const named = (u, own) => [...u].filter(([i, n]) => n > 1 && own(i)).map(([i]) => i).sort((a, b) => a - b).map((i) => `const f${i} = ${fns[i]};`);
  const fill = (s, u) => s.replace(/\u0001(\d+)\u0002/g, (_, i) => (u.get(+i) > 1 ? 'f' + i : fns[+i]));
  const fnSrc = named(uses, () => true);
  let later = null;
  const shared = [];
  if (split) {
    const code = fill(lateBody, usesL), fnL = named(usesL, (i) => !uses.has(i));
    const all = fnL.join('\n') + code;
    // of the page module, handed over by it (an import of it from here would make the page's entry a shared chunk):
    // the expression functions both use, and the names it declares that this one reads
    shared.push(...[...usesL.keys()].filter((i) => uses.has(i)).sort((a, b) => a - b).map((i) => 'f' + i));
    for (const n of new Set(declared)) if (new RegExp('(?<![\\w$])' + n.replace(/\$/g, '\\$') + '(?![\\w$])').test(all)) shared.push(n);
    later = [
      // the page's imports (not those for their effects alone): the bundler drops what this module does not use
      ...imports.filter((s) => !/^import\s*["']/.test(s)),
      // (with what the expression functions call of the runtime: `$k`, `$hv`)
      `import { ${[...new Set([...[...rtL].sort(), ...runtimeImports])].join(', ')} } from ${J(RT)};`,
      ...[...optL].filter(([, n]) => n.size).map(([f, n]) => `import { ${[...n].join(', ')} } from ${J(OPT(f))};`),
      `export default (${shared.join(', ')}) => {`,
      ...fnL,
      `return {\n${code}\n};\n};`,
    ].join('\n') + '\n';
  }
  const out = [
    ...imports,
    `import { ${[...new Set([...names, ...runtimeImports])].join(', ')} } from ${J(RT)};`,
    ...[...opt].map(([f, n]) => (n.size ? `import { ${[...n].join(', ')} } from ${J(OPT(f))};` : `import ${J(OPT(f))};`)),
    ...other,
    ...fnSrc,
    fill(body, uses).replace('\u0003', shared.join(', ')),

  ].join('\n');
  // the runtime's optional paths no part of this page uses: true in its classic script (`globalThis.__snNo_<flag>`)
  const rs = ir.resources, has = (k) => rs.some((r) => r[k] != null && r[k] !== false);
  const on = { when: has('when'), call: has('call'), select: has('select'), then: has('then'), list: rs.some((r) => r.key || r.ls),
    order: has('order'), pager: has('paginate'), emb: has('data'), so: has('so'), each: has('each'),
    ver: !!versioned && rs.some((r) => !r.call && !r.each), typing: typed,
    keys: use.has('keys'), debounce: use.has('debounce'), undo: use.has('undo'), dialog: use.has('dialog'),
    url: !!(hist || rs.some((r) => r.paginate?.model) || fns.some((f) => /\$url\b/.test(f))),
    now: fns.some((f) => /\$now\b/.test(f)), d: fns.some((f) => /\$d\(/.test(f)) };
  // a model's input type: text-like ones need none of the checkbox, select and number paths (an unknown one needs them all)
  const kinds = [...use].filter((u) => u.startsWith('m:')).map((u) => u.slice(2)), odd = kinds.some((k) => !/^(text|textarea|search|email|password|url|tel|checkbox|radio|select|select-multiple|number|range)$/.test(k));
  on.mcheck = odd || kinds.some((k) => k == 'checkbox' || k == 'radio');
  on.mselect = odd || kinds.some((k) => k.startsWith('select'));
  on.mnum = odd || kinds.some((k) => k == 'number' || k == 'range');
  const off = Object.keys(on).filter((k) => !on[k]);
  return { code: out + '\n', later, unsupported: [...unsupported], no: off };
}
