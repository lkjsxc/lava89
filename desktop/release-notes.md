Choose the installer that matches your operating system and CPU. `SHA256SUMS`
lists the SHA-256 checksum for each download.

- **Windows** has an NSIS `.exe` and a Windows Installer `.msi` for x64 and ARM64.
  The installers are unsigned and SmartScreen may show a warning.
- **macOS** has a DMG for Apple Silicon (`arm64`) and Intel (`x64`). Copy the app
  to Applications, then open it once. For a Gatekeeper warning, use **System
  Settings > Privacy & Security > Open Anyway**. Older macOS versions also
  offer **Open** from the Finder shortcut menu. If you verified the checksum
  and need to clear the quarantine flag, run
  `xattr -dr com.apple.quarantine /Applications/lkjstr.app`.
  The app uses an ad-hoc signature and is pending Apple notarization.
- **Linux** has AppImage, Debian (`.deb`) and RPM (`.rpm`) packages for x86_64
  and aarch64. The AppImages are built on Ubuntu 24.04 on each architecture.
- **Android** has a signed universal APK and smaller APKs for `arm64-v8a`,
  `armeabi-v7a` and `x86_64`. Choose universal if you are unsure. Install a
  newer APK over your current installation to keep its local data.
