# Hosting needs

## Purpose

What a static host must do to serve the build in `dist/` made by `web/`.
The browser works on any static host meeting this list. Previews and device push are optional.
`web/scripts/serve.ts` is the reference implementation and what the smoke
test runs against.

## Files

`pnpm build` in `web/` writes everything to `dist/` at the repository root:

| File | Notes |
| --- | --- |
| `index.html` | The only page of the app. References the files below by absolute path |
| `app-<hash>.js`, `boot-<hash>.js`, `app-<hash>.css` | Interface; `boot` is a classic script, `app` a module |
| `engine-<hash>.js` | Real Transport adapter, or the mock worker in a mock build |
| `engine-{wasm,shared,worker}-<hash>.js` | Real build: WASM glue and both worker entries |
| `engine-<hash>.wasm` | Only in a build made with `--engine=<dir>` |
| `privacy.html`, `LICENSE.txt` | Static pages linked from the About tab |
| `sw.js` | Real builds only: integrity-checked offline shell and atomic updates |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable.png`, `apple-touch-icon.png`, `favicon.ico`, `manifest.webmanifest` | Icons and the web app manifest |
| `install-wide.png`, `install-narrow.png` | Real-build install dialog screenshots |

The site is served from the root of its origin (`/`), over HTTPS.

## Routing

- A path that names an existing file serves that file.
- A missing path without a dot serves `index.html` with status 200. This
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
- A missing path with a dot is a 404, so a stale hashed file never comes back
  as HTML.

## Content types

| Extension | Type |
| --- | --- |
| `.html` | `text/html; charset=utf-8` |
| `.js` | `text/javascript; charset=utf-8` |
| `.css` | `text/css; charset=utf-8` |
| `.wasm` | `application/wasm` (required: the engine compiles while streaming) |
| `.webmanifest` | `application/manifest+json` |
| `.json` | `application/json` (the picker's emoji table, `emoji-<hash>.json`) |
| `.svg`, `.png`, `.ico`, `.txt` | The usual ones |

## Headers

On workspace responses:

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

- `'wasm-unsafe-eval'` is what lets the engine instantiate WebAssembly; there
  is no inline script and no `eval`.
- `'unsafe-inline'` for styles covers the `style` attributes that size media
  boxes and avatars before they load.
- `connect-src https: wss:` is the relays and the media upload servers the
  reader chooses; `img-src` and `media-src` are the pictures and video in
  notes. `worker-src` falls back to `script-src 'self'`: the engine worker is
  same-origin.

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

A deploy is then atomic for the reader: a new `index.html` names new files,
and old tabs keep working from the files they already hold. Keep the previous
build's hashed files for a while after a deploy so a tab that loaded the old
`index.html` can still fetch its worker.

Compression (brotli or gzip) for `.js`, `.css`, `.html` and `.wasm` is
expected of the host; nothing is precompressed.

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

The separate lkjstr-preview Rust binary serves GET /preview?url= and
GET /preview/health. Route these exact paths before the SPA fallback, preserving
the path. A missing service must return an error or HTML without health JSON;
the Worker then keeps links plain. The service binds loopback, with a writable
bounded cache directory. The edge overwrites X-Real-IP with the real client
address, disables access and error logs for these routes, and retains the
site security headers. Do not cache preview JSON in shared HTTP caches.
No new CORS origin, iframe policy, script permission or cookie is required.

## Optional push route

Route `/push/` before the SPA fallback to the loopback `lkjstr-push` service.
Preserve the method, exact path, query, Authorization header and request body.
Keep security headers, disable access and error logs for this route, omit
cookies and use `Cache-Control: no-store`. The edge owns HTTPS. The binary
needs a dedicated state directory writable by its service user. A static
fallback, invalid key response or missing service hides the Settings entry.
See [push.md](push.md) for the deployment commands and retention bounds.

## Public documents

Serve /en/*.html and /ja/*.html as text/html; /sitemap.txt and /robots.txt
as text/plain; charset=utf-8. Public HTML, site.css and discovery files
revalidate with no-cache, like privacy.html. Keep these concrete paths ahead
of any app fallback. The UTF-8 text sitemap lists /, privacy.html and all seven
page pairs, one absolute URL per line. Hreflang stays in each page's alternate
links. XML is not an accepted release type and the edge has no XML MIME mapping.
The app shell has no canonical or alternate links: every href/src in index.html
must name a packaged local file. Its absolute og:url metadata remains valid.
Packaging rejects inline scripts and event attributes in every HTML file.
It also rejects base elements in every HTML file and network-path URLs in
index references or static scripts, which must resolve to packaged local files.
The root dist check requires the seven bilingual page pairs and their shared
assets. No ops deployment verification list exists in this checkout.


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

## Optional Blossom artifact host

The separate lkjstr-blossom Rust binary binds loopback, with an independent
persistent state directory. Deploy it behind HTTPS at lava88.lkjsxc.com,
never on the app origin. GET and HEAD /<sha256>[.ext] return immutable HTML
with CORS *, nosniff and a CSP sandbox that does not allow scripts or
same-origin execution. The trusted napplet runtime still verifies bytes and
runs them inside its own sandbox. The catalog at / contains no script.

PUT /upload and HEAD /upload require a valid kind 24242 upload authorization
scoped to one hash, from the owner or napplet publisher. HEAD checks
X-SHA-256, X-Content-Type and X-Content-Length. Only nonempty UTF-8 text/html
up to 2 MiB is accepted; no media or executable MIME types are needed.
Storage is content-addressed and atomically published, with at most 1024
blobs and 256 MiB total. It is independent of static deploys and rollbacks.
No public list/delete or mirror API is enabled. GitOps owns the route,
service unit, artifact deployment and backup.
