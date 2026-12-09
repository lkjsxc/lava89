#!/bin/sh
# Japanese words: the placeholder-spacing rule, the string tables and guide, the public pages built from
# site-words, and the static checks.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cd web
node_modules/.bin/vitest run tests/words-ja.test.ts tests/ui.test.ts tests/guide.test.ts
node scripts/check.ts --static-only
node_modules/.bin/tsc -p .
node scripts/build.ts
node --check scripts/cancel-window-fixture.mjs
node --check scripts/check-wallet-pay-journeys.mjs
cd ..
pnpm check:repo
