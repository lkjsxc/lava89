# Offline shell

## Purpose

The service worker is build/transport glue, not an event store or a signer.
Real builds emit sw.js from web/scripts/shell-cache.ts. The app registers it
after engine readiness with updateViaCache: none. An already-controlled page
checks immediately so an update can repair a broken engine. Mock builds do not
register a worker.
Only packaged, same-origin static assets enter the shell cache. The worker also
manages a separate, optional cache of eligible public avatars.

Installation requires a secure context, Service Worker, CacheStorage, SHA-256
and Web Locks. Unsupported or denied capabilities leave the online app usable.
Web Locks coordinates same-origin workers across generations; the lock name
is stable across builds. The app has one root-scope registration per origin.
Successful registration also counts as the initial script check, avoiding an
immediate duplicate download. A rejected registration or failed first installer
retries after 1, 2, 4, 8, 16 and then 30 seconds, with one attempt in flight.
Hidden and retained-history pages pause retries; online, focus and restoration
resume them. Permanent departure releases timers and owned listeners.
The app checks for updates on boot, then every five minutes while visible.
Returning to the tab or going online checks again when at least one minute
has passed since the last check. The app offers a verified waiting worker
a handoff, which activates it with skipWaiting and claims existing clients.
The frontend maintainer checks the release number separately from the
cache digest. A repack can change the digest while the app stays identical.
The build embeds one release number in the document bundle and the shell.
A replacement controller must return its identity over a private port
and name a strictly newer release before the page can reload automatically.
A silent or invalid reply leaves the page running. Probes time out after
five seconds and can retry on return or a later check. Another controller
change cancels both the probe and any deferred update. A rollback can
still take effect on the next ordinary navigation.

A confirmed update never reloads a running session by itself (owner Post
346460: reloads while reading). The page keeps its document, the handoff
keeps serving its assets, and one notice offers Reload; the next launch or
reload opens the new release. Only a page whose engine never became ready
reloads by itself, once idle for five seconds with no draft or focused
editing field, because the update may repair it.
Pages running older clients retain their earlier reload rules until replaced.

## Reload evidence

Settings > About > Copy for a report includes navigation type and
`document.wasDiscarded` when available. Before a shell reload or a
press of Reload after startup failure, the client saves one timestamped
request in localStorage under `lava89:reload-request` and a tab-local copy
in sessionStorage. The next document consumes the tab copy once. A separate
latest origin request can be older or from another tab. Neither field
contains URLs, account data or note content. Blocked storage can leave no
record. A navigation type of `reload` alone does not identify the initiator.

## App installation

The manifest has a stable root identity and scope, maskable and Apple touch
icons, wide and narrow screenshots, and Post/Notifications shortcuts. Where
supported, the browser reuses an existing app window by navigating it to the
launch URL. Stored drafts survive the normal reload path. Browser/OS support
for protocol handling, share targets and shortcut menus varies. In particular,
Brave on iOS does not provide standalone installation; use Safari once to add
lava89 to the Home Screen as a web app. See the still-open Brave issue
https://github.com/brave/brave-browser/issues/42480 and Safari instructions
https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios.
The install entry is hidden in standalone and the Tauri shell. No server
account, application store or purchase is needed.

The active worker displays Web Push messages on an opted-in device. A click
focuses an app window and routes to the given note, Notifications or Messages.
After one second without acknowledgement the worker requests a separate
window so a suspended page keeps its document. Push payloads stay outside
shell and avatar caches. See [push.md](push.md).

## Immutable installation

The manifest contains at most 64 packaged paths and SHA-256 digests. The build
identity hashes both that manifest and the worker template. A new installation
reserves a random cache name under a short exclusive lock. Its assets download
four at a time with credentials omitted and redirects rejected. Each download
has a 60-second inactivity bound and a 15-minute total bound; the entire install
also has a 15-minute bound. Downloads never hold the cache lock.

Hash-named immutable assets reuse the HTTP cache after foreground engine loading.
Every reused body still needs its manifest digest. A mismatch or cached HTTP
failure allows one reload
fetch with the same digest check; mutable paths always request fresh bytes.
This avoids downloading the foreground engine twice on a thin connection.

Every asset is verified before being stored. Completion adds a marker bound to
the build only after all writes succeed and the installer still owns its named
cache. Interrupted or failed attempts cannot replace a viable completed shell.
An exact rollback can reuse a complete active/waiting build without rewriting it.
A failed fresh attempt removes only its own name, after its in-flight writes
settle. No installation name is resurrected after retirement.

Readers take shared locks while selecting a complete build and matching an
asset. Missing cached bytes fall back to a credential-free, hash-verified network
fetch. This fallback does not mutate or recreate a cache. Navigation for root, note, profile, address, protocol, Post, Notifications,
Messages and share routes resolves to that build's verified index.html.

## Bounded maintenance

Before an installation allocates storage, cleanup snapshots candidate names,
then queries active/waiting/installing worker identities with MessageChannels.
Identity handlers never acquire the cache lock. Unknown identities or changed
registration slots abort cleanup before deletion. The current worker supplies
its own identity directly during activation.

Cleanup retains one complete cache for each live build plus the actual current
installer's incomplete stage. Old incomplete stages and superseded waiting
builds are removed. Ordinary waiting updates retain active, previous waiting,
and current installer. A handoff can retain one additional complete predecessor.
The worker verifies predecessor app and engine assets against the hashes in
their content-addressed filenames, then serves them to the existing clients.
Navigation uses the active worker's complete index graph.

A browser may discard or terminate activation work while still advancing the
worker to activated. Cleanup therefore also runs on the first controlled fetch
in each worker runtime, retained with waitUntil. Concurrent fetches share one
maintenance promise. Failed maintenance preserves caches and waits 30 seconds
before a later request can retry. Shell fetches never open a cache, so a retiring
worker cannot recreate a deleted name.

## Public avatars

Original-image faces use up to six native image requests per page. Derived list faces use the [Worker avatar cache](avatars.md). Visible faces go
first. An attempt times out after eight seconds. Detached faces release their
queued work, and an active request can finish for other faces waiting on the
same picture. The letter stays in place while the image waits or after it fails.
The page remembers the failure across face remounts until reload.

The previous image loader can reuse a browser-local copy of a public note author's
profile picture after reload. An image must first load successfully. In the
background the service worker checks an anonymous, CORS-readable copy of the
same HTTPS address. It stores only decodable raster images with a positive
cache lifetime, for at most an hour of reuse. The cache holds up to 64 images
of at most 128 KiB each and evicts the oldest writes first.

The worker accepts up to 16 copy jobs and runs one at a time, prioritizing
visible offers. Each attempt has a 2.5-second deadline from cache lookup
through decode and storage. If a URL cannot be copied, later offers for that
URL are skipped for the lifetime of the service worker.

The previous copy path excludes URLs with credentials, a query or a fragment,
opaque/private/no-store responses, accounts, events, keys, uploads and timeline
media. Its eligibility and bounds are unchanged for old pages and the focused
SW fixture. New page owners do not offer copies: derived cache misses can
read a fresh previous copy in the Worker, and eligible original fallbacks can
read it through the image marker. Neither creates a second original copy.
The derived cache has its own policy and limits. Missing or expired copies
fall through to normal loading. Denied storage leaves the online path available.

## Regression evidence

The default web smoke and smoke:offline commands run the packaged-shell check
and both focused helper suites. Every scenario uses a fresh loopback port and
browser context, blocks external DNS and closes owned servers/browsers in
finally. No owner account, public relay or publication is involved.

- Real packaged assets all load offline, including profile deep-link navigation.
- A corrupt new build preserves the active cache; two old tabs delay adoption.
- Active A, waiting B, then corrupt A rollback preserves the complete A shell.
- Active A with repeated B/C/D/E updates keeps caches bounded and preserves A.
- Abandoned incomplete caches sharing a live build prefix are removed.
- A missing cache entry cannot accept a mismatched network response.
- B can activate while C's asset download is held; cleanup preserves C's stage,
  C finishes honestly, and C does not take over an open B tab.
- If activation cleanup is interrupted, a fresh controlled request removes
  retired caches before the fixture claims recovery.
- With two open tabs, a return to the page checks and activates an update.
  The hidden tab keeps its document until it comes back. A draft receives
  the notice and keeps its document until cleared. An idle visible tab
  detects and adopts a later update on its periodic check. Reordering the
  same assets in the manifest changes the controller without reloading the page.
- A public CORS avatar survives a reload and origin loss. Opaque, private,
  oversized and unselected images stay out of the avatar cache. Expiry and
  capacity restore the ordinary image path. A visible avatar recovers after
  a transient HTTP failure on the same image node.

Both original regressions failed against the saved original generator:
rollback deleted A's cached index, and the fourth waiting build left four
caches. Evidence: tmp/offline-updates-before.log. Fixed results are in
tmp/offline-updates-after.log, tmp/offline-races-after.log and
tmp/offline-packaged-after.log. Chromium is the executed browser; Firefox,
Safari and a real OS/browser crash remain unmeasured.

## Primary references

- [Service Worker lifecycle](https://w3c.github.io/ServiceWorker/)
- [Web Locks](https://www.w3.org/TR/web-locks/)
- [WorkerNavigator.locks availability](https://developer.mozilla.org/en-US/docs/Web/API/WorkerNavigator/locks)
