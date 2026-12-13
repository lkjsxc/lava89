#!/bin/sh
# The train's check for the bar, tile menu, Napplet Home and vertical tabs: the web check, the unit tests and the mock
# smoke, which holds the tile head, menu and vertical-tab checks (scripts/smoke-zoom.ts).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-tabs-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
pnpm check
pnpm vitest run tests/pane-menu.test.ts tests/render-zoom.test.ts tests/ui.test.ts
node scripts/build.ts
node scripts/smoke.ts
node scripts/smoke-bar-bottom.mjs
