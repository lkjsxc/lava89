#!/bin/sh
# No HTML, Trunk, deployment or external cache writes.
set -eu
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export LAVA89_ENGINE_HARNESS=0
export CARGO_HOME="${CARGO_HOME:-$PWD/tmp/cargo-home}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$PWD/tmp/cache}"
export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$PWD/tmp/config}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$PWD/tmp/data}"
export TMPDIR="$PWD/tmp/temp"
log_dir="${LKJSTR_SMOKE_OUTPUT:-tmp}"
log="$log_dir/engine-package.log"
mkdir -p "$TMPDIR" "$log_dir"
sh scripts/engine-build.sh > "$log" 2>&1 || { tail -40 "$log"; exit 1; }
if [ "${LAVA89_ENGINE_LIBRARY:-0}" = "1" ]; then
  mkdir -p tmp/engine-library-dist
  cp tmp/engine-library-pkg/lava89_engine.js tmp/engine-library-pkg/lava89_engine_bg.wasm tmp/engine-library-dist/
  cp engine/library-worker.js tmp/engine-library-dist/worker.js
  cp LICENSE NOTICE tmp/engine-library-dist/
  wc -c tmp/engine-library-dist/*
  exit 0
fi
mkdir -p tmp/engine-dist
cp tmp/engine-pkg/lava89_engine.js tmp/engine-pkg/lava89_engine_bg.wasm engine/worker.js engine/shared.js engine/transport.js engine/transport-avatars.js engine/transport-lifecycle.js engine/transport-admission.js engine/transport-host.js tmp/engine-dist/
cp LICENSE NOTICE tmp/engine-dist/
wc -c tmp/engine-dist/*
