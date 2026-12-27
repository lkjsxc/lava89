#!/bin/sh
# Reply and reaction on a zap, against a loopback relay and wallet server (docs/act-rows.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}" RUST_TEST_THREADS="${RUST_TEST_THREADS:-4}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89zap-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=zap.fixture.invalid \
  -addext subjectAltName=DNS:zap.fixture.invalid -keyout "$scratch/key.pem" \
  -out "$scratch/cert.pem" >/dev/null 2>&1
export ZAP_ACTS_TLS="$scratch"
# The native and WASM builds share no Cargo lock, and each screen size has its own relay: run both pairs side by side.
(cargo test -p lava89-core --test engine_zap_acts_test && cargo build -p lava89-nips --example zap-fixtures) &
native=$!
built=0
pnpm --dir web build:real || built=$?
wait "$native"
[ "$built" = 0 ]
node web/scripts/check-zap-acts.mjs phone &
phone=$!
wide=0
node web/scripts/check-zap-acts.mjs wide || wide=$?
wait "$phone"
exit "$wide"
