**This release gives lava89 its own app identity.** Your keys, settings and drafts stay on your device, and
nothing is deleted.

- **Windows, macOS and Linux:** quit lava89, then install this release over it as usual. On first start lava89
  copies your data from the previous version. The previous data is left as it was, so installing the previous
  release again brings back the previous state. If the copy does not start, quit every lava89 window and open
  it again.
- **Android:** the new app installs next to the old one, and Android does not let the two share data. Move your
  data once:
  1. Install `lava89-<tag>-android-transfer.apk` over your current app. It is the same app with one extra screen.
  2. Open it, tap **Move data to the new app**, choose a password and save the file.
  3. Install the new APK (universal, or the one for your CPU). On first start tap **Import from the old app**,
     pick the file and enter the password.
  4. Check your accounts and drafts. Remove the old app only when you are happy.
  If any step fails, keep the old app: it still has everything.
- **Installed web app:** nothing to do. If your browser offers to install lava89 again, accept it. Your data
  stays.

Choose the installer that matches your operating system and CPU. `SHA256SUMS`
lists the SHA-256 checksum for each download.

- **Windows** has an NSIS `.exe` and a Windows Installer `.msi` for x64 and ARM64.
  The installers are unsigned and SmartScreen may show a warning.
- **macOS** has a DMG for Apple Silicon (`arm64`) and Intel (`x64`). Copy the app
  to Applications, then open it once. For a Gatekeeper warning, use **System
  Settings > Privacy & Security > Open Anyway**. Older macOS versions also
  offer **Open** from the Finder shortcut menu. If you verified the checksum
  and need to clear the quarantine flag, run
  `xattr -dr com.apple.quarantine /Applications/lava89.app`.
  The app uses an ad-hoc signature.
- **Linux** has AppImage, Debian (`.deb`) and RPM (`.rpm`) packages for x86_64
  and aarch64. The AppImages are built on Ubuntu 24.04 on each architecture.
- **Android** has a signed universal APK and smaller APKs for `arm64-v8a`,
  `armeabi-v7a` and `x86_64`. Choose universal if you are unsure. From this release on, install newer APKs over the
  new app to keep its local data.
