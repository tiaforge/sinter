// @vitest-environment node
// The CSP hashes of a built page's inline scripts and the outputs made from them (src/next/gen/csp.ts; task 1.17,
// docs/proposals/next-backend.md §3.3): which scripts a policy governs, a policy with the hashes added (never
// 'unsafe-inline'), a CSP <meta>, the app's _headers, csp.json, and the <meta> a page no policy governs the scripts of gets.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { autoPolicy, cspJson, governsScripts, headersCover, inlineHandler, inlineScripts, metaPolicies, pageHashes, pageUrls, rewritesOf, scriptHash, scriptOrigins, withAutoMeta, withHashes, withHeadersHashes, withMetaHashes, type CspPage } from '../../../src/next/gen/csp.js';

const sha = (s: string) => `sha256-${createHash('sha256').update(s).digest('base64')}`;

describe('the scripts a policy governs', () => {
  test('inline classic, module, speculation rules and import maps; not a file, data, a template type or a comment', () => {
    const html = `<head><script>a()</script><script type="module">b()</script><script type="speculationrules">{}</script>
<script type="importmap">{"imports":{}}</script><script src="/x.js"></script><script type="application/json" data-sn="1">{"x":1}</script>
<script type="text/x-template"><p></p></script><!-- <script>commented()</script> --><SCRIPT TYPE="text/javascript">c()</SCRIPT ></head>`;
    expect(inlineScripts(html)).toEqual(['a()', 'b()', '{}', '{"imports":{}}', 'c()']);
  });
  test('the hash is the browser\'s: sha256 of the text as written, UTF-8; one per distinct script; it changes with the script', () => {
    expect(scriptHash("alert('é')")).toBe(sha("alert('é')"));
    expect(pageHashes('<script>x()</script><p></p><script>x()</script><script>y()</script>')).toEqual([sha('x()'), sha('y()')]);
    expect(pageHashes('<script>x(1)</script>')).not.toEqual(pageHashes('<script>x(2)</script>'));
  });
});

describe('a policy with the hashes', () => {
  const H = ['sha256-A', 'sha256-B'];
  test('added to script-src and script-src-elem; the other directives as written', () => {
    expect(withHashes("default-src 'self'; script-src 'self' https://cdn.example; img-src *", H)).toBe("default-src 'self'; script-src 'self' https://cdn.example 'sha256-A' 'sha256-B'; img-src *");
    expect(withHashes("script-src 'self'; script-src-elem 'self'", H)).toBe("script-src 'self' 'sha256-A' 'sha256-B'; script-src-elem 'self' 'sha256-A' 'sha256-B'");
  });
  test('no script directive: a script-src copied from default-src; neither: the policy governs no script and stays', () => {
    expect(withHashes("default-src 'self' data:; img-src *", H)).toBe("default-src 'self' data:; img-src *; script-src 'self' data: 'sha256-A' 'sha256-B'");
    expect(withHashes("default-src 'none'", H)).toBe("default-src 'none'; script-src 'sha256-A' 'sha256-B'");
    expect(withHashes('img-src *', H)).toBe('img-src *');
  });
  test("'none' gives way; a hash already there is not repeated; a nonce or 'strict-dynamic' stays beside them", () => {
    expect(withHashes("script-src 'none'", H)).toBe("script-src 'sha256-A' 'sha256-B'");
    expect(withHashes("script-src 'sha256-A'", H)).toBe("script-src 'sha256-A' 'sha256-B'");
    expect(withHashes("script-src 'nonce-x' 'strict-dynamic'", H)).toBe("script-src 'nonce-x' 'strict-dynamic' 'sha256-A' 'sha256-B'");
  });
  test("'unsafe-inline' that allows every inline script is left alone (said); one a hash already turns off gets the hashes", () => {
    const kept: string[] = [];
    expect(withHashes("script-src 'self' 'unsafe-inline'", H, (d) => kept.push(d))).toBe("script-src 'self' 'unsafe-inline'");
    expect(kept).toEqual(['script-src']);
    expect(withHashes("script-src 'unsafe-inline' 'sha256-Z'", H)).toBe("script-src 'unsafe-inline' 'sha256-Z' 'sha256-A' 'sha256-B'");
  });
  test('no hashes: the policy unchanged', () => expect(withHashes("script-src 'none'", [])).toBe("script-src 'none'"));
});

test('a CSP <meta> gets them, in either quoting; other metas and a page without one are unchanged', () => {
  const page = `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><meta name="x" content="script-src a"></head>`;
  expect(withMetaHashes(page, ['sha256-A'])).toBe(page.replace(`content="default-src 'self'"`, `content="default-src 'self'; script-src 'self' 'sha256-A'"`));
  expect(withMetaHashes(`<meta http-equiv=content-security-policy content='script-src &#39;self&#39;'>`, ['sha256-A'])).toBe(`<meta http-equiv=content-security-policy content='script-src &#39;self&#39; &#39;sha256-A&#39;'>`);
  expect(withMetaHashes('<head><meta charset="utf-8"></head>', ['sha256-A'])).toBe('<head><meta charset="utf-8"></head>');
});

describe('the app\'s _headers', () => {
  const pages: CspPage[] = [
    { file: 'index.html', urls: ['/', '/index.html'], hashes: ['sha256-I'] },
    { file: 'article.html', urls: ['/article.html', '/article', '/article/:slug'], hashes: ['sha256-A', 'sha256-I'] },
  ];
  test('each policy gets the hashes of the pages its pattern covers; other blocks, headers and comments as written', () => {
    const own = `# the app's
/*
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'
/article/*
  Content-Security-Policy-Report-Only: script-src 'self'
/assets/*
  Cache-Control: public, max-age=31536000, immutable
  Content-Security-Policy: default-src 'none'
`;
    expect(withHeadersHashes(own, pages)).toBe(`# the app's
/*
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-I' 'sha256-A'
/article/*
  Content-Security-Policy-Report-Only: script-src 'self' 'sha256-A' 'sha256-I'
/assets/*
  Cache-Control: public, max-age=31536000, immutable
  Content-Security-Policy: default-src 'none'
`);
  });
  test('a placeholder pattern and an absolute URL match too; no policy on a page: null (the build writes none)', () => {
    expect(withHeadersHashes("https://example.com/article/:id\n  Content-Security-Policy: script-src 'self'\n", pages)).toBe("https://example.com/article/:id\n  Content-Security-Policy: script-src 'self' 'sha256-A' 'sha256-I'\n");
    expect(withHeadersHashes('/*\n  Cache-Control: no-cache\n', pages)).toBeNull();
  });
});

test('the URLs a page is served at: its file, where a host serves it, the rewrites to it', () => {
  const rewrites = rewritesOf('# own\n/old /new 301\n/article/:slug  /article  200\n/a/*  /docs/  200!\n/x https://other.example/ 200\n');
  expect(rewrites).toEqual([{ from: '/article/:slug', to: '/article' }, { from: '/a/*', to: '/docs/' }]);
  expect(pageUrls('article.html', '/', rewrites)).toEqual(['/article.html', '/article', '/article/:slug']);
  expect(pageUrls('index.html', '/')).toEqual(['/index.html', '/']);
  expect(pageUrls('docs/index.html', '/base/', rewrites)).toEqual(['/base/docs/index.html', '/base/docs/', '/base/docs']);
  expect(pageUrls('docs/index.html', '/', rewrites)).toEqual(['/docs/index.html', '/docs/', '/docs', '/a/*']);
});

describe('the files for a server', () => {
  const pages: CspPage[] = [
    { file: 'index.html', urls: ['/index.html', '/'], hashes: ['sha256-I'] },
    { file: 'article.html', urls: ['/article.html', '/article', '/article/:slug'], hashes: ['sha256-A"x'] },
  ];
  test('csp.json: every hash, and each page\'s with its URLs', () => {
    expect(JSON.parse(cspJson(pages))).toEqual({
      version: 1, script: ['sha256-I', 'sha256-A"x'],
      pages: { 'article.html': { urls: ['/article.html', '/article', '/article/:slug'], script: ['sha256-A"x'] }, 'index.html': { urls: ['/index.html', '/'], script: ['sha256-I'] } },
    });
  });
});

describe('the <meta> of a page no policy governs the scripts of', () => {
  test('a policy governs scripts with script-src, script-src-elem or default-src; a <meta>\'s policies read', () => {
    expect(governsScripts("frame-ancestors 'none'; report-to x")).toBe(false);
    expect(governsScripts("img-src 'self'; Default-Src 'none'")).toBe(true);
    expect(governsScripts("script-src-elem 'self'")).toBe(true);
    expect(metaPolicies(`<meta charset="utf-8"><meta http-equiv="content-security-policy" content="img-src &apos;self&apos;"><meta name="x" content="y">`)).toEqual(["img-src 'self'"]);
  });

  test('_headers covers a page when an enforced policy with script-src or default-src matches one of its URLs', () => {
    const own = `/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: frame-ancestors 'none'\n/app/*\n  Content-Security-Policy-Report-Only: script-src 'self'\n/admin/*\n  Content-Security-Policy: default-src 'self'\n`;
    expect(headersCover(own, ['/index.html', '/'])).toBe(false);
    expect(headersCover(own, ['/app/x.html'])).toBe(false);
    expect(headersCover(own, ['/admin/', '/admin/index.html'])).toBe(true);
    expect(headersCover(`/article/:slug\n  Content-Security-Policy: script-src 'self'\n`, ['/article.html', '/article/:slug'])).toBe(true);
  });

  test('the origins of external scripts and script preloads; a relative URL is \'self\'', () => {
    const html = `<head><script src="/assets/a.js"></script><script type="module" src="https://CDN.example/lib.js?v=1"></script>
<link rel="modulepreload" href="//static.example:8443/c.js"><link rel="preload" as="script" href="http://old.example/d.js">
<link rel="preload" as="style" href="https://fonts.example/x.css"><link data-sn-late href="https://lazy.example/l.js"><link rel="stylesheet" href="https://css.example/s.css">
<!-- <script src="https://commented.example/x.js"></script> --><script>document.write('<script src="https://inline.example/y.js"><\/script>')</script></head>`;
    expect(scriptOrigins(html)).toEqual(['https://cdn.example', 'static.example:8443', 'http://old.example', 'https://lazy.example']);
  });

  test('an inline event handler or a javascript: URL found; sinter\'s own attributes and script text are not', () => {
    expect(inlineHandler(`<button data-sn-on-click="n = n + 1">+</button><script>x = '<a onclick=y>'</script><a href="/x">x</a>`)).toBe(null);
    expect(inlineHandler(`<body><button type="button" onClick="go()">go</button>`)).toBe('<button onclick>');
    expect(inlineHandler(`<a href=" JavaScript:void(0)">x</a>`)).toBe('<a href="javascript:…">');
  });

  test('the policy: script-src \'self\', the hashes, the origins, the app\'s sources, each once; nothing else', () => {
    expect(autoPolicy(['sha256-A', 'sha256-B'], ['https://cdn.example'], ['https://cdn.example', "'wasm-unsafe-eval'"]))
      .toBe("script-src 'self' 'sha256-A' 'sha256-B' https://cdn.example 'wasm-unsafe-eval'");
    expect(autoPolicy([], [])).toBe("script-src 'self'");
  });

  test('the <meta> first in <head>, after a first <meta charset>, before every script', () => {
    const policy = "script-src 'self' 'sha256-A'", tag = `<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'sha256-A'">`;
    expect(withAutoMeta('<!doctype html><html lang="en"><head>\n  <meta charset="utf-8"><script>1</script></head></html>', policy))
      .toBe(`<!doctype html><html lang="en"><head>\n  <meta charset="utf-8">${tag}<script>1</script></head></html>`);
    expect(withAutoMeta('<html><head data-x=">"><script>1</script><meta charset="utf-8"></head></html>', policy))
      .toBe(`<html><head data-x=">">${tag}<script>1</script><meta charset="utf-8"></head></html>`);
    expect(withAutoMeta('<!DOCTYPE html>\n<html>\n<title>t</title><script>1</script>', policy)).toBe(`<!DOCTYPE html>\n<html>\n${tag}<title>t</title><script>1</script>`);
    expect(withAutoMeta('<head>', 'script-src "x" &')).toBe('<head><meta http-equiv="Content-Security-Policy" content="script-src &quot;x&quot; &amp;">');
  });
});
