#!/bin/sh
# All output lives in ignored worktree paths. No services or deployments.
set -eu
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
set --
if [ "${LAVA89_ENGINE_HARNESS:-0}" = "1" ]; then set -- --features=harness; fi
pkg=tmp/engine-pkg
if [ "${LAVA89_ENGINE_LIBRARY:-0}" = "1" ]; then
  # Global flags would replace the target's wasm_js cfg and the remaps below.
  if [ -n "${RUSTFLAGS+x}${CARGO_ENCODED_RUSTFLAGS+x}" ]; then
    echo 'Unset RUSTFLAGS and CARGO_ENCODED_RUSTFLAGS for lava89lib. Use CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS.' >&2
    exit 1
  fi
  # Merge a TOML array with the target flags, keeping paths with spaces intact.
  remaps=$(node -p 'JSON.stringify([
    "--remap-path-prefix=" + process.cwd() + "=/build/src",
    "--remap-path-prefix=" + require("node:path").resolve(process.argv[1]) + "=/build/cargo"
  ])' -- "${CARGO_HOME:-$HOME/.cargo}")
  feature=library-only
  pkg=tmp/engine-library-pkg
  if [ "${LAVA89_ENGINE_READ:-0}" = 1 ]; then
    feature=library-read
    pkg=tmp/engine-reader-pkg
  fi
  set -- --features="$feature" --config "target.wasm32-unknown-unknown.rustflags=$remaps"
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
