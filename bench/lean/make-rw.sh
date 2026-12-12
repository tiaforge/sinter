#!/usr/bin/env bash
# A copy of examples/realworld with platform navigation (no swap, no data prefetch): tools/realworld scripts take it
# like direct's copies. LEAN_HEAD=async at build time for the page's scripts after the stylesheets.
#   bench/lean/make-rw.sh <dest>
set -euo pipefail
LEAN=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$LEAN/../.." && pwd)
SRC=${SRC:-$REPO/examples/realworld} "$REPO/bench/direct/tools/realworld/make-copy.sh" "$1" >/dev/null
cd "$1"
sed -i "s/swap: true,/swap: false, prefetch: false, head: process.env.LEAN_HEAD || 'block',/" vite.config.js
grep -q 'swap: false' vite.config.js || { echo "make-rw: could not switch the config"; exit 1; }
echo "copy: $1 (platform navigation)"
