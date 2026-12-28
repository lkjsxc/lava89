# Hosting needs

## Purpose

What a static host must do to serve the build in `dist/` made by `web/`.
The browser works on any static host meeting this list. Previews and device push are optional.
`web/scripts/serve.ts` is the reference implementation and what the smoke test runs against.

## Files

`pnpm build` in `web/` writes everything to `dist/` at the repository root:

| File | Notes |
| --- | --- |
| `index.html` | The only page of the app. References the files below by absolute path |
| `app-<hash>.js`, `boot-<hash>.js`, `app-<hash>.css` | Interface; `boot` is a classic script, `app` a module |
| `engine-<hash>.js` | Real Transport adapter, or the mock worker in a mock build |
| `engine-{wasm,shared,worker}-<hash>.js`, `translation-worker-<hash>.js` | WASM glue, both engine worker entries, the translator |
| `engine-<hash>.wasm` | Only in a build made with `--engine=<dir>` |
| `docs/<language>/**/index.html`, `docs/privacy/index.html` | The [public pages](#public-documents), one directory each |
| `LICENSE.txt`, `BERGAMOT-LICENSE.txt` | Licence texts |
| `sw.js` | Real builds only: integrity-checked offline shell and atomic updates |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable.png`, `apple-touch-icon.png`, `favicon.ico`, `manifest.webmanifest`, `icon-bot.png` | Icons and the web app manifest; `icon-bot.png` is lava89bot's profile picture, so its address stays, and it is not in the offline shell |
| `install-wide.png`, `install-narrow.png`, `guide/*.webp` | Real-build install dialog screenshots; the guide's pictures (`pnpm guide-media`), not in the offline shell |

The site is served from `/` over HTTPS, with the [translation models](interface-translate.md#same-origin-asset-hosting) at `/translation-assets/`.

## Routing

- A path that names an existing file serves that file.
- A directory below `/docs/` serves its `index.html`; anything else missing there is a 404.
- Any other missing path without a dot serves `index.html` with status 200. This
  includes `/<bech32>`, `/nostr:<bech32>` and the `/n/`, `/p/` and `/a/`
  deep links, along with `/post`, `/notifications`, `/messages` and `/share`. Keep the original path in the browser until the app opens it.
  The app then replaces the address with `/`.
- The manifest registers `web+nostr:` (not plain `nostr:`, which browsers
  do not admit as a custom web protocol). The escaped URI is substituted into
  `/nostr:%s`; the same Worker validates the pointer.
- The share target uses GET with title, text and url parameters so static
  hosting works without a backend. A controlled shell serves its verified
  index locally. Without a controller, the query reaches the host: do not
  record query strings for /share in access logs. The app makes a local draft,
  never publishes on arrival, and removes the URL after opening. The app
  cannot guarantee private sharing through a browser or host history.
- A missing path with a dot is a 404, so a stale hashed file never comes back as HTML.

## Content types

| Extension | Type |
| --- | --- |
| `.html` | `text/html; charset=utf-8` |
| `.js` | `text/javascript; charset=utf-8` |
| `.css` | `text/css; charset=utf-8` |
| `.wasm` | `application/wasm` (required: the engine compiles while streaming) |
| `.webmanifest` | `application/manifest+json` |
| `.json` | `application/json` (the picker's emoji table, `emoji-<hash>.json`) |
| `.svg`, `.png`, `.webp`, `.ico`, `.txt` | The usual ones |

## Headers

On workspace responses:

```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss: https:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; font-src 'self' https: data:; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'self' https://platform.twitter.com; frame-ancestors 'none'; form-action 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

- `'wasm-unsafe-eval'` is what lets the engine instantiate WebAssembly; there is no inline script and no `eval`.
- `'unsafe-inline'` for styles covers the `style` attributes that size media boxes and avatars before they load.
- `connect-src 'self' https: wss:` covers relays, media and the [translation asset sources](interface-translate.md#same-origin-asset-hosting).
  `img-src` and `media-src` cover media in notes.
  `worker-src 'self' blob:` permits the same-origin engine and translation
  Workers and local Worker URLs. `frame-src` permits the napplet runner and X's post frame, which loads by itself unless the reader turns it off.

Serve `^/napplet-frame-[0-9a-f]{16}\.html$` with the trusted runner policy in
`web/scripts/napplet-runner.csp`, alongside the usual `nosniff` and referrer
headers. It permits inline script so an `srcdoc` child can inherit the policy
and execute its bootstrap and self-contained script. The child adds the NIP-5D
baseline CSP. Keep the workspace policy on all other paths and embed only the
hashed runner document named by that build.

Cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin` with
`Cross-Origin-Embedder-Policy`) is **not** sent and must not be added as it
stands: `require-corp` would block the pictures and video that notes embed
from other origins. The interface needs neither. If the engine ever wants
`SharedArrayBuffer` (WASM threads), that is a decision to take together,
with `COEP: credentialless` and a fallback for browsers without it.

## Caching

| What | `Cache-Control` |
| --- | --- |
| Files with a content hash in the name (`*-<16 hex>.js`, `.css`, `.wasm`) | `public, max-age=31536000, immutable` |
| Everything else, `index.html` above all | `no-cache` (revalidate every time) |

A deploy is then atomic for the reader: a new `index.html` names new files, and old tabs keep working from the files
they already hold. Keep the previous build's hashed files for a while after a deploy so a tab that loaded the old
`index.html` can still fetch its worker.

Compression (brotli or gzip) for `.js`, `.css`, `.html` and `.wasm` is expected of the host; nothing is precompressed.

## What the host does not need

No server-side rendering, no required API, no WebSocket endpoint, no cookies, no
relay proxy, no accounts. The real build registers a same-origin service worker.
Its complete asset manifest is SHA-256 checked before installation succeeds.
Each new attempt has a separate cache and a build-bound completion marker.
Failed installs preserve both active and waiting shells, including a rollback
to the active build. Missing cached assets use the same integrity check online.
Verified handoff permits the next reload to use the new shell. Open documents
with drafts stay in place and their hashed startup assets remain readable from
one predecessor cache. Cleanup also retains the active, waiting and current
installer. An interrupted activation retries cleanup on the first controlled
fetch; fetches never recreate retired caches. Short Web Locks
serialize allocation, completion and cleanup; network downloads hold no lock.
Root, note, profile and address navigation work from the cached shell. The shell cache
contains packaged static assets. A separate browser cache can keep eligible public note
avatars. Events, keys, uploads and timeline media stay out of both caches. Serve sw.js with
no-cache as above; no new headers or backend are required. CacheStorage and
Web Locks must be available for shell installation. Storage or locking denial
keeps the normal online app operational. Shell installation does not make
uncached notes or pictures available offline. Design and regression evidence:
[offline-shell.md](offline-shell.md).

## Checking a host

```sh
curl -sI https://<host>/ | grep -i -e content-security -e cache-control
curl -sI https://<host>/p/npub1example | head -1          # 200, text/html
curl -sI https://<host>/missing.js | head -1              # 404
curl -sI https://<host>/engine-<hash>.wasm | grep -i content-type
```

## Optional preview route

The separate lkjstr-preview Rust binary serves GET /preview?url=,
GET /preview/health and GET /preview/media?path=. Route these exact paths before the SPA fallback,
preserving the path. A missing service must return an error or HTML without health JSON; the Worker
then keeps links plain. The service binds loopback, with a writable bounded cache directory. The
edge overwrites X-Real-IP with the real client address, disables access and error logs for these
routes, and retains the site security headers. Do not cache preview JSON or media in shared HTTP
caches. The release train does not install this binary: a preview change is live only after the
management repository's preview plan is applied. The media route serves only checked public X CDN
stills, up to 2 MiB per image. No new CORS origin, iframe policy, script or cookie is needed.

## Optional push route

Route `/push/` before the SPA fallback to the loopback `lkjstr-push` service.
Preserve the method, exact path, query, Authorization header and request body.
Keep security headers, disable access and error logs for this route, omit
cookies and use `Cache-Control: no-store`. The edge owns HTTPS. The binary
needs a dedicated state directory writable by its service user. A static
fallback, invalid key response or missing service hides the Settings entry.
See [push.md](push.md) for the deployment commands and retention bounds.

## Public documents

A public page's address is a directory, without a file name (owner Post 438063): `/docs/en/` and `/docs/ja/` are the
introductions, `/docs/<language>/<page>/` the other pages, `/docs/privacy/` the privacy policy in both languages. Serve
the directory's `index.html` as `text/html`. These redirect (301) to them:

- the former names, `/<language>/<page>.html` and `/privacy.html`; `about.html` leads to the introduction
- `/en`, `/en/` and `/en/index.html` to `/docs/en/`, and `/ja` the same way; `/docs` and `/docs/` to `/docs/en/`
- a page's address without its last slash, or with `index.html` at its end

Serve `/sitemap.txt`, `/robots.txt`, `/llms.txt` and the public IndexNow key file as `text/plain; charset=utf-8`, and
`/sitemap.xml` as `application/xml`. Public HTML, `site.css` and discovery files revalidate with `no-cache`. The sitemaps
list the canonical root, privacy policy and eight translated page pairs. Each translated page links to both languages and
the English default; the root and the privacy policy use their own `x-default`. XML `lastmod` dates come from the latest
tracked source change. Root and About carry inert JSON-LD.

Keep these paths ahead of any app fallback. Set `X-Robots-Tag: noindex` on app-only HTML routes, including share
queries, backup, move and deep links, and let crawlers read it. All 18 sitemap URLs allow indexing. The previous origin
keeps its local workspace migration; its public metadata, with a canonical `Link` header, points to the new origin.

The archive accepts only `/sitemap.xml` as an XML file. The root can reference the fixed canonical public URLs using
`canonical` and `hreflang` links, and a public page by its directory. JSON-LD blocks must use only the data MIME type and
parse as schema.org JSON objects. Executable inline scripts, event attributes, base elements and external executable
references remain forbidden. Keep the workspace CSP.

## Release archive graph

The exact archive preflight follows generated local JS imports, Worker and
loader URL references from the root HTML to WASM. A document-level WASM preload
is unnecessary; an orphan WASM file does not certify a real build. All reached
assets must be present and nonempty, and reached WASM must have its header.
The graph is bounded at 1024 distinct assets and skips text/comment/regex
decoys. Existing archive and HTML/CSP restrictions remain; no archive contents
are extracted or executed. See engine-startup.md for the dated before/after
package proof and the failed sixth ship's deployment boundary.

The standalone package command additionally requires one unambiguous reachable
production engine pair and checks its actual WASM exports and generated bindings.
It audits byte ranges in the same validated raw tar before gzip/output, so an
older existing dist cannot bypass the real-build export guard. Extra WASM files,
harness controls and mixed stale bindings fail closed. The generic archive
validator retains its graph semantics; dated evidence is in engine-package.md.

See [Blossom artifact hosting](blossom-host.md) for the optional isolated host.
