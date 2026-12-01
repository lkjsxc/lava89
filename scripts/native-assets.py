#!/usr/bin/env python3
"""Give one Tauri installer of each requested format a stable release name."""

import argparse
from pathlib import Path
from shutil import copyfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("platform")
    parser.add_argument("bundle_dir", type=Path)
    parser.add_argument("bundles")
    args = parser.parse_args()

    output = Path("tmp/installers")
    output.mkdir(parents=True, exist_ok=True)
    for bundle in args.bundles.split(","):
        directory, extension = {
            "appimage": ("appimage", "AppImage"),
            "msi": ("msi", "msi"),
            "nsis": ("nsis", "exe"),
        }.get(bundle, (bundle, bundle))
        matches = list((args.bundle_dir / directory).glob(f"*.{extension}"))
        if len(matches) != 1:
            parser.exit(1, f"Expected one {bundle} in {args.bundle_dir}, got {matches}\n")
        copyfile(matches[0], output / f"lava89-{args.tag}-{args.platform}.{extension}")


if __name__ == "__main__":
    main()
