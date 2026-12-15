#!/usr/bin/env bash
# Runs lissy93/framework-benchmarks' shared Playwright suite (22 tests) against this app.
#   ./e2e.sh [playwright args…]
#   PLAYWRIGHT=1.63.0 ./e2e.sh   # another @playwright/test than the benchmark's lock file, for the browsers installed
# A copy of the benchmark repo (pinned below) gets this app as apps/sinter, registered as a framework the way the
# repo's README says to add one (frameworks.json, a test config, a dev:sinter script); its suite starts the app's
# dev server on port 3000 itself.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
REPO=https://github.com/lissy93/framework-benchmarks
COMMIT=${COMMIT:-e58f6f68494f2ffce5ae6d50f271324592b4e316}
work=${WORK:-$(mktemp -d)}

if [ ! -d "$work/.git" ]; then
  git clone -q "$REPO" "$work"
fi
git -C "$work" checkout -q "$COMMIT"
cd "$work"

rm -rf apps/sinter && ln -s "$here" apps/sinter
node -e '
const fs = require("fs");
const fw = JSON.parse(fs.readFileSync("frameworks.json", "utf8"));
fw.frameworks = fw.frameworks.filter((f) => f.id !== "sinter").concat({
  id: "sinter", name: "sinter", dir: "sinter", assetsDir: "public",
  build: { buildCommand: "vite build", hasNodeModules: true, devCommand: "vite --port 3000", lintFiles: ["js"] },
});
fs.writeFileSync("frameworks.json", JSON.stringify(fw, null, 2));
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.scripts["dev:sinter"] = "cd apps/sinter && npx vite --port 3000";
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2));
'
printf "const { createConfig } = require('./playwright.config.base.js');\n\nmodule.exports = createConfig('sinter');\n" \
  > tests/config/playwright-sinter.config.js

[ -d node_modules ] || npm ci --no-audit --no-fund --ignore-scripts
[ -z "${PLAYWRIGHT:-}" ] || npm install --no-save --no-audit --no-fund "@playwright/test@$PLAYWRIGHT"
[ -d "$here/node_modules" ] || npm --prefix "$here" install --no-audit --no-fund
CI=1 npx playwright test --config=tests/config/playwright-sinter.config.js --reporter=list --trace off "$@"
