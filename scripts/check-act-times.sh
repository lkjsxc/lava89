#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89times-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cargo test -p lava89-core --test engine_acts_profile_test --test engine_acts_notifications_test --test engine_activity_data_test
pnpm --dir web exec vitest run tests/note-time.test.ts tests/acts-ui.test.ts tests/act-controls.test.ts tests/activity-timeline.test.ts tests/reposters-ui.test.ts tests/reactions-ui.test.ts tests/note-quote.test.ts tests/note-via.test.ts tests/public-snapshot-model.test.ts tests/moment.test.ts
pnpm --dir web exec tsc -p . --noEmit
pnpm --dir web build:real
node web/scripts/check-act-times.mjs
pnpm check:repo
git diff --quiet
