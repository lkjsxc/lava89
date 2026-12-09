#!/bin/sh
# Translate a note (T1, T2 surfaces): the translate, panel, transport and stored-model tests, the web gate's static
# and type checks, and the translate shots in a real browser at one size, from the default build and from a build
# with the downloadable translator (LAVA89_OFFLINE_TRANSLATION=1, its Worker stood in for in the page).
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
node_modules/.bin/vitest run tests/note-translate.test.ts tests/translate-panel.test.ts \
  tests/offline-translation.test.ts tests/translation-stored.test.ts tests/guide.test.ts
node scripts/check.ts --static-only
node_modules/.bin/tsc -p .
node scripts/build.ts
node scripts/shots.ts --only=390-light-ja --scenes=translate,translate-download,translate-none
LAVA89_OFFLINE_TRANSLATION=1 node scripts/build.ts
LAVA89_OFFLINE_TRANSLATION=1 node scripts/shots.ts --only=390-light-ja \
  --scenes=translate-consent,translate-getting,translate-choose,translate-stored
node scripts/build.ts
cd ..
pnpm check:repo
