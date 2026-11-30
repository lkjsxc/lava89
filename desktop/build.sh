#!/bin/sh
# Build the exact website graph first; then bundle the separate native workspace.
set -eu
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
pnpm build
case "$(uname -s)" in
  Linux) bundles=deb,appimage ;;
  Darwin) bundles=app,dmg ;;
  *) echo "Desktop package target not qualified on this host" >&2; exit 1 ;;
esac
cd desktop
pnpm install --frozen-lockfile
cargo build --release --locked
exec pnpm exec tauri bundle --bundles "$bundles"
