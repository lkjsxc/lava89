#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"

export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi

pin=$(sed -n 's/^channel = "\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)"$/\1/p' rust-toolchain.toml)
compiler=$(rustc --version)
case "$compiler" in
  "rustc $pin "*) ;;
  *) printf 'Expected an exact Rust toolchain pin matching the compiler, got %s (pin: %s)\n' "$compiler" "$pin" >&2; exit 1 ;;
esac

pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo run -q -p lava89-xtask -- quiet docker-verify
