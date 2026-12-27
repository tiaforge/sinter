// `sinter({ embed: { html } })`, experimental: a listed page as an ordinary Jinja template, which a server fills with a template
// library it has already (sinter-axum: MiniJinja). Only plain things are translated: fields, comparisons, conditions, lists,
// `date()`, `number()` without its format, and helpers the server has under the same name (`helpers`). Everything else is left
// to the browser, as on a page without a template: the place it is in is named in `<meta data-sn-left>`, known at build time.
// Where Jinja and JavaScript differ (an empty list is false there), a filter of the server's does as JavaScript: `on`, `str`, `less`, `calc`.
// The comments between rows, branches and texts are for the page module, which takes them over (runtime/served.ts).
import { parse, serialize, serializeOuter } from 'parse5';
import { dateTable, type DateStyle } from './compiler/date-tables.js';
import { parseExpression } from './compiler/parse.js';
import { timeTable } from './compiler/time-tables.js';
import type { EarlyParts } from './compiler/types.js';
import type { Binding, NodeDef } from './ir.js';
import { URL_ATTR } from './runtime/security.js';

type N = any;
/** a name of the page: what it is called in the template, or the expression it stands for */
type Env = Record<string, string | { n: N; env: Env }>;
/** `head`: the page up to its first content, the same for every request; `text`: the template of the rest; `dates`: the tables `date` reads, by style; `helpers`: the server's functions it calls */
export interface Template { head: string; text: string; dates: Record<string, unknown>; helpers: string[] }
class Left extends Error {}
const left = (why: string): never => { throw new Left(why); };
const q = JSON.stringify, days = (t: string[] | null) => t && { days: t };
/** a field of a value: `.name`, or `["$name"]` for a name Jinja does not take */
const field = (name: string) => (/^[a-z_]\w*$/i.test(name) ? `.${name}` : `[${q(name)}]`), fields = (path: string) => path.split('.').map(field).join('');

/** the page's functions as Jinja expressions; `calls`: the server's helpers, by the name the page's functions call them */
function expressions(early: EarlyParts, lang: string | undefined, calls: Map<string, string>) {
  const dates: Template['dates'] = {}, helpers = new Set<string>(), emb = early.ir.emb ?? {}, plain = { used: false };
  const fn = (i: number): N => parseExpression(`(${early.fns[i]!})`);
  const helper = (name: string, args: string[]) => { helpers.add(name); return `helper(${[q(name), ...args].join(', ')})`; };
  /** what an expression stands for, as far as it is known here: an object's property, a state's first value */
  const known = (n: N, env: Env): { n: N; env: Env } => {
    if (/^(ParenthesizedExpression|TSAsExpression|TSNonNullExpression)$/.test(n.type)) return known(n.expression, env);
    if (n.type !== 'MemberExpression' || n.computed) return { n, env };
    const own = n.object.name === '$' ? env[n.property.name] : undefined, o = n.object.name === '$' ? null : known(n.object, env);
    if (own && typeof own === 'object') return known(own.n, own.env);
    const p = o?.n.type === 'ObjectExpression' && o.n.properties.find((x: N) => (x.key?.name ?? x.key?.value) === n.property.name);
    return p && p.kind === 'init' ? known(p.value, o!.env) : { n, env };
  };
  const ex = (node: N, scope: Env): string => {
    const { n, env } = known(node, scope), x = (m: N) => ex(m, env), on = (m: N) => test(m, env);
    switch (n.type) {
      case 'Literal': return n.value === null ? 'none' : /^(string|number|boolean)$/.test(typeof n.value) && !n.regex ? q(n.value) : left('a regular expression');
      case 'Identifier': return n.name === 'undefined' ? 'undefined' : typeof env[n.name] === 'string' ? env[n.name] as string : left(`\`${n.name}\``);
      case 'ChainExpression': case 'ParenthesizedExpression': case 'TSAsExpression': case 'TSNonNullExpression': return x(n.expression);
      case 'TemplateLiteral': return `(${n.quasis.flatMap((s: N, i: number) => [q(s.value.cooked), ...(n.expressions[i] ? [`${x(n.expressions[i])}|str`] : [])]).join(' ~ ')})`;
      case 'ConditionalExpression': return `(${x(n.consequent)} if ${on(n.test)} else ${x(n.alternate)})`;
      case 'LogicalExpression': return n.operator === '??' ? `(${x(n.left)}|value(${x(n.right)}))` : n.operator === '&&' ? `(${x(n.right)} if ${on(n.left)} else ${x(n.left)})` : `(${x(n.left)} if ${on(n.left)} else ${x(n.right)})`;
      case 'UnaryExpression': return n.operator === '!' ? `(not ${on(n.argument)})` : left(`\`${n.operator}\``);
      case 'BinaryExpression': return binary(n.operator, n.left, n.right, x);
      case 'SequenceExpression': return x(n.expressions.at(-1));
      case 'ArrayExpression': return `[${n.elements.map(x).join(', ')}]`;
      case 'ObjectExpression': return `{${n.properties.filter((p: N) => p.kind === 'init').map((p: N) => `${q(p.key.name ?? p.key.value)}: ${x(p.value)}`).join(', ')}}`;
      case 'MemberExpression': return member(n, env, x);
      case 'CallExpression': return call(n, env, x);
      // (when it was loaded: now)
      case 'NewExpression': return n.callee.name === 'Date' && !n.arguments.length ? 'true' : left('`new`');
    }
    return left(`a \`${n.type}\``);
  };
  /** a condition */
  const test = (node: N, scope: Env): string => {
    const { n, env } = known(node, scope), x = ex(n, env);
    if (n.type === 'LogicalExpression' && n.operator !== '??') return `(${test(n.left, env)} ${n.operator === '&&' ? 'and' : 'or'} ${test(n.right, env)})`;
    return n.type === 'BinaryExpression' && /^[=!<>]/.test(n.operator) || n.type === 'UnaryExpression' || /^(true|none|.*\|len\))$/.test(x) ? x : `(${x}|on)`;
  };
  const binary = (op: string, l: N, r: N, x: (m: N) => string): string => {
    const [a, b] = [x(l), x(r)];
    if (op === '===' || op === '!==') return `(${a} ${op.slice(0, 2)} ${b})`;
    // (`x == null`: undefined, too)
    if (op === '==' || op === '!=') return `(${a === 'none' ? a : `${a}|value(none)`} ${op} ${b === 'none' ? b : `${b}|value(none)`})`;
    if (/^[<>]=?$/.test(op)) return op[0] === '<' ? `(${a}|less(${b}, ${op === '<='}))` : `(${b}|less(${a}, ${op === '>='}))`;
    if (op === '+' && [l, r].some((m) => typeof m.value === 'string')) return `(${[[l, a], [r, b]].map(([m, t]) => (typeof m.value === 'string' ? t : `${t}|str`)).join(' ~ ')})`;
    return /^[-+*/%]$/.test(op) ? `(${a}|calc(${q(op)}, ${b}))` : left(`\`${op}\``);
  };
  const member = (n: N, env: Env, x: (m: N) => string): string => {
    if (n.computed) return `${x(n.object)}[${x(n.property)}]`;
    const name: string = n.property.name, on = n.object;
    if (on.name === '$') return name === '$url' ? 'url' : name === '$locale' && lang ? q(lang) : typeof env[name] === 'string' ? env[name] as string : left(`\`${name}\``);
    if (on.type === 'MemberExpression' && on.object.name === '$' && on.property.name === '$r') return `r${field(name)}${emb[name]?.select ? fields(emb[name].select) : ''}`;
    // its data is there: a page without it has no content of the server's
    if (on.type === 'MemberExpression' && on.property.name === '$meta') return 'none';
    if (on.type === 'MemberExpression' && on.object.type === 'MemberExpression' && on.object.property.name === '$meta') return name === 'loadedAt' ? 'true' : /^(loading|error)$/.test(name) ? 'none' : left(`\`$meta.${on.property.name}.${name}\``);
    return name === 'length' ? `(${x(on)}|len)` : `${x(on)}${field(name)}`;
  };
  const call = (n: N, env: Env, x: (m: N) => string): string => {
    const c = n.callee, a: N[] = n.arguments;
    // the compiler's own: another function of the page, `(($) => …)($)`, a stored token (there is none: the page is a signed-out visitor's)
    const f = c.type === 'MemberExpression' && c.object.name === 'f' && c.computed ? fn(c.property.value) : c;
    if (f.type === 'ArrowFunctionExpression') return f.body.type === 'BlockStatement' ? left('a function') : ex(f.body, { ...env, ...Object.fromEntries(f.params.flatMap((p: N, i: number) => (p.name === '$' ? [] : [[p.name, x(a[i])]]))) });
    if (c.name === '$so') return 'none';
    if (c.name === '$k') return x(a[0]);
    if (c.name === '$hv') return `(${x(a[0])}|uri)`;
    if (c.name === '$cw') return x(a[0].body);
    if (c.name === '$cq') return helper(calls.get(a[1].value) ?? left(`\`${a[1].value}()\``), a[2].body.elements.map(x));
    if (c.name === 'date') {
      const [style, time] = [a[1], a[2]].map((m) => (m ? (typeof m.value === 'string' ? m.value as string : left('a format that is not a text')) : null)), key = `${style ?? 'medium'} ${time ?? ''}`;
      dates[key] ??= (lang && (time ? timeTable(lang, (style ?? 'medium') as DateStyle, time) : days(dateTable(lang, (style ?? 'medium') as DateStyle)))) || left(`\`date()\` in the format \`${key.trim()}\``);
      return `(${x(a[0])}|date(${q(key)}))`;
    }
    // as it is in the data, for readers without scripts; the early script writes the place again, formatted, before the first paint
    if (c.name === 'number') { plain.used = true; return x(a[0]); }
    // `list.find((v) => v.id === x)`
    const by = c.type === 'MemberExpression' && c.property.name === 'find' && a[0]?.body, [p, v] = by?.type === 'BinaryExpression' && by.operator === '===' ? [by.left, by.right] : [];
    if (p?.type === 'MemberExpression' && p.object.name === a[0].params[0]?.name) return `(${x(c.object)}|by(${q(p.property.name)}, ${x(v)}))`;
    return calls.has(c.name) ? helper(calls.get(c.name)!, a.map(x)) : left(`\`${c.name ?? c.property?.name ?? '…'}()\``);
  };
  return { dates, helpers, plain, test, body: (i: number) => { const f = fn(i); return f.type === 'ArrowFunctionExpression' && f.body.type !== 'BlockStatement' ? f.body : left('a function'); }, ex, of(i: number, env: Env) { return ex(this.body(i), env); }, on(i: number, env: Env) { return test(this.body(i), env); } };
}

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
/** HTML as it is, in a template */
const raw = (s: string) => s.replace(/\{(?=[{%#])/g, '{{ "{" }}');
const attrs = (n: N): Record<string, string> => Object.fromEntries((n.attrs ?? []).map((a: N) => [(a.prefix ? a.prefix + ':' : '') + a.name, a.value]));
const attr = (k: string, v: string) => raw(` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`);
/** in the page while it is made: where its content starts, and the comment for it */
const CUT = '\0cut\0', MARK = `<!--${CUT}-->`;

/** The template of a built page (`html`), and what of it is left to the browser; null when there is nothing for a server to write. */
export function serverTemplate(html: string, early: EarlyParts, slots: Array<{ id: number }>, calls: Map<string, string>): { template: Template; filled: number; left: string[] } | null {
  const { ir } = early, E = expressions(early, early.lang, calls), why = new Set<string>(), leftRoots = new Set<number>();
  const contents = new Map<number, N>(), roots = new Map(ir.roots.map((r) => [r.id!, r])), open = new Set<number>();
  let filled = 0, some = false, sets = 0;
  const attempt = (b: Binding, on: string, f: () => string): string => {
    try {
      const r = f();
      filled++;
      if (E.plain.used) { E.plain.used = false; some = true; why.add(`${b.n ?? b.k} on ${on}: the format of a number (it is written plainly)`); }
      return r;
    } catch (e) {
      E.plain.used = false;
      if (!(e instanceof Left)) throw e;
      some = true;
      why.add(`${b.n ?? b.k} on ${on}: ${e.message}`);
      return '';
    }
  };
  /** a row's or a branch's content */
  const body = (id: number, env: Env): string => {
    const t = ir.templates[id]!, at = contents.get(id);
    if (!at || open.has(id)) return left('a component inside itself');
    open.add(id);
    const top = t.w ? at.childNodes[0] : at, defs = new Map<N, NodeDef>();
    for (const d of t.nodes) defs.set((d.path ?? []).reduce((n: N, i: number) => n?.childNodes[i], top), d);
    try { return nodes(top.childNodes, (n) => defs.get(n), env, true); } finally { open.delete(id); }
  };
  const anchor = (b: Binding, env: Env): string => {
    if (b.k === 'if') {
      const test = E.on(b.f!, env), out = `{% if ${test} %}${body(b.x!, env)}${b.z != null ? `{% else %}<!--2-->${body(b.z, env)}` : ''}{% endif %}`;
      // a helper the condition starts with, called again in the branch (`tags(x).length`, then its list): called once
      const [call] = /^(?=(?:[(]|not )*(helper[(](?:"[^"]*"|[\w., ])*[)]))/.exec(test)?.slice(1) ?? [], n = `h_${sets++}`;
      const names = call?.match(/\bv_\w+/g) ?? [];
      return call && out.split(call).length > 2 && !names.some((v) => out.includes(`{% for ${v} in`)) ? `{% set ${n} = ${call} %}${out.replaceAll(call, n)}` : out;
    }
    const t = ir.templates[b.k === 'for' ? b.x! : b.c![0]!]!, name = (t.item ?? 'item');
    if (b.k === 'for') {
      const v = `v_${name.replace(/\W/g, '_')}`;
      return `{% for ${v} in ${E.of(b.f!, env)}|value([]) %}{% if not loop.first %}<!--,-->{% endif %}${body(b.x!, { ...env, [name]: v, ...(t.index ? { [t.index]: 'loop.index0' } : {}) })}{% endfor %}`;
    }
    const use = E.body(b.f!);
    if (b.k !== 'ch' || use.type !== 'ArrayExpression' || use.elements[0].value !== 0) return left('chosen in the browser');
    return body(b.c![0]!, { ...env, [name]: { n: use.elements[1], env }, $pp: { n: use.elements[1], env } });
  };
  const nodes = (list: N[], defOf: (n: N) => NodeDef | undefined, env: Env, inside: boolean): string => {
    let out = '';
    for (let i = 0; i < list.length; i++) {
      const n = list[i], def = defOf(n), before = some, on = n.tagName ? `<${n.tagName}>` : 'the page';
      some = false;
      // a stored state is the browser's: a name that is not known here
      const inner = def?.state != null && !def.persist ? { ...env, [`$s${def.sid}`]: { n: E.body(def.state), env } } : env;
      out += element(n, def, defOf, inner, inside, on);
      // a text without an element, in place of the empty comment that holds its place
      const run = inside && def?.b.find((x) => x.k === 'text' && (n.nodeName === '#comment' || x.n === '+'));
      if (run) {
        if (list[i + 1]?.nodeName === '#comment' && !list[i + 1].data) i++;
        out += attempt(run, on, () => `{{ ${E.of(run.f!, inner)}|run(${list[i + 1]?.nodeName === '#text'}) }}`) || '<!---->';
      }
      if (!inside && def) { if (some) leftRoots.add(def.id!); some = before; } else some ||= before;
    }
    return out;
  };
  const element = (n: N, def: NodeDef | undefined, defOf: (n: N) => NodeDef | undefined, env: Env, inside: boolean, on: string): string => {
    const b = def?.b ?? [];
    if (n.nodeName === '#comment') return `<!--${n.data}-->` + b.filter((x) => x.k !== 'text' || !inside).map((x) => attempt(x, on, () => (moved.has(def!.id!) && !inside ? left('the HTML parser would move its content out of the element it is in') : anchor(x, env)))).join('');
    if (!n.tagName) return raw(serializeOuter(n));
    const a = attrs(n), id = +(a['data-sn'] ?? -1);
    if (n.tagName === 'script' && a.type === 'application/json' && slots.some((s) => s.id === id)) return `<script type="application/json" data-sn="${id}">\0${id}\0</script>`;
    let dyn = '', cls = '', style = '', text: string | null = null;
    for (const x of b) if (x.f != null && !(x.k === 'text' && x.n === '+')) attempt(x, on, () => {
      const e = E.of.bind(E, x.f!, env), name = x.n ?? '';
      if (x.k === 'text') text = `{{ ${e()} }}`;
      else if (x.k === 'attr') { dyn += `{{ ${e()}|attr(${q(name)}, ${URL_ATTR.test(name) || name.endsWith('srcset')}) }}`; delete a[name]; }
      else if (x.k === 'show') { dyn += `{% if not ${E.on(x.f!, env)} %} hidden=""{% endif %}`; delete a.hidden; }
      else if (x.k === 'class' && name && !` ${a.class ?? ''} `.includes(` ${name} `)) cls += `{% if ${E.on(x.f!, env)} %} ${name}{% endif %}`;
      else if (x.k === 'style') style += `{{ ${e()}|css(${q(name)}) }}`;
      else if (x.k === 'cmp') { const use = E.body(x.f!), module = early.renderers?.[x.n!]; text = module && use.type !== 'Identifier' ? component(module, use, env) : left('its content is made in the browser'); }
      // (a control that starts empty is as the page has it)
      else if (x.k !== 'model' || x.p != null || e() !== '""') left('the browser’s');
      return ' ';
    });
    if (cls) { dyn += ` class="${raw(a.class ?? '')}${cls}"`; delete a.class; }
    if (style) { dyn += ` style="${raw(a.style ? `${a.style};` : '')}${style}"`; delete a.style; }
    const content = VOID.test(n.tagName) ? '' : (text ?? (n.nodeName === 'template' ? raw(serialize(n)) : nodes(n.childNodes, defOf, env, inside))) + `</${n.tagName}>`;
    return `<${n.tagName}${Object.entries(a).map(([k, v]) => attr(k, v)).join('')}${dyn}>${content}`;
  };
  /** what a component's script shows: the server's helper of the component's name, over its props */
  const component = (module: string, props: N, env: Env): string => {
    const name = /([\w-]+)(?:\.early)?\.\w+$/.exec(module)![1]!;
    if (!calls.has(name)) left(`\`<${name}>\`: its content is made in the browser`);
    E.helpers.add(name);
    return `{{ helper(${q(name)}, ${E.ex(props.type === 'ArrayExpression' ? props.elements[1] : props, env)}) }}`;
  };
  const doc = parse(html) as N;
  const visit = (n: N) => { const id = n.nodeName === 'template' ? /^sn-t-(\d+)$/.exec(attrs(n).id ?? '') : null; if (id) contents.set(+id[1]!, n.content); (n.childNodes ?? []).forEach(visit); };
  visit(doc);
  const rootOf = (n: N) => { const id = n.nodeName === '#comment' ? /^sn (\d+)$/.exec(n.data)?.[1] : attrs(n)['data-sn']; return id === undefined || n.nodeName === 'script' ? undefined : roots.get(+id); };
  // the head's own content (the title) goes behind its styles and scripts, which the server sends while it waits for the data
  const head = doc.childNodes.find((n: N) => n.tagName === 'html').childNodes.find((n: N) => n.tagName === 'head'), kids: N[] = head.childNodes;
  const end = kids.findIndex((n) => (n.nodeName === '#comment' && rootOf(n)) || (n.tagName === 'script' && slots.some((s) => s.id === +(attrs(n)['data-sn'] ?? -1)))), fixed = kids.slice(0, end);
  head.childNodes = [...fixed.filter((n) => !rootOf(n)), { nodeName: '#comment', data: CUT }, ...fixed.filter(rootOf), ...kids.slice(end)];
  const moved = new Set<number>();
  let text = '';
  for (let before = -1; before !== moved.size;) {
    before = moved.size; filled = 0; why.clear(); leftRoots.clear();
    text = nodes(doc.childNodes, rootOf, {}, false);
    for (const id of misplaced(text)) moved.add(id);
  }
  if (!filled) return null;
  // data the page only shows, all of it written here, is not in the page a second time (compiler/shown.ts)
  const out = early.shown && !early.shown.roots.some((r) => leftRoots.has(r)) ? early.shown.ids : [];
  const marks = `<meta data-sn-left="${[...leftRoots].join(' ')}"${Object.keys(E.dates).length ? ` data-sn-zone="${out.length ? '* ' : ''}{{ zone }}"` : ''}>`;
  // without all of its data: the page as any other, with what there is
  const [first, rest] = text.split(MARK), [plainFirst, plain] = nodes(doc.childNodes, () => undefined, {}, false).split(MARK), json = (t: string, no: number[]) => t.replace(/\0(\d+)\0/g, (_, id: string) => (no.includes(+id) ? '-' : `{{ json${id} }}`));
  const same = first === plainFirst, start = (t: string) => (same ? '' : t);
  text = `{% if all %}${start(first!)}${marks}${json(rest!, out)}{% else %}${start(plainFirst!)}${json(plain!, [])}{% endif %}`;
  return { template: { head: same ? first!.replaceAll('{{ "{" }}', '{') : '', text, dates: E.dates, helpers: [...E.helpers] }, filled, left: [...why] };
}

/** The page's anchors that the HTML parser takes apart, with one row and every branch written at each. */
function misplaced(text: string): number[] {
  const bad: number[] = [], visit = (n: N) => {
    const id = n.nodeName === '#comment' && /^sn (\d+)$/.exec(n.data)?.[1];
    if (id) {
      let depth = 0, closed = false;
      for (const x of n.parentNode.childNodes.slice(n.parentNode.childNodes.indexOf(n) + 1)) if (x.nodeName === '#comment' && !closed) { if (x.data === '/sn') closed = !depth--; else if (/^sn( |$)/.test(x.data)) depth++; }
      if (!closed) bad.push(+id);
    }
    (n.childNodes ?? []).forEach(visit);
  };
  visit(parse(text.replace(/\{%.*?%\}|\{\{.*?\}\}|\0/g, '')));
  return bad;
}
