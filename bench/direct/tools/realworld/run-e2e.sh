#!/usr/bin/env bash
# The official RealWorld e2e suite against a copy of examples/realworld (make-copy.sh), as e2e-local.sh runs it:
# the copy is copied again to a work dir, the public API URL is replaced there by the local API's (pages, apis.js,
# openapi.yml, and the three specs that mock it), `vite build`, `vite preview`, `playwright test`.
#   tools/realworld/run-e2e.sh <app-dir> [playwright args…]
# Env: PORT (preview, 4174), API_PORT (8000), CHROME (/opt/pw-browsers/chromium), KEEP=1 keeps the work dir,
#      FRESH_API=1 restarts the API even if one is already up; FF_CHECK=0 leaves out the first-frame check (ff-check.mjs:
#      each page with a first frame reports whether it drew what the page's first render draws; a difference fails the
#      run), FF_PORT (4175) its collector.
# The API (tools/realworld/api.mjs: the official Nitro backend, backend/setup.mjs, Bun, SQLite) is started on API_PORT if nothing
# answers there, with a fresh database, and stopped at exit; one already running is reused and left running.
# Results: <app-dir>/test-results/ (results.json, failure screenshots); the build: <work>/dist when KEEP=1.
set -euo pipefail
rw=$(cd "$(dirname "$0")" && pwd); . "$rw/../env.sh"
app=$(cd "${1:?usage: run-e2e.sh <app-dir> [playwright args…]}" && pwd); shift
PORT=${PORT:-4174}; API_PORT=${API_PORT:-8000}
API="http://127.0.0.1:$API_PORT/api"
export CHROME=${CHROME:-/opt/pw-browsers/chromium}
export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}" no_proxy="localhost,127.0.0.1,::1${no_proxy:+,$no_proxy}"
mkdir -p "$WORK/runs"
work=$(mktemp -d "$WORK/runs/$(basename "$app").XXXX")
api_pid=
cleanup() {
  [ -n "${preview_pid:-}" ] && kill "$preview_pid" 2>/dev/null || true
  [ -n "${ff_pid:-}" ] && kill "$ff_pid" 2>/dev/null || true
  [ -n "$api_pid" ] && kill "$api_pid" 2>/dev/null || true
  rm -rf "$app/test-results"; [ -d "$work/test-results" ] && cp -r "$work/test-results" "$app/" || true
  [ "${KEEP:-0}" = 1 ] && echo "work dir kept: $work" || rm -rf "$work"
}
trap cleanup EXIT
up() { curl -sf --noproxy '*' -o /dev/null "$API/tags"; }

if [ "${FRESH_API:-0}" = 1 ] && up; then echo "FRESH_API=1 but something answers on :$API_PORT; stop it first"; exit 1; fi
if up; then echo "api: reusing $API"
else
  PORT=$API_PORT HOST=127.0.0.1 CONDUIT_ISOLATE=0 DATA="$work/conduit.db" bun "$rw/api.mjs" > "$work/api.log" 2>&1 &
  api_pid=$!
  for _ in $(seq 50); do up && break; sleep 0.2; done
  up || { cat "$work/api.log"; exit 1; }
  echo "api: started $API (pid $api_pid, stopped at exit)"
fi
node "$app/e2e-seed.mjs" "$API"

tar -C "$app" --exclude=./node_modules --exclude='./dist' --exclude=./test-results --exclude=./playwright-report --exclude=./.sinter -cf - . | tar -C "$work" -xf -
ln -s "$(readlink -f "$app/node_modules")" "$work/node_modules"
grep -rl 'https://api.realworld.show/api' "$work" --include='*.html' --include='*.js' --include='openapi.yml' --exclude-dir=node_modules --exclude-dir=e2e \
  | xargs -r sed -i "s#https://api.realworld.show/api#$API#g"
sed -i "s#https://api.realworld.show/api#$API#g" "$work"/e2e/{error-handling,user-fetch-errors,health}.spec.ts
cd "$work"
t0=$(date +%s)
# (FF_CHECK: the build notes what each first frame drew, for its check, src/lean/ff.ts `drew`)
[ "${FF_CHECK:-1}" = 1 ] && export SINTER_FF_CHECK=1
./node_modules/.bin/vite build --logLevel error
t1=$(date +%s); echo "build: $((t1 - t0)) s"
FF_CHECK=${FF_CHECK:-1}; FF_PORT=${FF_PORT:-4175}
if [ "$FF_CHECK" = 1 ]; then
  : > "$work/ff-check.log"
  node "$rw/ff-check.mjs" serve "$work/ff-check.log" "$FF_PORT" &
  ff_pid=$!
  node "$rw/ff-check.mjs" inject dist "$FF_PORT"
fi
./node_modules/.bin/vite preview --port "$PORT" --strictPort > "$work/preview.log" 2>&1 &
preview_pid=$!
for _ in $(seq 50); do curl -sf --noproxy '*' -o /dev/null "http://localhost:$PORT/" && break; sleep 0.2; done
set +e
PLAYWRIGHT_JSON_OUTPUT_FILE="$work/test-results/results.json" PLAYWRIGHT_JSON_OUTPUT_NAME="$work/test-results/results.json" BASE_URL="http://localhost:$PORT" API_BASE="$API" ./node_modules/.bin/playwright test --trace off "$@"
status=$?
set -e
t2=$(date +%s)
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), s = r.stats, fails = [];
const walk = (su, path) => { for (const sp of su.specs ?? []) for (const t of sp.tests) if (t.status === "unexpected" || t.status === "flaky")
  fails.push(`${t.status === "flaky" ? "FLAKY " : ""}${sp.file}: ${[...path, sp.title].join(" > ")}`); for (const c of su.suites ?? []) walk(c, [...path, c.title]); };
for (const su of r.suites) walk(su, []);
console.log(`\nSUMMARY passed=${s.expected} failed=${s.unexpected} flaky=${s.flaky} skipped=${s.skipped} duration=${(s.duration/1000).toFixed(1)}s`);
for (const f of fails) console.log("  " + f);
' "$work/test-results/results.json" || true
if [ "$FF_CHECK" = 1 ]; then
  sleep 0.5
  mkdir -p "$work/test-results"; cp "$work/ff-check.log" "$work/test-results/" || true
  node "$rw/ff-check.mjs" report "$work/ff-check.log" || { [ "$status" = 0 ] && status=1; }
fi
echo "total (build+serve+test): $((t2 - t0)) s"
exit $status
