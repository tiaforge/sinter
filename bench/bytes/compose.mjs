// The lean back end's per-page classic scripts mapped to their sources: each `*-c-*.js.map` (LEAN_MAP=1, which maps
// to the page's ES chunks) composed with those chunks' own maps (`vite build --sourcemap`, the plugin's keepModules),
// in place, so attr.mjs and sections.mjs read a page's script as it ships.
//   node bench/bytes/compose.mjs <dist-dir>
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { SourceMapConsumer, SourceMapGenerator } = createRequire(import.meta.url)('source-map-js');
const dir = path.join(process.argv[2], 'assets');
for (const f of readdirSync(dir).filter((x) => /-c-[\w-]{8}\.js\.map$/.test(x))) {
  const file = path.join(dir, f), map = JSON.parse(readFileSync(file, 'utf8'));
  const gen = SourceMapGenerator.fromSourceMap(new SourceMapConsumer(map));
  for (const s of map.sources) {
    const chunk = path.resolve(dir, s) + '.map';
    if (existsSync(chunk)) gen.applySourceMap(new SourceMapConsumer(JSON.parse(readFileSync(chunk, 'utf8'))), s, path.dirname(s));
  }
  writeFileSync(file, gen.toString());
  console.log('composed', f);
}
