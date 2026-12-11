#!/usr/bin/env bash
# Makes a copy of examples/realworld to build and test (build.sh, run-e2e.sh, lh.sh), with node_modules symlinked to
# examples/realworld's (npm ci --prefix examples/realworld; sinter is a symlink to this repository, so a rebuilt
# dist/ is what the copy builds with). Excluded: node_modules, dist*, test-results, playwright-report, .sinter (cache),
# .build, backend/nitro.
#   tools/realworld/make-copy.sh <dest>            stock sinter
#   WITH_DIRECT=1 tools/realworld/make-copy.sh <dest>  with the direct back end: the app's vite.config.js becomes
#                                                  vite.config.base.js, and vite.config.js adds direct() after it
# Env: SRC (default examples/realworld), NODE_MODULES (default $SRC/node_modules).
set -euo pipefail
rw=$(cd "$(dirname "$0")" && pwd); . "$rw/../env.sh"
dest=${1:?usage: make-copy.sh <dest>}
SRC=${SRC:-$REPO/examples/realworld}
NODE_MODULES=${NODE_MODULES:-$SRC/node_modules}
[ -e "$NODE_MODULES/.bin/vite" ] || { echo "no vite in $NODE_MODULES: npm ci --prefix examples/realworld"; exit 1; }
[ -e "$dest" ] && [ -n "$(ls -A "$dest")" ] && { echo "$dest exists and is not empty"; exit 1; }
mkdir -p "$dest"
tar -C "$SRC" --exclude=./node_modules --exclude='./dist*' --exclude=./test-results --exclude=./playwright-report \
  --exclude=./.sinter --exclude=./.build --exclude=./backend/nitro -cf - . | tar -C "$dest" -xf -
ln -s "$(cd "$NODE_MODULES" && pwd)" "$dest/node_modules"
if [ "${WITH_DIRECT:-}" = 1 ]; then
  mv "$dest/vite.config.js" "$dest/vite.config.base.js"
  sed "s#__DIRECT__#$DIRECT#g" "$DIRECT/configs/realworld.vite.config.js" > "$dest/vite.config.js"
fi
echo "copy: $dest (node_modules -> $NODE_MODULES${WITH_DIRECT:+, direct back end})"
