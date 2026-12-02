#!/bin/sh
# Own-note media deletion and switching in the media tab: web check (rules, types, biome, vitest), the focused tests,
# then the mock-build walk with captures in both sizes, themes and languages (loopback only).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-mui-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web check
cd web
pnpm exec vitest run tests/media-ui.test.ts tests/media-lifetime.test.ts tests/media-delete-data.test.ts
node scripts/build.ts
node scripts/shots-media-ui.ts "$scratch/shots"
