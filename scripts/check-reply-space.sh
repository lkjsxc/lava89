#!/bin/sh
# Shared timeline reply geometry, compact contexts, and reading-place regressions.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/reply-parent-ui.test.ts tests/reply-parent-data.test.ts tests/post-row-ui.test.ts tests/note-redraw.test.ts tests/feed-place.test.ts tests/feed-paging.test.ts tests/feed-live.test.ts tests/feed-notification-scroll.test.ts
pnpm --dir web build
scratch=$(mktemp -d /tmp/rs-XXXX)
export TMPDIR="$scratch"
trap 'rm -rf "$scratch"' EXIT
(cd web && node scripts/check-reply-shared.mjs && node scripts/check-reply-space.mjs && node scripts/check-pending-row-space.mjs && node scripts/check-post-row-ui.mjs && node scripts/smoke-feed-overlap.ts)
