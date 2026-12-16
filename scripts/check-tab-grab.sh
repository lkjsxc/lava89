#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-tab-grab-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/tab-grab.test.ts tests/h-attrs.test.ts
pnpm build
node scripts/smoke-tab-grab.mjs
