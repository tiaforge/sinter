#!/usr/bin/env bash
# lissy93/framework-benchmarks' shared Playwright suite (22 tests) against a sinter weather app dir, registered in a
# copy of the benchmark repo the way examples/weather/e2e.sh does it (apps/sinter symlink, frameworks.json entry,
# tests/config/playwright-sinter.config.js, a dev:sinter script). The suite's webServer starts `npm run dev:sinter` on
# port 3000 and tests http://localhost:3000/?mock=true.
#   weather-e2e.sh <weather-app-dir> [vite-config]      (vite-config: a file in that dir, default its vite.config.js)
# Env:
#   MODE=dev (default)   what the suite does: `vite --port 3000 [--config cfg]` (Vite dev server)
#   MODE=preview         `vite build [--config cfg]` into a temp outDir, then `vite preview --port 3000` of it:
#                        tests the BUILT app (use this for plugins that only act at build time)
#   FB  the benchmark checkout (default: bench/lean/.work's fb, at e58f6f6). PLAYWRIGHT (default 1.63.0: the version
#       whose Chromium, rev 1243, is in /opt/pw-browsers; the repo's lockfile pins 1.64.0, which wants rev 1248, not installed)
#   RETRIES (default 0; the suite's own CI default is 2)
# Extra args after the config are passed to playwright. Prints "WEATHER-E2E passed=N failed=N flaky=N".
set -euo pipefail
S=$(mkdir -p "$(dirname "$0")/../.work" && cd "$(dirname "$0")/../.work" && pwd)  # its checkouts and reports: bench/lean/.work
app=$(cd "${1:?usage: weather-e2e.sh <weather-app-dir> [vite-config]}" && pwd); shift
cfg=${1:-vite.config.js}; [ $# -gt 0 ] && shift
[ -f "$app/$cfg" ] || { echo "no $app/$cfg"; exit 1; }
FB=${FB:-$S/fb}; MODE=${MODE:-dev}; PLAYWRIGHT=${PLAYWRIGHT:-1.63.0}; RETRIES=${RETRIES:-0}
COMMIT=e58f6f68494f2ffce5ae6d50f271324592b4e316
export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}" no_proxy="localhost,127.0.0.1,::1${no_proxy:+,$no_proxy}"
export PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}

[ -d "$FB/.git" ] || git clone -q https://github.com/lissy93/framework-benchmarks "$FB"
git -C "$FB" checkout -q "$COMMIT" -- . 2>/dev/null || git -C "$FB" checkout -q "$COMMIT"
cd "$FB"
if curl -s --noproxy '*' -o /dev/null http://localhost:3000/; then echo "something already answers on :3000; stop it (the suite would reuse it unless CI)"; exit 1; fi

[ -e "$app/node_modules/.bin/vite" ] || npm --prefix "$app" install --no-audit --no-fund
rm -rf apps/sinter && ln -s "$app" apps/sinter
outdir=
if [ "$MODE" = preview ]; then
  outdir=$(mktemp -d "${TMPDIR:-/tmp}/weather-dist.XXXX")
  (cd "$app" && ./node_modules/.bin/vite build --config "$cfg" --outDir "$outdir" --emptyOutDir --logLevel warn)
  dev="cd apps/sinter && npx vite preview --config $cfg --outDir $outdir --port 3000 --strictPort"
else
  dev="cd apps/sinter && npx vite --config $cfg --port 3000 --strictPort"
fi
trap '[ -n "$outdir" ] && rm -rf "$outdir"; rm -f "$FB/apps/sinter"' EXIT
DEV="$dev" node -e '
const fs = require("fs");
const fw = JSON.parse(fs.readFileSync("frameworks.json", "utf8"));
fw.frameworks = fw.frameworks.filter((f) => f.id !== "sinter").concat({
  id: "sinter", name: "sinter", dir: "sinter", assetsDir: "public",
  build: { buildCommand: "vite build", hasNodeModules: true, devCommand: "vite --port 3000", lintFiles: ["js"] },
});
fs.writeFileSync("frameworks.json", JSON.stringify(fw, null, 2));
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.scripts["dev:sinter"] = process.env.DEV;
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2));
'
printf "const { createConfig } = require('./playwright.config.base.js');\n\nmodule.exports = createConfig('sinter');\n" \
  > tests/config/playwright-sinter.config.js

[ -d node_modules ] || npm ci --no-audit --no-fund --ignore-scripts
have=$(node -p 'require("@playwright/test/package.json").version' 2>/dev/null || true)
[ "$have" = "$PLAYWRIGHT" ] || npm install --no-save --no-audit --no-fund "@playwright/test@$PLAYWRIGHT"

echo "app: $app  config: $cfg  mode: $MODE  playwright: $PLAYWRIGHT"
t0=$(date +%s); set +e
CI=1 PLAYWRIGHT_JSON_OUTPUT_FILE="$FB/test-results/weather.json" npx playwright test \
  --config=tests/config/playwright-sinter.config.js --reporter=list,json --trace off --retries "$RETRIES" "$@"
status=$?; set -e
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), s = r.stats, fails = [];
const walk = (su, p) => { for (const sp of su.specs ?? []) for (const t of sp.tests) if (t.status !== "expected")
  fails.push(`${t.status}: ${[...p, sp.title].join(" > ")}`); for (const c of su.suites ?? []) walk(c, [...p, c.title]); };
for (const su of r.suites) walk(su, []);
console.log(`\nWEATHER-E2E passed=${s.expected} failed=${s.unexpected} flaky=${s.flaky} skipped=${s.skipped} duration=${(s.duration/1000).toFixed(1)}s`);
for (const f of fails) console.log("  " + f);' "$FB/test-results/weather.json" || true
echo "total: $(( $(date +%s) - t0 )) s"
exit $status
