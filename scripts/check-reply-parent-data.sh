#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4 cargo test -p lava89-core \
  --test engine_reply_parent_test \
  --test engine_activity_data_test \
  --test engine_visibility_test \
  --test engine_kind_privacy_test \
  --test engine_channels_test \
  --test engine_hydration_context_test \
  --test engine_acts_notifications_test \
  --test engine_cover_notifications_test \
  --test engine_cover_safety_test
pnpm --dir web check
pnpm --dir web exec vitest run tests/reply-parent-data.test.ts tests/public-snapshot-profile-cache.test.ts
