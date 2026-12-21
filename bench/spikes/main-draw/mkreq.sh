#!/bin/bash
# mkreq.sh <dir>: in place, a tiny first head script per page that starts its API requests; the head reuses them
set -e; D=$(cd "$(dirname "$0")" && pwd); cd "$1"
H=$(ls assets/sinter-head-*.js)
sed -i 's/d=e.fetch(new Request(n,/d=self.sn$E?.[n]||e.fetch(new Request(n,/' $H; grep -q 'sn\$E' $H || { echo head patch failed; exit 1; }
for p in index profile article; do cp $D/$p-req.js assets/$p-req.js
  sed -i "0,/<script src=\"\/assets\/sinter-head/s##<script src=\"/assets/$p-req.js\"></script>&#" $p.html; grep -q "$p-req" $p.html || { echo $p failed; exit 1; }; done
# the draw scripts at high priority: they arrive before the data, not after
sed -i 's#<script async src="/assets/\([a-z]*\)-draw.js">#<script async fetchpriority="high" src="/assets/\1-draw.js">#' *.html
echo req $1
