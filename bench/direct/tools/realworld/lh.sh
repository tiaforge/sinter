#!/usr/bin/env bash
# Lighthouse (the framework-benchmarks command: lighthouse 12.8.2, simulated throttling, desktop form factor,
# performance only) on a build's home page and an article page, N runs each, medians.
#   tools/realworld/lh.sh <dist-dir> [runs=5]          (a build for the local API: tools/realworld/build.sh <app> <dist>)
# Env: PORT (static server, 4190), API_PORT (8000), OUT (JSON reports dir, default $WORK/lh-out/<name>-<FORM>),
#      PAGES ("home article", default; "home" for the home page only)
#      FORM=bench (default): the benchmark's exact flags. Its `--emulated-form-factor desktop` is not a Lighthouse 12 flag
#        and is ignored, so these runs are Lighthouse's default MOBILE (Moto G Power screen, 150 ms RTT / 1.6 Mbps, 4x CPU)
#      FORM=desktop: `--preset desktop` (desktop screen, 40 ms RTT / 10 Mbps, no CPU slowdown)
# Starts the API (tools/realworld/api.mjs) if nothing answers on API_PORT and serves <dist-dir> with tools/realworld/serve.mjs (gzip, _redirects);
# stops whatever it started. The article is the first in the global feed (a seeded one with a Markdown body).
set -euo pipefail
rw=$(cd "$(dirname "$0")" && pwd); . "$rw/../env.sh"
dist=$(cd "${1:?usage: lh.sh <dist-dir> [runs]}" && pwd); n=${2:-5}
PORT=${PORT:-4190}; API_PORT=${API_PORT:-8000}; API="http://127.0.0.1:$API_PORT/api"; FORM=${FORM:-bench}
LH=${LH:-lighthouse}   # lighthouse 12.8.2 on PATH, or LH=<path>
export CHROME_PATH=${CHROME_PATH:-/opt/pw-browsers/chromium}
OUT=${OUT:-$WORK/lh-out/$(basename "$dist")-$FORM}; mkdir -p "$OUT"
pids=(); trap 'for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done' EXIT
up() { curl -sf --noproxy '*' -o /dev/null "$API/tags"; }
if ! up; then
  PORT=$API_PORT HOST=127.0.0.1 CONDUIT_ISOLATE=0 DATA="$OUT/conduit.db" bun "$rw/api.mjs" > "$OUT/api.log" 2>&1 & pids+=($!)
  for _ in $(seq 50); do up && break; sleep 0.2; done; up || { cat "$OUT/api.log"; exit 1; }
fi
node "$rw/serve.mjs" "$dist" "$PORT" > "$OUT/serve.log" 2>&1 & pids+=($!)
for _ in $(seq 50); do curl -sf --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.2; done
slug=$(curl -s --noproxy '*' "$API/articles?limit=1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).articles[0].slug))')
flags=(--throttling-method simulate); [ "$FORM" = bench ] && flags+=(--emulated-form-factor desktop); [ "$FORM" = desktop ] && flags+=(--preset desktop)
for page in ${PAGES:-home article}; do
  path=/; [ $page = article ] && path=/article/$slug
  for i in $(seq 1 "$n"); do
    "$LH" "http://localhost:$PORT$path?_cb=$RANDOM$i" --output json --output-path "$OUT/$page-$i.json" --quiet "${flags[@]}" \
      --chrome-flags="--headless --no-sandbox --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-extensions" \
      --only-categories performance > /dev/null 2>&1 || echo "run $page $i failed"
  done
  node -e '
const fs=require("fs"),[out,page,n]=process.argv.slice(1);const rows=[];for(let i=1;i<=+n;i++){try{rows.push(JSON.parse(fs.readFileSync(`${out}/${page}-${i}.json`)))}catch{}}
const med=a=>{a=[...a].sort((x,y)=>x-y);const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2};
const v=k=>med(rows.map(r=>r.audits[k].numericValue));
console.log(`${page}: runs ${rows.length} score ${med(rows.map(r=>Math.round(r.categories.performance.score*100)))} (${rows.map(r=>Math.round(r.categories.performance.score*100)).join(",")}) FCP ${v("first-contentful-paint").toFixed(0)} ms LCP ${v("largest-contentful-paint").toFixed(0)} ms TBT ${v("total-blocking-time").toFixed(0)} ms CLS ${v("cumulative-layout-shift").toFixed(4)} SI ${v("speed-index").toFixed(0)} ms`);' "$OUT" "$page" "$n"
done
echo "reports: $OUT"
