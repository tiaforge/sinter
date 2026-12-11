#!/bin/sh
# two Caley demo backends for the optimization work: stock sinter on :3005, the direct-opt build on :3006.
# Stops only the backends on those two ports (matched by their environment, never by command line), then starts them.
# The backend caches static files: rerun this after every rebuild.
S=/tmp/claude-0/s/685324023975/scratchpad
for p in $(pgrep -f 'debug/caley$'); do
  if grep -qz 'CALDAV_PORT=3005' /proc/$p/environ 2>/dev/null || grep -qz 'CALDAV_PORT=3006' /proc/$p/environ 2>/dev/null; then kill $p; fi
done
sleep 1
run() { mkdir -p $S/caley-run-$1 && cd $S/caley-run-$1 && DEMO_MODE=true CALDAV_PORT=$1 APP_BASE_URL=http://localhost:$1 ENCRYPTION_KEY=demo-key STATIC_DIR=$2 nohup $S/caley-target/debug/caley > log 2>&1 & }
run 3005 $S/caley/frontend/dist
run 3006 $S/caley-opt-dist
for port in 3005 3006; do timeout 30 sh -c "until curl -s -o /dev/null --noproxy '*' http://localhost:$port/en/; do sleep 1; done"; done
echo "up: stock :3005, direct-opt :3006"
