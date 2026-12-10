#!/bin/sh
# The train runs this focused check in a fresh checkout: a tap on a partly hidden tab at 390 px no longer closes it
# (the bar scrolled the tab's × under the finger and the tap's click closed the tab; check-reaction-grace.sh was red on
# 5beaa4e15 for this). The × closes only on a press that began on it, or from the keyboard. Unit tests, the repo and
# web gates, the formatter, then the real-engine reaction grace check at 390 and 1440 px.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
pnpm --dir web check
(cd web && node_modules/.bin/biome format scripts src tests)
pnpm --dir web exec vitest run tests/close-button.test.ts
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
sh scripts/check-reaction-grace.sh
test -z "$(git status --porcelain)"
