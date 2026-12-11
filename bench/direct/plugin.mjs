// Prototype: a second back end for sinter. sinter's Vite plugin compiles each page as always (markup rewritten,
// IR, expression functions); this plugin then replaces the page module, which handed the IR to the core to interpret,
// with direct DOM code for each root, template, binding and resource, against ./rt.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rt.js');
/** the runtime's optional parts: a page imports those its IR uses, so the bundler keeps the rest out of its chunks */
const OPT = (f) => path.join(path.dirname(RT), f);
const PKG = '@tiaforge-ui/sinter';

export default function direct(options = {}) {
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
      },
    },
    {
      name: 'sinter-direct',
      enforce: 'post',
      transform(code, id) {
        if (!/@sinter\/.*\.html\.js$/.test(id) || !code.includes('const ir = ')) return;
        const out = generate(code, this.parse(code));
        report(id.replace(/^.*@sinter\//, ''), out);
        if (options.dump) fs.writeFileSync(path.join(options.dump, id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.js'), out.code);
        return { code: out.code, map: null };
      },
    },
  ];
}

/** the page module's parts: its imports, the IR, the expression functions' sources */
function parts(code, ast) {
  const imports = [], runtimeNames = new Set(), other = [], dropped = [], features = [];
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
        if (REUSE.has(from.slice(PKG.length + '/runtime/'.length)) && st.specifiers[0]?.type == 'ImportDefaultSpecifier') {
          // sinter's own module, unchanged: installed on the page's app adapter
          imports.push(src);
          features.push(st.specifiers[0].local.name);
        } else if (named.length) imports.push(`import { ${named.map((s) => code.slice(s.start, s.end)).join(', ')} } from ${JSON.stringify(from)};`);
        else dropped.push(from);
      } else if (from === PKG || from.startsWith(PKG + '/')) {
        imports.push(src); // another entry of the package: kept as it is
      } else if (from == '/@sinter/swap.js' || from == '/@sinter/prefetch.js') {
        // the swap and next-page data (sinter's own modules, unchanged): installed on the page's app adapter
        imports.push(src);
        features.push(st.specifiers[0].local.name);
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
    } else other.push(src);
  }
  return { imports, runtimeNames, other, ir, fns, dropped, features, kept };
}

/** sinter's feature modules this runtime does itself (`select` is a speed-up it has no need of); any other is reported */
const FEATURES_OK = new Set(['call', 'typing', 'nested', 'sse', 'components', 'confirm', 'debounce', 'for', 'form', 'keys', 'lets', 'location', 'models', 'optimistic', 'paginate', 'persist', 'query-links', 'select', 'signed-in', 'write-through']);

/** sinter's feature modules installed unchanged on the adapter (what they need of an app, it has) */
const REUSE = new Set(['fields', 'cache', 'back', 'options', 'navigate', 'transition']);

const RUNTIME_OK = new Set(['mount', 'parsed', 'rendered', '$hq', '$hv', '$k', '$origins', '$apis', '$tokens', '$lang', '$dates', 'date']);

function generate(code, ast) {
  const { imports, runtimeNames, other, ir, fns, dropped, features, kept } = parts(code, ast);
  const unsupported = new Set();
  const no = (what) => unsupported.add(what);
  for (const n of runtimeNames) if (!RUNTIME_OK.has(n)) no('runtime:' + n);
  for (const k of ['cp']) if (ir[k] && (!Array.isArray(ir[k]) || ir[k].length)) no('ir.' + k);

  const used = new Set(), rt = new Set(['page', 'parsed', 'boot']);
  const F = (i) => { used.add(i); return 'f' + i; };
  const R = (name) => { rt.add(name); return name; };
  // the optional modules this page needs: file -> names it takes from it (an empty set: imported for its hooks)
  const opt = new Map();
  const M = (file, name) => { if (!opt.has(file)) opt.set(file, new Set()); if (name) opt.get(file).add(name); return name; };
  const lines = [];
  let versioned = false;
  for (const d of dropped) {
    { const f = d.replace(/^.*\/runtime\//, ''); if (f == 'versions') versioned = true; else if (!FEATURES_OK.has(f)) no('feature ' + f); }
  }
  let v = 0;
  const fresh = (p) => p + v++;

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
  const DEFS = `DEFS`;

  /** the code of one binding of element (or anchor end) `el`, in scope `S`; `err` the state its actions report to */
  function binding(b, el, S, err) {
    const at = b.e ? `${R('sub')}(${S}, { $el: ${el} })` : S;
    const val = () => `() => ${F(b.f)}(${at})`;
    if (b.ms && b.k != 'on') no('debounced model');
    switch (b.k) {
      case 'text': return `${R('text')}(${el}, ${val()});`;
      case 'attr': return `${R('attr')}(${el}, ${JSON.stringify(b.n)}, ${val()});`;
      case 'class': return `${R('cls')}(${el}, ${JSON.stringify(b.n)}, ${val()});`;
      case 'show': return `${R('show')}(${el}, ${val()});`;
      case 'prop': return `${R('prop')}(${el}, ${JSON.stringify(b.n)}, ${val()});`;
      case 'style':
        if (b.g != null) return `${R('styles')}(${el}, ${JSON.stringify(ir.sg[b.g])}, ${val()});`;
        return `${R('style')}(${el}, ${JSON.stringify(b.n)}, ${val()});`;
      case 'model':
        return `${R('model')}(${el}, ${JSON.stringify(b.n)}, () => ${F(b.f)}(${S}), (v) => ${F(b.a)}(${S}, v)${b.p ? ', ' + JSON.stringify(b.p) : ''});`;
      case 'on': {
        if (b.x != null) {
          const a = ir.actions[b.x], o = [`method: ${JSON.stringify(a.method)}`];
          if (a.call) o.push(`call: { args: ${F(a.call.args)}, run: ${F(a.call.run)} }`);
          else if (a.u != null) o.push(`url: ${F(a.u)}`); else no('action without compiled url');
          for (const k of ['body', 'then', 'catch', 'optimistic', 'confirm', 'when']) if (a[k] != null) o.push(`${k}: ${F(a[k])}`);
          if (a.enc) o.push('enc: 1');
          if (a.retry) o.push(`retry: ${JSON.stringify(a.retry)}`);
          if (a.form) o.push('form: 1');
          o.push(`concurrency: ${JSON.stringify(a.concurrency)}`);
          if (a.ap) o.push(`ap: ${JSON.stringify(a.ap)}`);
          if (err) o.push(`err: ${JSON.stringify(err)}`);
          if (a.debounce != null) no('action.debounce');
          if (b.q != null) no('action with key filter');
          return `${R('action')}(${el}, ${JSON.stringify(b.n)}, ${S}, { ${o.join(', ')} }, ${DEFS});`;
        }
        const h = `(e) => ${F(b.f)}(${R('hs')}(${S}, ${el}, e))`;
        const extra = b.q != null || b.ms ? `, ${JSON.stringify(b.q ?? null)}, ${b.m ?? 0}${b.ms ? ', ' + b.ms : ''}` : '';
        return `${R('on')}(${el}, ${JSON.stringify(b.n)}, ${h}${extra});`;
      }
      case 'if':
        return `${R('when')}(${el}, ${val()}, (pre) => t${b.x}(${S}, pre)${b.z != null ? `, (pre) => t${b.z}(${S}, pre)` : ''});`;
      case 'for': {
        const t = ir.templates[b.x];
        const rs = (it, ix) => `${R('row')}(${S}, ${JSON.stringify(t.item)}, ${it}, ${ix}, ${JSON.stringify(t.index ?? null)}, ${JSON.stringify(t.ii ?? null)})`;
        let key;
        if (t.key != null) key = `(it, i) => ${F(t.key)}(${R('sub')}(${S}, { ${JSON.stringify(t.item)}: it${t.index ? `, ${JSON.stringify(t.index)}: i` : ''}${t.ii ? `, ${JSON.stringify(t.ii)}: i` : ''} }))`;
        else if (t.keyFields?.length) key = `(it) => ${t.keyFields.map((k) => `it[${JSON.stringify(k)}]`).join(" + '|' + ")}`;
        else key = `(it, i) => (it && typeof it == 'object' ? ${R('raw')}(it) : i)`;
        return `${R('list')}(${el}, ${val()}, ${key}, (it, ix, pre) => t${b.x}(${rs('() => it()', '() => ix()')}, pre));`;
      }
      case 'cmp':
        return `${R('component')}(${el}, ${val()}${err ? `, ${S}.${err}` : ''});`;
      case 'imp':
        return `${R('untrack')}(() => ${F(b.f)}(${at}));`;
      default:
        no('binding:' + b.k);
        return '';
    }
  }

  /** a node's bindings; in a closed dialog (`dl`), made when it first opens (refs at once) */
  function bindings(nd, el, S, err) {
    const now = [], later = [];
    for (const b of nd.b) (nd.dl && !b.r ? later : now).push(binding(b, el, S, err));
    if (later.length) now.push(`${R('dlg')}(${el}, () => {\n    ${later.join('\n    ')}\n  });`);
    return now;
  }

  // templates: a function that clones one and binds its nodes in the scope it is given (its own, where it has state)
  const tpl = [];
  ir.templates.forEach((t, id) => {
    const body = [`const f = pre ? { first: pre[0] } : ${R('T')}(${id}).cloneNode(true);`];
    if (t.w) no('svg template');
    if (t.nodes.some((nd) => nd.state != null)) body.push(`S = ${R('sub')}(S, {});`);
    // every node found before anything renders into the clone (a branch would move the paths after it)
    t.nodes.forEach((nd, i) => body.push(`const n${i} = ${R('P')}(f, ${JSON.stringify(nd.path)}${nd.tag == '#' ? ', 1' : ''});`));
    t.nodes.forEach((nd, i) => {
      const el = 'n' + i;
      if (nd.state != null) body.push(`S.$s${nd.sid} = ${R('state')}(${F(nd.state)}(S)${nd.persist ? ', ' + JSON.stringify(nd.persist) : ''});`);
      body.push(...bindings(nd, el, 'S', near(t.nodes, i, tplOuter[id] ?? null)));
    });
    body.push('return f;');
    tpl.push(`function t${id}(S, pre) {\n  ${body.join('\n  ')}\n}`);
  });

  // the page: state, resources, then the roots' bindings
  if (ir.si) lines.push(`${R('signedIn')}($, ${JSON.stringify(ir.si)}${ir.si.f != null ? ', ' + F(ir.si.f) : ''});`);
  for (const nd of ir.roots) if (nd.state != null) lines.push(`$.$s${nd.sid} = ${R('state')}(${F(nd.state)}($)${nd.persist ? ', ' + JSON.stringify(nd.persist) : ''});`);
  if (ir.resources.length) lines.push(`${R('declare')}($, DEFS);`);
  for (const r of ir.resources) {
    const o = [];
    if (r.u != null) o.push(`url: ${F(r.u)}`);
    else if (!r.call) no('resource without compiled src');
    if (r.when != null) o.push(`when: ${F(r.when)}`);
    if (r.call) o.push(`call: { args: ${F(r.call.args)}, run: ${F(r.call.run)} }`);
    if (r.select) o.push(`select: ${JSON.stringify(r.select)}`);
    if (r.then != null) o.push(`then: ${F(r.then)}`);
    if (r.key || r.ls) o.push('list: 1');
    if (r.key) o.push(`key: ${JSON.stringify(r.key)}`);
    if (r.order) o.push(`order: ${JSON.stringify(r.order)}`);
    if (r.total) o.push(`total: ${JSON.stringify(r.total)}`);
    if (r.paginate) o.push(`paginate: ${JSON.stringify(r.paginate)}`, `pager: ${M('rt-pager.js', 'pager')}`);
    if (versioned && !r.call && !r.each) o.push(`versions: ${M('rt-versions.js', 'versions')}`);
    if (r.paginate?.cursor != null) o.push(`cursor: ${F(r.paginate.cursor)}`);
    if (r.data != null) o.push(`data: ${r.data}`);
    if (r.so) o.push('so: 1');
    if (r.fed) o.push('fed: 1');
    if (r.each) o.push(`each: { item: ${JSON.stringify(r.each.item)}, list: ${F(r.each.list)} }`);
    for (const k of ['refresh', 'body', 'fx']) if (r[k] != null) no('resource.' + k);
    lines.push(`${R('resource')}($, ${JSON.stringify(r.name)}, { ${o.join(', ')} });`);
  }
  ir.roots.forEach((nd, i) => {
    if (!nd.b.length) return;
    const el = fresh('e');
    lines.push(`const ${el} = ${nd.tag == '#' ? R('A') : R('R')}(${nd.id});`);
    lines.push(...bindings(nd, el, '$', near(ir.roots, i, null)));
  });
  // streams
  for (const sy of ir.syncs ?? []) {
    const evs = sy.events.map((e) => `{ ${[`name: ${JSON.stringify(e.name)}`, e.resource ? `resource: ${JSON.stringify(e.resource)}, op: ${JSON.stringify(e.op)}` : '', ...['value', 'when', 'then'].filter((k) => e[k] != null).map((k) => `${k}: ${F(e[k])}`)].filter(Boolean).join(', ')} }`);
    lines.push(`${M('rt-sse.js', 'sync')}($, ${F(sy.u)}, [${evs.join(', ')}]${sy.heartbeat ? ', ' + sy.heartbeat : ''});`);
    // (`scope`: a root node's, which adds its state; every root's state is on `$` too, `$.$s<sid>`)
  }

  // typing: a write to `$url` the compiler marks as typed (2) or a number field's burst (3)
  const typed = fns.some((f) => /\$u\("[^"]*",[^;]*?,\s*[23]\)/.test(f));
  // nested lists: write-through into them, or a handler naming one (`comments>replies`)
  if ((ir.actions ?? []).some((a) => a.ap?.nt) || fns.some((f) => /\$f\.(merge|remove|upsert)\(\[[^\]]*>/.test(f))) M('rt-nested.js');
  const pageLine = `const $ = page(${JSON.stringify(ir.path ?? [])}, ${JSON.stringify(ir.urlArrays ?? [])}, [${(ir.lm ?? []).map((i) => F(i)).join(', ')}], ${ir.urlReads ? JSON.stringify(ir.urlReads) : 'null'}${typed ? ', ' + M('rt-typing.js', 'typing') : ''});`;
  const fnSrc = [...used].sort((a, b) => a - b).map((i) => `const f${i} = ${fns[i]};`);
  const names = [...rt].sort();
  const runtimeImports = [...runtimeNames].filter((n) => RUNTIME_OK.has(n) && (n.startsWith('$') || n == 'date'));
  const defs = ir.resources.map((r) => ({ name: r.name, ...(r.sch ? { sch: r.sch } : {}), ...(r.key ? { key: r.key } : {}), ...(r.order ? { order: r.order } : {}), ...(r.key || r.ls ? { list: 1 } : {}), ...(r.paginate ? { pg: 1 } : {}), ...(r.fed ? { fed: 1 } : {}),
    // what sinter's cache and back modules read of a def (`keyOf`, `never`, the age, an appending pager)
    ...(r.select ? { select: r.select } : {}), ...(r.total ? { total: r.total } : {}), ...(r.paginate ? { paginate: { mode: r.paginate.mode } } : {}),
    ...(r.cache != null ? { cache: r.cache } : {}), ...(r.call ? { call: 1 } : {}), ...(r.each ? { each: 1 } : {}) }));
  const out = [
    ...imports,
    `import { ${[...new Set([...names, ...runtimeImports])].join(', ')} } from ${JSON.stringify(RT)};`,
    ...[...opt].map(([f, n]) => (n.size ? `import { ${[...n].join(', ')} } from ${JSON.stringify(OPT(f))};` : `import ${JSON.stringify(OPT(f))};`)),
    ...other,
    ...fnSrc,
    `const DEFS = ${JSON.stringify(defs)};`,
    ...tpl,
    // the page mounts at `boot`: at once on a load, or when a swap brings it in (sinter's own contract, swap-run.ts)
    `const $boot = () => boot(DEFS, [${features.join(', ')}], () => {\n${[pageLine, ...lines].map((l) => '  ' + l).join('\n')}\n});`,
    `(globalThis[Symbol.for('sinter.pages')] ??= {})[import.meta.url] = { boot: $boot, kept: ${kept} };`,
    `if (!globalThis[Symbol.for('sinter.swapping')]) { await parsed(); $boot(); }`,
  ].join('\n');
  return { code: out + '\n', unsupported: [...unsupported] };
}
