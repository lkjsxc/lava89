#!/bin/sh
# The train's check for the Calendars tab: the engine's calendar source and RSVP flow (core unit and integration
# tests), the wire contract, and the tab's web check and unit tests (times, rows, answers and the version gate).
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test -p lava89-core --lib -- calendar_events wire
for t in engine_calendar_test engine_calendar_fields_test engine_calendar_mute_test engine_calendar_rsvp_test \
  engine_calendar_rsvp_valid_test engine_calendar_rsvp_flow_test engine_calendar_rsvp_head_test; do
  cargo test -p lava89-core --test "$t"
done
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
node --test scripts/engine-contract.test.mjs
pnpm --dir web check
pnpm --dir web exec vitest run --maxWorkers=4 tests/calendar.test.ts tests/gated.test.ts
