#!/bin/sh
# All output lives in ignored worktree paths. No services or deployments.
set -eu
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
set --
if [ "${LAVA89_ENGINE_HARNESS:-0}" = "1" ]; then set -- --features=harness; fi
pkg=tmp/engine-pkg
if [ "${LAVA89_ENGINE_LIBRARY:-0}" = "1" ]; then
  set -- --features=library-only
  pkg=tmp/engine-library-pkg
elif [ "${LAVA89_FOLLOWING_SHARDS:-0}" = "1" ]; then
  set -- "$@" --features=following-shards
fi
cargo build --release "$@" -p lava89-engine-worker --target wasm32-unknown-unknown
bindgen="${LKJSTR_WASM_BINDGEN:-wasm-bindgen}"
if ! command -v "$bindgen" >/dev/null 2>&1; then
  bindgen="$PWD/tmp/cache/wasm-bindgen/wasm-bindgen"
fi
# The standalone package ships index.d.ts only. Omit the glue declaration and its self-reference.
set -- --target web --remove-name-section
if [ "${LAVA89_ENGINE_LIBRARY:-0}" = "1" ]; then set -- "$@" --no-typescript; fi
"$bindgen" "$@" --out-dir "$pkg" "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/lava89_engine.wasm"
if [ "${LAVA89_ENGINE_LIBRARY:-0}" = "1" ]; then
  node scripts/check-library-exports.mjs "$pkg"
elif [ "${LAVA89_ENGINE_HARNESS:-0}" != "1" ]; then
  node scripts/engine-production-check.mjs "$pkg"
fi
