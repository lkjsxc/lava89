#!/bin/sh
# Owner Post 199412: a reaction pressed into silently dead relay sockets (phone sleep, dropped NAT mapping) failed after
# 60 s although the relays reconnected after 6 s. The train runs this in a fresh checkout: gates, formatter, engine tests,
# then the real-engine dead-socket check (red on 8bdc6e953) and the one-EVENT-per-action settlement check.
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
(cd web && node_modules/.bin/biome format scripts src tests)
cargo test -q -p lava89-core --lib counted_act_receipt
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/lava89-dead-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-dead-socket-publish.mjs
TMPDIR="$scratch" node web/scripts/check-reaction-settlement.mjs
test -z "$(git status --porcelain)"
