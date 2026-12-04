#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
node scripts/check-rename-app.mjs
bash -n desktop/sign-android.sh
cargo fmt --manifest-path desktop/Cargo.toml --check
test -f dist/index.html || pnpm build
cargo test --locked --manifest-path desktop/Cargo.toml --lib --quiet
sh scripts/check-rename-app-linux.sh
echo "ok native application identity and profile transfer"
