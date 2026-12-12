#!/bin/sh
# The Welcome tab (docs/interface-welcome.md): where it stands in the defaults, and how it draws for a visitor and a
# reader at a desk and on a phone (pnpm shots scenes; a scene fails if Welcome or its drifting notes never appear).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
cd web
pnpm exec vitest run tests/workspace-defaults.test.ts tests/accounts.test.ts tests/guide.test.ts
for only in 1440-light-en 390-dark-ja; do
  node scripts/shots.ts --only=$only --scenes=firstrun,welcome,welcome-reader
done
