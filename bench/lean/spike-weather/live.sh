#!/usr/bin/env bash
# live.sh <cN>: a TEST-ONLY variant of cN.js whose outer if no longer requires !loading, so that a new search
# re-evaluates the forecast list while its rows are alive (on the real page the branch is torn down during every load,
# so the list's update/reorder path is never reached). Builds dist-<cN>-live and runs probe.mjs on it.
set -euo pipefail
O=/tmp/claude-0/s/680253571370/scratchpad/spike-b-out; n=$1; cd $O
python3 - "$n" <<'PY'
import sys
n=sys.argv[1]; s=open(f'{n}.js').read()
for a,b in [("&& !(e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading) && !(e.$meta.place.error","&& !(e.$meta.place.error"),("&& !pr(e) && !lo(e)","&& !lo(e)")]:
    if a in s: s=s.replace(a,b); break
else: sys.exit('no if condition found')
open(f'{n}-live.js','w').write(s)
PY
node min.mjs $n-live.js >/dev/null
d=$O/dist-$n-live; rm -rf $d; cp -r $O/base $d; cp $n-live.min.js $d/assets/index-c-2qL5yYG8.js
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers timeout 500 node probe.mjs $d > probe-$n-live.txt 2>&1 || true
grep '^list\.\|errors3\|PROBE' probe-$n-live.txt
