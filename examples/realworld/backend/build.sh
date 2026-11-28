#!/usr/bin/env bash
# The app as the container serves it, both ways (apis.js), the API at /api on the pages' own origin:
# - .build/token: the SPA, as a static host serves it (the browser asks the API for every page's data);
# - .build/cookie: each page's data described for the server layer (SINTER_EMBED=1), which puts it in the page.
# Hidden folders: sinter takes every other .html under the app as a page.
#   backend/build.sh            (examples/realworld, after `npm ci`; the repository's sinter built)
set -euo pipefail
cd "$(dirname "$0")/.."
CONDUIT_AUTH=token CONDUIT_API=/api npx vite build --outDir .build/token --emptyOutDir --logLevel warn
CONDUIT_AUTH=cookie CONDUIT_API=/api SINTER_EMBED=1 npx vite build --outDir .build/cookie --emptyOutDir --logLevel warn
