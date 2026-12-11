#!/bin/sh
# four demo backends: stock build on :3000, stock without early scripts on :3001, direct code on :3002
S=/tmp/claude-0/s/685324023975/scratchpad
pkill -f caley-target/debug/caley; sleep 1
run() { mkdir -p $S/caley-run-$1 && cd $S/caley-run-$1 && DEMO_MODE=true CALDAV_PORT=$1 APP_BASE_URL=http://localhost:$1 ENCRYPTION_KEY=demo-key STATIC_DIR=$2 $S/caley-target/debug/caley > log 2>&1 & }
run 3000 $S/caley/frontend/dist
run 3001 $S/caley-nofp-dist
run 3002 $S/caley-direct-dist
run 3003 $S/caley-directfp-dist
sleep 5
