# Native desktop shell

## Purpose

Package the same local-first interface and engine for desktop use without a
second frontend or a required server. The website remains the primary browser
build. The desktop shell is in `desktop/`, a separate, locked Cargo workspace
so GTK, WebKit and Tauri are not prerequisites of the website gates.

## Build

Install the requirements in the root README. On Ubuntu 24.04 also install:

```sh
sudo apt-get install build-essential pkg-config libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev patchelf libxdo-dev \
  libfuse2t64 file xdg-utils desktop-file-utils
sh desktop/build.sh
```

On macOS use Rust, Xcode command-line tools, Node and pnpm, then the same
script. The script runs the root real `pnpm build` (including check-dist),
compiles the locked Tauri 2 shell and bundles for the current host. It uses
the pinned Tauri CLI; the bundler can download its free packaging tools.
No signing credentials or updater are needed. The Mac can also build from
a copied, already checked `dist/` plus `desktop/` using the locked Cargo
build and CLI bundle command. Artifacts are under the Cargo target's
`release/bundle/`. The macOS app may require user approval in Gatekeeper;
Apple Silicon uses an ad-hoc signature, not a Developer ID or notarization.

The Linux packages declare the Nostr handler in their desktop entry. A
reader can choose lkjstr as default after installing the deb, for example:

```sh
xdg-mime default lkjstr.desktop x-scheme-handler/nostr
```

For a standalone AppImage, use desktop integration that installs its desktop
entry (or create a user desktop entry with an absolute AppImage Exec path,
`%U` and `MimeType=x-scheme-handler/nostr;`), then select it with xdg-mime.
The application does not silently replace another Nostr client's association.
The macOS application declares the same scheme in its bundle metadata.

## Runtime boundary

- Tauri serves the checked `dist/` directly from its embedded assets, including
  the real WASM, generated JS bindings, Worker modules and static documents.
  There is no localhost server, changed website asset, or native UI fork.
- The single-instance plugin is first. A repeat launch reveals, restores and
  focuses the existing window. The window-state plugin saves its geometry.
- The deep-link plugin accepts cold and running `nostr:` launches. Rust permits
  only a bounded NIP-19 pointer path; the existing incoming-link operation
  checks the actual pointer in the Worker. A running link navigates to
  `/nostr:<bech32>`, reusing the same startup path and clearing the address
  after opening. This reloads the document; draft continuity across this
  navigation is not qualified.
- HTTP(S) and mail links outside the embedded origin go to the OS handler
  (including new-window requests). Embedded documents stay in the single
  window. Other external schemes are denied, except the Nostr handler.
  No frontend Tauri commands or broad filesystem/shell permissions are granted.
- The shell uses the web CSP with an additional loopback-only WS permission
  for local relays. It does not disable WebKit's web security. No arbitrary
  external page may navigate the privileged WebView.
- The browser's verified offline shell is unnecessary inside an installed
  bundle. Document-start native glue sets the native marker (hiding the web install
  menu entry) and hides the Service Worker API, so the
  existing capability check skips registration and the periodic update path.
  Install a replacement package to update; there is no remote code updater.
  IndexedDB and localStorage still hold engine data and preferences under the
  native origin, separate from the website. This is not a promise that an
  uncached note or remote media works offline.
- On Linux WebKitGTK 2.52, the module SharedWorker failed on the custom
  origin even though the same WASM fetch and dedicated Worker worked.
  The document-start glue selects the existing dedicated Worker path
  (Web Locks, BroadcastChannel and MessagePort); it does not patch the built
  website or implement a second engine. The desktop app has one window.
  The bundled origin's WebKit behavior on other platforms remains untested.
- NIP-07 browser extensions are not installed in this WebView. Native signer
  integration is separate; local keys and NIP-46 are existing engine paths,
  but their desktop security and end-to-end behavior have not been qualified.

## Next engine milestone

Keep `web/src/engine/protocol.ts` and its view ownership unchanged. Add a
native transport selected by the desktop shell, using a narrow Tauri
message/channel API for the same ToEngine and FromEngine envelopes; never
pass arbitrary commands, raw SQL, relay credentials or secret material to
the rendering process. Bound ingress, per-client output and in-flight work,
and release a client and its wants when the window closes.

- `lkjstr-core`: retain the pure `engine::Engine`, `engine::wire::Session`,
  resident `store::Store`, deterministic scheduling and row policy. Define
  a host-facing durable-store trait around typed restore/read/commit batches
  and completion receipts, not SQL or browser callbacks. Keep policy and
  eviction accounting in the core; do not block its tick on disk.
- `lkjstr-engine-worker`: adapt the existing `browser/idb_*` implementation
  to that contract; retain WASM, browser sockets/timers and IndexedDB on the
  website. Do not introduce SQLite in the WASM dependency graph.
- Add `lkjstr-engine-native`: own a native runtime, a single serialized
  session/effect pump and bounded async socket, timer, HTTP and media tasks.
  Reuse protocol/NIP verification and signing from `lkjstr-protocol` and
  `lkjstr-nips`. Use a dedicated SQLite connection/writer in the application
  data directory, WAL, transactions, bounded queries and a migration ledger.
  Implement the store trait for account-scoped records, event payloads and
  indexes, drafts/outbox, retention/fetch observations and cache metadata.
  Atomic event/index/receipt commits and ordered restore must match the
  current IndexedDB semantics. Keep encrypted local key records separate;
  qualify OS-backed key protection before migration or automatic unlock.
- `desktop/`: use the native crate instead of shipping the WASM engine into
  its execution path; keep the same interface assets, routing and window
  lifetime. The website still builds its original Worker graph.

Replay identical signed loopback fixtures through both host adapters and
compare row patches, ordered actions, retention, restart recovery, account
isolation and cancellation. Test failed/partial durable commits and migration
rollback before moving existing native readers' data. Do not copy the
browser database into SQLite without an explicit, verified migration.

## Distribution

Publish platform-named deb, AppImage and macOS DMG assets with SHA-256 sums
and matching source commit in GitHub Releases (free public repository).
Build Linux on the existing host and macOS on the Mac, or use free public
CI within its allowance. Link releases from the existing site only after
lead's release gate. Direct downloads cost nothing; no store enrollment,
automatic updater, Developer ID or notarization in this milestone.
