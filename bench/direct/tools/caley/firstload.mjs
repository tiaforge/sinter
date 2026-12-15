// first-load JS per page: classic and module scripts in the HTML (inline too) plus every static import, raw / gzip -9 kB
// usage: node firstload.mjs <dist> <page.html>...
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const [dist, ...pages] = process.argv.slice(2);
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const out = [];
for (const p of pages) {
  const html = fs.readFileSync(path.join(dist, p), 'utf8');
  const seen = new Set(); let raw = 0, gzip = 0;
  const visit = (f) => {
    if (seen.has(f) || !fs.existsSync(f)) return; seen.add(f);
    const src = fs.readFileSync(f); raw += src.length; gzip += gz(src);
    for (const m of src.toString().matchAll(/(?:import|export)\s*(?:[^'"();]*?from\s*)?["']([^"']+\.js)["']/g)) visit(path.resolve(path.dirname(f), m[1]));
  };
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = /src="([^"]+)"/.exec(m[1])?.[1];
    if (src) visit(path.join(dist, src.startsWith('/') ? src : path.join(path.dirname(p), src)));
    else if (!/application\/(ld\+)?json/.test(m[1]) && m[2].trim()) { raw += m[2].length; gzip += gz(Buffer.from(m[2])); }
  }
  out.push(`| ${p} | ${(raw / 1000).toFixed(1)} / ${(gzip / 1000).toFixed(1)} |`);
}
console.log(out.join('\n'));
