#!/bin/sh
# The train runs this focused check in a fresh checkout: the repo rules, the web gate, the Articles home tests
# (followed list, paging, the switch, Write and back) and the mock browser check at 390 and 1440 wide.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
pnpm --dir web check
pnpm --dir web exec vitest run tests/articles-home.test.ts tests/followed-articles-view.test.ts tests/followed-articles.test.ts
(cd web && node scripts/build.ts)
node web/scripts/check-followed-articles.mjs
test -z "$(git status --porcelain)"
