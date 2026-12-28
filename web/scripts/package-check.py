"""Preflight the exact tar produced by package.ts; never extract archive data."""
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import io
import json
import posixpath
import re
import runpy
import sys
import tarfile

SUFFIXES = set("html js wasm css svg png ico jpg jpeg gif webp avif woff woff2 "
               "ttf webmanifest json txt mp3 mp4 ogg webm wav".split())
LIMIT = 128 * 1024 * 1024
CHECK_GRAPH = runpy.run_path(str(Path(__file__).with_name("package-graph.py")))["check_graph"]


def fail(name, reason):
    raise ValueError(f"{name}: {reason}")


def local_name(name, source):
    path = PurePosixPath(name)
    if path.is_absolute() or not path.parts or any(
        re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) is None
        for part in path.parts
    ):
        fail(source, "unsafe local path")
    return str(path)


def local_url_path(url, source):
    # A network-path reference changes the origin, even without a scheme.
    if url.startswith("//"):
        fail(source, "unsafe local path")
    return url.removeprefix("/")


PUBLIC_ROOT = "https://lava89.lkjsxc.com"
PUBLIC_PATH = re.compile(r"/(?:docs/(?:privacy|(?:en|ja)(?:/(?:features|guide|nostr|shortcuts|faq|nips|changelog))?)/)?")

def discovery_link(tag, attrs):
    # Only the fixed public canonical/alternate links are metadata, not assets.
    return (tag == "link" and set(attrs) <= {"rel", "href", "hreflang"} and
            ((attrs.get("rel") == "canonical" and "hreflang" not in attrs) or
             (attrs.get("rel") == "alternate" and attrs.get("hreflang") in ("en", "ja", "x-default"))) and
            (attrs.get("href") or "").startswith(PUBLIC_ROOT) and
            PUBLIC_PATH.fullmatch(attrs["href"][len(PUBLIC_ROOT):]) is not None)


def create_page_check(name, files):
    page = HTMLParser(convert_charrefs=False)
    references = set()
    graph_references = set()

    data_block = None

    def check_tag(tag, attributes):
        nonlocal data_block
        attrs = dict(attributes)
        if any(key.startswith("on") for key in attrs):
            fail(name, "inline event attribute")
        if tag == "script" and attrs.get("type") == "application/ld+json":
            if len(attributes) != 1 or set(attrs) != {"type"} or data_block is not None:
                fail(name, "invalid JSON-LD attributes")
            data_block = []
            return
        if tag == "script" and not attrs.get("src"):
            fail(name, "inline script")
        if tag == "base":
            fail(name, "custom base URL")
        if name == "index.html":
            if len(attributes) == len(attrs) and discovery_link(tag, attrs):
                return
            for key in ("href", "src"):
                if key in attrs:
                    path = local_url_path(attrs[key] or "", name)
                    # A link to a public page names its directory; the host serves the index.html in it.
                    if tag == "a" and path.startswith("docs/") and path.endswith("/"):
                        path += "index.html"
                    target = local_name(path, name)
                    if target not in files:
                        fail(name, f"missing packaged reference {target}")
                    references.add(target)
                    if tag in ("script", "link"):
                        graph_references.add(target)
        elif tag == "script":
            # Static documents may have absolute canonical/alternate links, but
            # scripts still have to resolve to a file under script-src 'self'.
            src = attrs["src"]
            path = local_url_path(src, name)
            if not src.startswith("/"):
                path = posixpath.join(posixpath.dirname(name), path)
            target = local_name(posixpath.normpath(path), name)
            if target not in files:
                fail(name, f"missing packaged script {target}")

    def check_data(data):
        if data_block is not None:
            data_block.append(data)

    def check_end(tag):
        nonlocal data_block
        if tag == "script" and data_block is not None:
            try:
                value = json.loads("".join(data_block))
                if not isinstance(value, dict) or value.get("@context") != "https://schema.org":
                    fail(name, "invalid JSON-LD object")
            except (ValueError, RecursionError):
                fail(name, "invalid JSON-LD object")
            data_block = None

    def finish():
        if data_block is not None:
            fail(name, "unclosed JSON-LD")
    page.handle_starttag = check_tag
    page.handle_data = check_data
    page.handle_endtag = check_end
    return page, references, graph_references, finish


def check(raw):
    if len(raw) > LIMIT:
        fail("dist/", "archive exceeds 128 MiB")
    files, members = {}, []
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as archive:
        for count, entry in enumerate(archive, 1):
            if count > 4096:
                fail(entry.name, "archive exceeds 4096 entries")
            if entry.name in (".", "./") and entry.isdir():
                continue
            name = local_name(entry.name, entry.name)
            if entry.isdir():
                continue
            if not entry.isfile():
                fail(name, "only regular files and directories are allowed")
            if name in files or entry.size == 0:
                fail(name, "duplicate or empty file")
            if name != "sitemap.xml" and PurePosixPath(name).suffix.lower().removeprefix(".") not in SUFFIXES:
                fail(name, "unsupported file suffix")
            files[name] = archive.extractfile(entry).read()
            members.append({"name": name, "offset": entry.offset_data, "size": entry.size})
    if "index.html" not in files:
        fail("index.html", "missing archive root page")
    parents = {}
    for name, data in files.items():
        if not name.lower().endswith(".html"):
            continue
        try:
            html = data.decode("utf-8")
        except UnicodeDecodeError:
            fail(name, "HTML must be UTF-8")
        page, references, graph_references, finish = create_page_check(name, files)
        page.feed(html)
        page.close()
        finish()
        if name == "index.html":
            if "<base" in html.lower():
                fail(name, "custom base URL")
            for ref in references:
                if ref.endswith(".wasm") and not files[ref].startswith(b"\0asm\x01\0\0\0"):
                    fail(ref, "invalid WASM module")
            parents = CHECK_GRAPH(files, graph_references, fail, local_name)
    return {"members": members, "parents": parents}


if __name__ == "__main__":
    try:
        if sys.argv[1:] not in ([], ["--members"]):
            fail("dist/", "unsupported checker argument")
        checked = check(sys.stdin.buffer.read(LIMIT + 1))
        if sys.argv[1:]:
            print(json.dumps(checked, separators=(",", ":")))
    except (ValueError, tarfile.TarError) as error:
        sys.exit(str(error))
