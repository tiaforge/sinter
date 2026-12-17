// A draw file's bytes by source (next back end, CONTRACT.md "Draw pass"): every gzip -9 byte of a draw script attributed
// to the module it comes from, by the script's source map. Build the app with maps (a draw file gets one when the build
// writes them, `build.sourcemap`; `hidden` keeps the scripts' bytes), then:
//   node scripts/draw-attr.mjs <dist>/assets/<page>-draw-<hash>.js [--json out.json] [--detail]
// Labels: `sinter rt: <module>` (src/next/rt), `sinter shared: <module>`, `sinter messages` / `sinter memo`, `app: <file>`
// (the app's own modules, from the app's root), `dep <package>: <file>`, and the generated module by section
// (`gen: templates`, `gen: template writers`, ... by the shape of gen/emit-draw.ts's output lines), `gen: loader` for the
// first-render request the build appends (no map), `unmapped` (the IIFE wrapper, a module without a map).
// Incremental: runs of output bytes with one label, in file order; each run gets gz(prefix through it) - gz(prefix
// before it), so the column sums to the file's gzip. `without`: what dropping that label's bytes alone would save.
import fs from 'node:fs'; import { gzipSync } from 'node:zlib';
const file = process.argv[2], detail = process.argv.includes('--detail');
const ji = process.argv.indexOf('--json'), jsonOut = ji > 0 ? process.argv[ji + 1] : null;
const code = fs.readFileSync(file, 'utf8'), map = JSON.parse(fs.readFileSync(file + '.map', 'utf8'));
const gz = (s) => gzipSync(s, { level: 9 }).length;
// VLQ decode
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const dec = (s) => { const out = []; let v = 0, sh = 0; for (const ch of s) { let d = B64.indexOf(ch); const c = d & 32; d &= 31; v += d << sh; if (c) sh += 5; else { out.push(v & 1 ? -(v >> 1) : v >> 1); v = 0; sh = 0; } } return out; };
const lines = code.split('\n'), segs = []; // {line, col, src, oline}
let src = 0, ol = 0, oc = 0;
map.mappings.split(';').forEach((L, li) => { let col = 0; if (!L) return; for (const g of L.split(',')) { const f = dec(g); col += f[0]; if (f.length >= 4) { src += f[1]; ol += f[2]; oc += f[3]; segs.push({ li, col, src, ol }); } else segs.push({ li, col, src: -1, ol: -1 }); } });
const mappedLines = map.mappings.split(';').length;
// generated module: classify its lines
const genIdx = map.sources.findIndex((s) => /sinter-[\w-]*\.html\.js$|\/sinter-page\.html\.js$/.test(s));
const genCat = [];
if (genIdx >= 0) {
  const g = map.sourcesContent[genIdx].split('\n');
  let inDraw = false, cur = 'gen: other';
  g.forEach((l, i) => {
    if (/^function draw\(/.test(l)) { inDraw = true; cur = 'gen: draw engine (walker/K/A/L/S)'; }
    else if (inDraw && /^}/.test(l)) { inDraw = false; cur = 'gen: draw engine (walker/K/A/L/S)'; }
    else if (inDraw && /^  \S/.test(l) && !/^  [}\]]/.test(l)) {
      cur = /^  const E = /.test(l) ? 'gen: resource engine (E)'
        : /^  rd = /.test(l) ? 'gen: redraw on late response (rd)'
        : /^  \{ const q = new URLSearchParams\(location/.test(l) ? 'gen: $url reader'
        : /^  if \(self\.sn\$si\)|^  if \(!/.test(l) ? 'gen: sign-in guard'
        : /^  M\[\d+\]/.test(l) ? 'gen: template writers (M[])'
        : /^  (const (Q|r|R|K|A|L|S|sel)\b|for \()/.test(l) ? 'gen: draw engine (walker/K/A/L/S)'
        : 'gen: root body (page bindings)';
    } else if (!inDraw && /^\S/.test(l)) {
      cur = /^import /.test(l) ? 'gen: imports'
        : /^try\{|^\(\(\)=>|^if\(/.test(l) && i < 6 ? 'gen: early code (sign-in guard + early requests)'
        : /^const T\d* = \(self\.sn\$T/.test(l) ? 'gen: templates (sn$T)'
        : /^const date = \$datesDraw/.test(l) ? 'gen: date tables'
        : /^const f\d+ = /.test(l) ? 'gen: expression fns (f*)'
        : /^const m\$/.test(l) ? 'gen: markup messages (m$*, folded at build)'
        : /^const (M|put|tx|ta|tk|sch|tu|X|so|at2|tc|tp|ts|tv|th|tb)\b/.test(l) ? 'gen: value writers (put/tx/ta/tk/sch/tu/X)'
        : /^let rd; const er|^er\.forEach/.test(l) ? 'gen: handover reader'
        : /^const ee|^ee\.f|^for \(const t of|^let done|^const go|^document\.addEventListener\("readystatechange|^requestAnimationFrame|^go\(\)/.test(l) ? 'gen: early events + selfStart'
        : /^export default/.test(l) ? 'gen: other'
        : 'gen: other top-level';
    }
    // root-body resource calls
    genCat[i] = inDraw && cur === 'gen: root body (page bindings)' && /^\s+E\("/.test(l) ? 'gen: resource calls (E(...))' : cur;
  });
}
const rel = (s) => s.replace(/^(\.\.\/)+/, '/');
// (the generated module is at the app's root)
const appRoot = genIdx >= 0 ? rel(map.sources[genIdx]).replace(/[^/]*$/, '') : null;
const label = (si, oline) => {
  if (si < 0) return 'unmapped';
  if (si === genIdx) return genCat[oline] ?? 'gen: other';
  const s = rel(map.sources[si]);
  let m;
  if ((m = /\/dist\/next\/rt\/([\w-]+)\.js$/.exec(s))) return `sinter rt: ${m[1]}`;
  if ((m = /\/dist\/(memo|shared\/memo-key)\.js$/.exec(s))) return `sinter memo: ${m[1]}`;
  if ((m = /\/dist\/(messages(\/[\w-]+)?)\.js$/.exec(s))) return `sinter messages: ${m[1]}`;
  if ((m = /\/dist\/shared\/([\w-]+)\.js$/.exec(s))) return `sinter shared: ${m[1]}`;
  if ((m = /\/dist\/(.*)\.js$/.exec(s))) return `sinter: ${m[1]}`;
  if ((m = /node_modules\/((@[^/]+\/)?[^/]+)\/(.*)$/.exec(s))) return `dep ${m[1]}: ${m[3]}`;
  if (appRoot && s.startsWith(appRoot)) return `app: ${s.slice(appRoot.length)}`;
  return 'other: ' + s;
};
// per output byte label
const lab = new Array(code.length);
let off = 0; const lineOff = lines.map((l) => { const o = off; off += l.length + 1; return o; });
let si = 0;
for (let li = 0; li < lines.length; li++) {
  const ls = segs.filter((s) => s.li === li);
  const base = lineOff[li], end = base + lines[li].length + (li < lines.length - 1 ? 1 : 0);
  if (li >= mappedLines || (!ls.length && li >= mappedLines - 1 && li > 0 && !segs.some((s) => s.li >= li))) { for (let k = base; k < end; k++) lab[k] = 'gen: loader (first-render request, appended)'; continue; }
  let prevLab = li ? lab[base - 1] : 'unmapped';
  let j = 0;
  for (let k = base; k < end; k++) {
    while (j < ls.length && base + ls[j].col <= k) { prevLab = label(ls[j].src, ls[j].ol); j++; }
    lab[k] = prevLab;
  }
}
// runs
const runs = []; for (let k = 0; k < code.length;) { let e = k; while (e < code.length && lab[e] === lab[k]) e++; runs.push([k, e, lab[k]]); k = e; }
const total = gz(code), inc = new Map(), raw = new Map();
let prev = 0;
for (const [s, e, l] of runs) { const g = gz(code.slice(0, e)); inc.set(l, (inc.get(l) ?? 0) + g - prev); prev = g; raw.set(l, (raw.get(l) ?? 0) + e - s); }
const without = new Map();
for (const l of inc.keys()) { let s = ''; for (let k = 0; k < code.length; k++) if (lab[k] !== l) s += code[k]; without.set(l, total - gz(s)); }
const group = (l) => l.startsWith('gen:') ? 'generated drawing code' : l.startsWith('app:') ? 'app source' : l.startsWith('sinter messages') ? 'sinter messages' : l.startsWith('sinter memo') ? 'sinter memo' : l.startsWith('sinter') ? 'sinter rt/helpers' : 'other';
const rows = [...inc.keys()].map((l) => ({ l, raw: raw.get(l), gz: inc.get(l), without: without.get(l), group: group(l) })).sort((a, b) => b.gz - a.gz);
console.log(`${file.split('/').pop()}: ${code.length} B raw, ${total} B gzip -9`);
const gsum = new Map(); for (const r of rows) gsum.set(r.group, (gsum.get(r.group) ?? 0) + r.gz);
for (const [g, v] of [...gsum].sort((a, b) => b[1] - a[1])) {
  let s = ''; for (let k = 0; k < code.length; k++) if (group(lab[k]) !== g) s += code[k];
  console.log(`  ${g.padEnd(56)} ${String(v).padStart(6)}   (without: ${total - gz(s)})`);
}
console.log('  -- by source / section (raw, gzip incremental, without)');
for (const r of rows) console.log(`    ${r.l.padEnd(54)} ${String(r.raw).padStart(6)} ${String(r.gz).padStart(6)} ${String(r.without).padStart(6)}`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ file, total, rows }, null, 1));
if (detail) for (const [s, e, l] of runs) if (e - s > 0) console.log(l.padEnd(40), JSON.stringify(code.slice(s, Math.min(e, s + 100))));
