#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked -q -p lava89-core --lib rounds
cargo test --locked -q -p lava89-core --test engine_publication_plan_test --test engine_publish_slots_test
cargo test --locked -q -p lava89-core --lib handoff_resumes
cargo test --locked -q -p lava89-core --lib manual_wake_isolates
cargo test --locked -q -p lava89-core --lib admission_observes
node --test --test-reporter=dot scripts/engine-lifecycle-test.mjs
sh scripts/check-post-idle-handoff.sh
pnpm check:dist
pkg="$PWD/tmp/engine-pkg"
LAVA89_ACCOUNT_PACKAGE="$pkg" \
  LAVA89_ACCOUNT_WASM_SHA256="$(sha256sum "$pkg/lava89_engine_bg.wasm" | cut -d' ' -f1)" \
  LAVA89_ACCOUNT_LOADER_SHA256="$(sha256sum "$pkg/lava89_engine.js" | cut -d' ' -f1)" \
  LAVA89_TEST_TMPDIR=/tmp LAVA89_ENGINE_REPORT=tmp/post-boot \
  node scripts/engine-accounts-guards.mjs --boot
for boundary in --before-admission --after-signature; do
  LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1 \
    xvfb-run -a node web/scripts/smoke-post-idle-handoff.mjs "$boundary"
done
LKJSTR_SMOKE_DIST="$PWD/dist" LAVA89_PREBUILT_FIXTURES=1 \
  xvfb-run -a node web/scripts/smoke-note-grant.mjs
