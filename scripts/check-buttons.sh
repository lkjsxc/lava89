#!/bin/sh
# The buttons cleanup (owner Post 196288): focused unit tests, the browser checks of the removed and moved controls,
# the send log through Settings › About, and the repository gate.
set -eu
cd "$(git rev-parse --show-toplevel)"
scratch=$(mktemp -d /tmp/l89-btn-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/compose-pending.test.ts tests/post-row-ui.test.ts tests/post-timing-offer.test.ts \
  tests/note-pins.test.ts tests/wallet-tab.test.ts tests/event-json.test.ts
pnpm --dir web build
(cd web && node scripts/check-buttons.ts && node scripts/check-event-json.ts)
sh scripts/check-post-timing.sh
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm check:repo
