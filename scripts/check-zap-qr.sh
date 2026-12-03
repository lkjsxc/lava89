#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/zap-qr-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -q -p lava89-core --test engine_zaps_test
cargo build -q -p lava89-nips --example zap-fixtures
pnpm --dir web check
pnpm --dir web build:real
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=zap.fixture.invalid' \
  -keyout "$scratch/key.pem" -out "$scratch/cert.pem" > /dev/null 2>&1
ZAP_QR_TLS="$scratch" node web/scripts/smoke-zap-qr.mjs
