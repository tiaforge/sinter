#!/usr/bin/env bash
# Builds a copy of examples/realworld (make-copy.sh) into <out-dir>, for bytes.mjs / lh.sh, without touching the copy:
# it is copied to a temp dir first. API=local (default) replaces the public API URL with http://127.0.0.1:$API_PORT/api
# exactly as run-e2e.sh / e2e-local.sh do; API=prod keeps it. SOURCEMAP=1 adds `--sourcemap` (bytes.mjs then splits
# chunks by source; the code is the same, plus a sourceMappingURL comment that bytes.mjs does not count).
#   tools/realworld/build.sh <app-dir> <out-dir>
set -euo pipefail
app=$(cd "${1:?usage: build.sh <app-dir> <out-dir>}" && pwd); out=$(mkdir -p "${2:?out-dir}" && cd "$2" && pwd)
API_PORT=${API_PORT:-8000}; API_URL="http://127.0.0.1:$API_PORT/api"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
tar -C "$app" --exclude=./node_modules --exclude='./dist' --exclude=./test-results --exclude=./playwright-report --exclude=./.sinter -cf - . | tar -C "$work" -xf -
ln -s "$(readlink -f "$app/node_modules")" "$work/node_modules"
if [ "${API:-local}" = local ]; then
  grep -rl 'https://api.realworld.show/api' "$work" --include='*.html' --include='*.js' --include='openapi.yml' --exclude-dir=node_modules --exclude-dir=e2e \
    | xargs -r sed -i "s#https://api.realworld.show/api#$API_URL#g"
fi
cd "$work"
./node_modules/.bin/vite build --logLevel error --outDir "$out" --emptyOutDir ${SOURCEMAP:+--sourcemap}
echo "built $app -> $out (API=${API:-local}${SOURCEMAP:+, sourcemaps})"
