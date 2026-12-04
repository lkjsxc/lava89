#!/bin/sh
# Fresh checkout checks for the shared Custom emoji home and public catalog. All browser work uses loopback fixtures.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm check:repo
cargo test -p lava89-core --test engine_emoji_discovery_test
pnpm --dir web check
pnpm --dir web exec vitest run tests/emoji-home.test.ts tests/emoji-maker.test.ts tests/emoji-tab.test.ts tests/emoji-discovery.test.ts
(cd web && node scripts/build.ts)
scenes=$(cd web && node -e "import('./scripts/shots-emoji-tab.ts').then((m) => console.log(m.EMOJI_TAB_SCENES.join(',')))")
for tag in 1440-dark-en 1440-dark-ja 1440-light-en 1440-light-ja 390-dark-en 390-dark-ja 390-light-en 390-light-ja; do
  (cd web && node scripts/shots.ts --only="$tag" --scenes="$scenes")
done
test -z "$(git status --porcelain)"
