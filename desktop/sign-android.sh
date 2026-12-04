#!/bin/bash
set -euo pipefail

tag=${1:?release tag required}
version_code=$(python3 scripts/native-release.py config "$tag" | jq -r .bundle.android.versionCode)
: "${LAVA89_ANDROID_KEYSTORE_BASE64:?missing Android signing keystore}"
: "${LAVA89_ANDROID_KEYSTORE_PASSWORD:?missing Android signing password}"
tools="$ANDROID_HOME/build-tools/37.0.0"
apk_root=desktop/gen/android/app/build/outputs/apk
output=tmp/installers
mkdir -p "$output"

umask 077
signing=$(mktemp -d "${RUNNER_TEMP:-/tmp}/lava89-signing.XXXXXX")
trap 'rm -rf -- "$signing"' EXIT
printf '%s' "$LAVA89_ANDROID_KEYSTORE_BASE64" | base64 --decode > "$signing/release.jks"
unset LAVA89_ANDROID_KEYSTORE_BASE64

package_id=com.lkjsxc.lava89
if [[ "${LAVA89_PROFILE_SOURCE:-0}" == 1 ]]; then
  package_id=com.lkjsxc.lkjstr
fi

sign() {
  local flavor=$1 name=$2 expected_abis=$3 source target actual_abis manifest
  source="$apk_root/$flavor/release/app-$flavor-release-unsigned.apk"
  target="$output/lava89-$tag-android-$name.apk"
  actual_abis=$(unzip -Z1 "$source" | awk -F/ '$1 == "lib" && $3 == "liblava89_desktop.so" { print $2 }' | LC_ALL=C sort -u)
  if [[ "$actual_abis" != "$expected_abis" ]]; then
    printf 'Unexpected ABIs in %s: %s\n' "$source" "$actual_abis" >&2
    return 1
  fi
  manifest=$("$tools/aapt" dump badging "$source")
  if [[ "$manifest" != "package: name='$package_id' versionCode='$version_code' versionName='${tag#v}'"* ]]; then
    printf 'Unexpected package ID or version in %s\n' "$source" >&2
    return 1
  fi
  "$tools/zipalign" -P 16 -f 4 "$source" "$signing/aligned.apk"
  "$tools/apksigner" sign --ks "$signing/release.jks" --ks-key-alias lkjstr \
    --ks-pass env:LAVA89_ANDROID_KEYSTORE_PASSWORD --out "$target" "$signing/aligned.apk"
  "$tools/apksigner" verify --verbose "$target"
}

if [[ "${LAVA89_PROFILE_SOURCE:-0}" == 1 ]]; then
  sign universal profile-source $'arm64-v8a\narmeabi-v7a\nx86_64'
  exit 0
fi
sign universal universal $'arm64-v8a\narmeabi-v7a\nx86_64'
sign arm64 arm64-v8a arm64-v8a
sign arm armeabi-v7a armeabi-v7a
sign x86_64 x86_64 x86_64
