#!/usr/bin/env bash
# check.sh <cN> : minify cN.js (as the build does), put it in place of the page script in a copy of the baseline build,
# run the 22-test suite against that directory (under the port-3000 lock). Appends a line to results.txt.
set -uo pipefail
O=/tmp/claude-0/s/680253571370/scratchpad/spike-b-out; n=$1; cd $O
size=$(node min.mjs $n.js) || exit 1; echo "$size"
d=$O/dist-$n; rm -rf $d; cp -r $O/base $d; cp $n.min.js $d/assets/index-c-2qL5yYG8.js
[ -n "${NOTEST:-}" ] && exit 0
log=$O/e2e-$n.log
flock /tmp/claude-0/s/680253571370/scratchpad/port3000.lock $O/e2e-prebuilt.sh /tmp/claude-0/s/680253571370/scratchpad/spike-b/examples/weather $d >$log 2>&1
res=$(grep WEATHER-E2E $log); echo "$res"; grep -A30 WEATHER-E2E $log | grep -v WEATHER | head -20
echo "$n | $size | $res" >> results.txt
