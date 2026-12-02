#!/bin/sh
# Fresh release-train checkout: install both pinned workspaces, then verify the web and focused regressions.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web check
pnpm --dir web test tests/profile-filter-fix.test.ts tests/profile-kinds-feed-scroll.test.ts tests/profile-kinds-scroll.test.ts tests/profile-pins.test.ts tests/profile-pins-position.test.ts tests/profile-pins-preview.test.ts
