#!/usr/bin/env python3
"""Prepare the Tauri CLI 2.13 release cache from pinned downloads."""

import argparse
import hashlib
from http.client import HTTPException
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile


TAURI_BINARIES = "https://github.com/tauri-apps/binary-releases/releases/download"
APPIMAGE_PLUGIN = "https://github.com/linuxdeploy/linuxdeploy-plugin-appimage/releases/download"
APPIMAGE_RUNTIME = "https://github.com/AppImage/type2-runtime/releases/download/20251108"
LINUXDEPLOY_VERSION = "07333c6"
APPIMAGE_VERSION = "1-alpha-20250213-1"
LINUX_HASHES = {
    "x86_64": (
        "f30140a43a0a59e46db21bdefdf749b9e9f2c6946e92afabbacf98b8ae73fb4f",
        "36a2d7e274d12e1050d0e9ecfe11d339ed54720b2bec464c286d53f8b07f5c62",
        "992d502a248e14ab185448ddf6f6e7d25558cb84d4623c354c3af350c25fccb3",
        "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
    ),
    "aarch64": (
        "072f17c0895a85c490282fe5395c5007e5fc75da727e553b3b8fb680feb11578",
        "556ab80baa98e600aa80f0dcedfb70bca0e1ce7e9f147fb345be3fcc3e91b2b1",
        "83c292149274965a865dcd44c135cfca8ba28c6b7de3eb628d4b8b5f248af17c",
        "00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444",
    ),
}
NSIS_VERSION = "3.13"
NSIS_SHA256 = "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8"
NSIS_PLUGIN_VERSION = "0.6.1"
NSIS_PLUGIN_SHA256 = "83aede92017ac290a7f2bd606b01950cab2c0e88093d5f2dc9d2ae83bd94db96"


def sha256(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def download(url, checksum, path, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and sha256(path) == checksum:
        path.chmod(mode)
        return
    request = Request(url, headers={"Cache-Control": "no-cache"})
    for attempt in range(4):
        try:
            with TemporaryDirectory(dir=path.parent) as directory:
                stage = Path(directory) / "download"
                with urlopen(request, timeout=30) as source, stage.open("wb") as target:
                    shutil.copyfileobj(source, target)
                digest = sha256(stage)
                if digest != checksum:
                    raise ValueError(f"expected SHA-256 {checksum}, received {digest}")
                stage.chmod(mode)
                stage.replace(path)
        except (OSError, HTTPException, ValueError) as error:
            if attempt == 3:
                raise RuntimeError(f"Could not verify {path.name}: {error}") from error
            print(f"Retrying {path.name} after attempt {attempt + 1}: {error}", file=sys.stderr)
            time.sleep(2**attempt)
        else:
            print(f"verified {path.name}")
            return


def linux_tools(cache, arch):
    apprun, deploy, appimage, runtime = LINUX_HASHES[arch]
    download(
        f"{TAURI_BINARIES}/apprun-old/AppRun-{arch}",
        apprun,
        cache / f"AppRun-{arch}",
        0o750,
    )
    linuxdeploy = f"linuxdeploy-{LINUXDEPLOY_VERSION}"
    download(
        f"{TAURI_BINARIES}/{linuxdeploy}/linuxdeploy-{arch}.AppImage",
        deploy,
        cache / f"{linuxdeploy}-{arch}" / f"{linuxdeploy}-{arch}.AppImage",
        0o750,
    )
    download(
        f"{APPIMAGE_PLUGIN}/{APPIMAGE_VERSION}/linuxdeploy-plugin-appimage-{arch}.AppImage",
        appimage,
        cache / f"linuxdeploy-plugin-appimage-{arch}" / "linuxdeploy-plugin-appimage.AppImage",
        0o750,
    )
    download(f"{APPIMAGE_RUNTIME}/runtime-{arch}", runtime, cache / f"runtime-{arch}")


def extract(archive, destination, root="."):
    with TemporaryDirectory(dir=archive.parent) as directory:
        with ZipFile(archive) as package:
            package.extractall(directory)
        stage = Path(directory) / root
        if not stage.is_dir():
            raise ValueError(f"{archive.name} has no {root} directory")
        for file in stage.rglob("*"):
            if file.is_file():
                target = destination / file.relative_to(stage)
                target.parent.mkdir(parents=True, exist_ok=True)
                file.replace(target)


def windows_tools(cache):
    archives = cache / "verified-archives"
    nsis = f"nsis-{NSIS_VERSION}"
    installer = archives / f"{nsis}.zip"
    download(f"{TAURI_BINARIES}/{nsis}/{nsis}.zip", NSIS_SHA256, installer)
    extract(installer, cache / f"NSIS-{NSIS_VERSION}", root=nsis)
    plugin = archives / "nsis_tauri_utils.zip"
    download(
        f"https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v{NSIS_PLUGIN_VERSION}/{plugin.name}",
        NSIS_PLUGIN_SHA256,
        plugin,
    )
    extract(plugin, cache / "NSIS-plugins" / f"nsis_tauri_utils-{NSIS_PLUGIN_VERSION}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("linux-x86_64", "linux-aarch64", "windows-x64", "windows-arm64"))
    parser.add_argument("cache", type=Path)
    args = parser.parse_args()
    if args.platform.startswith("linux-"):
        linux_tools(args.cache, args.platform.removeprefix("linux-"))
    else:
        windows_tools(args.cache)


if __name__ == "__main__":
    main()
