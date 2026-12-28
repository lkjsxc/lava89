"""Check generated public metadata and reference-host HTTP response policy."""
from datetime import date
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from urllib.error import HTTPError
from urllib.request import urlopen
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
ORIGIN = "https://lava89.lkjsxc.com"
PAGES = ("about", "features", "guide", "nostr", "shortcuts", "faq", "nips", "changelog")
S = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
X = "{http://www.w3.org/1999/xhtml}"
PRIVACY = "/docs/privacy/"


def address_of(lang, page):
    return f"/docs/{lang}/" if page == "about" else f"/docs/{lang}/{page}/"


paths = ["/", PRIVACY] + [address_of(lang, page) for lang in ("en", "ja") for page in PAGES]


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.links = []
        self.schemas = []
        self.blocked = False
        self.ld = False
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link":
            self.links.append(attrs)
        if tag == "meta" and attrs.get("name", "").lower() in ("robots", "googlebot", "bingbot"):
            if re.search(r"\b(noindex|none)\b", attrs.get("content", ""), re.I):
                self.blocked = True
        if tag == "script" and attrs.get("type") == "application/ld+json":
            self.ld = True

    def handle_data(self, data):
        if self.ld:
            self.schemas.append(json.loads(data))

    def handle_endtag(self, tag):
        if tag == "script":
            self.ld = False


def expected_alternates(path):
    if path in ("/", PRIVACY):
        return {"x-default": ORIGIN + path}
    page = path.split("/", 3)[3]
    return {lang: f"{ORIGIN}/docs/{lang if lang != 'x-default' else 'en'}/{page}"
            for lang in ("en", "ja", "x-default")}


expected = [ORIGIN + p for p in paths]
assert (DIST / "sitemap.txt").read_text().splitlines() == expected
xml = ET.parse(DIST / "sitemap.xml").getroot()
assert xml.tag == S + "urlset"
assert [entry.findtext(S + "loc") for entry in xml] == expected
for path, entry in zip(paths, xml):
    html = Page((DIST / path[1:] / "index.html").read_text())
    assert not html.blocked, path
    if path == "/":  # Without scripts the front page still leads to every other public page of the app.
        text = (DIST / "index.html").read_text()
        assert not [p for p in paths[2:] if f'href="{p}"' not in text]
    assert [link["href"] for link in html.links if link.get("rel") == "canonical"] == [ORIGIN + path]
    assert {link["hreflang"]: link["href"] for link in html.links
            if link.get("rel") == "alternate"} == expected_alternates(path)
    assert {link.attrib["hreflang"]: link.attrib["href"] for link in entry.findall(X + "link")} == expected_alternates(path)
    assert date.fromisoformat(entry.findtext(S + "lastmod")) <= date.today()
    if path == "/" or path in ("/docs/en/", "/docs/ja/"):
        assert len(html.schemas) == 1
        assert html.schemas[0]["@context"] == "https://schema.org"
        nodes = {node["@type"]: node for node in html.schemas[0]["@graph"]}
        assert set(nodes) == {"WebSite", "SoftwareApplication"}
        assert all(node["name"] == "lava89" and node["url"] == ORIGIN + "/" for node in nodes.values())
    else:
        assert not html.schemas
robots = (DIST / "robots.txt").read_text()
for bot in ("Googlebot", "Bingbot", "OAI-SearchBot", "GPTBot", "ClaudeBot", "Claude-SearchBot", "PerplexityBot"):
    assert f"User-agent: {bot}\nAllow: /" in robots
for sitemap in ("sitemap.txt", "sitemap.xml"):
    assert f"Sitemap: {ORIGIN}/{sitemap}" in robots
llms = (DIST / "llms.txt").read_text()
assert llms.startswith("# lava89\n")
assert all(ORIGIN + path in llms for path in paths if path != "/")
keys = [p for p in DIST.glob("*.txt") if re.fullmatch(r"[0-9a-f]{32}", p.stem)]
assert len(keys) == 1 and keys[0].read_text() == keys[0].stem

server = subprocess.Popen(["node", "scripts/serve.ts", "--port=0"], cwd=ROOT / "web",
                          stdout=subprocess.PIPE, text=True)
try:
    address = server.stdout.readline().strip()
    assert address.startswith("http://127.0.0.1:")
    for path in paths:
        with urlopen(address + path, timeout=5) as response:
            assert response.status == 200 and not response.headers.get("X-Robots-Tag"), path
    for path in ("/messages", "/post", "/n/crawl-test", "/?lava89-backup=1", "/move.html",
                 "/index.html", "/share?text=fixture", "/docs/en/nostr/?source=test"):
        with urlopen(address + path, timeout=5) as response:
            assert response.status == 200 and response.headers["X-Robots-Tag"] == "noindex", path
    moved = {"/privacy.html": PRIVACY, "/docs/privacy": PRIVACY, "/docs": "/docs/en/", "/docs/": "/docs/en/"}
    for lang in ("en", "ja"):
        for path in (f"/{lang}", f"/{lang}/", f"/{lang}/index.html"):
            moved[path] = f"/docs/{lang}/"
        for page in PAGES:
            to = address_of(lang, page)
            moved |= {f"/{lang}/{page}.html": to, to[:-1]: to, to + "index.html": to}
    for path, to in moved.items():
        with urlopen(address + path, timeout=5) as response:
            assert response.url == address + to, (path, response.url)
    with urlopen(address + "/sitemap.xml", timeout=5) as response:
        assert response.headers.get_content_type() == "application/xml"
    for path in ("/missing.xml", "/ja/missing.html", "/docs/ja/missing/", "/docs/fr/"):
        try:
            urlopen(address + path, timeout=5)
            raise AssertionError(f"missing {path} served")
        except HTTPError as error:
            assert error.code == 404, path
finally:
    server.terminate()
    server.wait(timeout=10)
print(f"ok discoverability: {len(paths)} canonical URLs, {len(moved)} redirects, XML alternates, schema, crawler policy, HTTP noindex")
