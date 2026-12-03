#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/menu-keep.test.ts tests/feed-place.test.ts tests/feed-draw-identity.test.ts tests/note-redraw.test.ts
pnpm --dir web build
TMPDIR=$(mktemp -d /tmp/mk-XXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
(cd web && node scripts/check-menu-keep-browser.mjs)
