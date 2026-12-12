#!/bin/sh
# Clock timers and alarms gate (formerly the Timer napplet): signed manifest/artifact hashes, then wall-clock, ringing,
# snooze, alarm, merge, hand-over and dial-mark behavior, and the stopwatch with laps.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node scripts/check-napplet-artifacts.mjs
node web/scripts/test-timer-napplet.mjs
node web/scripts/test-clock-stopwatch.mjs
