#!/bin/sh
# Menus that held one item (2026-12-10, after owner Post 196288): focused unit tests, the browser check of each ⋯ that
# became a button or went (390 and 1440 px), the moment, act-row and DM checks it touches, the formatter and the
# repository gate.
set -eu
cd "$(git rev-parse --show-toplevel)"
scratch=$(mktemp -d /tmp/l89-menu-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/single-item-menus.test.ts tests/post-row-ui.test.ts tests/act-controls.test.ts \
  tests/dm-ui.test.ts tests/moment.test.ts tests/menu-keep.test.ts
pnpm --dir web build
(cd web && node scripts/check-menus.ts && node scripts/check-menu-moment.ts && node scripts/check-act-on-acts.mjs &&
  node scripts/smoke-dm-recipient.ts)
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm check:repo
