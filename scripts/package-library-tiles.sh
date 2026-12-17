#!/bin/sh
# The published ESM and declarations come from lava89-tiles-v0.1.0
# (67865a3909379d028b707451a5d93cb295e73bd5). No TypeScript rebuild here.
set -eu
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
archive="$scratch/lava89-tiles-0.1.0.tgz"
if [ -n "${LAVA89_TILES_TARBALL:-}" ]; then
  cp "$LAVA89_TILES_TARBALL" "$archive"
else
  curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 60 \
    -o "$archive" https://github.com/lkjsxc/lava89/releases/download/lava89-tiles-v0.1.0/lava89-tiles-0.1.0.tgz
fi
node --input-type=module - "$archive" <<'JS'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hash = createHash('sha256').update(readFileSync(process.argv[2])).digest('hex');
if (hash !== '5de4ff517a9da1e3f27c9b9a179f9554320ca7f66d220400fc1c1c927ccd2026') {
  throw Error('Unexpected lava89-tiles archive digest');
}
JS
tar -xzf "$archive" -C "$scratch"
tiles=lib/dist/tiles
rm -rf "$tiles"
mkdir "$tiles"
cp "$scratch"/package/*.js "$scratch"/package/*.d.ts "$scratch"/package/LICENSE "$scratch"/package/NOTICE "$tiles/"
