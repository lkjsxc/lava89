# lava89

## Purpose

[lava89](https://lava89.lkjsxc.com/) is a local-first Nostr client with a tiled workspace.
Timelines, threads, profiles, notifications, search, composer, media, relays
and settings run entirely on the device, in the browser or desktop WebView.
Two optional same-origin services retrieve public page previews and send opt-in
[device push notifications](docs/push.md). Signing keys and the reading store stay
on the device.

lava89 is owned and directed by @lkjsxc. AI coding agents, including Claude Code, write most of its code, tests and documentation under that direction.

See [the origin move](docs/origin-move.md) for the previous workspace and account recovery.

## Parts

- `web/`: the only interface, TypeScript without a framework. It draws and
  never parses events, opens sockets or touches the event store.
- `crates/lava89-engine-worker/`: Rust/WASM Worker and browser effects.
- `crates/lava89-core/`: deterministic engine policy, store and native tests.
- `crates/lava89-protocol/` and `crates/lava89-nips/`: codecs and cryptography.
- `web/src/engine/protocol.ts`: the additive engine/interface contract.
- `engine/`: Worker loading and transport glue.
- `lib/`: [lava89lib](lib/README.md), a standalone browser Nostr library.
- `tiles/`: [lava89-tiles](tiles/README.md), the pure TypeScript layout model.
- `static/`: shared icons and manifest copied into the frontend build.
- `desktop/` packages the real website build for desktop and Android with Tauri 2.

The root Cargo.toml is a virtual workspace. The former Leptos interface,
root HTML entry and Trunk build have been removed.

[Napplets](docs/interface-napplets.md) are signed web apps that run in their own tabs.

## Run and build

Requirements: Node 24, pnpm 11, Rustup and wasm-bindgen-cli 0.2.122.
`rustup toolchain install` reads the pinned Rust release, components and WASM
target from `rust-toolchain.toml`, as CI does. Put wasm-bindgen on PATH
or set LKJSTR_WASM_BINDGEN to its absolute path. No Trunk is needed.

```sh
pnpm install
pnpm dev                    # frontend development with the mock engine
pnpm build                  # web/ plus real Worker engine into dist/
pnpm --dir web serve        # static preview with production headers
pnpm --dir web smoke:real   # loopback real-engine browser check
pnpm --dir web package      # current dist/ archive in tmp/
```

The mock remains a development and test double for this same interface.
`pnpm --dir web build` builds that variant; build:real builds the real engine.
The static host requirements are in [hosting-needs.md](docs/hosting-needs.md).
See [native.md](docs/native.md) for native downloads and packaging.

## Verification

On shared hosts set CARGO_BUILD_JOBS=4 and RUST_TEST_THREADS=4. With restricted
writes, put Cargo, browser and temporary caches under ignored tmp/.

```sh
pnpm check:repo
pnpm test:quiet
pnpm rust-wasm:quiet
pnpm verify:quiet
sh scripts/engine-check.sh
pnpm --dir tiles test
pnpm --dir web check
pnpm --dir web build
pnpm --dir web smoke
pnpm --dir web build:real
pnpm --dir web smoke:real
```

Root release gates build the sole frontend with the real engine. Automated
browser checks use loopback relays and local data. Docker Compose verify is
the final gate where Docker is available; it is not available in this session.

See [docs/README.md](docs/README.md), [status.md](docs/status.md),
[verification.md](docs/verification.md) and [engine-polish.md](docs/engine-polish.md).

## License

See [LICENSE](LICENSE).
