#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-search-line-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/search-query.test.ts tests/search-line.test.ts tests/review-fields.test.ts tests/feed-bar.test.ts
pnpm build
node scripts/check-search-line.mjs
