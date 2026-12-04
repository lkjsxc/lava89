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
scratch=$(mktemp -d /tmp/l89quote-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --lib reference_cards
cargo test -p lava89-core --test engine_event_context_test
pnpm --dir web exec vitest run tests/reading-order.test.ts tests/reference-cards.test.ts tests/reference-post.test.ts tests/note-quote.test.ts tests/event-context.test.ts
pnpm --dir web exec tsc -p .
pnpm --dir web build:real
node web/scripts/check-quote-cards.mjs
pnpm check:repo
