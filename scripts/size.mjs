// Size budgets, per page (decided for 0.2, raised to 15 KB and 20 KB on 2026-11-07, the article to 22 KB on 2026-11-09 for next-page data, to 24 KB the same day for its early chunk: the signed-out header rendered before the first paint, no layout shift, to 26 KB the same day for its early requests: the API on another origin, requested before the stylesheets, to 27 KB the same day for its comment form without `data-sn-catch`: the fields module, 1.2 KB, which shows the server's errors in the form's list): min+gzip
// of what each RealWorld page loads (and the multilingual example's German status page), without the
// libraries the example itself depends on (reported apart, not budgeted, since sinter does not choose them;
// sinter's own packages, such as @tiaforge-ui/sinter-markdown, are counted); each feature
// module is reported for reference.
// `--check` fails on an overrun (CI runs it).
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, minify } from 'vite';

const dist = resolve(import.meta.dirname, '../dist');
const realworld = resolve(import.meta.dirname, '../examples/realworld');
const multilingual = resolve(import.meta.dirname, '../examples/multilingual-site');
const dir = mkdtempSync(join(tmpdir(), 'sinter-size-'));

// the RealWorld build needs the example's own dependencies (its config imports sinter through
// `file:../..`, its helpers marked and dompurify): installed here when they are missing, as CI does
if (!existsSync(join(realworld, 'node_modules/@tiaforge-ui/sinter/package.json'))) {
  console.log('size: installing the RealWorld example\'s dependencies (npm ci --prefix examples/realworld)');
  execFileSync('npm', ['ci', '--prefix', realworld, '--no-audit', '--no-fund'], { stdio: ['ignore', 'ignore', 'inherit'] });
}

// The minimal pages (a page module on the interpreter's core, its parts and the early file) were measured here
// until the interpreter back end was removed; the lean build's pages are measured through RealWorld and the
// multilingual example below. The feature modules are reported for reference.
const entries = {
  ws: `export { webSocketTransport } from '${dist}/ws.js';`,
  back: `export { default } from '${dist}/back.js';`,
  retry: `export { retry } from '${dist}/retry.js';`,
  keys: `export { default } from '${dist}/keys.js';`,
  fields: `export { default } from '${dist}/fields.js';`,
  form: `export { default } from '${dist}/form.js';`,
  'query-links': `export { default } from '${dist}/query-links.js';`,
  navigate: `export { default } from '${dist}/navigate.js';`,
  // the stub every page that swaps carries; the rest, loaded when a navigation needs it
  swap: `export { swap } from '${dist}/swap.js';`,
  'swap, the rest': `export { prepare } from '${dist}/lean/swap-run.js';`,
  transition: `export { default } from '${dist}/transition.js';`,
  // the base class of a component's script (its run-time half is in the lean runtime, src/lean/rt.ts)
  components: `export { Component } from '${dist}/components.js';`,
  memo: `export { memo } from '${dist}/memo.js';`,
  remote: `export { remote } from '${dist}/remote.js';`,
  dev: `export { default } from '${dist}/dev.js';`,
};
// bytes, gzip -9; article: what the page loads, its page module and the app's own code included
// the minimal page in an app with swaps on (2026-11-16): the stub every page that swaps carries (1.7 KB, the
// navigation chain 0.9 KB of it) does not fit 15 KB after trimming, so these pages have a budget of their own.
// Raised on 2026-11-17, after trimming the core: the minimal page to 16 KB (main was at 15,492 B on its own,
// swap navigation adds 74 B to the core: the chain's hooks in navigate() and popstate, the flush guard, the
// attribute writer leaving unchanged values); the article to 28.5 KB (RealWorld runs with swaps on: the stub,
// the chain shared by same-page links, morphs and the swap). The article to 35 KB the same day, when the
// count took in the classic head scripts it had left out (sinter's early script and the page's early chunk,
// about 3 KB per page), with room for the next features. The article to 62 KB on 2026-11-17, when its body
// moved from marked and DOMPurify (the example's own libraries, 22.4 KB, never counted here) to
// @tiaforge-ui/sinter-markdown, which is counted: 31.1 → 59.8 KB, the parser 21.8 KB of it
// Lowered on 2026-11-17 with the site's core (docs/proposals/site-core.md): a build keeps only the parts of the core its
// pages use. The minimal page to 12 KB (11,046 B: the resource part alone over the 7.4 KB floor), with swaps to 13.5 KB
// (12,860 B); the article stays at 62 KB (59,231 B: RealWorld keeps 6 of the 9 parts)
// Added on 2026-11-20, after the size pass over the features merged since 0.20 (each a little above where it was then):
// a link template (11,522 B), a token API (the page module 12,548 B, its early file 2,326 B: the early requests and the
// token's read) and RealWorld's shared head script on its own (3,706 B), the early runtime every page loads
// Lowered on 2026-11-20, when the URL templates and the early requests moved to the compiler (`expand()` left the core,
// the early runtime interprets no request): the minimal page to 11 KB (11,192 B), with swaps to 12.875 KB (13,065 B), with
// a link to 11.125 KB (11,320 B), with a token to 12.125 KB (12,256 B) and its early file to 1.875 KB (1,770 B), RealWorld's
// shared head script to 3.375 KB (3,283 B) and the article to 60 KB (61,290 B)
// Lowered on 2026-11-21: the article to 58.375 KB (59,597 B), when sinter-markdown's parser drove markdown-it's parsers
// without its class (1,443 B: the presets, the renderer, the plugin API) and a map's `<sn-component use>` became one
// table keyed by the map's keys (250 B: md-doc's dispatch, in each of its 25 places); to 58.125 KB (59,419 B) the same
// day, when the parser's entity table grouped the names that share a value (178 B); to 57.125 KB (58,374 B) the same day,
// when templates several shared definitions write alike were kept once (1,039 B: md-doc's loop over a node's children,
// written in 20 of its components); to 56.5 KB (57,767 B) on 2026-11-21, when a build's last pass over the page's
// tables took out the templates nothing renders, each template's id and the functions nothing calls (466 B); to
// 56.625 KB (57,887 B) the same day, with #92's fixes (alias writes, swaps, the first paint: 97 B); to 56.5 KB (57,784 B) the
// same day, when the runtime's duplicated helpers were kept once (80 B: the dotted-path read, a page-load entry's write, `env.replace`)
// Added on 2026-11-21 (docs/proposals/axes.md, step 0): a page in two languages, the multilingual example's German status
// page: the scripts it loads (12,740 B: its page module and the runtime) and its HTML (813 B), so the axes work shows
// what it changes for a language's page
// Raised on 2026-11-21 to 12.625 KB (12,873 B): the example moved to `inlang()` (docs/proposals/messages.md, step 4), and
// the messages module carries both ways until `sinter({ messages })` is removed: `install()`, nested ids and an
// entry's pattern beside `fixed()` (146 B); the page's own message is inlined (`inline()`), with no formatter
// Lowered on 2026-11-21, when the core gave back what #94's event caches cost and more (59 B): the minimal page with a
// token to 12 KB (12,263 B), the article to 56.375 KB (57,711 B)
// Raised on 2026-11-22 to 56.625 KB (57,853 B): <md-doc> renders the article's body with a script (<md-view>, sinter-markdown's
// build.ts) instead of the components: 4.5 kB smaller minified, 142 B larger gzip (code compresses less than template markup)
// Raised on 2026-11-22 to 56.875 KB (58,191 B): text web fonts load after the page (`fonts()` in early.ts, its <noscript>, the
// returning-reader note and the 2 s cap: about 230 B gzip), which takes the profile page's Lighthouse score from 99 to 100
// Raised on 2026-11-22 to 57.125 KB (58,467 B): a list whose focused row goes moves the focus to the row now in its place
// instead of leaving it on <body> (accessibility; 229 B gzip in the page runtime)
// Raised on 2026-11-26 to 57.25 KB (58,624 B): the app's config module resends a GET that the API answered 401 without its token
// (`publicReads`, examples/realworld/src/sinter.config.js: the official Nitro backend refuses a bad token on public reads, and
// sinter signs the reader out on any 401): 91 B gzip in every page
// Raised on 2026-11-26 to 57.375 KB (58,752 B): RealWorld's layout has `<html lang="en">` and its config sets no locale,
// so its pages that format dates now set that locale (`$lang("en")` in the page module and the early file): 31 B gzip
// on the article (index and profile +32 B). The minimal pages' raises of the same day (for the resource handle's `src`
// and `order` and a registry of runtime copies) were taken back on 2026-11-27 with those two: the minimal pages are
// as on 2026-11-25
// Lowered on 2026-11-27, when a core without lists and branches stopped carrying their code (`walk()` in src/runtime/app.ts
// asks the LIST and BRANCH flags in a statement of their own: after `if (… || true) continue;` the minifier kept the rest of
// the loop, 2.4 kB minified; `core, no parts` 7,207 B to 6,229 B): the minimal page to 10.125 KB (10,246 B), with swaps to
// 12 KB (12,208 B), with a link to 10.25 KB (10,375 B), with a token to 11.125 KB (11,322 B), the multilingual status page
// to 11.375 KB (11,555 B). RealWorld has lists and branches: unchanged
// Lowered on 2026-11-27, when the store functions (`openDialog()`, `merge()`, `refresh()`, `emit()`, `run()`, …) became
// parts of the site's core: a group stays only when a page's handlers name one of them (`FN_*`, src/core-parts.ts; 733 B
// minified where none is called): the minimal page to 9.75 KB (9,955 B), with swaps to 11.75 KB (11,934 B), with a link
// to 9.875 KB (10,088 B), with a token to 10.875 KB (11,028 B), the multilingual status page to 11.125 KB (11,270 B), the
// article to 57.125 KB (58,446 B: RealWorld's handlers call `merge()` and `refresh()`, the dialog, page, emit and run
// groups go)
// Lowered on 2026-11-27, when the writers of text runs, `data-sn-show`, a class from a value and attributes (with the URL
// attributes' scheme check, src/runtime/security.ts) became parts of the site's core (TEXTRUN, SHOW, CLASSX, ATTR; 1,172 B
// minified for a page with none): the minimal page to 9.25 KB (9,430 B), with swaps to 11.25 KB (11,415 B), with a token to
// 10.375 KB (10,517 B), the multilingual status page to 10.625 KB (10,756 B), the article to 57 KB (58,358 B). The minimal
// page with a link keeps 9.875 KB (10,016 B: its link is an attribute binding)
// Lowered on 2026-11-27, when the store's keyed collections and its ordering became parts of the site's core (KEYED,
// ORDER: 1,628 B minified for a site whose resources have neither): the minimal page to 8.625 KB (8,744 B), with swaps to
// 10.5 KB (10,727 B), with a link to 9.125 KB (9,312 B), with a token to 9.625 KB (9,814 B), the multilingual status page to
// 9.875 KB (10,070 B). RealWorld has keyed lists and an ordered one (the comments): unchanged
// Lowered on 2026-11-27, when the request layer looked up an API's settings only in a build with `sinter({ apis })`
// (`APIS`, 315 B minified with the pause a resource waits for after typing, which only a site with `data-sn-model` keeps):
// the minimal page to 8.375 KB (8,565 B), with swaps to 10.375 KB (10,551 B), with a link to 9 KB (9,143 B), the
// multilingual status page to 9.75 KB (9,894 B). The minimal page with a token keeps 9.625 KB (9,765 B: it has an API)
// Raised on 2026-12-10, when a date style on a page in one language became the build's patterns (`$dates`, 329 B with the
// article's `long` table: neither the early script nor the page module builds an `Intl` formatter for the article's
// dates, about 10 ms of script before they are on screen, 40 ms on a CPU slowed 4x): the article to 57.25 KB (58,602 B)
// On 2026-12-12 the interpreter back end and the early head scripts were removed: the minimal pages' budgets and the
// shared head script's went with them
// Added on 2026-12-14: what a page loads after its first load counts too (`scriptsOf`: the scripts its scripts name,
// loaded with `__snLd` or a script element: the navigation script, the swap's rest, the lazy chunks such as rt-act,
// rt-layers and rt-qlink, a dialog's later module, a first-frame table not in the head). Each page's total (first load
// and later, each file once) about 8 to 9% over that day's (article 61,504 B, editor 35,274 B, index 32,417 B, login
// 34,263 B, profile 37,574 B, register 34,283 B, settings 34,799 B; the multilingual status page 6,371 B, nothing
// later), and the two scripts every RealWorld page shares later on their own, about 12% over (the navigation script
// 2,289 B, the swap's rest 4,130 B). Each page's later scripts are reported apart (`, later`), not budgeted: its total is
// Lowered on 2026-12-14, after the same day's work on the lean back end (the loader and the transition opt-in once, in
// the shared runtime; what a production page does not read folded away; a third minifier run; pages with simple rows
// wired; the paths a page's facts leave out; generated rows add about 310 B to RealWorld's runtime). The article to
// 49.625 KB (50,788 B) and the multilingual status page to 5.75 KB (5,853 B): theirs were still the budgets of
// 2026-12-10 and 2026-11-27. Each page's total again about 8 to 9% over the measured: article 63.25 KB (59,654 B),
// editor 35.75 KB (33,717 B), index 32.75 KB (30,843 B), login and register 34.5 KB (32,580 B and 32,591 B), profile
// 37.75 KB (35,637 B), settings 35.25 KB (33,203 B). The multilingual status page's total, with nothing later, to
// 6.25 KB. The navigation script to 2.25 KB (2,000 B); the swap's rest keeps 4.5 KB (4,126 B)
// Lowered on 2026-12-14, when a build stopped keeping the flags of an earlier build in the same process (`flagsOfBuild`,
// src/lean/vite.ts): this script builds RealWorld first, and the multilingual status page's runtime had kept what
// RealWorld's pages need. The page to 3.5 KB (3,486 B; it was measured at 5,853 B), its total to 3.75 KB
// Raised on 2026-12-15: the article to 49.75 KB. It measured 50,806 B, 10 under its budget, with the examples'
// compile hints (about 22 B a script) and the roots walk that goes on from where it stopped (23 B in the runtime);
// a `try` per binding of a generated row's update, so that a binding that throws fails alone, adds 27 B
// Added on 2026-12-15, when what every page imports went into the shared runtime once (`everyPage`, src/lean/vite.ts;
// lean-direct.md §8zk): every script of the RealWorld build (87,477 B measured here at 99d8b307) and a visit to its seven pages with a
// warm HTTP cache (83,352 B), each about 2% over: 87.25 KB and 83.125 KB
// Raised on 2026-12-15: the index total from 32.75 to 37.5 KB (35,763 B measured). Home gets a first frame, so that no
// paint shows the page before it: the shared first-frame script (4.5 KB) and home's tables are in its first load
// (lean-direct.md §8zl). With it every script measures 88,244 B and the seven-page visit 84,119 B
const BUDGET = {
  'multilingual de/status': 3.5 * 1024, 'multilingual de/status, html': 0.875 * 1024, 'multilingual de/status, total': 3.75 * 1024,
  'realworld article': 49.75 * 1024,
  'realworld article, total': 63.25 * 1024, 'realworld editor, total': 35.75 * 1024, 'realworld index, total': 37.5 * 1024,
  'realworld login, total': 34.5 * 1024, 'realworld profile, total': 37.75 * 1024, 'realworld register, total': 34.5 * 1024,
  'realworld settings, total': 35.25 * 1024,
  'realworld navigation script': 2.25 * 1024, 'realworld swap script': 4.5 * 1024,
  'realworld every script': 87.25 * 1024, 'realworld seven-page session': 83.125 * 1024,
};
let failed = false;
const gz = (b) => gzipSync(b, { level: 9 }).length;
function report(name, min, size) {
  const budget = BUDGET[name];
  const over = budget && size > budget;
  if (over) failed = true;
  console.log(`${name.padEnd(30)} ${String(min).padStart(6)} B min  ${String(size).padStart(6)} B gzip${budget ? `  (budget ${budget})${over ? '  OVER' : ''}` : ''}`);
}
/**
 * A built page's scripts (`out`: the build's directory, `html`: the page's HTML): `first`, what its HTML loads (its
 * `<script src>`, a `modulepreload`); `later`, the build's scripts those name, and those name in turn: what the page
 * may load once it runs (`__snLd`: the navigation script, the swap's rest, a lazy chunk, a dialog's later module, a
 * first-frame table not in the head), each file once. Paths relative to `out`
 */
function scriptsOf(out, html) {
  const first = [...new Set([...html.matchAll(/<script\b[^>]* src="([^"]+)"|<link rel="modulepreload"[^>]* href="([^"]+)"/g)].map((m) => (m[1] ?? m[2]).replace(/^\//, '')))];
  const assets = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => `assets/${f}`);
  const later = [], seen = new Set(first);
  for (let i = 0, q = [...first]; i < q.length; i++) {
    const code = readFileSync(join(out, q[i]), 'utf8');
    for (const a of assets) if (!seen.has(a) && code.includes(a.slice('assets/'.length))) { seen.add(a); later.push(a); q.push(a); }
  }
  return { first, later };
}
/** the scripts' bytes, minified and gzip, each file once */
function bytesOf(out, files) {
  let raw = 0, size = 0;
  for (const f of files) { const code = readFileSync(join(out, f)); raw += code.length; size += gz(code); }
  return [raw, size];
}
try {
  for (const [name, code] of Object.entries(entries)) {
    const entry = join(dir, `${name}.js`);
    writeFileSync(entry, code);
    const external = [/\/runtime\//];
    await build({
      logLevel: 'silent', configFile: false,
      build: { outDir: join(dir, 'out', name), lib: { entry, formats: ['es'], fileName: name }, minify: false, rollupOptions: { external } },
    });
    // lib mode keeps whitespace in ES output; minify fully, as an app build would. A module with an
    // `import()` (the swap's rest) is split: what the entry imports statically is counted, the rest is not
    const files = [], seen = new Set();
    const walk = (f) => {
      if (seen.has(f)) return;
      seen.add(f);
      const text = readFileSync(join(dir, 'out', name, f), 'utf8');
      files.push([f, text]);
      for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*)["']\.\/([^"']+\.js)["']/g)) if (existsSync(join(dir, 'out', name, m[1]))) walk(m[1]);
    };
    walk(`${name}.js`);
    const parts = [];
    for (const [f, text] of files) parts.push((await minify(f, text, { compress: true, mangle: true })).code);
    const js = Buffer.from(parts.join('\n'));
    report(name, js.length, gz(js));
  }

  // RealWorld: a production build; per page, the gzip of every script it loads (entry + modulepreload),
  // the example's own dependencies left out (external) and reported on their own; sinter's own packages
  // (@tiaforge-ui/sinter-markdown, the article's body) are counted with the page
  const libs = Object.keys(JSON.parse(readFileSync(join(realworld, 'package.json'), 'utf8')).dependencies ?? {}).filter((d) => !d.startsWith('@tiaforge-ui/'));
  const out = join(dir, 'realworld');
  await build({ root: realworld, configFile: join(realworld, 'vite.config.js'), logLevel: 'silent', build: { outDir: out, emptyOutDir: true, rollupOptions: { external: libs } } });
  // (and, from 2026-12-14, what each page loads later and the two together; the shared scripts loaded later on their own)
  const laterShared = new Set();
  for (const f of readdirSync(out).filter((f) => f.endsWith('.html')).sort()) {
    const html = readFileSync(join(out, f), 'utf8');
    // each file once; the classic head scripts (the early-requests script, the first frame's) count too
    const { first, later } = scriptsOf(out, html), name = `realworld ${f.replace('.html', '')}`;
    report(name, ...bytesOf(out, first));
    report(`${name}, later`, ...bytesOf(out, later));
    report(`${name}, total`, ...bytesOf(out, [...first, ...later]));
    for (const l of later) laterShared.add(l);
  }
  // (from 2026-12-15) every script of the build, each file once; and a visit to all seven pages with a warm HTTP cache:
  // what their HTML loads and they load later, each file once, the swap's rest left out (full page loads)
  const session = new Set();
  for (const f of readdirSync(out).filter((f) => f.endsWith('.html'))) { const { first, later } = scriptsOf(out, readFileSync(join(out, f), 'utf8')); for (const x of [...first, ...later]) if (!/^assets\/sn-swap-c-/.test(x)) session.add(x); }
  report('realworld every script', ...bytesOf(out, readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => `assets/${f}`)));
  report('realworld seven-page session', ...bytesOf(out, [...session].sort()));
  // the scripts loaded later that every page shares: the navigation script, the swap's rest
  for (const [what, re] of [['navigation script', /^assets\/sn-nav-c-/], ['swap script', /^assets\/sn-swap-c-/]]) {
    const files = [...laterShared].filter((l) => re.test(l));
    if (files.length) report(`realworld ${what}`, ...bytesOf(out, files));
  }
  // a page in two languages (localePrefix): the multilingual example's German status page, its scripts and its HTML.
  // The example needs nothing but sinter, linked to this checkout as `file:../..` would
  const mlLink = join(multilingual, 'node_modules/@tiaforge-ui/sinter');
  try { lstatSync(mlLink); } catch { mkdirSync(join(multilingual, 'node_modules/@tiaforge-ui'), { recursive: true }); symlinkSync(resolve(import.meta.dirname, '..'), mlLink, 'dir'); }
  const mlOut = join(dir, 'multilingual');
  await build({ root: multilingual, configFile: join(multilingual, 'vite.config.js'), logLevel: 'silent', build: { outDir: mlOut, emptyOutDir: true } });
  {
    const html = readFileSync(join(mlOut, 'de/status/index.html'));
    const { first, later } = scriptsOf(mlOut, html.toString());
    report('multilingual de/status', ...bytesOf(mlOut, first));
    report('multilingual de/status, total', ...bytesOf(mlOut, [...first, ...later]));
    report('multilingual de/status, html', html.length, gz(html));
  }
  // the example's libraries, each as the article page loads it (an entry inside the example, so it resolves there)
  const libDir = join(realworld, 'node_modules/.sinter-size');
  mkdirSync(libDir, { recursive: true });
  try {
    for (const lib of libs) {
      const entry = join(libDir, `${lib.replace(/\W/g, '_')}.js`);
      writeFileSync(entry, `import * as m from '${lib}';\nexport default m;\n`, { flag: 'w' });
      const o = join(dir, 'lib', lib);
      await build({ root: realworld, configFile: false, logLevel: 'silent', build: { outDir: o, minify: true, lib: { entry, formats: ['es'], fileName: 'lib' } } });
      const js = readFileSync(join(o, readdirSync(o).find((x) => x.endsWith('.js'))));
      console.log(`${`app library ${lib}`.padEnd(19)} ${String(js.length).padStart(6)} B min  ${String(gz(js)).padStart(6)} B gzip  (the example's own, not budgeted)`);
    }
  } finally {
    rmSync(libDir, { recursive: true, force: true });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed && process.argv.includes('--check')) process.exit(1);
