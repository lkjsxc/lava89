#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/event-json.test.ts tests/post-row-ui.test.ts tests/pane-menu.test.ts
pnpm --dir web build
cd web
node scripts/check-event-json.ts
