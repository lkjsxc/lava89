#!/bin/sh
# The train runs this focused check in a fresh checkout: the repo rules, the web gate, the Custom emoji home's own
# tests (Discover scopes incl. following-only, Mine, Create/edit/delete on the mock engine, partial membership
# failure) and its screenshot scenes at 1440x900 and 390x844 in both themes and languages. No public relays.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check:repo
pnpm --dir web check
pnpm --dir web exec vitest run tests/emoji-home.test.ts tests/emoji-maker.test.ts tests/emoji-tab.test.ts tests/emoji-discovery.test.ts
(cd web && node scripts/build.ts)
scenes=$(cd web && node -e "import('./scripts/shots-emoji-tab.ts').then((m) => console.log(m.EMOJI_TAB_SCENES.join(',')))")
for tag in 1440-dark-en 1440-dark-ja 1440-light-en 1440-light-ja 390-dark-en 390-dark-ja 390-light-en 390-light-ja; do
  (cd web && node scripts/shots.ts --only="$tag" --scenes="$scenes")
done
test -z "$(git status --porcelain)"
