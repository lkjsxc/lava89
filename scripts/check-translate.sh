#!/bin/sh
# Translate a note (T1): the translate module and note panel tests, the web gate's static and type checks,
# and the translate shots in a real browser at one size.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
if [ -z "${LAVA89_CHROME:-}" ]; then
  LAVA89_CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort | tail -n 1)
  export LAVA89_CHROME
fi
scratch=$(mktemp -d /tmp/l89-tr-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
cd web
node_modules/.bin/vitest run tests/note-translate.test.ts
node scripts/check.ts --static-only
node_modules/.bin/tsc -p .
node scripts/build.ts
node scripts/shots.ts --only=390-light-ja --scenes=translate,translate-download,translate-none
cd ..
pnpm check:repo
