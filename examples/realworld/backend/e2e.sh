#!/usr/bin/env bash
# The official e2e suite, and the container's own specs (backend/e2e), against the container's server (backend/server.mjs), in either of its modes:
#   token   the app holds the token (.build/token): the suite's `spa` mode, every test
#   cookie  the session cookie (.build/cookie): the suite's `ssr` mode (no client-held token to inject, no browser API
#           traffic to intercept: those tests skip)
# With CONDUIT_ISOLATE=0: the suite's cross-user tests read one user's content as another, which the container's
# isolation hides. The suite's demo users are seeded through the API (e2e-seed.mjs); its specs that mock the public API's
# URL are pointed at this server's in a copy.
#   backend/e2e.sh token|cookie [playwright args…]     (examples/realworld; after backend/setup.mjs and backend/build.sh)
#   CHROME=/path/to/chrome, PORT (4180)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
auth=${1:?token or cookie}; shift
case $auth in token) mode=spa ;; cookie) mode=ssr ;; *) echo "token or cookie, not $auth"; exit 1 ;; esac
PORT=${PORT:-4180}
API="http://127.0.0.1:$PORT/api"
work=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$here/test-results"; mv "$work/test-results" "$here/" 2>/dev/null; rm -rf "$work"' EXIT

CONDUIT_AUTH=$auth CONDUIT_ISOLATE=0 PORT=$PORT HOST=127.0.0.1 DATA="$work/conduit.db" bun "$here/backend/server.mjs" > "$work/server.log" 2>&1 &
for _ in $(seq 50); do curl -sf --noproxy '*' -o /dev/null "$API/tags" && break; sleep 0.2; done
curl -sf --noproxy '*' -o /dev/null "$API/tags" || { cat "$work/server.log"; exit 1; }
node "$here/e2e-seed.mjs" "$API"

cp -r "$here/e2e" "$here/playwright.config.ts" "$work/"
cp "$here"/backend/e2e/*.spec.ts "$work/e2e/"
ln -s "$here/node_modules" "$work/node_modules"
sed -i "s#https://api.realworld.show/api#$API#g" "$work"/e2e/{error-handling,user-fetch-errors,health}.spec.ts
cd "$work"
TEST_MODE=$mode BASE_URL="http://127.0.0.1:$PORT" API_BASE="$API" npx playwright test "$@"
