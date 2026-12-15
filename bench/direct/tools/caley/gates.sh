#!/usr/bin/env bash
# every Caley check against one server, outputs in <out-dir>: tools/caley/gates.sh <port> <dist> <out-dir>
# Run it for the stock and the direct server (serve.sh), then compare the two out dirs: tdiff.mjs for text.json,
# ddiff.mjs for dialogs-*.json, plain diff for the rest. Stock and direct differ only where the backends' demo data
# do (checks that post tasks or archive mail change it: start both from fresh data dirs to compare).
set -uo pipefail
T=$(cd "$(dirname "$0")" && pwd); port=$1; dist=$2; out=$3; base=http://localhost:$port
mkdir -p "$out"
P="/en/calendar/ /en/mail/ /en/tasks/ /en/contacts/ /en/search/ /en/settings/ /en/mail/view/"
node "$T/text.mjs" $base "$out/text.json" $P > "$out/text.log" 2>&1
node "$T/swaps.mjs" $base > "$out/swaps.txt" 2>&1
node "$T/removed.mjs" $base $P > "$out/removed.txt" 2>&1
node "$T/dialogs.mjs" $base "$out/dialogs-0.json" 0 $P > "$out/dialogs-0.log" 2>&1
node "$T/dialogs.mjs" $base "$out/dialogs-1.json" 1 $P > "$out/dialogs-1.log" 2>&1
node "$T/dialogs-swap.mjs" $base "$out/dialogs-swap.json" 1 /en/mail/ /en/tasks/ /en/contacts/ /en/settings/ > "$out/dialogs-swap.log" 2>&1
node "$T/thenpush.mjs" $base > "$out/thenpush.txt" 2>&1
node "$T/typing.mjs" $base > "$out/typing.txt" 2>&1
node "$T/ssecheck.mjs" $base > "$out/sse.txt" 2>&1
node "$T/reconnect.mjs" $port "$dist" > "$out/reconnect.txt" 2>&1
echo "checks for :$port in $out"
