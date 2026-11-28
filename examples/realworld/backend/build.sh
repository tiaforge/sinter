#!/usr/bin/env bash
# The app as the container serves it, both ways (apis.js): .build/token and .build/cookie, the API at /api on the
# pages' own origin, each page's data described for the server (SINTER_EMBED=1). Hidden folders: sinter takes every
# other .html under the app as a page.
#   backend/build.sh            (examples/realworld, after `npm ci`; the repository's sinter built)
set -euo pipefail
cd "$(dirname "$0")/.."
for auth in token cookie; do
  CONDUIT_AUTH=$auth CONDUIT_API=/api SINTER_EMBED=1 npx vite build --outDir ".build/$auth" --emptyOutDir --logLevel warn
done
