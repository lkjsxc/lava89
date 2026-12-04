# Native application identity transition

## Purpose

Use the new application identifier without erasing the previous workspace.
The bundled web origin stays unchanged.

- Native identifier and Android application ID: `com.lkjsxc.lava89`.
  The desktop product, package and executable names and MSI upgrade code
  stay unchanged. Install the new desktop release over the old one.
  The native shell has no remote updater plugin.
- PWA manifest ID: `/lava89`; launch URL and scope remain `/`.
  A browser may present a separate installed app. Same-origin browser storage
  remains available where the browser uses the same storage partition.
- Close the previous desktop app before starting the new one. On first start
  the shell copies a readable previous profile to an empty new profile, under
  the previous single-instance fence. It checks the complete source and
  destination trees before adopting the copy. A failed copy does not adopt a
  partial profile. The previous profile is retained; reinstalling the previous
  desktop release brings back its previous state.
- Linux uses the XDG data root, Windows uses local application data, and macOS
  uses the WebKit data root. Windows and macOS transfer paths need native
  qualification. Do not assume another operating system or device can decode
  binary WebView data.
- For a desktop manual file transfer, the new executable accepts
  `--backup-key-and-workspace FILE` (from the previous profile) and
  `--restore-workspace FILE` (into an empty new profile). Use a non-echoing
  password prompt piped to standard input; never pass a password on the command
  line. The explicit `--start-empty` option bypasses a failed first-start copy
  without deleting the previous data.
- Android cannot read another application's sandbox. The transition release
  builds a previous-ID `lava89-<tag>-android-transfer.apk` signed with the existing key. It
  upgrades only the previous app, exposing an explicit encrypted backup
  action (Move data to the new app) in a separate process before its WebView opens. Install the ordinary
  new-ID APK alongside it, then choose Import from the old app on first launch. Both operations
  hold a process file lock. If the previous workspace was opened, stop that app
  completely before exporting. Android runtime migration needs device proof.
- The archive is authenticated with AES-256-GCM, a random salt and nonce,
  and PBKDF2-HMAC-SHA256 with 600000 iterations. The password is at least
  twelve UTF-8 bytes. The file is platform-specific and limited to a 256 MiB
  profile and 32768 entries. Unsupported paths, bad authentication and a
  nonempty destination fail closed. Neither the automatic copy nor the
  explicit backup logs keys or removes the previous profile.
- A file transfer verifies bytes, not the ability of a different device's
  WebView to open its protected records. Check accounts, settings, drafts and
  wallet access in the new app before retiring the previous installation.

## Local verification

`scripts/check-rename-app-linux.sh` builds separate test-only native shells
under both identifiers and exercises real WebKit storage in isolated XDG
directories. The fixture uses synthetic account and draft rows, settings and
a nonextractable CryptoKey. It checks a live old process blocking the copy,
a fresh new profile, migration, same-ID restart after an installer-number
change, old-release rollback, cold Nostr link and encrypted file import.
It never uses the caller's existing profile.
