#!/bin/sh
# The same reply retains Home's geometry in Notifications, across themes and viewport sizes.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run --maxWorkers=4 tests/reply-parent-ui.test.ts tests/reply-parent-data.test.ts tests/post-row-ui.test.ts
pnpm --dir web build
scratch=$(mktemp -d /tmp/rs-XXXX)
export TMPDIR="$scratch"
trap 'rm -rf "$scratch"' EXIT
(cd web && node scripts/check-reply-shared.mjs "$@")
