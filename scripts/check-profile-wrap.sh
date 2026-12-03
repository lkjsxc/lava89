#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
CARGO_BUILD_JOBS=4 pnpm -s check:repo
pnpm --dir web check
pnpm --dir web test tests/profile-filter-fix.test.ts tests/profile-kinds-feed-scroll.test.ts tests/profile-kinds-scroll.test.ts tests/profile-pins.test.ts tests/profile-pins-position.test.ts tests/profile-pins-preview.test.ts
pnpm --dir web build
TMPDIR=$(mktemp -d /tmp/pw-XXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
(cd web && node scripts/check-profile-wrap-browser.mjs)
