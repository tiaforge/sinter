// The first-render byte count's pure parts (src/next/build/caps.ts; scripts/caps.mjs runs it on built apps)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAPS, attribute, checkCaps, decodeMappings, drawCap, earlyCap, firstRender, gzip9, mixesRenderers, moduleGroup, pageScripts, staticClosure, toOutPath, type Manifest } from '../../src/next/build/caps.js';

const manifest: Manifest = {
  'index.html': { file: 'assets/index-a.js', isEntry: true, imports: ['_core.js', '_list.js'], dynamicImports: ['_late.js'] },
  '_core.js': { file: 'assets/core-b.js' },
  '_list.js': { file: 'assets/list-c.js', imports: ['_core.js'] },
  '_late.js': { file: 'assets/late-d.js', imports: ['_huge.js'] },
  '_huge.js': { file: 'assets/huge-e.js' },
};

describe('caps: a page\'s scripts', () => {
  it('reads external, inline and modulepreload scripts, skipping data scripts and comments', () => {
    const s = pageScripts(`<html><head>
      <script src="/assets/head.js"></script>
      <script type="module" crossorigin src="/assets/index-a.js" async></script>
      <script defer src='/d.js'></script>
      <script>window.x=1</script>
      <script type="speculationrules">{"prefetch":[]}</script>
      <script type="application/json">{"a":1}</script>
      <!-- <script src="/commented.js"></script> -->
      <link rel="modulepreload" crossorigin href="/assets/list-c.js">
      <link rel="stylesheet" href="/x.css">
    </head></html>`);
    expect(s.external).toEqual([
      { src: '/assets/head.js', module: false, defer: false, async: false },
      { src: '/assets/index-a.js', module: true, defer: false, async: true },
      { src: '/d.js', module: false, defer: true, async: false },
    ]);
    expect(s.inline).toEqual(['window.x=1']);
    expect(s.render).toEqual([]);
    expect(s.preloads).toEqual(['/assets/list-c.js']);
  });

  it('tells the scripts of <body> apart: the next back end\'s render script, inline or a file', () => {
    const s = pageScripts('<html><head><script>early()</script><link rel="preload" as="script" href="/assets/p.js"></head><body><p>x</p><script>paint()</script><script src="/assets/p.js"></script></body></html>');
    expect(s.inline).toEqual(['early()']);
    expect(s.render).toEqual(['paint()']);
    expect(s.external).toEqual([{ src: '/assets/p.js', module: false, defer: false, async: false, body: true }]);
  });

  it('maps page URLs to output paths', () => {
    expect(toOutPath('/assets/a.js?v=1')).toBe('assets/a.js');
    expect(toOutPath('./a.js')).toBe('a.js');
    expect(toOutPath('/app/assets/a.js', '/app/')).toBe('assets/a.js');
    expect(toOutPath('https://cdn.example/a.js')).toBeNull();
    expect(toOutPath('//cdn.example/a.js')).toBeNull();
  });
});

describe('caps: the static import closure', () => {
  it('follows imports, never dynamicImports, each file once', () => {
    expect(staticClosure(manifest, ['assets/index-a.js'])).toEqual(['assets/index-a.js', 'assets/core-b.js', 'assets/list-c.js']);
    expect(staticClosure(manifest, ['assets/head.js'])).toEqual(['assets/head.js']);
  });
});

describe('caps: before first render', () => {
  const files: Record<string, string> = { 'assets/index-a.js': 'aaaa', 'assets/core-b.js': 'bb', 'assets/list-c.js': 'ccc', 'assets/head.js': 'h' };
  const read = (f: string) => (f in files ? Buffer.from(files[f]) : undefined);
  const size = (b: Uint8Array) => b.length * 10;

  it('sums head scripts, the module closure, preloads and inline scripts, each file once', () => {
    const r = firstRender('index.html', `<script src="/assets/head.js"></script><script>ab</script>
      <script type="module" src="/assets/index-a.js"></script><link rel="modulepreload" href="/assets/list-c.js">`, manifest, read, { size });
    expect(r.files.map((f) => [f.file, f.kind])).toEqual([
      ['assets/head.js', 'head'], ['assets/index-a.js', 'module'], ['assets/core-b.js', 'import'], ['assets/list-c.js', 'import'],
    ]);
    expect(r.inline).toEqual([{ raw: 2, gzip: 20 }]);
    expect(r.raw).toBe(1 + 4 + 2 + 3 + 2);
    expect(r.total).toBe(r.raw * 10);
    expect(r.problems).toEqual(['classic blocking <script src="/assets/head.js">', '4 script files before first render (at most 2)']);
  });

  it('reports off-site and missing files, and an inline script over its cap', () => {
    const big = 'x'.repeat(CAPS.inline + 1);
    const r = firstRender('p.html', `<script type="module" src="https://cdn.example/x.js"></script><script defer src="/gone.js"></script><script>${big}</script>`, manifest, read, { size });
    expect(r.missing).toEqual(['https://cdn.example/x.js', 'gone.js']);
    expect(r.problems).toEqual([`inline script of ${CAPS.inline + 1} B (cap ${CAPS.inline} B raw)`]);
  });

  it('the render script at the end of the body: one file or inline, no blocking-script problem, no inline cap', () => {
    const big = 'x'.repeat(CAPS.inline + 1);
    const file = firstRender('index.html', '<html><head></head><body><p></p><script src="/assets/head.js"></script></body></html>', manifest, read, { size });
    expect(file.files.map((f) => [f.file, f.kind])).toEqual([['assets/head.js', 'render']]);
    expect(file.problems).toEqual([]);
    const inline = firstRender('index.html', `<html><head><script>ab</script></head><body><p></p><script>${big}</script></body></html>`, manifest, read, { size });
    expect(inline.inline).toEqual([{ raw: 2, gzip: 20 }, { raw: big.length, gzip: big.length * 10, render: true }]);
    expect(inline.problems).toEqual([]);
    expect(checkCaps('realworld', [inline], {})).toEqual([]);
    const two = firstRender('index.html', '<html><head></head><body><script>a</script><script src="/assets/head.js"></script></body></html>', manifest, read, { size });
    expect(two.problems).toEqual(['2 render scripts in the body (at most one)']);
  });

  it('one draw script in <head> (D-draw): blocking or async, no inline script beside it; bytes before first paint', () => {
    const fs: Record<string, string> = { ...files, 'assets/p-draw-AbCd_-12.js': 'dddd', 'assets/q-draw-AbCd_-13.js': 'e' };
    const rd = (f: string) => (f in fs ? Buffer.from(fs[f]) : undefined);
    const ok = firstRender('p.html', '<html><head><script>ab</script><script async blocking="render" src="/assets/p-draw-AbCd_-12.js"></script><script defer src="/assets/head.js"></script></head><body></body></html>', manifest, rd, { size });
    expect(ok.files.map((f) => [f.file, f.kind])).toEqual([['assets/p-draw-AbCd_-12.js', 'draw'], ['assets/head.js', 'head']]);
    // (no inline script beside a draw script: it makes the early requests itself, CONTRACT.md "Draw pass" 12)
    expect(ok.problems).toEqual(['1 inline script(s) beside a draw script (the draw script makes the early requests)']);
    expect(ok.paint).toBe((2 + 4) * 10);
    expect(ok.total).toBe((2 + 4 + 1) * 10);
    const alone = firstRender('p.html', '<html><head><script async src="/assets/p-draw-AbCd_-12.js"></script></head><body></body></html>', manifest, rd, { size });
    expect([alone.problems, alone.paint, alone.inline]).toEqual([[], 40, []]);
    const blocking = firstRender('p.html', '<head><script src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rd, { size });
    expect([blocking.files[0]!.kind, blocking.problems, blocking.paint, blocking.draw]).toEqual(['draw', [], 40, 40]);
    // the draw script's hard cap
    const big = firstRender('p.html', '<head><script src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rd, { size: (b) => b.length * 1025 });
    expect(CAPS.draw.default).toBe(4096);
    expect(big.problems).toEqual([`draw script assets/p-draw-AbCd_-12.js of 4100 B gzip (cap ${CAPS.draw.default} B)`]);
    expect(checkCaps('any', [big], {})).toEqual([{ app: 'any', what: 'p.html draw script', bytes: 4100, cap: CAPS.draw.default }]);
    // per app and page (a ratchet): a listed page's own cap, over or under the default; an unlisted page the default's
    const home = drawCap('realworld', 'index.html'), article = drawCap('realworld', 'article.html');
    expect([home > 4096, article < 4096, drawCap('realworld', 'other.html'), drawCap(undefined, 'index.html')]).toEqual([true, true, 4096, 4096]);
    const sized = (n: number) => () => n;
    expect(firstRender('index.html', '<head><script src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rd, { size: sized(home), app: 'realworld' }).problems).toEqual([]);
    expect(firstRender('article.html', '<head><script src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rd, { size: sized(4100), app: 'realworld' }).problems).toEqual([`draw script assets/p-draw-AbCd_-12.js of 4100 B gzip (cap ${article} B)`]);
    const drawn = (page: string, draw: number) => ({ ...big, page, draw, problems: [] });
    expect(checkCaps('realworld', [drawn('index.html', home), drawn('article.html', article)], {})).toEqual([]);
    expect(checkCaps('realworld', [drawn('index.html', home + 1), drawn('article.html', article + 1)], {})).toEqual([
      { app: 'realworld', what: 'index.html draw script', bytes: home + 1, cap: home },
      { app: 'realworld', what: 'article.html draw script', bytes: article + 1, cap: article },
    ]);
    // a second one, one beside a render script, a blocking head script that is no draw script
    const two = firstRender('p.html', '<head><script src="/assets/p-draw-AbCd_-12.js"></script><script src="/assets/q-draw-AbCd_-13.js"></script><script src="/assets/head.js"></script></head><body><script>r</script></body>', manifest, rd, { size });
    expect(two.problems).toEqual([
      'classic blocking <script src="/assets/q-draw-AbCd_-13.js">', 'classic blocking <script src="/assets/head.js">',
      'a render script beside a draw script (the draw script requests the first-render file)', '3 script files before first render (at most 2)',
    ]);
    // a draw page's head file (CONTRACT.md "Draw pass" 12): classic and blocking, beside a draw script, one; its own
    // cap; not one of the files (the early code an inline script held); without a draw script, a blocking head script
    const hf: Record<string, string> = { ...fs, 'assets/p-head-AbCd_-14.js': 'hh', 'assets/q-head-AbCd_-15.js': 'h' }, rh = (f: string) => (hf[f] === undefined ? undefined : new TextEncoder().encode(hf[f]));
    const head = firstRender('index.html', '<head><script src="/assets/p-head-AbCd_-14.js"></script><script async src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rh, { size, app: 'realworld' });
    expect([head.files.map((f) => f.kind), head.problems, head.early, head.paint]).toEqual([["early", "draw"], [], 20, 60]);
    expect(firstRender('p.html', '<head><script src="/assets/p-head-AbCd_-14.js"></script><script src="/assets/q-head-AbCd_-15.js"></script><script async src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rh, { size }).problems).toEqual(['classic blocking <script src="/assets/q-head-AbCd_-15.js">']);
    expect(firstRender('p.html', '<head><script src="/assets/p-head-AbCd_-14.js"></script></head><body></body>', manifest, rh, { size }).problems).toEqual(['classic blocking <script src="/assets/p-head-AbCd_-14.js">']);
    const hcap = earlyCap('realworld', 'index.html');
    expect(firstRender('index.html', '<head><script src="/assets/p-head-AbCd_-14.js"></script><script async src="/assets/p-draw-AbCd_-12.js"></script></head><body></body>', manifest, rh, { size: (b) => (b.length == 2 ? hcap + 1 : 1), app: 'realworld' }).problems).toEqual([`head file assets/p-head-AbCd_-14.js of ${hcap + 1} B gzip (cap ${hcap} B)`]);
    expect(checkCaps('realworld', [{ ...drawn('index.html', 1), early: hcap + 1 }], {})).toEqual([{ app: 'realworld', what: 'index.html head file', bytes: hcap + 1, cap: hcap }]);
    // without a draw script, the first render runs before the first paint
    const none = firstRender('p.html', '<head><script>ab</script></head><body><script src="/assets/head.js"></script></body>', manifest, rd, { size });
    expect(none.paint).toBe(none.total);
  });

  it('checks the caps', () => {
    const page = (name: string, total: number, inline: number[] = []) => ({ page: name, files: [], inline: inline.map((raw) => ({ raw, gzip: 0 })), total, paint: total, raw: 0, missing: [], problems: [] });
    const home = CAPS.firstRender.realworld!['index.html']!, weather = CAPS.firstRender.weather!['index.html']!;
    expect(checkCaps('realworld', [page('index.html', home), page('other.html', 99999)], { 'a.js': 69632 })).toEqual([]);
    expect(checkCaps('realworld', [page('index.html', home + 1, [801])], { 'a.js': 69633 })).toEqual([
      { app: 'realworld', what: 'index.html before first render', bytes: home + 1, cap: home },
      { app: 'realworld', what: 'index.html inline script (raw)', bytes: 801, cap: 800 },
      { app: 'realworld', what: 'a.js', bytes: 69633, cap: 69632 },
    ]);
    expect(checkCaps('weather', [page('index.html', weather + 1)], {})).toEqual([{ app: 'weather', what: 'index.html before first render', bytes: weather + 1, cap: weather }]);
    expect(checkCaps('other', [page('index.html', 1e6)], { 'a.js': 1e6 })).toEqual([]);
  });

  it('gzips at level 9', () => {
    expect(gzip9('a'.repeat(1000))).toBeLessThan(40);
  });
});

describe('caps: the module table', () => {
  it('decodes source map mappings', () => {
    // "AAAA,EAAC,GCAA;ICAA": line 0: col 0 src 0, col 2 src 0, col 5 src 1; line 1: col 4 src 2
    expect(decodeMappings('AAAA,EAAC,GCAA;ICAA')).toEqual([[[0, 0], [2, 0], [5, 1]], [[4, 2]]]);
    expect(decodeMappings(';A')).toEqual([[], [[0, undefined]]]);
    // a negative delta: back to source 0 (D = -1)
    expect(decodeMappings('AAAA,CCAA,CDAA')).toEqual([[[0, 0], [1, 1], [2, 0]]]);
  });

  it('shares a file\'s bytes among its sources by characters', () => {
    // 10 characters, source a on 0-3, b on 4-9
    const shares = attribute('0123456789', { sources: ['a', 'b'], mappings: 'AAAA,ICAA' }, 100);
    expect(shares.get('a')).toBeCloseTo(40);
    expect(shares.get('b')).toBeCloseTo(60);
    // a leading unmapped run and a second line (its newline counts with the first)
    const two = attribute('xxab\ncd', { sources: ['a'], mappings: 'EAAA;' }, 70);
    expect(two.get(null)).toBeCloseTo(40);
    expect(two.get('a')).toBeCloseTo(30);
  });

  it('groups sources', () => {
    expect(moduleGroup('dist/next/rt/list.js')).toBe('rt list');
    expect(moduleGroup('src/next/rt/req-token.ts')).toBe('rt req-token');
    expect(moduleGroup('dist/shared/paths.js')).toBe('shared paths');
    expect(moduleGroup('dist/runtime/app.js')).toBe('main runtime/app');
    expect(moduleGroup('dist/swap.js')).toBe('main swap');
    expect(moduleGroup('packages/sinter-markdown/dist/index.js')).toBe('package sinter-markdown');
    expect(moduleGroup('examples/x/node_modules/@scope/lib/a.js')).toBe('dependency @scope/lib');
    expect(moduleGroup('index.html', true)).toBe('page code index.html');
    expect(moduleGroup('src/app.js', true)).toBe('app code src/app.js');
    expect(moduleGroup(null)).toBe('(unmapped)');
    expect(mixesRenderers(['rt list', 'main runtime/app'])).toBe(true);
    expect(mixesRenderers(['rt list', 'shared paths', 'page code index.html'])).toBe(false);
    // memo() is no renderer: sinter-markdown's parser imports it beside the rt modules (the article's chunk)
    expect(moduleGroup('dist/memo.js')).toBe('helper memo');
    expect(mixesRenderers(['rt list', 'helper memo', 'shared memo-key'])).toBe(false);
  });

  it('a helper module imports nothing but src/shared/', () => {
    const code = readFileSync('src/memo.ts', 'utf8');
    const specs = [...code.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2]);
    expect(specs.length).toBeGreaterThan(0);
    for (const s of specs) expect(s).toMatch(/^\.\/shared\//);
  });
});
