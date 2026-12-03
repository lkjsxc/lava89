#!/usr/bin/env python3
"""Verify the root NOTICE resource made it into each Android package."""
import sys
from pathlib import Path
from zipfile import ZipFile

packages = sorted(Path(sys.argv[1]).rglob("*.apk"))
if not packages:
    raise SystemExit("No APKs to check")
expected = Path("NOTICE").read_bytes()
for path in packages:
    with ZipFile(path) as apk:
        notices = [name for name in apk.namelist()
                   if name.startswith("assets/") and name.endswith("/NOTICE")]
        if not any(apk.read(name) == expected for name in notices):
            raise SystemExit(f"{path}: expected project NOTICE inside assets")
print(f"Checked NOTICE in {len(packages)} APKs")
