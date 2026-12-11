#!/usr/bin/env bash
# Builds examples/weather with the lean back end into <out> (classic script), and an ES-module twin with source maps
# into <out>-esm, then prints the per-source byte split and the runtime's sections.
#   bench/lean/tools/weather.sh <out-dir>
set -euo pipefail
# (vite empties <out-dir>: a directory with a checkout in it is refused)
if [ -e "$1/.git" ] || [ -e "$1/package.json" ]; then echo "weather.sh: $1 is not a build directory" >&2; exit 2; fi
LEAN=$(cd "$(dirname "$0")/.." && pwd); out=$(mkdir -p "$1" && cd "$1" && pwd)
cd "$LEAN/../../examples/weather"
export NO_COLOR=1
./node_modules/.bin/vite build -c ../../bench/lean/configs/weather.vite.config.js --logLevel error --outDir "$out" --emptyOutDir | grep -v 'all supported' || true
LEAN_ESM=1 ./node_modules/.bin/vite build -c ../../bench/lean/configs/weather.vite.config.js --logLevel error --sourcemap --outDir "$out-esm" --emptyOutDir | grep -v 'all supported' || true
for f in "$out"/assets/*.js; do echo "classic: $(basename "$f") $(wc -c <"$f") B, $(gzip -9 -c "$f" | wc -c) B gzip"; done
node "$LEAN/../bytes/attr.mjs" "$out-esm" index.html
for c in "$out-esm"/assets/*.js; do node "$LEAN/../bytes/sections.mjs" "$c" /rt.js; done
