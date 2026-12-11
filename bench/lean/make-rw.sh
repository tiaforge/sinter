#!/usr/bin/env bash
# A copy of examples/realworld built with the lean back end: tools/realworld scripts take it like direct's copies.
#   bench/lean/make-rw.sh <dest>
set -euo pipefail
LEAN=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$LEAN/../.." && pwd)
SRC=${SRC:-$REPO/examples/realworld} "$REPO/bench/direct/tools/realworld/make-copy.sh" "$1" >/dev/null
cd "$1"
mv vite.config.js vite.config.base.js
# platform navigation and one renderer: no swap, no data prefetch, no early script
sed -i 's/swap: true,/swap: false, prefetch: false,/; s/firstPaint: { budget: 40 \* 1024 },/firstPaint: false,/' vite.config.base.js
sed -i "s/firstPaint: false,/firstPaint: false, lean: true,/" vite.config.base.js
grep -q 'firstPaint: false' vite.config.base.js && grep -q 'swap: false' vite.config.base.js || { echo "make-rw: could not switch the config"; exit 1; }
sed "s#__LEAN__#$LEAN#g" "$LEAN/configs/realworld.vite.config.js" > vite.config.js
echo "copy: $1 (lean back end)"
