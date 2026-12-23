#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
if [ "${LAVA89LIB_NICE:-}" != 1 ]; then
  export LAVA89LIB_NICE=1
  exec nice -n 10 sh "$0" "$@"
fi
mkdir -p tmp
exec 9>tmp/lava89lib-check.lock
flock 9
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
sh scripts/build-lava89lib.sh
scratch=$(mktemp -d /tmp/lava89lib-XXXXXX)
trap 'rm -rf "$scratch"' EXIT INT TERM
export TMPDIR="$scratch"
pack=$(npm pack ./lib/dist --pack-destination "$scratch")
tarball="$scratch/$pack"
node scripts/check-library-package.mjs "$tarball"
# The package is installed by npm from the packed bytes, not a workspace link.
mkdir "$scratch/app"
cd "$scratch/app"
printf '{"name":"lava89lib-fixture","private":true,"type":"module"}\n' > package.json
npm install --no-audit --no-fund --fetch-retries=1 "$tarball" vite@8.3.8 webpack@5.113.0 esbuild@0.28.2
cat > vite.config.js <<'CONFIG'
export default { optimizeDeps: { exclude: ['lava89lib'] }, worker: { format: 'es' } };
CONFIG
printf '<!doctype html><script type="module" src="/main.js"></script>\n' > index.html
printf "import { createClient } from 'lava89lib'; window.createClient = createClient;\n" > main.js
node node_modules/vite/bin/vite.js build
root=$(git -C "$OLDPWD" rev-parse --show-toplevel)
cd "$root"
cp scripts/library-consumer.mts "$scratch/app/consumer.mts"
node_modules/.bin/tsc --noEmit --strict --exactOptionalPropertyTypes --module nodenext --target es2022 "$scratch/app/consumer.mts"
echo "ok lava89lib strict packed TypeScript consumer"
node scripts/library-browser-check.mjs "$scratch/app"
node scripts/library-asset-check.mjs "$scratch/app"
node scripts/library-example-check.mjs "$scratch/app"
(
  cd "$scratch/app"
  printf "import { createClient } from 'lava89lib/read'; window.createClient = createClient;\n" > main.js
  node node_modules/vite/bin/vite.js build
)
node scripts/library-browser-reader.mjs "$scratch/app"
echo 'ok lava89lib packed external Vite app'
