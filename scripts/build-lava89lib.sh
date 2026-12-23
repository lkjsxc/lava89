#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
LAVA89_ENGINE_LIBRARY=1 sh scripts/engine-package.sh
out=lib/dist
mkdir -p "$out/read"
LAVA89_ENGINE_LIBRARY=1 LAVA89_ENGINE_READ=1 sh scripts/engine-build.sh
cp tmp/engine-reader-pkg/lava89_engine.js tmp/engine-reader-pkg/lava89_engine_bg.wasm "$out/read/"
cp engine/library-worker.js "$out/read/worker.js"
cp lib/index.js "$out/read/client.js"
cp lib/read.js "$out/read/index.js"
cp lib/read.d.ts "$out/read/index.d.ts"
sh scripts/package-library-tiles.sh
cp lib/index.js lib/index.d.ts lib/nip19.js lib/nip19.d.ts lib/package.json lib/README.md lib/CHANGELOG.md "$out/"
cp tmp/engine-library-dist/* "$out/"
mkdir -p "$out/example"
cp lib/example/* "$out/example/"
node scripts/library-notices.mjs "$out/THIRD_PARTY_NOTICES.txt"
# npm preserves file permissions. Match the same archive across checkout umasks.
chmod 644 "$out"/*.js "$out"/*.ts "$out"/*.md "$out"/*.wasm "$out"/package.json \
  "$out"/LICENSE "$out"/NOTICE "$out"/THIRD_PARTY_NOTICES.txt "$out"/example/* "$out"/tiles/* "$out"/read/*
