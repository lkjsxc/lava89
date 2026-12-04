#!/bin/sh
# The train runs this focused check in a fresh checkout: the repo rules, the web gate, the Articles home and Write
# tests, and the screenshot scenes (home, drafts, write and back, the profile kind row's fade) at 1440x900 and
# 390x844 in both themes and languages. No public relays.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm check:repo
cargo test -p lava89-core --test engine_followed_articles_test
pnpm --dir web check
pnpm --dir web exec vitest run tests/articles-home.test.ts
(cd web && node scripts/build.ts)
scenes=articles-home,articles-home-drafts,articles-write-back,pkinds-start,pkinds-end
for tag in 1440-dark-en 1440-dark-ja 1440-light-en 1440-light-ja 390-dark-en 390-dark-ja 390-light-en 390-light-ja; do
  (cd web && node scripts/shots.ts --only="$tag" --scenes="$scenes")
done
test -z "$(git status --porcelain)"
