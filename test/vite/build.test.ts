// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createLogger, createServer, preview } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const root = resolve(__dirname, '../fixtures/vite-app');
const src = resolve(__dirname, '../../src');
const out = mkdtempSync(join(tmpdir(), 'sinter-vite-'));
afterAll(() => { if (!process.env.KEEP) rmSync(out, { recursive: true, force: true }); else console.log(out); });

const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];

/** the page's classic scripts, in the head: the runtime every page shares (`sn-rt-c-…`) and the page's own (`<page>-c-…`) */
function scripts(html: string, dir: string, page = 'index') {
  const shared = /<script src="\/assets\/(sn-rt-c-[\w-]{8}\.js)" data-sn-rt><\/script>/.exec(html);
  const own = new RegExp(`<script src="/assets/(${page}-c-[\\w-]{8}\\.js)"( async fetchpriority="high")? data-sn-page></script>`).exec(html);
  const read = (m: RegExpExecArray | null) => (m ? readFileSync(join(dir, 'assets', m[1]!), 'utf8') : '');
  return { shared, own, sharedCode: read(shared), ownCode: read(own) };
}

/** every script a build wrote */
const allJs = (dir: string) => readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n');

async function run(outDir: string) {
  return build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir, emptyOutDir: true, minify: false } });
}

test('builds a page: rewritten HTML, page module, helpers, namespace members and called actions', async () => {
  await run(out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  // no directive is left; in the head, the shared runtime then the page's script, classic: no module, nothing preloaded
  const h = scripts(html, out);
  expect(h.shared).not.toBeNull();
  expect(h.own).not.toBeNull();
  expect(h.shared!.index).toBeLessThan(h.own!.index);
  expect(h.own!.index).toBeLessThan(html.indexOf('</head>'));
  expect(html).not.toMatch(/<script type="module"|<link rel="modulepreload"/);
  // (what stays: the scripts' marks, and the mark of an element with a click handler, which the runtime holds a click on until it is bound)
  expect(html).toContain('<button data-sn="3" data-sn-click="">Greet</button>');
  expect(html.replace(/ data-sn-(rt|page)>/g, '>').replace(/ data-sn-click=""/g, '')).not.toContain('data-sn-');
  expect(html).not.toContain('blocking=');
  expect(html).not.toContain('sn-resource');
  // `head: 'block'` (the default): the page's script holds the parser, the body renders as it is parsed
  expect(h.own![2]).toBeUndefined();
  const js = allJs(out);
  expect(js).toContain('People');
  expect(js).toContain('toUpperCase');
  expect(js).toContain('X-Sinter');
  expect(js).toContain('hello from the actions module');
  expect(js).not.toContain('never called');
  expect(js).not.toContain('tree-shaken');
  expect(js).not.toMatch(/(^|[^.\w$])eval\(|new Function\(/);
});

test('`<html data-sn-prefetch="off">`: the page is in neither the next-page module nor the rules', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original.replace(/<html([^>]*)>/, '<html$1 data-sn-prefetch="off">'));
  try {
    const dir = join(out, 'off');
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    expect(html).not.toContain('speculationrules');
    // the app's only page is left out: no page to describe, no next-page module
    expect(readdirSync(join(dir, 'assets')).map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n')).not.toContain('"/index.html"');
    expect(html).not.toContain('data-sn-prefetch');
  } finally {
    writeFileSync(page, original);
  }
});

test('embedded data: `sinter-embed.json` lists each placeholder with its `data-sn` id and the request a server makes for it', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original
    .replace('<head><title>app</title></head>', '<head><title>app</title><script type="application/json" data-sn-resource="people"></script><script type="application/json" data-sn-resource="person"></script></head>')
    .replace('<sn-resource name="people"', '<sn-resource name="person" src="/api/people/{$url.id}?full=1" when="$url.id"></sn-resource><p data-sn-text="person.name"></p>\n  <sn-resource name="people"'));
  try {
    const dir = join(out, 'embed');
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    const manifest = JSON.parse(readFileSync(join(dir, 'sinter-embed.json'), 'utf8'));
    expect(manifest.version).toBe(2);
    expect(manifest.pages).toHaveLength(1);
    const p = manifest.pages[0];
    expect(p.file).toBe('index.html');
    expect(p.paths).toEqual(['/', '/index.html']);
    const people = p.data.find((d: { resource: string }) => d.resource === 'people');
    const person = p.data.find((d: { resource: string }) => d.resource === 'person');
    expect(people.src).toEqual(['/api/people']);
    expect(person).toMatchObject({ src: ['/api/people/', { url: 'id' }, '?full=1'], when: { url: 'id' } });
    // the ids are the ones in the built HTML
    for (const d of p.data) expect(html).toContain(`<script type="application/json" data-sn="${d.id}"></script>`);
    // and as types, for embed<Build>() (@tiaforge-ui/sinter/server): both requests are described
    const types = readFileSync(join(dir, 'sinter-embed.d.ts'), 'utf8');
    expect(types).toContain('export interface Build {');
    expect(types).toMatch(/"index\.html": \{ ("people": true; "person": true;|"person": true; "people": true;) \};/);
  } finally {
    writeFileSync(page, original);
  }
  // without placeholders, no file
  await run(join(out, 'no-embed'));
  expect(readdirSync(join(out, 'no-embed'))).not.toContain('sinter-embed.json');
});

test('`embed: true`: placeholders for the resources only the URL decides, in the head before the scripts; those are not preloaded; `early="off"` and state-dependent ones keep the browser\'s request', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original.replace('<sn-resource name="people"', `<sn-resource name="person" src="/api/people/{$url.id}" when="$url.id && $url.tab != 'off'"></sn-resource><p data-sn-text="person.name"></p>
  <sn-resource name="me" src="/api/me" early="off"></sn-resource><p data-sn-text="me.name"></p>
  <sn-resource name="people"`).replace('<div data-sn-state="{ q: \'\' }">', `<div data-sn-state="{ q: '' }"><sn-resource name="found" src="/api/find?q={q}" key="id"></sn-resource><i data-sn-text="found.length"></i>`));
  try {
    const plain = join(out, 'embed-off');
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: plain, emptyOutDir: true, minify: false }, plugins: [sinter()] });
    // the fixture's config adds a header (`header('X-Sinter', '1')`): a request preloaded without it would only be
    // sent again with it, so nothing is preloaded (test/vite/early-middleware.test.ts)
    const plainHtml = readFileSync(join(plain, 'index.html'), 'utf8');
    expect(plainHtml).not.toContain('rel="preload" as="fetch"');
    expect(readdirSync(plain)).not.toContain('sinter-embed.json');
    const dir = join(out, 'embed-on');
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter({ embed: true })] });
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    const { pages: [p] } = JSON.parse(readFileSync(join(dir, 'sinter-embed.json'), 'utf8'));
    const by = Object.fromEntries(p.data.map((d: { resource: string }) => [d.resource, d]));
    expect(Object.keys(by).sort()).toEqual(['people', 'person']);
    expect(by.people.src).toEqual(['/api/people']);
    expect(by.person).toMatchObject({ src: ['/api/people/', { url: 'id' }], when: { and: [{ url: 'id' }, { url: 'tab', ne: 'off' }] } });
    // the data comes with the page: no preload for it
    expect(html).not.toContain('href="/api/people"');
    // in the head after Vite's tags (the stylesheets), before the scripts, which read them as they run
    const head = html.slice(0, html.indexOf('</head>'));
    const last = head.lastIndexOf('<link'), first = head.indexOf('<script src=');
    expect(first).toBeGreaterThan(0);
    for (const d of p.data) {
      const at = head.indexOf(`<script type="application/json" data-sn="${d.id}"></script>`);
      expect(at).toBeGreaterThan(last);
      expect(at).toBeLessThan(first);
    }
  } finally {
    writeFileSync(page, original);
  }
});

test('`delivery: \'header\'`: a rules file at the site root, no inline script; `vite preview` sends the header and its type', async () => {
  const dir = join(out, 'header');
  const config = { root, logLevel: 'silent' as const, resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter({ prefetch: { html: { prerender: true, delivery: 'header' } } })] };
  await build(config);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('speculationrules');
  expect(JSON.parse(readFileSync(join(dir, 'speculation-rules.json'), 'utf8')).prerender[0].where.and[0].href_matches).toEqual(['/\\?*#*', '/index.html\\?*#*']);
  const server = await preview({ ...config, preview: { port: 0, host: '127.0.0.1' } });
  try {
    const url = server.resolvedUrls!.local[0]!;
    const page = await fetch(url, { headers: { Accept: 'text/html' } });
    expect(page.headers.get('speculation-rules')).toBe('"/speculation-rules.json"');
    const rules = await fetch(new URL('speculation-rules.json', url));
    expect(rules.headers.get('content-type')).toBe('application/speculationrules+json');
  } finally {
    await server.close();
  }
});

test('a page that uses data-sn-transition gets the morph in its scripts; others do not', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  await run(out);
  expect(allJs(out)).not.toContain('sn:vt');
  // (a document of one flight: its roots bound once it is parsed, no observer of the parser, lean/vite.ts `FLIGHT`)
  expect(allJs(out)).not.toContain('MutationObserver');
  writeFileSync(page, original.replace('<input data-sn-model="q">', '<input data-sn-model="q"><h2 data-sn-transition="\'people\'">People</h2>'));
  try {
    const dir = join(out, 'hold');
    await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false } });
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    // the page's script renders as the parser goes: nothing to hold, no script of sinter's but the two
    const h = scripts(html, dir);
    expect(h.sharedCode + h.ownCode).toContain('sn:vt');
    // (a name the markup holds: nothing to bind before the reveal, still no observer)
    expect(h.sharedCode + h.ownCode).not.toContain('MutationObserver');
    expect(html.match(/<script src=/g)).toHaveLength(2);
    expect(readdirSync(join(dir, 'assets')).filter((f) => /-head-|^sinter-(hold|paint)-/.test(f))).toEqual([]);
    // a name a binding writes: that root is bound at the reveal, while the document may still be parsing (rt.ts
    // `morphNow`), so its roots are bound as the parser passes them however small the document
    writeFileSync(page, original.replace('<input data-sn-model="q">', '<input data-sn-model="q"><h2 data-sn-transition="\'people-\' + q">People</h2>'));
    const named = join(out, 'named');
    await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: named, emptyOutDir: true, minify: false } });
    const n = scripts(readFileSync(join(named, 'index.html'), 'utf8'), named);
    expect(n.sharedCode + n.ownCode).toContain('MutationObserver');
    // a parser-blocking script of the app's in the body holds the parse (and DOMContentLoaded) while what is above it
    // can paint: bound as the parser passes it too
    writeFileSync(page, original.replace('</body>', '<script src="/blocking.js"></script>\n</body>'));
    const held = join(out, 'held');
    await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: held, emptyOutDir: true, minify: false } });
    const b = scripts(readFileSync(join(held, 'index.html'), 'utf8'), held);
    expect(b.sharedCode + b.ownCode).toContain('MutationObserver');
  } finally {
    writeFileSync(page, original);
  }
});

test('by default every page carries inline rules for the app\'s paths; `prefetch: { html: false }`: neither rules nor file', async () => {
  await run(out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const rules = JSON.parse(/<script type="speculationrules">(.*?)<\/script>/.exec(html)![1]!);
  expect(rules.prefetch[0].where.and[0].href_matches).toEqual(['/\\?*#*', '/index.html\\?*#*']);
  expect(readdirSync(out)).not.toContain('speculation-rules.json');
  const dir = join(out, 'no-speculation');
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter({ prefetch: { html: false } })] });
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('speculationrules');
  expect(readdirSync(dir)).not.toContain('speculation-rules.json');
  // `prefetch: false` turns off both, as `<html data-sn-prefetch="off">` does for a page; `data: false` keeps the rules
  const off = join(out, 'no-prefetch'), noData = join(out, 'no-data');
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: off, emptyOutDir: true, minify: false }, plugins: [sinter({ prefetch: false })] });
  expect(readFileSync(join(off, 'index.html'), 'utf8')).not.toContain('speculationrules');
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: noData, emptyOutDir: true, minify: false }, plugins: [sinter({ prefetch: { data: false } })] });
  expect(readFileSync(join(noData, 'index.html'), 'utf8')).toContain('speculationrules');
});

test('the renamed options fail naming the new form', () => {
  expect(() => sinter({ prefetch: { page: 'prerender' } } as never)).toThrow('sinter({ prefetch }): no option `page`; it takes `data` and `html`');
  expect(() => sinter({ firstPaint: { budget: 1 } } as never)).toThrow("sinter({ firstPaint }) is gone: each page renders from one script of its own, in the head, as the parser passes its elements (no separate early script); `head: 'async'` loads it without holding the parser");
  expect(() => sinter({ lean: true } as never)).toThrow('sinter({ lean }) is gone');
  expect(() => sinter({ head: 'defer' } as never)).toThrow("sinter({ head }): takes `'block'` or `'async'`, not \"defer\"");
  expect(() => sinter({ speculation: 'prerender' } as never)).toThrow('sinter({ speculation }) is renamed to `prefetch: { html: { prerender: true } }`');
  // one spelling of prerendering: the object's `prerender`, where a value the build decides per page has room
  expect(() => sinter({ prefetch: { html: 'prerender' } } as never)).toThrow("sinter({ prefetch: { html: 'prerender' } }) is renamed to `html: { prerender: true }`");
  expect(() => sinter({ prefetch: { html: 'eager' } } as never)).toThrow('sinter({ prefetch: { html } }): takes `true`, `false` or `{ prerender, delivery }`, not "eager"');
  expect(() => sinter({ speculation: 'prefetch' } as never)).toThrow('sinter({ speculation }) is renamed to `prefetch: { html: true }`');
  // `html` no longer repeats the option's name: `true`, and `prerender: true` in the object
  expect(() => sinter({ prefetch: { html: 'prefetch' } } as never)).toThrow("sinter({ prefetch: { html: 'prefetch' } }) is renamed to `html: true`");
  expect(() => sinter({ prefetch: { html: { mode: 'prerender', delivery: 'header' } } } as never)).toThrow("is renamed to `html: { prerender: true, delivery: 'header' }`");
  expect(() => sinter({ prefetch: { html: { delivry: 'header' } } } as never)).toThrow('sinter({ prefetch: { html } }): no option `delivry`; it takes `prerender` and `delivery`');
  expect(() => sinter({ earlyBudget: 20000 } as never)).toThrow('sinter({ earlyBudget }) is gone');
  expect(() => sinter({ typechek: true } as never)).toThrow('sinter({ typechek }) is not an option. Did you mean `typecheck`?');
  expect(() => sinter({ fonts: true } as never)).toThrow('sinter({ fonts }): takes `false` or `{ bundle, preload }`, not true');
  expect(() => sinter({ fonts: false })).not.toThrow();
  // `inline` bundled a CSS file, it inlined nothing: `bundle`, and off is `fonts: false` as for the other features
  expect(() => sinter({ fonts: { inline: false } } as never)).toThrow("sinter({ fonts: { inline } }) is renamed to `fonts: false`: the build bundles Google Fonts' stylesheets as CSS files, it inlines nothing");
  expect(() => sinter({ fonts: { inline: false, preload: ['Inter'] } } as never)).toThrow('sinter({ fonts: { inline } }) is renamed to `fonts: { bundle: false, preload }`');
  expect(() => sinter({ fonts: { inline: true } } as never)).toThrow("is renamed to `fonts: { bundle }`: the build bundles Google Fonts' stylesheets as CSS files, it inlines nothing (`bundle: true` is the default: leave it out)");
  expect(() => sinter({ fonts: { preloads: [] } } as never)).toThrow('sinter({ fonts }): no option `preloads`');
  expect(() => sinter({ images: { width: [1] } } as never)).toThrow('sinter({ images }): no option `width`');
  expect(() => sinter({ components: ['@acme/ui'] } as never)).toThrow('sinter({ components }) is renamed to `libraries`');
});

test('a renamed export of the package fails the build naming the new one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sinter-retired-export-'));
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>t</title><script type="module" src="./main.js"></script></head><body data-sn-state="{ n: 1 }"><p data-sn-text="n"></p></body></html>');
    writeFileSync(join(dir, 'main.js'), "import { clearPersisted } from '@tiaforge-ui/sinter';\ndocument.addEventListener('signed-out', () => clearPersisted());\n");
    await expect(build({ root: dir, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: join(dir, 'dist'), emptyOutDir: true } }))
      .rejects.toThrow('main.js: `clearPersisted()` is renamed to `clearStored()`');
    writeFileSync(join(dir, 'main.js'), "import { Component } from '@tiaforge-ui/sinter/components';\nconsole.log(Component);\n");
    await expect(build({ root: dir, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: join(dir, 'dist'), emptyOutDir: true } }))
      .rejects.toThrow('main.js: `@tiaforge-ui/sinter/components` is gone: a component\'s script extends its base from its own HTML');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** a logger that keeps the info lines, for the build's hints */
function infoLogger() {
  const lines: string[] = [], logger = createLogger('silent');
  logger.info = (m: string) => { lines.push(m); };
  return { lines, logger };
}

test('the build names the CSP keyword only for pages without a CSP <meta>', async () => {
  const { lines, logger } = infoLogger();
  await build({ root, customLogger: logger, resolve: { alias }, build: { outDir: join(out, 'hint'), emptyOutDir: true, minify: false }, plugins: [sinter()] });
  const hint = lines.find((l) => l.includes('Speculation Rules'));
  expect(hint).toMatch(/nothing to do without a CSP; a CSP sent as a response header must allow them: add 'inline-speculation-rules'/);
  expect(hint).not.toMatch(/by a response header, needs no CSP change/);
});

test('a CSP the page declares in a <meta> gets the inline rules\' hash', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original.replace(/<head>/, `<head>\n  <meta http-equiv="Content-Security-Policy" content="script-src 'self'">`));
  try {
    const dir = join(out, 'csp-meta');
    const { lines, logger } = infoLogger();
    await build({ root, customLogger: logger, resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
    // the hash is in the page: nothing for anyone to add
    expect(lines.some((l) => l.includes('Speculation Rules'))).toBe(false);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    const json = /<script type="speculationrules">(.*?)<\/script>/.exec(html)![1]!;
    const hash = `sha256-${createHash('sha256').update(json).digest('base64')}`;
    expect(/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)![1]).toBe(`script-src 'self' '${hash}'`);
  } finally {
    writeFileSync(page, original);
  }
});

test('a CSP header with a nonce: Vite\'s html.cspNonce puts it on the inline rules, in build and dev', async () => {
  const dir = join(out, 'csp-nonce');
  await build({ root, logLevel: 'silent', resolve: { alias }, html: { cspNonce: 'NONCE' }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).toMatch(/<script type="speculationrules" nonce="NONCE">/);
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, html: { cspNonce: 'NONCE' }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter()] });
  try {
    const html = await server.transformIndexHtml('/index.html', readFileSync(join(root, 'index.html'), 'utf8'));
    expect(html).toMatch(/<script type="speculationrules" nonce="NONCE">/);
  } finally {
    await server.close();
  }
});

test('compile errors fail the build with the diagnostic', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original.replace('data-sn-model="q"', 'data-sn-modle="q"'));
  try {
    await expect(run(join(out, 'bad'))).rejects.toThrow(/SN101 unknown-attribute: `data-sn-modle` is not a sinter attribute. Did you mean `data-sn-model`\?/);
  } finally {
    writeFileSync(page, original);
  }
});

test('typecheck: type errors fail `vite build` with SN208', async () => {
  const page = join(root, 'index.html');
  const original = readFileSync(page, 'utf8');
  writeFileSync(page, original.replace('</body>', '<p data-sn-text="(1).nope"></p></body>'));
  try {
    await expect(build({
      root, logLevel: 'silent', plugins: [sinter({ typecheck: true })], resolve: { alias },
      build: { outDir: join(out, 'typecheck'), emptyOutDir: true, minify: false },
    })).rejects.toThrow(/SN208 type-error: Property 'nope' does not exist on type '1'/);
  } finally {
    writeFileSync(page, original);
    rmSync(join(root, '.sinter'), { recursive: true, force: true });
  }
});

test('classic scripts: the page\'s over a runtime every page shares, nothing imported; the app\'s early module runs first', async () => {
  const dir = join(out, 'classic');
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const h = scripts(html, dir);
  // classic scripts, nothing imported, nothing requested for them ahead of their tags
  for (const code of [h.sharedCode, h.ownCode]) {
    expect(code).not.toMatch(/^\s*(import|export)\s/m);
    expect(code).not.toMatch(/\bimport\(/);
  }
  expect(html.slice(0, h.shared!.index)).not.toMatch(/rel="(module)?preload"[^>]*\.js"/);
  // the shared one: the runtime, on its global; the page's: its bindings and helpers, over that global
  expect(h.sharedCode).toMatch(/^var __snrt\b/m);
  expect(h.ownCode).toMatch(/\}\)\(__snrt\);\s*$/);
  expect(h.ownCode).toContain('People');
  expect(h.ownCode).toContain('toUpperCase');
  expect(h.sharedCode).not.toContain('People');
  // the app's early module (src/sinter.early.js) runs before anything renders
  expect(h.sharedCode + h.ownCode).toMatch(/dataset\.early\s*=\s*["'`]yes["'`]/);
  // `head: 'async'`: the page's script does not hold the parser
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: join(dir, 'async'), emptyOutDir: true, minify: false }, plugins: [sinter({ head: 'async' })] });
  expect(scripts(readFileSync(join(dir, 'async', 'index.html'), 'utf8'), join(dir, 'async')).own![2]).toBe(' async fetchpriority="high"');
});

test('a binding that checks a URL: the check is in the page\'s scripts once (a build of one page: one script)', async () => {
  const file = join(root, 'shared.html');
  writeFileSync(file, '<!doctype html><html><head><title>x</title></head><body data-sn-state="{ to: \'/a\' }" data-sn-persist="nav"><a data-sn-attr="{href: to}">a</a><sn-resource name="people" src="/api/people" key="id"></sn-resource><p data-sn-text="people.length"></p></body></html>');
  const dir = join(out, 'url-check');
  try {
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false, rollupOptions: { input: file } }, plugins: [sinter()] });
  } finally { rmSync(file, { force: true }); }
  // a page with a fixed path is a directory's index (shared.html at /shared/)
  const h = scripts(readFileSync(join(dir, 'shared/index.html'), 'utf8'), dir, 'shared');
  const check = '(javascript|vbscript|data)';
  expect((h.sharedCode + h.ownCode).split(check)).toHaveLength(2);
});

test('a dynamic import in the app\'s modules: a classic script loaded when asked for, without a deprecated-option warning', async () => {
  const config = join(root, 'src', 'sinter.config.js'), lazy = join(root, 'src', 'config-lazy.js');
  const original = readFileSync(config, 'utf8');
  writeFileSync(lazy, "export const lazyMark = 'lazy-config-module';\n");
  writeFileSync(config, original + "import('./config-lazy.js').then((m) => { document.documentElement.dataset.lazy = m.lazyMark; });\n");
  const said: string[] = [];
  const keep = { warn: console.warn, log: console.log, err: process.stderr.write, out: process.stdout.write };
  console.warn = (...a: unknown[]) => { said.push(a.join(' ')); };
  console.log = (...a: unknown[]) => { said.push(a.join(' ')); };
  process.stderr.write = ((c: string | Uint8Array) => { said.push(String(c)); return true; }) as never;
  process.stdout.write = ((c: string | Uint8Array) => { said.push(String(c)); return true; }) as never;
  const dir = join(out, 'dynamic');
  try {
    await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter()] });
  } finally {
    Object.assign(console, { warn: keep.warn, log: keep.log });
    process.stderr.write = keep.err; process.stdout.write = keep.out;
    writeFileSync(config, original);
    rmSync(lazy, { force: true });
  }
  const h = scripts(readFileSync(join(dir, 'index.html'), 'utf8'), dir);
  // the page's script loads it (`__snLd`), a classic script of its own
  expect(h.ownCode).not.toContain('lazy-config-module');
  expect(h.ownCode).toContain('__snLd(');
  expect(h.ownCode).not.toMatch(/\bimport\(/);
  const file = readdirSync(join(dir, 'assets')).find((f) => /^config-lazy-c-[\w-]{8}\.js$/.test(f));
  expect(file).toBeDefined();
  expect(readFileSync(join(dir, 'assets', file!), 'utf8')).toContain('lazy-config-module');
  expect(said.join('\n')).not.toMatch(/inlineDynamicImports|codeSplitting/);
});

test('the dev server: the page module, no early script', async () => {
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter()] });
  try {
    const html = await server.transformIndexHtml('/index.html', readFileSync(join(root, 'index.html'), 'utf8'));
    expect(html).toContain('<script type="module" src="/@sinter/index.html.js"></script>');
    expect(html).not.toContain('/@sinter/early/');
    expect(html).not.toContain('blocking=');
  } finally {
    await server.close();
  }
});

test('source maps in the dev server: the page module maps its expressions to the HTML', async () => {
  const devAlias = [{ find: '@tiaforge-ui/sinter/runtime/dev', replacement: `${src}/dev.ts` }, ...alias];
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias: devAlias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter()] });
  try {
    await server.transformIndexHtml('/index.html', readFileSync(join(root, 'index.html'), 'utf8'));
    const r = await server.transformRequest('/@sinter/index.html.js');
    const map = r?.map as { sources?: string[]; mappings: string } | null | undefined;
    expect(map?.sources).toContain(join(root, 'index.html'));
    expect(map?.mappings).toMatch(/[A-Za-z]/);
  } finally {
    await server.close();
  }
});

test('source maps in a build with build.sourcemap: the page bundle\'s map lists the HTML', async () => {
  const dir = join(out, 'sourcemap');
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false, sourcemap: true } });
  const maps = readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js.map')).map((f) => JSON.parse(readFileSync(join(dir, 'assets', f), 'utf8')) as { sources: string[] });
  expect(maps.some((m) => m.sources.some((s) => s.endsWith('index.html')))).toBe(true);
});

const i18nRoot = resolve(__dirname, '../fixtures/vite-i18n');
const i18nAlias = [{ find: /^@tiaforge-ui\/sinter\/messages\/(.+)$/, replacement: `${src}/messages/$1.ts` }, ...alias.slice(0, -1), { find: /^@tiaforge-ui\/sinter\/messages$/, replacement: `${src}/messages.ts` }, alias.at(-1)!];

test('messages without localePrefix: the build is in the base language, its text in the HTML; no picker, no language file', async () => {
  const dir = join(out, 'i18n');
  await build({ root: i18nRoot, logLevel: 'silent', resolve: { alias: i18nAlias }, build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [sinter({ typecheck: true })] });
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  // the base language's text, written as text (nothing hidden, nothing marked), `$locale` the base, the page's own lang
  expect(html).toContain('<h1>People</h1>');
  expect(html).toContain('<p>Hello Ada</p>');
  expect(html).toContain('<p>en</p>');
  expect(html).not.toMatch(/data-sn-m|data-sn-i18n|blocking=/);
  // the message the config module calls is written into the page, in the base language: nothing is loaded
  // nothing left to run: the page ships no script (the config module's messages with it)
  expect(html).not.toMatch(/<script(?! type="speculationrules")/);
  const files = readdirSync(join(dir, 'assets'));
  expect(files.filter((f) => /-(en|de)-/.test(f))).toEqual([]);
  const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n');
  expect(js).not.toMatch(/Leute|Tschüss|sinter i18n|await ready\(\)/);
  // the app's modules are typed: generated declarations for `m`
  const dts = readFileSync(join(i18nRoot, 'src/sinter.namespaces.d.ts'), 'utf8');
  expect(dts).toContain("declare module '@tiaforge-ui/sinter/messages' {\n  interface Entries {");
  expect(dts).toContain('"hello": (args: { "name": string | number }) => string');
});

test('messages without localePrefix: a page whose markup has no `m` gets the messages its modules call, in the base language', async () => {
  const dir = join(out, 'i18n-other');
  await build({ root: i18nRoot, logLevel: 'silent', resolve: { alias: i18nAlias }, build: { outDir: dir, emptyOutDir: true, minify: false, rollupOptions: { input: join(i18nRoot, 'other.html') } }, plugins: [sinter({ typecheck: true })] });
  const html = readFileSync(join(dir, 'other/index.html'), 'utf8');
  // the helper's only_en and the config module's bye; nothing the other page's markup calls
  expect(html).toContain('<script type="application/json" data-sn-ns="m" lang="en">{"bye":"Bye","only_en":"Only in English"}</script>');
  expect(html).not.toMatch(/data-sn-i18n|People/);
});

test('messages without localePrefix: `$locale` is the page\'s one language, and writing it is SN203', async () => {
  const page = join(i18nRoot, 'index.html'), p0 = readFileSync(page, 'utf8');
  try {
    writeFileSync(page, p0.replace('<p data-sn-text="$locale"></p>', '<button data-sn-on-click="$locale = \'de\'">de</button>'));
    await expect(build({ root: i18nRoot, logLevel: 'silent', resolve: { alias: i18nAlias }, build: { outDir: join(out, 'i18n-203'), emptyOutDir: true }, plugins: [sinter({ typecheck: false })] }))
      .rejects.toThrow(/SN203.*`\$locale` is this page's language \(`en`, the messages' base\): a page has one language, chosen at build/s);
  } finally {
    writeFileSync(page, p0);
  }
});

test('messages: unknown keys, wrong parameters and `m[key]` in a module fail the build', async () => {
  const page = join(i18nRoot, 'index.html'), mod = join(i18nRoot, 'src/bye.js');
  const [p0, m0] = [readFileSync(page, 'utf8'), readFileSync(mod, 'utf8')];
  const run = () => build({ root: i18nRoot, logLevel: 'silent', resolve: { alias: i18nAlias }, build: { outDir: join(out, 'i18n-bad'), emptyOutDir: true }, plugins: [sinter({ typecheck: true })] });
  try {
    writeFileSync(page, p0.replace('m.title()', 'm.titel()'));
    await expect(run()).rejects.toThrow(/SN206.*`m\.titel` is not exported/s);
    writeFileSync(page, p0.replace('m.hello({ name: who })', 'm.hello({ nom: who })'));
    await expect(run()).rejects.toThrow(/SN208.*'nom' does not exist/s);
    writeFileSync(page, p0);
    writeFileSync(mod, m0.replace('m.bye()', "m['bye']()"));
    await expect(run()).rejects.toThrow(/bye\.js:3:\d+: `m\[…\]`/);
  } finally {
    writeFileSync(page, p0);
    writeFileSync(mod, m0);
    rmSync(join(i18nRoot, '.sinter'), { recursive: true, force: true });
  }
});

test('an app without messages pays nothing: no i18n module, picker or language file in its build', async () => {
  const dir = join(out, 'no-i18n');
  await build({ root, logLevel: 'silent', resolve: { alias }, build: { outDir: dir, emptyOutDir: true }, plugins: [sinter()] });
  const files = readdirSync(join(dir, 'assets'));
  expect(files.filter((f) => /i18n|-(en|de)-/.test(f))).toEqual([]);
  const all = [readFileSync(join(dir, 'index.html'), 'utf8'), ...files.map((f) => readFileSync(join(dir, 'assets', f), 'utf8'))].join('\n');
  expect(all).not.toMatch(/sinter\.i18n|data-sn-i18n|await ready\(\)/);
});

test('strict: the build\'s warnings fail it after it has run, all of them; `allow` keeps a code a warning', async () => {
  // a link built at run time to a page that moved (SN521)
  const app = mkdtempSync(join(tmpdir(), 'sinter-strict-'));
  const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
  writeFileSync(join(app, 'list.html'), page('List', '<div data-sn-state="{ n: 1 }"><a data-sn-attr="{ href: \'/item.html?n=\' + n }">item</a><button data-sn-on-click="n++">+</button></div>'));
  writeFileSync(join(app, 'item.html'), page('Item', '<p>item</p>'));
  const quiet = { info: () => {}, warn: () => {}, warnOnce: () => {}, error: () => {}, clearScreen: () => {}, hasErrorLogged: () => false, hasWarned: false } as never;
  const run = (strict: NonNullable<Parameters<typeof sinter>[0]>['strict'], dir: string) => build({
    root: app, resolve: { alias }, customLogger: quiet, build: { outDir: join(out, dir), emptyOutDir: true, minify: false, rollupOptions: { input: [join(app, 'list.html'), join(app, 'item.html')] } },
    plugins: [sinter({ strict, typecheck: false })],
  });
  try {
    await expect(run(true, 'strict')).rejects.toThrow(/warning\(s\) fail the build in strict mode[\s\S]*sinter: warning SN521 redirected-link: list\.html builds a link to item\.html/);
    await run({ allow: { SN521: 'the test links to the file' } }, 'strict-allow');
  } finally { rmSync(app, { recursive: true, force: true }); }
  expect(() => sinter({ strict: { allow: { SN521: '' } } })).toThrow(/`allow.SN521` takes the reason/);
  expect(() => sinter({ strict: { allow: { SN999: 'x' } } })).toThrow(/`SN999` in `allow` is not a diagnostic code/);
});
