#!/usr/bin/env bash
# Makes a copy of examples/realworld to build and test (run-e2e.sh), with node_modules symlinked to the installed one.
#   rw/make-copy.sh <dest>          SRC (default /home/user/sinter/examples/realworld), NODE_MODULES (default rw/app/node_modules)
# rw/app/node_modules is examples/realworld's package.json with its file: deps made absolute (/home/user/sinter,
# /home/user/sinter/packages/sinter-markdown) and `npm install`ed: sinter is a symlink to the repo, so a rebuilt
# /home/user/sinter/dist is what the copy builds with. Excluded: node_modules, dist*, test-results, playwright-report,
# .sinter (cache), .build, backend/nitro. Then edit <dest>/vite.config.js as you like.
set -euo pipefail
rw=$(cd "$(dirname "$0")" && pwd)
dest=${1:?usage: make-copy.sh <dest>}
SRC=${SRC:-/home/user/sinter/examples/realworld}
NODE_MODULES=${NODE_MODULES:-$rw/app/node_modules}
[ -e "$NODE_MODULES/.bin/vite" ] || { echo "no vite in $NODE_MODULES (see REPORT.md: install rw/app)"; exit 1; }
[ -e "$dest" ] && [ -n "$(ls -A "$dest")" ] && { echo "$dest exists and is not empty"; exit 1; }
mkdir -p "$dest"
tar -C "$SRC" --exclude=./node_modules --exclude='./dist*' --exclude=./test-results --exclude=./playwright-report \
  --exclude=./.sinter --exclude=./.build --exclude=./backend/nitro -cf - . | tar -C "$dest" -xf -
ln -s "$NODE_MODULES" "$dest/node_modules"
echo "copy: $dest (node_modules -> $NODE_MODULES)"
