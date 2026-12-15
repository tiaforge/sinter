#!/usr/bin/env bash
# Caley demo backends, one per port, each serving a build: tools/caley/serve.sh <port>=<dist> ...
#   tools/caley/serve.sh 3005=<caley>/frontend/dist 3006=<direct build>
# A backend already on one of these ports (matched by its environment, never by command line) is stopped first.
# The backend caches static files: run this again after every rebuild. Run dirs and logs: $WORK/caley-run-<port>.
# Needs CALEY_BIN (see tools/env.sh).
set -euo pipefail
. "$(dirname "$0")/../env.sh"
: "${CALEY_BIN:?set CALEY_BIN to the Caley backend binary}"
for spec in "$@"; do
  port=${spec%%=*}; dist=$(cd "${spec#*=}" && pwd)
  for p in $(pgrep -x caley || true); do grep -qz "CALDAV_PORT=$port" /proc/$p/environ 2>/dev/null && kill $p || true; done
  sleep 0.5; run=$WORK/caley-run-$port; mkdir -p "$run"
  (cd "$run" && DEMO_MODE=true CALDAV_PORT=$port APP_BASE_URL=http://localhost:$port ENCRYPTION_KEY=demo-key STATIC_DIR=$dist \
    nohup "$CALEY_BIN" > log 2>&1 &)
done
for spec in "$@"; do
  port=${spec%%=*}
  timeout 30 sh -c "until curl -s -o /dev/null --noproxy '*' http://localhost:$port/en/; do sleep 0.5; done" || { echo "no answer on :$port"; exit 1; }
  echo "up: :$port serves ${spec#*=}"
done
