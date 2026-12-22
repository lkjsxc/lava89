#!/bin/sh
# Posts 233956, 234032 and 234231: presses after or while rows move, the time rail without a return mark, history status in the flow.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
scratch=$(mktemp -d /tmp/lava89-steady-XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
pnpm --dir web check
pnpm --dir web exec vitest run tests/tap-guard.test.ts tests/tap-guard-slid.test.ts tests/emoji-aim.test.ts tests/emoji-freq-steady.test.ts tests/feed-history.test.ts tests/time-rail.test.ts \
  tests/time-rail-labels.test.ts tests/time-marks.test.ts
pnpm --dir web build
(cd web && node scripts/smoke-arrival-press.mjs)
pnpm check:repo
