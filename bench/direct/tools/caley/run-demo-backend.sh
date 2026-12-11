#!/bin/sh
# Start Caley's Rust backend in demo mode, serving the minified Caley build (needs rustc >= 1.98; built with:
#   cd caley/backend && CARGO_TARGET_DIR=../../caley-target cargo build)
S=/tmp/claude-0/s/685324023975/scratchpad
mkdir -p $S/caley-run && cd $S/caley-run
DEMO_MODE=true APP_BASE_URL=http://localhost:3000 ENCRYPTION_KEY=demo-key STATIC_DIR=${STATIC_DIR:-$S/caley/frontend/dist} \
  exec $S/caley-target/debug/caley
