#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
CARGO_BUILD_JOBS=4 cargo test -q -p lava89-core --test engine_profile_more_test
pnpm --dir web exec vitest run tests/profile-kinds-scroll.test.ts tests/profile-kinds-feed-scroll.test.ts tests/profile-pins.test.ts tests/profile-pins-position.test.ts tests/profile-pins-preview.test.ts tests/profile-filter-fix.test.ts tests/ui.test.ts
pnpm --dir web build
cd web
node scripts/check-profile-wrap-browser.mjs
node scripts/check-profile-more-browser.mjs
