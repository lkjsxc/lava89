#!/bin/sh
# One commands button: what it lists, a press against a drag, and New tab from its last row.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-commands-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm exec vitest run tests/commands.test.ts tests/topbar-popovers.test.ts tests/tab-grab.test.ts tests/ui.test.ts
pnpm build
node scripts/smoke-tab-grab.mjs
node scripts/smoke-fast-split.mjs
