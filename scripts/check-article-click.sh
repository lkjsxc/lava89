#!/bin/sh
# The train runs this focused check in a fresh checkout (owner Post 195876): the repo rules, the web gate, the row
# pointer tests and the mock browser check that a press inside an open article or note opens no second tab, at 390
# and 1440 wide, with a mouse and with touch.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
pnpm --dir web check
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm --dir web exec vitest run tests/row-pointer.test.ts tests/open-once.test.ts tests/open-settings.test.ts tests/compose-quote.test.ts
(cd web && node scripts/build.ts)
node web/scripts/check-article-click.mjs
node web/scripts/check-row-pointer.mjs
test -z "$(git status --porcelain)"
