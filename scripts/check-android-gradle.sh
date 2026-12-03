#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"

python3 - <<'PY'
import re
from pathlib import Path

workflow = Path(".github/workflows/native-release.yml").read_text()
init_path = "scripts/android-gradle-mirror.init.gradle"
init_script = Path(init_path).read_text()
android_job = re.search(r"^  android:\n(.*?)(?=^  [\w-]+:\n|\Z)", workflow, re.M | re.S)
install = (
    f"install -D {init_path} "
    '"${GRADLE_USER_HOME:-$HOME/.gradle}/init.d/lava89-maven-central.gradle"'
)

def require(passes, message):
    if not passes:
        raise SystemExit(f"check-android-gradle: {message}")

require(android_job is not None, "Android job is missing")
job = android_job[1].replace("\\\n", "").split("- name: Build universal and per-ABI APKs", 1)
require(len(job) == 2 and install in " ".join(job[0].split()),
        "Install the init script in the Android Gradle user home before building")
require(workflow.count(init_path) == 1, "Install the init script only in the Android job")

require("https://maven-central.storage-download.googleapis.com/maven2/" in init_script,
        "Google's Maven Central mirror is missing")
require(re.search(
    r"gradle\.beforeSettings\s*\{[^\n]*\n\s*settings\.pluginManagement\.repositories\s*\{"
    r"\s*maven\s*\{\s*url\s*=\s*centralMirror\s*\}\s*gradlePluginPortal\(\)",
    init_script,
), "Add the mirror before the Plugin Portal, before settings evaluation")
require(re.search(
    r"gradle\.projectsLoaded\s*\{[^\n]*\n\s*build\.rootProject\.allprojects",
    init_script,
), "Add the mirror before the root build configures its subprojects")
for scope in ("project.buildscript", "project"):
    require(f"{scope}.repositories.maven {{ url = centralMirror }}" in init_script,
            f"Mirror is missing from {scope} repositories")
PY

echo "ok Android Gradle mirror"
exit 0
