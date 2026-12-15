import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';
import { apis } from './apis.js';

// the commit the build is from, as the host names it (Cloudflare Pages, GitHub Actions); a local build writes none, so its
// output stays the same from commit to commit (scripts/baseline.mjs)
const commit = () => process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || null;

// <meta name="commit"> on every page and /version.txt: `curl -s https://…/version.txt` says what is deployed
function buildCommit() {
  const sha = commit();
  return {
    name: 'conduit:commit',
    apply: 'build',
    transformIndexHtml: sha ? { order: 'post', handler: () => [{ tag: 'meta', attrs: { name: 'commit', content: sha }, injectTo: 'head' }] } : undefined,
    generateBundle() { if (sha) this.emitFile({ type: 'asset', fileName: 'version.txt', source: sha + '\n' }); },
  };
}

export default defineConfig({
  // the container's cookie build (apis.js): signing out ends the session on the server too (signedOutUrl, sinter.helpers.js)
  define: { __CONDUIT_SESSION__: JSON.stringify(process.env.CONDUIT_AUTH === 'cookie') },
  plugins: [
    buildCommit(),
    // the API and what each endpoint returns: apis.js
    // the pages' data-sn-path patterns are the routes: vite dev, vite preview, the build's _redirects and
    // sinter-axum serve /article/:slug from article.html, with nothing to write here
    // SINTER_EMBED=1: for a server that writes each page's data into it (packages/sinter-axum); the public
    // deployment is static, so off by default
    sinter({
      apis,
      // V8's compile hint on the runtime and the page's script: compiled as they stream in, not each function at its first
      // call on the main thread (2026-12-14: RealWorld home's boot script 22 -> 14 ms, weather's 19 -> 16; about 22 B gzip
      // a script)
      compileHints: true,
      // the article's body: <md-doc> renders the tree md.parse builds from its markdown (src/sinter.helpers.js)
      libraries: ['@tiaforge-ui/sinter-markdown'],
      // links and navigate() swap the next page in: the e2e suite's settings tests keep reading the page
      // after saving (docs/navigation.md#swaps)
      swap: true,
      embed: !!process.env.SINTER_EMBED,
      // the page's script async (fetchpriority high), after the stylesheets: the first paint does not wait for it, and the
      // early-requests script has the article's, the profile's and the list's requests out before it arrives
      // (docs/first-paint.md#requests-start-early; lean-direct §8m–8n: article text 1,105 -> 964 ms with both)
      head: 'async',
      // SINTER_COMPUTE=1 with SINTER_EMBED=1: the server runs md.parse for the article (docs/compute.md). The markdown
      // package loads lazily and the server writes the tree into the page. Without a server layer that runs it, the
      // body renders at mount
      ...(process.env.SINTER_COMPUTE ? { lazy: ['@tiaforge-ui/sinter-markdown'], compute: ['md.parse'] } : {}),
      strict: true,
      fonts: { preload: ['Source Sans Pro', { family: 'Source Sans Pro', weight: 300 }, { family: 'Source Sans Pro', weight: 600 }] },
    }),
  ],
  // sinter-markdown is linked from packages/ (file:): its imports of sinter resolve to the app's
  resolve: { dedupe: ['@tiaforge-ui/sinter'] },
});
