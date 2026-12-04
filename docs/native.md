# Native apps

## Purpose

Package the same local-first interface and engine for desktop and Android.
The shell is in `desktop/`, a separate, locked Cargo workspace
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
The Mac can also build from a copied, already checked `dist/` plus
`desktop/` using the locked Cargo build and CLI bundle command. Artifacts are
under the Cargo target's `release/bundle/`.

The Android build uses JDK 21, Android SDK platform 37.0, build tools 37.0.0,
NDK 29.0.14206865 and the three Rust Android targets in the release workflow.
Set `ANDROID_HOME` and `NDK_HOME`, then build a local debug APK with:

```sh
pnpm build
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop exec tauri android build --debug --apk --target aarch64
```

The Linux packages declare the Nostr handler in their desktop entry. A
reader can choose lava89 as default after installing the deb, for example:

```sh
xdg-mime default 'lava89 App.desktop' x-scheme-handler/nostr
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
  focuses the existing desktop window. The desktop window-state plugin saves
  its geometry. Android uses a single-task activity.
- The desktop deep-link plugin accepts cold and running `nostr:` launches. Rust permits
  only a bounded NIP-19 pointer path; the existing incoming-link operation
  checks the actual pointer in the Worker. A running link navigates to
  `/nostr:<bech32>`, reusing the same startup path and clearing the address
  after opening. This reloads the document; draft continuity across this
  navigation is not qualified.
- External HTTP(S) links in the workspace call the system browser through a
  single Tauri command that validates the main WebView and destination. The
  navigation guard handles mail and other external HTTP(S) requests, including
  desktop new-window requests. Embedded documents stay in the single window.
  The Nostr handler and existing filesystem and shell permissions are unchanged.
- The shell uses the web CSP with an additional loopback-only WS permission
  for local relays. It does not disable WebKit's web security. No arbitrary
  external page may navigate the privileged WebView.
  The exact embedded napplet runner gets the same scoped CSP as the web host.
  Its opaque `srcdoc` child applies the baseline napplet policy.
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
  Android uses Tauri's HTTPS origin for its embedded assets and storage.
- On Linux the launcher defaults `WEBKIT_DISABLE_DMABUF_RENDERER` to `1`
  before starting WebKitGTK as a workaround for blank windows on some graphics
  drivers. A value supplied by the caller takes precedence.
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

- `lava89-core`: retain the pure `engine::Engine`, `engine::wire::Session`,
  resident `store::Store`, deterministic scheduling and row policy. Define
  a host-facing durable-store trait around typed restore/read/commit batches
  and completion receipts, not SQL or browser callbacks. Keep policy and
  eviction accounting in the core; do not block its tick on disk.
- `lava89-engine-worker`: adapt the existing `browser/idb_*` implementation
  to that contract; retain WASM, browser sockets/timers and IndexedDB on the
  website. Do not introduce SQLite in the WASM dependency graph.
- Add `lava89-engine-native`: own a native runtime, a single serialized
  session/effect pump and bounded async socket, timer, HTTP and media tasks.
  Reuse protocol/NIP verification and signing from `lava89-protocol` and
  `lava89-nips`. Use a dedicated SQLite connection/writer in the application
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

Get installers from [GitHub Releases](https://github.com/lkjsxc/lava89/releases).
Each release names its source commit, lists SHA-256 checksums and includes
the files below.

| Platform | Architectures | Files |
| --- | --- | --- |
| Windows | x64, ARM64 | NSIS `.exe` and `.msi` |
| macOS | Apple Silicon, Intel | `.dmg` |
| Linux | x86_64, aarch64 | `.AppImage`, `.deb`, `.rpm` |
| Android | Universal, `arm64-v8a`, `armeabi-v7a`, `x86_64` | `.apk` |

The Windows installers are unsigned. The macOS apps use ad-hoc signatures.
Follow the Gatekeeper steps in the release notes if macOS prompts.
The [native profile transfer](native-profile-transfer.md) describes the new
application identifiers and the explicit previous-installation transition.

### Installer releases

The [release train](engine-shipping.md) verifies the live website and pushes one
annotated installer tag for its exact source revision on `origin/main`.
GitHub Actions builds one checked web distribution, packages it on standard
hosted runners and publishes all installers in one release. The Linux and Windows jobs seed Tauri's
local tool cache with fixed AppImage and NSIS tools, including the runtime
embedded in AppImages. Downloads are checked against pinned SHA-256 digests
and retried on network or checksum errors. The Android job installs a Gradle
init script that tries Google's Maven Central mirror before the Plugin Portal.
The portal still supplies the Kotlin DSL plugin marker. The mirror also comes
first for buildscript and project dependencies, with the Android build's Google
Maven and Maven Central declarations available as fallbacks. GitHub Actions
scopes caches written by release tags to the tag that created them.
`scripts/retry-build.sh` runs each Tauri build twice at most and detaches disk
images a failed macOS dmg bundle left mounted. Rerun failed jobs for other
transient failures. Use a new tag for a source fix.

The tag sets the release number of every installer. It uses three decimal fields with limits
of 255, 255 and 65535 for MSI. Android uses
`(major * 256 + minor) * 65536 + patch`, in the range 1 to 2100000000. Its
value increases with the tag and is shared across APK variants.

The Android signing step uses the `lkjstr` alias and repository Actions
secrets `LKJSTR_ANDROID_KEYSTORE_BASE64` and `LKJSTR_ANDROID_KEYSTORE_PASSWORD`.
The keystore and its password file stay outside Git. Retain the same keystore and the new application ID for future APK updates.
The explicit profile-source transition APK uses the previous ID and same key.

Run `apksigner verify --print-certs` with a downloaded APK to check its signing
certificate. The certificate SHA-256 digest is
`f38cc75a260e9f8fbe3d199561957321c098553b80c1293b83da20b0dbceffd1`.
