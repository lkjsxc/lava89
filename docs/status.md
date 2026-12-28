# Status
## Purpose
[Emoji set coverage](engine-proposals/2026-12-22-emoji-limits.md) and [live participant counts](engine-proposals/2026-12-22-live-participants.md) are available.
38 [Follow packs](engine-proposals/2026-12-15-follow-packs.md) ([tab](design.md#follow-packs)), 41 [search terms](engine-proposals/2026-12-28-search-terms.md).
Protocols 33 and 39 cover [Follow care](engine-proposals/2026-12-14-follow-care.md) and 40 adds its [notice](engine-proposals/2026-12-23-follow-drop.md).
[Native](native.md), [parity](parity.md), [performance](engine-performance.md), [deep links](public-deep-links.md). Tabs open links; notes share exact events.
Claude owns the interface. [Activity data](activity-data.md) covers reactors, reposters, Following seeks, exact act targets, notification sources and quotes.
Account-safe and A1/A2 (972ef776) are live. Protocol 28 gates local signer replacement. [Emoji sets](emoji-sets.md) share shortcodes.
The picker holds 4096 custom emoji and says when cut; zap lists page older ([limits](engine-proposals/2026-12-22-picker-rows.md)).
[Q1](engine-q1-progress.md) passed public scoring. [Stage 1 orchestration](orchestration-optimizer.md) adds weighted retention.
[Public Following shards](following-shards.md) are opt-in. Device-wide Q2 and Q3-Q5 remain. [Check](engine-proposals/2026-12-13-check.md) is Worker-only.
[Avatars](avatars.md) use bounded Worker derivation/persistence, rank-ordered fetches and a session picture cache; verified-writer routing has native tests.
NIP-19 tokens and URIs share lookup. [Kind-0 profile quotes](engine-proposals/2026-12-05-profile-address-quotes.md) open Profile.
The [train](engine-shipping.md) shares three verification slots and publishes exclusively. The one-second cold-name target and public-host CORS remain open.
[Library](../lib/README.md) [budgets](engine-proposals/2026-12-22-library-budgets.md) and [reader](engine-proposals/2026-12-23-library-reader.md).
The [Bergamot Worker](interface-translate.md) translates 22 languages into English and Japanese on this device after consent (`/translation-assets`).
## Napplet tabs (2026-12-01)
Protocol 24 runs [napplet artifacts](interface-napplets.md) in sandboxed tabs; shared links pass relay hints. Protocol 27 adds [picks](napplet-picks.md).
Verified manifests enter the local store. Napplet Home uses ordinary post rows, and runners reuse verified artifact bytes on wake.
## Own emoji history and management (2026-11-30)
Custom emoji uses verified public follows and the shared renderer. Emoji history and client info each share 64 waiting requests across up to eight reads.
Protocol 21 adds [own reactions](emoji-sets.md): at most 500 newest kind-7 events, a lazy ten-minute cache and merged device/account picks.
[Emoji home](emoji-home-data.md) adds scoped catalogs. [E6](interface-emoji.md#e6-ready-before-the-picker-opens) bounds composer warm-up.
Core refreshes write relays before merging 10030, preserves opaque fields and rejects stale signatures. Worker signer checks also cover Retry.
Local rows update immediately after verification; Saved counts only accepting relays. Public-relay publication remains unproven.
## Workspace sync
The [layout model](workspace.md) lives in `tiles/`. Gestures save on release. Other tabs and late relay replies check the saved tree and signed revision.
[Private sync](sync.md) journals local edit generations and signed proposals. Clock can adopt later Timer revisions after an empty or failed launch read.
## Visible reference reads (2026-12-02)
[Reconnects](orchestration.md#reconnect-scheduling) stagger retries and redraws. [Notifications](notification-delivery.md) pace shared watches.
Hint admission preserves unrelated readers. Cancelled handshakes rest for two seconds. Bounded NIP-11 results survive reader churn.
Stats explains insecure relay refusals on HTTPS. Posts, reactions and visible opens probe the port. A new port resumes an unanswered extension note once.
When all pages hide, views release reads. A returning signer can reuse a write connection within its handshake or silence deadline and two minutes from hide.
Exact IDs lead bootstrap and resume safely; focus reclaims silent slots. Public sibling filters share REQs ([policy](orchestration.md#reading-and-freshness)).
Count refusals retire only named wires and learn a relay cap. Recovery retains valid readers; first pages waiting six connected seconds gain bounded admission.
[NIP-02 petnames](petnames.md) use the active account's verified kind 3. [Status history](status-history.md) records earlier implementation and verification.
## Cancel window (2026-12-04)
Protocol 30 immediately projects covered actions in a 64-entry queue for twelve seconds. Cancel drops them before signing. Page hide makes writes due.
Account switches preserve the signer. Snapshots pause during projection. Retry uses the retained signed ID. [Close behavior](interface-action-window.md).
## Pinned notes (2026-11-27)
Protocol 18 adds [public pins](pinned-notes.md), live profile/account list reads, missing-note hydration and
serialized one-member edits preserving unknown tags and opaque content. Pin offers inverse Undo and Unpin uses
the cancel window. A stale signing base is rejected. Profile keeps a separate finite section and preserves its chronological anchors/rail.
The restrained [P3 surface](interface-profile.md#p3-pinned-notes) has paired strings and pending/unavailable states; Opus approved copy and spacing.
## Cache reload and Home parity (2026-11-26)
Home and Their Home both include the feed owner's posts. Visible Their Home follows and author metadata use the same GDSF reuse weights;
its public follow and mute lists are read dependencies, without granting account authority. Their Home applies public p/e/t/word mutes;
other users' encrypted private mutes cannot be read. The bounded metadata checkpoint now uses the resident
scorer and durable access hints, retaining signed deletion evidence ahead of optional cache entries. See [cache-retention.md](cache-retention.md).
Hidden feeds apply the history boundary before delivering a window. Partial restores keep admitted rows seekable and the lower edge open.
Home crosses proven empty intervals. Protocol 31 exposes [history progress](engine-proposals/2026-12-07-home-history.md) for paging and rail seeks.
Rail navigation releases a held startup snapshot ([fetch orchestration](fetch-orchestrator.md)). Top feed rows reuse proven unchanged inputs.
Profile posts and notifications stop at the prefetch buffer for head and event ID anchors. Group anchors still use full selection.
The [compact event store](compact-event-store.md) uses binary identities, shared dictionaries and pointer-only persistence batches. Count caps
remain 16000/4000; the managed budget includes indexes, evidence and pending leases. Native allocation density improved 2.51x on the frozen fixture.
Real Worker warm-IDB testing passes 120/120 cases and all four paired timing gates against fixes-only. First-note DOM/rAF improves 16.8/14.2 ms
for Home/Their Home; eight named rows improve 16.6/14.6 ms, with lower p95 in the same 30 pairs/source. See [Home catch-up](engine-performance.md).
[Durable GDSF](durable-cache.md) bounds disk use. [Boot](cache-bootstrap.md), [warm-up](cache-warm.md) and exact-ID reads recheck other Workers' deletions.
[Thin links](thin-link.md) bound startup and reads. Protocol 20 adds optional [device push](push.md) with fast first alerts and high delivery urgency.
Profile and Their Home stop initial loading after ten seconds without a relay result. Settled Worker maintenance checks deadlines every 500 ms.
[Resource lifetimes](long-session-resources.md) cover Worker pacing, relay slots, shutdown, watch replacement, translation listeners and failed avatar setup.
[Verification](engine-verification-pressure.md) indexes pending IDs, coalesces exact signed copies, hashes borrowed fields and reuses BIP-340 tables.
## Kind capabilities (2026-11-22)
N1 centralizes kind policy and public ID/address access. Quotes carry their kind, optional previews and a one-line reference to their first quote.
The optional preview service delivers structured posts and same-origin stills for X status links, and oEmbed video cards for YouTube links.
Shipped S4 [N2/N7](interface-view.md) adds generic/list faces and profile Articles/Lists/All; private/ephemeral events stay out. Act actions await S6.
Lists are finite; polls are posts. Profile Posts shows kind 6 and 16 reposts. Older wire queries may exclude them. All uses authored time with no repost line.
The detailed [2026-11-16 keys/messages implementation and verification](status-messages.md) is retained separately.
## Engine stream (2026-11-16)
Protocol 6 introduced DM, encrypted-key and relay authentication operations. Protocols 7/8/9/10/11/12/13 are additive; exact shapes are in
[engine-proposals.md](engine-proposals.md). Unreached operations remain in [interface-needs.md](interface-needs.md).
- Core/Worker DM supports local, NIP-07 and NIP-46 signers. NIP-17 text/group messages use NIP-44 seals and NIP-59 wrappers sent to each participant and self.
  Delivery waits for every envelope. Reconnect overlaps wraps by 48 hours. Protocol 26 adds a separate read-only NIP-04 archive.
  [DMs](dm.md) have [8-16 MiB budgets](engine-proposals/2026-12-22-dm-budget.md) outside public caches. Lock and signer replacement revoke them.
- NIP-49 import/export and explicit lock/unlock commit accounts transactionally.
  Encrypted imports persist ciphertext only; session keys do not survive Worker
  restart. Existing plaintext accounts remain usable until explicit protection.   K1-K4 supply verified password/import/unlock/backup/migration controls.
  Unlock is Worker-scoped; strict per-page permission needs   a vault/cache lease, not a visual flag. See [keys.md](keys.md).
- NIP-42 auth-required reads/writes use all signers. A challenge alone causes no signature. Demand, original owner and authority
  are checked on asynchronous completion. AUTH never enters public history. Optional NIP-67 hints remain   unsupported; see [relay-auth.md](relay-auth.md).
- Current signed mute, bookmark and people lists decrypt locally or through
  extensions/bunkers using NIP-44 or read-only NIP-04. Visible external reads have owner-scoped leases;
  local mutes qualify background unread counts. Public rows paint and page during private reads. Stats show page-local extension load. Post has first priority.
  NIP-07 note and sign-in waits distinguish injection from approval; Cancel drops the unsigned request.
  Discovery requires its pending page action. Native signer fixtures check exact ownership,
  cancellation and absent fields against the mock, page and real Worker loopback.
  See [private-lists.md](private-lists.md) and [signing-latency.md](signing-latency.md).
- NIP-57 providers authorize zappers and totals. The Zaps tab is a ranked [flow](zap-flow.md); named zaps take [replies and reactions](act-rows.md#zaps).
  HTTPS-only invoice requests return unpaid intents; the Zap tab uses NWC, WebLN or invoice handoff ([zaps.md](zaps.md)).
- Profile More opens [Posting rhythm](interface-profile.md#p5-posting-rhythm): the latest 200-800 loaded posts, replies or events by local weekday and hour.
- NIP-52 calendar events and RSVPs from the reader's relays: the Calendars tab and RSVP publishing ([calendar-events.md](calendar-events.md)).
- NIP-53: Live lists kind 30311 streams (hour freshness, hosts claims until proven) with per-room 1311 chat ([live.md](live.md)).
- NIP-58 badges are read-only: the Badges tab counts an award only when the badge's issuer signed it for that person ([badges.md](badges.md)).
- Failed/silent relays do not veto healthy history forever. Paging waits for
  completion or the original deadline, advances answered pages (a resumed head below what it owes), keeps failed cursors; failure never proves empty history.
- Real builds install a complete hash-verified offline shell with CacheStorage
  and Web Locks. Only a newer release triggers automatic reload when visible and idle. Drafts defer it. About reports include reload requests.
  Previous hashed assets remain during handoff, and interrupted cleanup recovers on fetch. Events, keys and media are excluded.
  Loopback cases cover corruption, rollback, offline links and two-tab races ([offline-shell.md](offline-shell.md)).
`pnpm real:hour` uses fresh read-only public-account data and fail-closed guards ([engine-performance-evidence.md](engine-performance-evidence.md)).
Signed-out notifications retain core done state; zap evidence preserves relay phase/counters; initial rows no longer synthesize a cache phase.
Repeated Open starts fresh status observation while retaining shared requests/cursors ([engine-private-verification.md](engine-private-verification.md)).
Removing document-level WASM preload preserves Worker assets and the verified offline shell ([engine-startup.md](engine-startup.md)).
## Corrections to the handoff and older status
Unavailable bookmark IDs are retained, but missing-note placeholder rows remain absent. Person relay URLs and reaction/repost actors
have stored data without a detail surface. Own-note deletion, hashtag timelines, uploads, bunker signing and public list edits already exist.

The design document says 800 retained rows; code permits 6000 through retainAbove. The public scroll measurements exercised this larger retained DOM.
The 800-row moving request remains distinct; Claude's design file was left unchanged. Note fitting batches stable time-rail/native widths; uncertain
native-scrollbar cases keep sequential decisions. Separate 2000-note draws fell from 4002 layouts to four with identical DOM and row heights;
[frontend-layout.md](frontend-layout.md) separates these finite workloads from the public scroll delays that motivated them.
## Reading and lists
Notification heads stop at the requested groups, scanning older reactions and reposts for visible actors. Badges and anchored reads retain the full order.
Mixed feeds order note and notification placements before projecting the visible cards. Each notification scan shares one reader's mute list.
Channel messages remain separate from ordinary feeds. Search accepts all-word text, phrases, exclusions, media/link filters, author unions,
language-array OR and inward-rounded dates. Date-only end boundaries follow local calendar days across daylight-saving time. Six retained
verified-directory people precede note windows without shifting budgets, anchors, Fresh or time counts. Eleven native and seven Worker checks pass;
remote people discovery remains absent. Profile views retain posts/replies/reposts/reactions and media selections. See [search.md](search.md).

Following rows and counts use distinct valid p tags from the newest kind-3 event in list order, regardless of metadata. Graph and person rows share
immutable keys per event ID. Lazy row and plan weights reuse [public follow scores](outbox.md). Sort keys cache per tick. Serving keys are structural.
People hydrate in bounded window batches. Followers, thread descendants, bookmarks and joined channels page full replies. Settings collects
finite pages beyond 500 before replacing a snapshot. Muted windows refill. Visible rows alone request references and counts, with distinct failure
and absence states. Named lists and profile hydration use private members only for the signed list owner. See [private-list-scope.md](private-list-scope.md).
[Reply parents](engine-proposals-history.md#reply-parents-2026-12-02) project one-level notes in timelines and notifications.
Window sides cap at 800 rows; retainAbove caps at 6000. Returning to the newest rows retains the loaded tail within the 6800-row bound.
[Older paging](live-feed.md) starts 2.5 pane heights early with a 60-row buffer. The [time rail](time-rail.md) counts down to five-minute parts.
Visitor Global covers repeats and author bursts. Missing profile metadata never excludes a valid post. See [note visibility](hidden-note-visibility.md).
[Absolute windows](absolute-time-window.md) provide bounded relay coverage on both sides for Their Home and keep covered reposts at their verified reading time.
Notes project client names and valid NIP-89 handler coordinates. Explicit presses resolve verified app metadata; signing honors the account preference.
Notes retain reactions, mentions, warnings and media. Bare URLs keep their target. NIP-19 paths open in-app. [Client attribution](client-attribution.md).
Notes, reactions, names and bios use signed emoji tags. The picker preserves set coordinates in note and reaction tags. See [emoji-sets.md](emoji-sets.md).
[Articles](articles.md) read and write NIP-23; Home can query published articles by follows. 30024 drafts lack a surface. Reaction detail awaits one.
[P1](interface-profile.md) edits kind 0. Deletes check authorship. Protocol 34 [Trending](design.md#trending-tab) ranks cached evidence.
## Accounts, routing and publication
Typed or pasted profile references are link-only by default; the composer sends a recipient tag only on explicit selection.
Thread recipients remain independent.
[Budgeted account writes](account-budget.md) compare durable revisions. Schema fencing protects stored rows. Protocol 13 reports account-load
failure, retains client accounts and uses existing feed error wording. [Completed production proof](engine-availability-verification.md).
Read-only/external accounts cannot export keys; Debug redacts secrets. Signing is owner-bound via [bounded NIP-46](bunker-auth.md#ownership-and-lifetime).
[Layout sync](sync.md) protects held dividers and binds each content digest to its signed revision across relay reads and writes.
Every saved account refreshes profile/follow/relay/mute/server records without an open account view. Verified NIP-65 usage wins, with retained
indexer/hint lookups and kind-3 JSON fallback. Search-only relay routes remain independent. NIP-11 documents constrain filters, page limits and
subscription counts. SharedWorker and Web Locks/BroadcastChannel share visible wants; hidden/detached views release bounded cache and relay work.
[Relay orchestration](relay-orchestration-20261119.md) adds progressive reads, gap repair, NIP-65 routes and a ten-second startup soft bound.
Stats shows relay data; [Relay tabs](interface-relay.md) follow one relay live. [Public writes](orchestration.md) resolve on the first matching positive OK.
Matching feeds can show verified [local notes](local-note-retention.md) before a relay reply. Pending and recent notes survive cache pressure.
The signed ID reaches the composer and relay after commit. A failed first checkpoint keeps the draft. A stale account fence reloads the Worker for Retry.
[Keyed notes](post-recovery.md) have 60 seconds for admission. Retries back off 2-60 seconds until OK, hard refusal or discard.
Posts can wait for a short wake probe. They bypass read cooldown and prior reconnect backoff. Each route connects when admitted
and again 1.5 seconds after a failure while the post waits. Only a rate limit answered to an EVENT rests that relay's posts.
Fresh notes take wall time at signing preparation. Retries keep the signed ID and time. A shared OK survives stale cancellation and confirms matching feeds.
The pending row and Retry show in visible Home, else below the composer. The first OK saves Sent and the eligible signed note together.
Unexpired [accepted notes](architecture.md#relay-decisions) waiting for cache space have priority over new arrivals even after row eviction.
[Post recovery](post-recovery.md) bounds socket, signature and receipt retries. Inbox yields to writes. Receipts route deletes. Lists retain opaque fields.
Lists wait for lookup and reject unsupported private removals. Row patches retain moved rows.
Reactions share the next pass. Acceptance refreshes dirty rows before resolving, including after an echo. [Signing measurements](signing-latency.md).
A silent relay gets one reaction or repost EVENT per socket (a lost socket's replacement carries it once) and 30 s after the send deadline for a readback or OK.

Blossom honors kind 10063; NIP-96 is the fallback. All signers support upload authorization. Explicit server selection and upload deadlines apply.
Transient failures retry and can move to another configured host. Accepted uploads retry polls in place. Optional BUD-06 failure stays unknown.
Required responses update server status. See [uploads](media-uploads.md) and [media deletion](media-uploads.md#media-host-deletion).
## Mock answers not yet fully implemented
These are concrete runtime limits, not permission to fake a successful answer.
- Private lists: supported local/extension/bunker reads cover NIP-44 and older
  NIP-04. Public edits preserve ciphertext; private editing, named-set navigation
  and list-specific Retry controls remain absent. Rows/hydration are owner-scoped.
- Search: retained people, language OR and unavailable repost quotas/Fresh pass
  native/Worker proof and combined gates. Remote people discovery remains absent.   See [unavailable-reposts.md](unavailable-reposts.md).
- Bunkers: auth_url passes native/52 Worker checks and combined gates; without a presenter it returns unsupported.
  Client-initiated NIP-46 passes native and Worker loopback with restart and signing; real apps remain unproven, relay switching unsupported.
  See [interface-signer.md](interface-signer.md) and [bunker-auth.md](bunker-auth.md).
- Uploads: phases, zero/validated completion and cancellation work; actual byte
  progress is unavailable without weakening redirect/body limits. NIP-96 processing remains bounded.
- Device: protocol12 inspection distinguishes memory payload bytes, all event-store records (including ciphertext), and approximate origin usage.
  Focused 14 native/19 Worker checks, strict Clippy and full merged gates pass; a surface remains pending.
  Exact disk bytes, clearing, settings archives and setup sync remain absent; [storage-inspection.md](storage-inspection.md).
- Followed hashtags, reports and complete NIP-11 detail projection remain missing. Full inventory: parity.md.
- [Custom feed links](interface-custom-tabs.md) open read-only kind 31890 feeds. The engine compiles bounded expressions into shared reads.
## Verification and shipping
Required gates are the root repo/native/WASM/verify commands and web check, build and smoke. Protocol conformance adds DM, vault and AUTH cases to the
real Worker harness; native cases cover pure decisions and failure races. Public measurements retain UTC date, host load, selected relays and
limitations. See [status history](status-history.md#earlier-verification-and-shipping) for dated checks.
The owner's 2026-11-16 delegation authorizes rebased pushes and the prescribed ship script. Tests use fresh ports and fixture data, clean their
processes and never publish to public relays or touch a saved owner account. The public hour uses REQ/CLOSE only.
Docker and unrelated host services remain untouched. `scripts/check-discoverability.sh` checks 18 [public URLs](hosting-needs.md#public-documents) locally.

Native Cashu wallet read path (NIP-60/61, draft): protocol 27, account-scoped Worker-only decrypt for device and bunker signers,
finite relay discovery, rollover/deletion and NUT-07 balance projection. Unverified and pending amounts are separate from state-checked
UNSPENT amounts. New-wallet setup uses explicit mint trust, signed NIP-60/61 publication and readback; see [wallet setup](wallet-setup.md).
Note nutzaps join zap lists and totals. Redemption uses an encrypted journal; see [wallet receive](wallet-receive.md). NIP-07 decrypt is unsupported because
its page bridge would receive plaintext. NWC and Lightning Zap remain separate.
Lightning funding, NIP-61 sending and invoice or address withdrawal use the journal; see [wallet send](wallet-send.md) and [withdraw](wallet-withdraw.md).

[Post timing](engine-proposals/2026-12-04-post-timing.md) records a local composer trace and bounded Worker EVENT/OK timing.

## Storage rename fence
The [storage authority fence](storage-authority.md) coordinates main database,
napplet and synchronous UI writes across independent graph builds without renaming
any database or key. Copy and cut-over remain a separate release.
