// Helpers the server runs (`sinter({ compute })`, docs/compute.md). A waiting let's call of a listed helper (`lazyLet`
// in walk.ts compiled it to `$.$z(i, name)(args)`) whose arguments are made only of literals and of member chains over
// the resources a server fills is a job: the page gets one more placeholder for its result, last in the head, after the
// data placeholders (it needs them), and the call becomes `$.$q(i, name, () => [args])`, which looks for that result in
// the page before it waits for the module (lets.ts `computed`, early.ts `cz`). Decided here, once the data placeholders
// are known (`addPlaceholders`): the lets were compiled before, in the walk.
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import type * as acorn from 'acorn';
import { parseExpression } from './parse.js';
import type { Compiler } from './compile.js';
import type { ComputeCall } from './types.js';

type P5Element = DefaultTreeAdapterMap['element'];
type N = acorn.Node & Record<string, any>;

/** a job, as the compile keeps it until the page is finished: its placeholder element and its rewritten call */
export interface ComputeJob extends ComputeCall {
  /** the lazy module's index and the export, as `$.$q` names it */
  i: number;
  name: string;
  /** the call as the functions hold it now (`liveJobs` looks for it) */
  code: string;
  el: P5Element;
}

const isScope = (n: N | undefined, prop: string) => n?.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === '$' && n.property.type === 'Identifier' && n.property.name === prop;
/** a member's key when it is fixed (`.body`, `['body']`, `[0]`), else null */
const fixedKey = (m: N): string | null => (!m.computed ? (m.property.type === 'Identifier' ? m.property.name : null)
  : m.property.type === 'Literal' && (typeof m.property.value === 'string' || typeof m.property.value === 'number') ? String(m.property.value) : null);

/**
 * The page's computable calls: each rewritten in the functions, with a placeholder of its own in the head (identical
 * calls share one). Only in a build with embedded data (`embed`) and listed helpers (`compute`).
 */
export function computeCalls(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  cx.computeJobs.length = 0;
  const list = cx.opts.compute, lazy = cx.page.lazy;
  if (!cx.opts.embed || !list?.length || !lazy?.size) return;
  // the listed helpers, by the module index and export a waiting let's `$.$z` names
  const listed = new Map<string, string>();
  for (const h of list) {
    const z = lazy.get(h.replace('.', '$'));
    if (z) listed.set(`${z.i} ${z.name}`, h);
  }
  if (!listed.size) return;
  // the resources a server fills: a placeholder in `embedSlots` (not a build-time `file:` value)
  const filled = new Map(cx.resources.filter((r) => r.data != null && !r.fx).map((r) => [r.name, r]));
  if (!filled.size) return;
  const html = doc.childNodes.find((n) => 'tagName' in n && n.tagName === 'html') as P5Element | undefined;
  const head = html?.childNodes.find((n) => 'tagName' in n && n.tagName === 'head') as P5Element | undefined;
  if (!head) return;
  const byText = new Map<string, ComputeJob>();
  for (let f = 0; f < cx.fns.length; f++) {
    const code = cx.fns[f]!;
    if (!code.includes('$.$z(')) continue;
    let ast: N;
    try { ast = parseExpression(code) as N; } catch { continue; }
    const edits: Array<{ start: number; end: number; text: string }> = [];
    const visit = (n: N) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'CallExpression' && !n.optional) {
        const job = callOf(n);
        if (job) { edits.push({ start: n.start, end: n.end, text: job }); return; }
      }
      for (const k of Object.keys(n)) {
        if (k === 'type' || k === 'start' || k === 'end') continue;
        const v = n[k];
        if (Array.isArray(v)) for (const x of v) visit(x); else if (v && typeof v === 'object') visit(v);
      }
    };
    /** `$.$z(i, name)(args)` of a listed helper over computable arguments: its rewritten call, with its job made */
    const callOf = (n: N): string | null => {
      const c = n.callee as N;
      if (c.type !== 'CallExpression' || !isScope(c.callee, '$z') || c.arguments.length !== 2) return null;
      const [a, b] = c.arguments as N[];
      if (a!.type !== 'Literal' || typeof a!.value !== 'number' || b!.type !== 'Literal' || typeof b!.value !== 'string') return null;
      const helper = listed.get(`${a!.value} ${b!.value}`);
      if (!helper) return null;
      const needs: string[] = [], roots: Array<{ start: number; end: number; need: number }> = [];
      if (!n.arguments.every((x: N) => computable(x, needs, roots))) return null;
      const argText = (sub: (s: number, e: number) => string) => (n.arguments as N[]).map((x) => sub(x.start, x.end)).join(', ');
      // the arguments as written in the functions, and over the job's data (`d[i]`: the value of `needs[i]`)
      const inPage = argText((s, e) => code.slice(s, e));
      const overData = argText((s, e) => {
        let out = '';
        let at = s;
        for (const r of roots.filter((x) => x.start >= s && x.end <= e).sort((x, y) => x.start - y.start)) { out += code.slice(at, r.start) + `d[${r.need}]`; at = r.end; }
        return out + code.slice(at, e);
      });
      const i = a!.value, name = b!.value, rewritten = `$.$q(${i}, ${JSON.stringify(name)}, () => [${inPage}])`;
      if (!byText.has(rewritten)) {
        const id = cx.nextId++;
        const el = parse5.parseFragment(`<script type="application/json" data-sn="${id}"></script>`).childNodes[0] as P5Element;
        el.parentNode = head;
        head.childNodes.push(el as never);
        const defs = needs.map((r) => filled.get(r)!);
        byText.set(rewritten, {
          id, helper, module: cx.lazyMods[i]!.module, export: name, i, name, code: rewritten, el,
          needs: defs.map((d) => ({ resource: d.name, select: d.select ?? null, ...(d.ls ? { ls: 1 as const } : {}) })),
          args: `(d) => [${overData}]`,
          text: `${helper}(${inPage.replace(/\$\.\$r\./g, '')})`,
        });
      }
      return rewritten;
    };
    /** literals, and objects and lists of them, `-` on a number, and member chains (fixed keys) from a filled resource */
    const computable = (n: N, needs: string[], roots: Array<{ start: number; end: number; need: number }>): boolean => {
      switch (n.type) {
        case 'Literal': return !n.regex && n.bigint === undefined;
        case 'TemplateLiteral': return n.expressions.length === 0;
        case 'UnaryExpression': return n.operator === '-' && n.argument.type === 'Literal' && typeof n.argument.value === 'number';
        case 'ArrayExpression': return n.elements.every((x: N | null) => !!x && computable(x, needs, roots));
        case 'ObjectExpression': return n.properties.every((p: N) => p.type === 'Property' && p.kind === 'init' && !p.method && !p.shorthand && !p.computed
          && (p.key.type === 'Identifier' || (p.key.type === 'Literal' && typeof p.key.value !== 'object')) && computable(p.value, needs, roots));
        case 'ChainExpression': case 'MemberExpression': {
          let m = n.type === 'ChainExpression' ? n.expression as N : n;
          for (;;) {
            if (m.type !== 'MemberExpression') return false;
            if (isScope(m.object, '$r')) {
              const r = fixedKey(m);
              if (r === null || !filled.has(r)) return false;
              let need = needs.indexOf(r);
              if (need < 0) need = needs.push(r) - 1;
              roots.push({ start: m.start, end: m.end, need });
              return true;
            }
            if (fixedKey(m) === null) return false;
            m = m.object;
          }
        }
        default: return false;
      }
    };
    visit(ast);
    if (!edits.length) continue;
    let out = code;
    for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    cx.fns[f] = out;
  }
  cx.computeJobs.push(...byText.values());
}

/**
 * Once the page is finished: the jobs whose call is still in its functions (a branch the build decided, a binding it
 * wrote into the HTML, leave none), as the page's `ir.cp`; the others' placeholders leave the page.
 */
export function liveJobs(cx: Compiler): ComputeJob[] {
  const live: ComputeJob[] = [];
  for (const j of cx.computeJobs) {
    if (cx.fns.some((c) => c !== '0' && c.includes(j.code))) { live.push(j); continue; }
    const kids = j.el.parentNode?.childNodes as unknown[] | undefined, at = kids?.indexOf(j.el) ?? -1;
    if (at >= 0) kids!.splice(at, 1);
  }
  cx.computeJobs.splice(0, Infinity, ...live);
  return live;
}
