import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';
import { execSync } from 'node:child_process';
import { apis } from './apis.js';

// the commit the build is from: Cloudflare Pages and GitHub Actions name it, else git (with -dirty for uncommitted
// changes); none (the Docker build has no .git) writes nothing
function commit() {
  const sha = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA;
  if (sha) return sha;
  try {
    const head = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const dirty = execSync('git status --porcelain -- .', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return head + (dirty ? '-dirty' : '');
  } catch { return null; }
}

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
      firstPaint: { budget: 40 * 1024 },
      embed: !!process.env.SINTER_EMBED,
      strict: true,
      fonts: { preload: ['Source Sans Pro', { family: 'Source Sans Pro', weight: 300 }, { family: 'Source Sans Pro', weight: 600 }] },
    }),
  ],
  // sinter-markdown is linked from packages/ (file:): its imports of sinter resolve to the app's
  resolve: { dedupe: ['@tiaforge-ui/sinter'] },
});
