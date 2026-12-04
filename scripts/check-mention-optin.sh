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
cargo test -p lava89-protocol --test content_tags_test
cargo test -p lava89-core --test engine_mention_publish_test --test engine_wire_review_test
pnpm --dir web exec vitest run tests/compose-mentions.test.ts tests/person-address.test.ts tests/review-fields.test.ts
pnpm --dir web check --static-only
pnpm --dir web build:real
node web/scripts/check-mention-optin.mjs
echo "ok mention opt-in"
