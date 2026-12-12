#!/usr/bin/env bash
# Builds examples/weather into <out> as the benchmark does, and prints the bytes of each script
#   bench/lean/tools/weather.sh <out-dir>
set -euo pipefail
# (vite empties <out-dir>: a directory with a checkout in it is refused)
if [ -e "$1/.git" ] || [ -e "$1/package.json" ]; then echo "weather.sh: $1 is not a build directory" >&2; exit 2; fi
LEAN=$(cd "$(dirname "$0")/.." && pwd); out=$(mkdir -p "$1" && cd "$1" && pwd)
cd "$LEAN/../../examples/weather"
export NO_COLOR=1
./node_modules/.bin/vite build -c ../../bench/lean/configs/weather.vite.config.js --logLevel error --outDir "$out" --emptyOutDir | grep -v 'all supported' || true
for f in "$out"/assets/*.js; do echo "classic: $(basename "$f") $(wc -c <"$f") B, $(gzip -9 -c "$f" | wc -c) B gzip"; done
