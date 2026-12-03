# Napplets

## Purpose

Run signed Nostr web applets as workspace tabs through a sandbox and shell-mediated domains.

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
policy. The manual Retry action remains after exhaustion. The loopback check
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
Timer in two isolated clients and verifies that countdowns and alarms reach the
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

New tab lists Napplets from the device's saved list, the three packaged
napplets and named or root manifests by people the active account follows.
The field accepts an naddr, nevent or an `/open/` link. A pasted or incoming
napplet link opens a new foreground tab right after the active tab in its tile.
Each catalog row shows a name, muted author and one faint description line.
Napplet Home (`napplets` view) is a discovery page (lead/Claude, 2026-12-03). Search leads, then one scrolling
line of people and one of tags (each hidden with fewer than two choices). Sections, each napplet shown once in the
first that holds it: napplets people you follow reacted to (small faces and names of who, most reactors first, from
`watchNappletPicks`; a pick whose manifest is still being read holds its place with who reacted), those of followed
creators, saved, your own, then all others (lava89's included). The reacted section always has a line of its own
when it has no cards: placeholders while loading, "No reactions from people you follow yet." when empty, a sign-in
line when signed out, and a faint note when a read was partial. An account switch drops the old picks at once.
One person's napplets are the same view with `author` in its tab state: the person row sets it, and a profile's menu
opens it ("Their napplets"); `tag` narrows by a manifest tag. A person nobody follows is read on their own with one
single-author selector (limit 64). A field at the end of the page opens a pasted napplet address.
A note linking a manifest shows the napplet's name, author and one description
line. Pressing the card opens it in a new tab right after the note's tab.
Napplet Home cards offer the note-style quick reaction and emoji picker beside
Open and About. Where the card is narrow, holding the quick button still opens
the quick-face chooser. The running tab menu puts Like or Remove like and
React... before About, Save or Remove, and Copy link. A copied link includes up
to three relays where the Worker saw the manifest. About shows the description,
the same reaction controls, and any of the reader's other reactions. A pressed
quick button represents its own reaction once. Where a followed pick exists,
About shows its reactor line. The sheet also shows the publisher name and short
npub (the short npub alone while metadata is unavailable), artifact hash,
required and optional domains, and the source link when supplied. A failed
check names the cause and offers Retry. One muted line names any missing
required domains.

Timer holds countdowns and alarms as absolute times in shared storage and rings while lava89 is open.
Its wide tile fills both columns. On a narrow tile, the selected Timers or Alarms section is saved in device-local
instance storage. Without a choice, a running timer comes first, then an enabled alarm. A ringing alarm shows
Alarms until it stops. `sh scripts/check-timer-section.sh` exercises the choice through reload, retention and sync.
Clock is
a responsive radial instrument with 60 minute marks, heavier hour
indices, distinct hour, minute and second hands (the second hand ticks once a second), stable 12/24-hour
digits and a format switch. Daily note is a date-led writing folio: it
keeps its instance draft on writing-baseline-aligned ruled paper, displays a
count only when the verified relay window is complete, and supports
Ctrl/Command + Enter to request publication. Its warm action color matches
the app icon. Tag
board is an editorial three-topic signal desk; narrow tiles switch one topic
at a time with touch or keyboard, with saved tags, bounded relay subscriptions
and native view intents. Lava lamp fills the tile with slow thermal wax
circulation and remains unchanged. Rain pond, Aurora and Firefly garden are
quiet, chrome-free scenes: drops and ripples on a gradient surface, drifting
light curtains in a night gradient, and fireflies beneath a soft moon. Their
optional relay domain observes one bounded public kind-1 window per visible
scene. A deduplicated rolling 60-second count (at most 100 event IDs and
timestamps) eases the rain/firefly density or aurora brightness; this is a
public relay activity proxy, not the active Home feed or an exact throughput
measurement. With no relay domain or reduced motion the scene stays quiet.
Ambient napplets stop rendering while hidden, release these subscriptions,
respect reduced motion and cap canvas buffers; there are no external assets
or direct network requests. Their published listings appear under Napplets
and download verified artifacts from Blossom.

Custom feed definitions remain kind 31890. The workspace renders their notes
in a read-only feed tab. A napplet can open a 31890 address using
`napplet:feed/open`. Profile, note and hashtag intents use the corresponding
lava89 tabs. Tag board renders brief plain-text rows in its own three columns
and opens native views by intent. A NIP-89 handler advertises the supported
manifest kinds and domains, with `/open/<bech32>` templates for naddr and nevent.

## Domain policy

Shell exposes readiness, theme follows lava89's appearance, and identity is
read-only. Theme adds lava89's seal and surface colors and its language.
Relay reads use public cache rows and the read plan with up to four finite
queries and eight live subscriptions per tab. Each read accepts up to four
OR-combined filters. The `queryWindow` extension adds a `complete` flag for a
settled window with all rows delivered and room below the result limit.
The shell owns relay selection. Catalog discovery, manifest resolution and sandbox
relay reads use the shared relay planner, including canonical filter coalescing,
transport limits and last-owner cancellation. Admitted applet filter branches
receive visible priority; the focused subscription in the active pane receives
focused priority. Incidental hydration retains its own priority. Discovery
compares the effective bounded 240-author selector and waits 200 ms before
opening its manifest window; hide, close or account change cancels that wait.
Hidden frames release reads and retain only bounded logical subscriptions.
Blossom downloads still have an independent four-job lane and per-owner abort;
they do not share relay reservations or artifact attempts. Publishing needs a shell
confirmation that shows the napplet, author, signing account and exact event
template. The shell refuses encrypted publication and private or auth kinds.
The intent catalog contains the workspace's native feed, note, profile and
hashtag targets. Third-party intent routing and handler preferences are deferred.

NAP-STORAGE scopes third-party shared storage to the verified manifest key and
artifact digest, with a 16 KiB UTF-8 quota. Instance storage adds a stable tab
identity and remains device-local. For the signed lava89 catalog, shared
storage instead uses the verified (kind, publisher, identifier) and the active
account (or visitor), not the artifact digest. Its own 16 KiB UTF-8 / 512-entry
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
