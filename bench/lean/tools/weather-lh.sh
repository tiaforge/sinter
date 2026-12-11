#!/usr/bin/env bash
# Lighthouse on a built weather dist, the way lissy93/framework-benchmarks' lighthouse.py does it (at e58f6f6):
# - served like its serve.py (Flask send_file): uncompressed, no cache headers, under /sinter/app/, index.html for the
#   directory, at http://127.0.0.1:3000/sinter/app/?mock=true&_cb=<ms>
# - one headless Chrome launched with chrome_launcher.py's flags on --remote-debugging-port 9222 (its own profile dir),
#   and `lighthouse <url> --output json --quiet --port 9222 --throttling-method simulate --emulated-form-factor desktop
#   --only-categories performance` per run (Lighthouse 12 ignores --emulated-form-factor: these are MOBILE runs,
#   slow 4G + 4x CPU, as in the published results)
#   weather-lh.sh <built-dist> [runs=3]
# The dist must work under /sinter/app/: examples/weather's base './' does, or build with --base /sinter/app/.
# Env: LH (default bench/lean/.work's lighthouse 12.8.2), CHROME (/opt/pw-browsers/chromium), PORT (3000), CDP (9222),
#      OUT (reports dir, default <scratchpad>/lh-weather/<dist name>)
# Prints the median score / FCP / LCP / TBT / CLS / SI and each run's score.
set -euo pipefail
S=$(mkdir -p "$(dirname "$0")/../.work" && cd "$(dirname "$0")/../.work" && pwd)  # its checkouts and reports: bench/lean/.work
dist=$(cd "${1:?usage: weather-lh.sh <built-dist> [runs]}" && pwd); n=${2:-3}
[ -f "$dist/index.html" ] || { echo "no $dist/index.html"; exit 1; }
LH=${LH:-$S/lh/node_modules/.bin/lighthouse}; CHROME=${CHROME:-/opt/pw-browsers/chromium}
PORT=${PORT:-3000}; CDP=${CDP:-9222}
OUT=${OUT:-$S/lh-weather/$(basename "$dist")}; mkdir -p "$OUT"; rm -f "$OUT"/run-*.json
export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}" no_proxy="localhost,127.0.0.1,::1${no_proxy:+,$no_proxy}"
for p in "$PORT" "$CDP"; do curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$p/" && { echo "port $p is in use"; exit 1; }; done
pids=(); profile=$(mktemp -d); trap 'for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; sleep 0.5; rm -rf "$profile"' EXIT

node -e '
const { createServer } = require("http"), fs = require("fs"), path = require("path");
const [dir, port] = process.argv.slice(1), prefix = "/sinter/app/";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/vnd.microsoft.icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
createServer((req, res) => {
  const u = new URL(req.url, "http://x"); let p = decodeURIComponent(u.pathname);
  if (p === "/health") return res.writeHead(200, { "content-type": "application/json" }).end("{\"status\":\"ok\"}");
  if (p === "/sinter/app") p = prefix;
  if (!p.startsWith(prefix)) return res.writeHead(404).end("not found");
  let rest = p.slice(prefix.length); if (rest === "" || rest.endsWith("/")) rest += "index.html";
  const f = path.resolve(dir, rest);
  if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end("File not found");
  const body = fs.readFileSync(f);   // uncompressed, like Flask send_file
  res.writeHead(200, { "content-type": types[path.extname(f)] ?? "application/octet-stream", "content-length": body.length }).end(body);
}).listen(+port, "127.0.0.1");' "$dist" "$PORT" > "$OUT/serve.log" 2>&1 & pids+=($!)

"$CHROME" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-extensions --no-first-run \
  --disable-default-apps --disable-background-timer-throttling --disable-backgrounding-occluded-windows \
  --disable-renderer-backgrounding --disable-features=TranslateUI --disable-component-extensions-with-background-pages \
  --no-default-browser-check --disable-web-security --allow-running-insecure-content \
  --remote-debugging-port="$CDP" --user-data-dir="$profile" > "$OUT/chrome.log" 2>&1 & pids+=($!)
for _ in $(seq 50); do curl -sf --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/sinter/app/" \
  && curl -sf --noproxy '*' -o /dev/null "http://127.0.0.1:$CDP/json/version" && break; sleep 0.2; done

for i in $(seq 1 "$n"); do
  url="http://127.0.0.1:$PORT/sinter/app/?mock=true&_cb=$(date +%s%3N)"
  "$LH" "$url" --output json --output-path "$OUT/run-$i.json" --quiet --port "$CDP" --throttling-method simulate \
    --emulated-form-factor desktop \
    --chrome-flags "--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-extensions" \
    --only-categories performance > "$OUT/lh-$i.log" 2>&1 || echo "run $i failed (see $OUT/lh-$i.log)"
done
node -e '
const fs = require("fs"), [out, n] = process.argv.slice(1), rows = [];
for (let i = 1; i <= +n; i++) try { rows.push(JSON.parse(fs.readFileSync(`${out}/run-${i}.json`))); } catch {}
const med = (a) => { a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const v = (k) => med(rows.map((r) => r.audits[k].numericValue)), sc = rows.map((r) => Math.round(r.categories.performance.score * 100));
const fcp = rows.map((r) => Math.round(r.audits["first-contentful-paint"].numericValue));
console.log(`weather: runs ${rows.length} score ${med(sc)} (${sc.join(",")}) FCP ${v("first-contentful-paint").toFixed(0)} ms (${fcp.join(",")}) LCP ${v("largest-contentful-paint").toFixed(0)} ms TBT ${v("total-blocking-time").toFixed(0)} ms CLS ${v("cumulative-layout-shift").toFixed(4)} SI ${v("speed-index").toFixed(0)} ms`);
' "$OUT" "$n"
echo "reports: $OUT"
