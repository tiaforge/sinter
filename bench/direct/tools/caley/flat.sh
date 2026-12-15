#!/bin/sh
# flat copy of a Caley dist's English app pages for tools/realworld/bytes.mjs: tools/caley/flat.sh <dist> <out>
set -e; d=$(cd "$1" && pwd); rm -rf "$2"; mkdir -p "$2"; ln -s "$d/assets" "$2/assets"
for p in calendar contacts mail search settings tasks; do cp "$d/en/$p/index.html" "$2/$p.html"; done
cp "$d/en/mail/view/index.html" "$2/mail-view.html"
