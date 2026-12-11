# sourced by the tools' shell scripts: where things are. Everything can be overridden from the environment.
#   REPO        this repository (from the script's location)
#   DIRECT      bench/direct: the plugin and runtime
#   WORK        scratch output: runs, copies, builds, Caley run dirs (default bench/direct/.work, git-ignored)
#   CALEY_BIN   Caley's backend binary (cd <caley>/backend && cargo build: target/debug/caley); Caley tools only
DIRECT=${DIRECT:-$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)}
REPO=${REPO:-$(cd "$DIRECT/../.." && pwd)}
WORK=${WORK:-$DIRECT/.work}
mkdir -p "$WORK"
