#!/bin/sh
# Timer napplet gate: signed manifest/artifact hashes, then wall-clock, ringing, snooze, alarm and merge behavior.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node scripts/check-napplet-artifacts.mjs
node web/scripts/test-timer-napplet.mjs
