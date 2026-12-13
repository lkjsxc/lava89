#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-drop-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec vitest run tests/layout-sizes.test.ts tests/tab-flick.test.ts tests/tab-grab.test.ts
pnpm --dir web build
(cd web && node scripts/smoke-drop-release.mjs)
(cd web && node scripts/smoke-fast-split.mjs)
pnpm check:repo
