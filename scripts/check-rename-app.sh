#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
node scripts/check-rename-app.mjs
bash -n desktop/sign-android.sh
cargo fmt --manifest-path desktop/Cargo.toml --check
test -f dist/index.html || pnpm build
cargo test --locked --manifest-path desktop/Cargo.toml --lib --quiet
sh scripts/check-rename-app-linux.sh
echo "ok native application identity and profile transfer"
