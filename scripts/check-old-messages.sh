#!/bin/sh
# Train entry point for the read-only Old messages (NIP-04) surface: web-only, mock engine.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cd web
pnpm exec tsc --noEmit -p .
pnpm exec vitest run tests/old-messages.test.ts tests/dm-ui.test.ts tests/dm-stream.test.ts tests/ui.test.ts
pnpm exec biome check src/views/old-messages.ts src/views/old-message.ts src/views/messages.ts tests/old-messages.test.ts
pnpm build
