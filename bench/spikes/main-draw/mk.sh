#!/bin/bash
# mk.sh <src build> <out dir> : main build + draw (patched head stores early responses, per-page draw scripts)
set -e
S=$1; O=$2; D=$(cd "$(dirname "$0")" && pwd)
rm -rf "$O"; cp -r "$S" "$O"; cd "$O"
H=$(ls assets/sinter-head-*.js)
sed -i 's/d.catch(()=>{}),t.set(n,{res:d,c:u,cr:s,h:o})/d.catch(()=>{}),(self.sn$D??={})[n]=d.then(r=>r.ok?r.clone().json():null).catch(()=>null),t.set(n,{res:d,c:u,cr:s,h:o})/' $H
grep -q 'sn\$D' $H || { echo "head patch failed"; exit 1; }
for p in index profile; do
  [ -f $D/$p-draw.js ] || continue
  cp $D/$p-draw.js assets/$p-draw.js
  PH=$(grep -o "/assets/$p-head-[^\"]*\.js" $p.html)
  sed -i "s#<script src=\"$PH\"></script>#&<script async src=\"/assets/$p-draw.js\"></script>#" $p.html
  grep -q "$p-draw" $p.html || { echo "$p patch failed"; exit 1; }
done
echo built $O
