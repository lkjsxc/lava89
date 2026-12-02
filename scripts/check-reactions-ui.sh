#!/bin/sh
# Train check for reaction disclosure, the Activity tab, notification targets and reply parents: the web check
# (types, lint, every unit test), then the focused mock-engine tests by name so a failure points at this slice.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web check
cd web
pnpm vitest run tests/reactions-ui.test.ts tests/reply-parent-ui.test.ts tests/reply-parent-data.test.ts tests/ui.test.ts
