#!/bin/sh
# Scroll geometry and reading-priority hints: no per-face double reads or per-step Worker hints.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cd web
node scripts/check.ts --static-only
node_modules/.bin/tsc -p .
node_modules/.bin/biome check src/views/avatar-owner.ts src/views/avatar-visible.ts src/engine/reading-hints.ts src/engine/startup.ts tests/avatar-support.ts tests/cpu-scroll.test.ts
node_modules/.bin/vitest run --maxWorkers=4 tests/cpu-scroll.test.ts tests/avatar*.test.ts tests/note-time.test.ts tests/zap-client.test.ts tests/public-snapshots.test.ts tests/pinned-snapshots.test.ts tests/public-snapshot-moment.test.ts
