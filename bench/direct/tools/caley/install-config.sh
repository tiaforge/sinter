#!/usr/bin/env bash
# Writes vite.direct.config.ts into a Caley checkout's frontend: Caley's config with the direct back end.
#   tools/caley/install-config.sh <caley>/frontend
#   cd <caley>/frontend && ./node_modules/.bin/vite build -c vite.direct.config.ts --outDir <dist> --emptyOutDir
set -euo pipefail
. "$(dirname "$0")/../env.sh"
mkdir -p "$WORK/caleydump"
fe=$(cd "${1:?usage: install-config.sh <caley>/frontend}" && pwd)
sed "s#__DIRECT__#$DIRECT#g; s#__WORK__#$WORK#g" "$DIRECT/configs/caley.vite.direct.config.ts" > "$fe/vite.direct.config.ts"
echo "wrote $fe/vite.direct.config.ts"
