#!/bin/sh
# A post the engine lost its record of can be sent again or removed (docs/post-recovery.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/lost-note.test.ts tests/compose-pending.test.ts tests/delivery-outbox.test.ts
pnpm --dir web build
(cd web && node scripts/check-lost-note.mjs)
(cd web && node scripts/check-pending-row-space.mjs)
