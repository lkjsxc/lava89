#!/bin/sh
# A vote is picked, sent on purpose and counted once a relay accepts it (docs/engine-proposals/2026-12-28-poll-vote.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -q -p lava89-core --test engine_poll_vote_test --test engine_polls_test
cd web
pnpm exec tsc --noEmit
exec pnpm exec vitest run tests/poll-vote.test.ts tests/polls.test.ts
