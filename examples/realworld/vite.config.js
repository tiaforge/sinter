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
      // the article's body: <md-doc> renders the tree md.parse builds from its markdown (src/sinter.helpers.js)
      libraries: ['@tiaforge-ui/sinter-markdown'],
      // links and navigate() swap the next page in: the e2e suite's settings tests keep reading the page
      // after saving (docs/navigation.md#swaps)
      swap: true,
      // with embedded data (SINTER_EMBED), the article's body renders in the early script, its parser in the article's
      // early file (30.7 kB gzip with the shared script), its body through <md-view>'s early renderer, and the page module takes that instance (docs/first-paint.md#own-copies): its LCP is its
      // first paint, 1,359 ms on Lighthouse mobile through sinter-axum,
      // against 2,127 ms with the body rendered at mount (README.md). Without embedded data nothing of it is early
      // the draw (docs/first-paint.md#the-draw): the early script renders the lists and profile from the early requests'
      // responses; on by hand, since the config's middlewares (src/sinter.config.js) touch responses, but only a 4xx or an
      // empty 200, never a 2xx JSON body the draw reads
      firstPaint: { budget: 40 * 1024, draw: true, inline: true },
      embed: !!process.env.SINTER_EMBED,
      // SINTER_COMPUTE=1 with SINTER_EMBED=1: the server runs md.parse for the article (docs/compute.md). The markdown
      // package loads lazily, so the parser leaves the article's early file; the server writes the tree into the page,
      // and the early renderer paints the body from it. Without a server layer that runs it, the body renders at mount
      ...(process.env.SINTER_COMPUTE ? { lazy: ['@tiaforge-ui/sinter-markdown'], compute: ['md.parse'] } : {}),
      strict: true,
      // no fonts.preload: the fonts load after the page, the text painted meanwhile in fitted fallbacks, CLS 0.000
      // (docs/first-paint.md#fonts-after-the-load); preloading Source Sans Pro made the first paint 110-180 ms later
    }),
  ],
  // sinter-markdown is linked from packages/ (file:): its imports of sinter resolve to the app's
  resolve: { dedupe: ['@tiaforge-ui/sinter'] },
});
