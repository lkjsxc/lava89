#!/bin/sh
# A poll is a post with its options and results, and its votes are asked where it says (docs/engine-proposals/2026-12-28-polls.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cargo test -q -p lava89-core --test engine_polls_test --test engine_kind_policy_test --test engine_profile_posts_test
cd web
pnpm exec tsc --noEmit
exec pnpm exec vitest run tests/polls.test.ts tests/view-generic-face.test.ts
