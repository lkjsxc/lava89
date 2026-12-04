#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
if [ -z "${LKJSTR_WASM_BINDGEN:-}" ] && [ -x "$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen" ]; then
  export LKJSTR_WASM_BINDGEN="$HOME/.cache/trunk/wasm-bindgen-0.2.122/wasm-bindgen"
fi
scratch=$(mktemp -d /tmp/l89quote-XXXXXX)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=zap.fixture.invalid \
  -addext subjectAltName=DNS:zap.fixture.invalid -keyout "$scratch/key.pem" \
  -out "$scratch/cert.pem" >/dev/null 2>&1
export ACT_QUOTE_TLS="$scratch"
export ACT_QUOTE_NOW=$(date +%s)
node web/scripts/check.ts --static-only
pnpm -s check:repo
cargo clippy --workspace --all-targets -- -D warnings
cargo test -p lava89-core --test engine_act_quote_test --test engine_act_targets_test --test engine_acts_notifications_test --test engine_activity_data_test --test engine_zap_notification_state_test
pnpm --dir web exec vitest run tests/act-quote.test.ts tests/acts-ui.test.ts tests/act-targets.test.ts tests/acts-mock.test.ts tests/note-quote.test.ts tests/reactions-ui.test.ts tests/reply-parent-ui.test.ts tests/public-snapshot-model.test.ts
pnpm --dir web exec tsc --noEmit
pnpm --dir web exec biome check . --diagnostic-level=error
cargo build -p lava89-nips --example zap-fixtures
if [ -n "${ACT_QUOTE_BASELINE_DIST:-}" ]; then
  ACT_QUOTE_BEFORE=1 ACT_QUOTE_DIST="$ACT_QUOTE_BASELINE_DIST" node web/scripts/check-act-quote.mjs
fi
pnpm --dir web build:real
node web/scripts/check-act-quote.mjs
