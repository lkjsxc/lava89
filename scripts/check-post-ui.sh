#!/bin/sh
# Train check for the phone Post layer, pin confirmation and attribution: focused tests, then the mock-build browser smoke.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-post-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm vitest run tests/attribution.test.ts tests/note-pins.test.ts tests/post-layer.test.ts tests/acts-ui.test.ts
node scripts/build.ts
node scripts/smoke-post-layer.mjs
