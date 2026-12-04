#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

python3 - <<'PY'
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ANDROID_NS = "{http://schemas.android.com/apk/res/android}"
MANIFEST_PATH = Path("desktop/gen/android/app/src/main/AndroidManifest.xml")


def require(passes, message):
    if not passes:
        raise SystemExit(f"check-android-manifest: {message}")


def insert_into_xml(xml, block_identifier, parent_tag, contents):
    """Exact line-based rewrite from tauri_utils::build::insert_into_xml."""
    block_comment = f"<!-- {block_identifier}. AUTO-GENERATED. DO NOT REMOVE. -->"
    rewritten = []
    found_block = False
    parent_closing_tag = f"</{parent_tag}>"
    for line in xml.split("\n"):
        if block_comment in line:
            found_block = not found_block
            continue
        if found_block:
            continue
        index = line.find(parent_closing_tag)
        if index != -1:
            indentation = " " * (index + 4)
            rewritten.append(f"{indentation}{block_comment}")
            for entry in contents.split("\n"):
                rewritten.append(f"{indentation}{entry}")
            rewritten.append(f"{indentation}{block_comment}")
        rewritten.append(line)
    return "\n".join(rewritten)


def parse_and_verify(xml, label):
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as error:
        raise SystemExit(f"check-android-manifest: {label} failed XML parse: {error}")

    app = root.find("application")
    require(app is not None, f"{label}: missing <application>")

    activities = {
        activity.attrib.get(f"{ANDROID_NS}name"): activity
        for activity in app.findall("activity")
    }
    main = activities.get(".MainActivity")
    transfer = activities.get(".TransferActivity")
    require(main is not None, f"{label}: missing .MainActivity")
    require(
        main.attrib.get(f"{ANDROID_NS}exported") == "true",
        f"{label}: .MainActivity must remain exported",
    )
    require(transfer is not None, f"{label}: missing .TransferActivity")
    require(
        transfer.attrib.get(f"{ANDROID_NS}process") == ":transfer",
        f"{label}: .TransferActivity must run in :transfer",
    )
    require(
        transfer.attrib.get(f"{ANDROID_NS}exported") == "true",
        f"{label}: .TransferActivity must remain exported",
    )

    has_launcher = False
    has_nostr_view = False
    for filt in transfer.findall("intent-filter"):
        actions = {el.attrib.get(f"{ANDROID_NS}name") for el in filt.findall("action")}
        cats = {el.attrib.get(f"{ANDROID_NS}name") for el in filt.findall("category")}
        schemes = {el.attrib.get(f"{ANDROID_NS}scheme") for el in filt.findall("data")}
        if (
            "android.intent.action.MAIN" in actions
            and "android.intent.category.LAUNCHER" in cats
        ):
            has_launcher = True
        if (
            "android.intent.action.VIEW" in actions
            and {"android.intent.category.DEFAULT", "android.intent.category.BROWSABLE"} <= cats
            and "nostr" in schemes
        ):
            has_nostr_view = True
    require(has_launcher, f"{label}: .TransferActivity must keep the MAIN/LAUNCHER filter")
    require(has_nostr_view, f"{label}: .TransferActivity must keep the nostr: VIEW filter")


source = MANIFEST_PATH.read_text(encoding="utf-8")

# Tauri's update_android_manifest inserts lines before any line containing </parent>.
# Keep every closing element tag on its own line so injection never splits a start tag.
for number, line in enumerate(source.splitlines(), start=1):
    match = re.search(r"</[A-Za-z0-9_.:-]+>", line)
    if match and line[: match.start()].strip():
        raise SystemExit(
            f"check-android-manifest: {MANIFEST_PATH}:{number}: closing tag {match.group(0)} "
            "must not share a line with preceding markup"
        )

parse_and_verify(source, "checked-in manifest")

# Simulate tauri-plugin-deep-link's build.rs across repeated Android builds.
once = insert_into_xml(source, "DEEP LINK PLUGIN", "activity", "")
parse_and_verify(once, "rewritten manifest (empty deep-link mobile config, pass 1)")
twice = insert_into_xml(once, "DEEP LINK PLUGIN", "activity", "")
require(twice == once, "rewritten manifest is not idempotent across repeated builds")
parse_and_verify(twice, "rewritten manifest (empty deep-link mobile config, pass 2)")

sample_filter = (
    "<intent-filter>\n"
    '    <action android:name="android.intent.action.VIEW" />\n'
    '    <category android:name="android.intent.category.DEFAULT" />\n'
    '    <category android:name="android.intent.category.BROWSABLE" />\n'
    '    <data android:scheme="https" />\n'
    '    <data android:host="example.invalid" />\n'
    "</intent-filter>"
)
with_filter = insert_into_xml(source, "DEEP LINK PLUGIN", "activity", sample_filter)
parse_and_verify(with_filter, "rewritten manifest (non-empty deep-link block)")

for parent, snippet in (
    ("application", '<meta-data android:name="lava89.test" android:value="ok" />'),
    ("manifest", '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />'),
):
    rewritten = insert_into_xml(source, "TEST PLUGIN", parent, snippet)
    parse_and_verify(rewritten, f"rewritten manifest ({parent} block)")
PY

echo "ok Android manifest"
exit 0
