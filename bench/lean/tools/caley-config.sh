#!/usr/bin/env bash
# Writes vite.lean.config.ts into a Caley checkout's frontend (bench/lean/configs/caley.vite.config.ts with this
# directory's path), and points its @tiaforge-ui/sinter at this repository (build it first: npm run build).
#   bench/lean/tools/caley-config.sh <caley>/frontend
set -euo pipefail
LEAN=$(cd "$(dirname "$0")/.." && pwd); REPO=$(cd "$LEAN/../.." && pwd)
fe=$(cd "${1:?usage: caley-config.sh <caley>/frontend}" && pwd)
sed "s#__LEAN__#$LEAN#g" "$LEAN/configs/caley.vite.config.ts" > "$fe/vite.lean.config.ts"
m=$fe/node_modules/@tiaforge-ui/sinter
[ -L "$m" ] || { rm -rf "$m"; ln -s "$REPO" "$m"; }
echo "wrote $fe/vite.lean.config.ts; $m -> $(readlink "$m")"
