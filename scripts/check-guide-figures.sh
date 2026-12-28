#!/bin/sh
# The guide's pictures (web/src/shared/guide-figures.ts): markers, both languages and files agree, the build serves
# them under /guide/, and the public guide pages carry them.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
pnpm --dir web exec vitest run tests/guide-figures.test.ts tests/guide.test.ts tests/site.test.ts
for f in static/guide/*.webp; do cmp -s "$f" "dist/guide/${f##*/}" || { echo "dist lacks $f" >&2; exit 1; }; done
for lang in en ja; do
  grep -q "/guide/tiles-split-$lang-light.webp" "dist/docs/$lang/guide/index.html" || { echo "$lang guide page lacks its picture" >&2; exit 1; }
done
echo "ok guide figures"
