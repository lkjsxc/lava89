# Napplets

## Purpose

Run signed Nostr web applets as workspace tabs through a sandbox and shell-mediated domains.

## Contents

- [Runtime](#runtime)
- [Workspace design](#workspace-design)
- [Domain policy](#domain-policy)

## Runtime

NIP-5D defines web napplets as single, self-contained HTML artifacts. Kinds
5129, 15129 and 35129 describe snapshots, roots and named napplets, respectively.
The signed, plain-text description comes from the manifest content. A single
`x` tag pins the artifact to its lowercase SHA-256 digest. The runtime admits
nonempty UTF-8 artifacts up to 2 MiB. The signed object and exact bytes pass the
same verification for an artifact served by Blossom or packaged with lava89.
For first-party HTML revisions, the named kind-35129 manifest must be freshly
signed with the SHA-256 of the exact changed bytes before the web build or
release-train hand-in. Never bypass its hash gate or insert unsigned events
into the bundled catalog. Keep each `d` and naddr stable so saved napplets
update in place; validate signatures, relay readbacks and Blossom bytes.
The focused local gate is `node scripts/check-napplet-artifacts.mjs`.
The Worker tries up to four manifest hints and four configured Blossom
origins in that order. Requests omit credentials and referrers. Only configured
servers may redirect to a public HTTPS download whose filename keeps the hash.
An initial open has a 12.5-second total budget, with at most three attempts
and delays of 250 and 750 ms. An unanswered manifest lookup, unavailable
artifact, busy download lane or initial frame timeout can retry while visible.
Each completed download attempt tries the distinct Blossom sources before
another attempt begins; a manifest read uses the existing relay plan. Explicit
invalid addresses, manifest or artifact verification failures and sandbox
refusals do not retry. A named or root address is replaceable: a cached
manifest is a fallback, not completion. Its existing finite relay lookup waits
for settled progress plus a short projection grace period, or its 4.5-second
deadline, before choosing the current row. Exact event IDs still use the first
verified row. No extra relay subscription or cache deletion is needed. Hiding or closing an unfinished open cancels its read,
download, frame and retry timers; a running frame keeps the existing retention
policy. After three seconds the status shows the current artifact host, when known. The Retry action
remains after exhaustion, beside the cause. Verified artifact bytes use a local digest cache
with 16 entries of at most 2 MiB, plus a same-size hot Worker cache. A wake after the
ten-minute frame retention limit can rebuild the runner from its pinned bytes. The Worker
also admits verified manifests into the local event store, including packaged manifests,
so the Clock post opens offline. The loopback check
`node --test scripts/engine-napplet.mjs` exercises relay resolution, the
Blossom download and signed offline bytes against the real Worker.

The trusted runner inserts the NIP-5D CSP as the first element in the document
head, followed by the bootstrap. It refuses HTML with `prerender`, `preconnect`
or `dns-prefetch` link relations. The iframe uses `srcdoc` and the single
`allow-scripts` sandbox token. The CSP blocks direct requests from the artifact.
Browsers govern self-navigation separately, so the shell treats data released
to a napplet as disclosable by that napplet.
Form submission is blocked. Interactive controls need click and keyboard
handlers tested inside the runner. `sh scripts/check-timer-sandbox.sh` opens
Clock in two isolated clients and verifies that countdowns and alarms reach the
second sandbox through encrypted loopback sync.

The bootstrap hands the shell exactly one MessagePort before artifact scripts
run. It retains the other endpoint in its closure. The shell binds the port to
the manifest's identifier and verified artifact digest. A malformed first
handoff, another window message, a second load, an error or close on the port,
or a nested browsing context ends the session. Teardown closes the port and
removes the frame. Window messages from other sources have no effect.

Layout redraws keep the runner connected where the browser supports state-preserving
DOM moves. If a redraw reloads the trusted runner, the workspace starts a new shell
session at the same runner path and the napplet can restore its persisted data.

The runner uses its own response policy because `srcdoc` inherits the policy
of its creator. Its response permits inline script and same-origin embedding.
See [Hosting](hosting-needs.md#headers) for the exact route. Test both Chromium
and WebKit with those response headers and the exact GitOps workspace CSP
(`web/scripts/workspace.csp`) using `node scripts/smoke-napplet.mjs`
in `web/`. Native release CI also opens the bundled Clock once against the
exact shared installer web build with `node web/scripts/smoke-napplet-clock.mjs`.
When GitOps changes `services/lkjstr/security-headers.nginx`, compare its
workspace Content-Security-Policy value to the fixture before release.

## Workspace design

New tab opens Napplet Home. Search matches names, authors and tags. The people and tag
rows keep their selections with the tab. Napplet Home has no address field (owner,
2026-12-13 Post 244285): an naddr or `/open/` link pasted into New tab or the command field
opens the napplet; an nevent opens its post, which has Open. Profile menus open the
same page for one person using a single-author read of at most 64 manifests.

The sections show napplets reacted to by people you follow, then followed creators,
saved napplets, your own and all others, including packaged napplets. Picks keep the
engine's order and show who reacted. Saved napplets appear together in Saved. A partial
read says so. Loading and empty states use the feed's status line. Account changes release
old reads. Each preview shows three posts, or six when the tile is at least 680 px wide,
with See all for the rest. Narrow rows use the feed's hairlines. Wide rows use a grid
with 320 px minimum cards and 12 px gaps. Tab and j/k follow the event order.

A card uses the ordinary post with the author, title, one-line description, artifact
metadata and shared action controls. An unlabelled artifact uses seven hash characters.
Press the card body to open the exact event with replies and an editor. The reply
placeholder gives way to a plain status offline or when the read settles. Press the
compact Open napplet button to run it. The event menu
saves or removes it. The running tab menu opens the same post and offers Save napplet,
Remove from saved napplets when saved, and Copy link. Copied links include up to three
observed relay hints. Open focuses an existing running tab for the same address, across
revisions. For an exact snapshot without an address, reuse is by event ID. Limitations
appear in a quiet line above the content. The focused browser gate is
`sh scripts/check-napplet-tabs.sh`.

lava89 ships two napplets (owner, 2026-12-12): Clock and Lava lamp. Clock is packaged with
the app; Lava lamp downloads its verified artifact from Blossom.

Clock is a round instrument with 60 minute marks, heavier hour indices, a warm twelve o'clock index and tapered hour
and minute hands; the second hand ticks once a second. The date and the 24-hour time sit above and below the hub.
Clock also holds timers and alarms, as absolute times in shared storage, and rings while lava89 is open. An arc on the
bezel covers the minutes left on the soonest timer (a faint full ring beyond an hour), a gold pin marks the next alarm
within 12 hours, and pills under the dial open Timers, Alarms or a running Stopwatch. Narrow tiles switch between
Clock, Timers, Alarms and Stopwatch; wide tiles keep the dial beside one of the other three. Labels that do not fit
become icons (sound switch first), named by tooltip and accessible name. The chosen section is saved in device-local
instance storage; without a choice the dial shows. A ringing card with Stop and Snooze shows above any section. Tiles
under 300 px high show only the dial. `sh scripts/check-timer-section.sh` exercises the choice through reload,
retention and sync; `sh scripts/check-timer-napplet.sh` timers, alarms and the stopwatch. Lava lamp fills the tile
with slow thermal wax circulation.

The stopwatch (owner, Post 239228) counts from a wall-clock start, so it runs on while lava89 is closed and on other
devices. Lap records each lap (newest first, lap time and total, fastest and slowest tagged from three laps, 99 at
most) under its own shared key `stopwatch`, which older Clocks neither read nor drop. Presses not yet written are
replayed onto a copy another view saved since, so no laps are lost.

Clock reads the saved data of the retired Timer napplet: the `lava89:napplet:timer`
sync record stays registered to receive only. The shell hands each observed Timer
revision to Clock once per account as the shared key `timer.adopted`. Clock merges it
item by item and removes it. A later read can supply a newer revision even if the
launch read failed or timed out. Timer data saved only on this device (Timer never opened here
after shared storage began syncing) is read once per device, into the first opening
account, from the namespace of the Timer revision that last stored here (or the older
`lkjstr-applets` values) and merged into the same hand-over; per item the newer update
stamp wins. The old namespace is left unchanged. If it cannot be read, a later launch
tries again. Saved tabs follow the same
change: a Timer tab, by its canonical address or by the address it last loaded, opens
Clock; a Daily note or Tag board tab saved by packaged ID opens its published address
as an ordinary napplet. Rain pond, Aurora and Firefly garden tabs already used their
published addresses. Saved and discovered Timer listings are not shown.
The retired artifacts stay in `napplets/` as the sources of their published bytes;
the build no longer packages them and their public listings stay as published (lead, 2026-12-13).

Custom feed definitions remain kind 31890. The workspace renders their notes
in a read-only feed tab. A napplet can open a 31890 address using
`napplet:feed/open`. Profile, note and hashtag intents use the corresponding
lava89 tabs. A NIP-89 handler advertises the supported
manifest kinds and domains, with `/open/<bech32>` templates for naddr and nevent.

## Domain policy

Shell exposes readiness, theme follows lava89's appearance, and identity is
read-only. Theme adds lava89's seal and surface colors and its language.
Relay reads use public cache rows and the read plan with up to four finite
queries and eight live subscriptions per tab. Each read accepts up to four
OR-combined filters. The `queryWindow` extension adds a `complete` flag for a
settled window with all rows delivered and room below the result limit.
The shell owns relay selection. Catalog discovery, manifest resolution and sandbox
relay reads use the shared relay planner, including canonical filter coalescing, transport limits and last-owner
cancellation. Admitted applet filter branches receive visible priority; the focused subscription in the active pane
receives focused priority. Incidental hydration retains its own priority. Discovery compares the effective bounded
240-author selector and waits 200 ms before opening its manifest window; hide, close or account change cancels that
wait. Hidden frames release reads and retain only bounded logical subscriptions. Other asks in flight when a frame
hides are refused with `paused` once it shows again, as are asks arriving while it is hidden. The exception is
storage: an operation already admitted completes, and its answer waits for the frame to show again. Such answers are
bounded by the 32 pending asks, belong to that instance, become a `paused` refusal if the account changed meanwhile,
and are dropped when the frame closes. Blossom downloads still have an independent four-job lane and per-owner abort;
they do not share relay reservations or artifact attempts. Publishing needs a shell confirmation that shows the
napplet, author, signing account and exact event template. The shell refuses encrypted publication and private or auth
kinds. The intent catalog contains the workspace's native feed, note, profile and hashtag targets. Third-party intent
routing and handler preferences are deferred.

NAP-STORAGE scopes third-party shared storage to the verified manifest key and
artifact digest, with a 16 KiB UTF-8 quota. Instance storage adds a stable tab
identity and remains device-local. For the signed lava89 catalog, shared
storage instead uses the verified (kind, publisher, identifier) and the active
account (or visitor), not the artifact digest. A session stays bound to the account it
opened under, and an account change starts a new session, so state a running napplet
holds never reaches another account's record. Its own 16 KiB UTF-8 / 512-entry
quota applies to both local and received data. The previous device-local shared
values are imported once into the first opening account or visitor; a received
record already present takes precedence. Existing built-in instance migration
and retired built-in migration remain local paths.

Each first-party shared record uses `lava89:napplet:<identifier>` in the
[private sync registry](sync.md): one batched finite read at startup and after
a long hidden period, one NIP-44-to-self kind-30078 event after 60 seconds of
quiet, at most one write per minute per record. The usual 32 KiB encrypted
content limit also applies. Last writer wins per napplet; dirty local changes
are protected. Sync requires an eligible local or NIP-07 signer and enabled relaySync;
third-party and instance storage never register or send sync records. A running
napplet sees received values on its next storage read.

References: [NIP-5D draft](https://github.com/nostr-protocol/nips/pull/2303),
[NAPs](https://github.com/napplet/naps), [NAP-RELAY](https://github.com/napplet/naps/pull/2)
and [NAP-STORAGE](https://github.com/napplet/naps/pull/3).
