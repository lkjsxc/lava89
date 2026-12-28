#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir tiles test
scratch=$(mktemp -d /tmp/lava89-drop-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web exec vitest run tests/resize.test.ts tests/tab-flick.test.ts tests/tab-grab.test.ts \
  tests/attribution.test.ts tests/reactions-ui.test.ts tests/ui.test.ts
pnpm --dir web build
(cd web && node scripts/smoke-drop-release.mjs)
(cd web && node scripts/smoke-fast-split.mjs)
(cd web && node scripts/smoke-tab-grab.mjs)
(cd web && node scripts/smoke-post-layer.mjs)
pnpm check:repo
