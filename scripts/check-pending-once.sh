#!/bin/sh
# A post being sent shows once: the native row test, repository rules and the real-Worker browser check.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4 PATH="$HOME/.cargo/bin:$PATH"
cargo test -q -p lava89-core --lib a_signed_note_row_names_its_draft_until_a_relay_accepts_it
pnpm check:repo
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
pnpm --dir web build:real
scratch=$(mktemp -d /tmp/l89-once-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
TMPDIR="$scratch" node web/scripts/check-pending-once.mjs
