#!/bin/sh
# Native integration proof, only on Linux with GTK, WebKit, Xvfb and D-Bus.
set -eu
cd "$(git rev-parse --show-toplevel)"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
test -f dist/index.html || pnpm build
mkdir -p tmp/native-profile-proof
proof="$PWD/tmp/native-profile-proof"
target=$(cargo metadata --locked --manifest-path desktop/Cargo.toml --format-version 1 --no-deps | jq -r .target_directory)
test -n "$target"
cp scripts/rename-app-profile-proof.js dist/profile-proof.js
printf '%s\n' '<!doctype html><meta charset=utf-8><script type=module src="/profile-proof.js"></script>' > dist/profile-proof.html
trap 'rm -f dist/profile-proof.js dist/profile-proof.html' EXIT
TAURI_CONFIG='{"identifier":"com.lkjsxc.lkjstr","productName":"lava89","mainBinaryName":"lava89-desktop"}' cargo build --locked --manifest-path desktop/Cargo.toml --features profile-proof --quiet
cp "$target/debug/lava89-desktop" "$proof/old"
cargo build --locked --manifest-path desktop/Cargo.toml --features profile-proof --quiet
cp "$target/debug/lava89-desktop" "$proof/new"
TAURI_CONFIG='{"version":"0.4.1"}' cargo build --locked --manifest-path desktop/Cargo.toml --features profile-proof --quiet
cp "$target/debug/lava89-desktop" "$proof/next"
# No use of the caller's actual XDG or HOME profile directories.
dbus-run-session -- xvfb-run -a sh scripts/rename-app-profile-run.sh "$proof"
