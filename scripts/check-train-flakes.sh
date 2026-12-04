#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web exec vitest run tests/emoji-preload-lifetime.test.ts
pnpm --dir web build
node web/scripts/smoke-phone-fields.ts --tile-menu-only
