// a load hook: appends instrumentation to the compiler's modules (dist/compiler/*.js); SN_COUNT=1 also counts calls inside the evaluation
import { readFileSync } from 'node:fs';
const C = process.env.SN_COUNT === '1';
/** the counters, shared by every module a rewrite counts in */
const COUNT = 'const __c = (globalThis.__snCount ??= {});\nconst __n = (k, d = 1) => { __c[k] = (__c[k] ?? 0) + d; };\n';
/** must match instr.mjs */
const METHODS = (process.env.SN_METHODS ?? 'decideFor,settle,prerender,worklist,fileConstants,writtenState').split(',');
const rep = (src, a, b) => { if (!src.includes(a)) throw new Error('hook: not found ' + a); return src.replace(a, b); };
export async function load(url, ctx, next) {
  const r = await next(url, ctx);
  const file = url.match(/\/dist\/compiler\/([\w-]+\.js)$/)?.[1];
  if (!file) return r;
  const src0 = String(r.source ?? readFileSync(new URL(url)));
  let src = src0;
  const tail = [];
  // the compiler's phases that are module functions now: rebind each one to its timed wrapper (instr.mjs)
  for (const m of METHODS) if (src.includes(`export function ${m}(`)) tail.push(`${m} = globalThis.__snWrap ? globalThis.__snWrap(${JSON.stringify(m)}, ${m}) : ${m};`);
  if (file === 'prerender.js') {
    tail.push('globalThis.__snCollecting = collecting;');
    if (C) {
      src = COUNT + src;
      src = rep(src, 'const run = (sc, code) => {', 'const run = (sc, code) => { __n("row run");');
      src = rep(src, 'const mine = shared ? used.filter((c) => !shared.has(c)) : used;', 'const mine = shared ? used.filter((c) => !shared.has(c)) : used; __n("used", used.length); __n("mine", mine.length); __n("cands", cands.length); if (process.env.SN_MINE) console.error(mine.slice(0, 30).join("\\n"));');
      if (src.includes('const vals = rowFns ? progOf(nodes, L)?.(sc) : undefined;')) src = rep(src, 'const vals = rowFns ? progOf(nodes, L)?.(sc) : undefined;', 'const vals = rowFns ? progOf(nodes, L)?.(sc) : undefined; if (vals) { __n("row program calls"); __n("row program values", ROW_PARTS.get(nodes)?.list.length ?? 0); }');
      src = rep(src, 'const mine = cx.placedUnit ? unitCands(cx.placedUnit, cx.tplEls, cx.fns) : null;', 'const mine = cx.placedUnit ? unitCands(cx.placedUnit, cx.tplEls, cx.fns) : null; __n("unit cands " + (collecting(cx) ? 1 : 2) + (cx.placedUnit ? (mine ? " hit" : " miss") : " none")); __n("tplEls" + (collecting(cx) ? 1 : 2), cx.tplEls.size); __n("unit list", mine?.list.length ?? 0);');
      src = rep(src, 'const run = (code) => {', 'const run = (code) => { __n("top run");');
      src = rep(src, 'get: (_, p) => (p === t.item', 'get: (_, p) => (__n("row proxy get"), p === t.item');
      src = rep(src, 'const rowsOf = (t, items, key, sc, out, recs) => {', 'const rowsOf = (t, items, key, sc, out, recs) => { __n("rows walked", items.length);');
      src = rep(src, 'const render = (tid, rec) => {', 'const render = (tid, rec) => { __n("templates rendered");');
    }
  }
  if (file === 'compile.js') tail.push('globalThis.__snInstr?.(Compiler);');
  if (C && file === 'first-paint.js') src = COUNT + rep(src, 'function writeFirstPaint(el, kind, name, v, fresh = false) {', 'function writeFirstPaint(el, kind, name, v, fresh = false) { __n("writeFirstPaint " + kind);');
  if (file === 'index.js') tail.push('compile = globalThis.__snWrap ? globalThis.__snWrap("compile()", compile) : compile;');
  return tail.length || src !== src0 ? { ...r, source: src + '\n;' + tail.join('\n') + '\n' } : r;
}
