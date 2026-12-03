# Status
## Purpose
[Native](native.md), [parity](parity.md), [performance](engine-performance.md), [deep links](public-deep-links.md). Tabs open links; notes share exact events.
Claude owns the interface. [Activity data](activity-data.md) covers reactor/reposter pages, notification sources and Following seek keys and exact act targets.
Account-safe and A1/A2 (972ef776) are live. [Emoji sets](emoji-sets.md) support shared shortcodes across sources.
[Q1](engine-q1-progress.md) passed public scoring. Worker, ship and Q2-Q5 remain. [Stage 1 orchestration](orchestration-optimizer.md) adds weighted retention.
[Avatars](avatars.md) use bounded Worker derivation/persistence, rank-ordered fetches and a session picture cache; verified-writer routing has native tests.
Bare public NIP-19 tokens and Nostr URIs share parsing, visible address lookup, and readable note and article references.
The [release train](engine-shipping.md) checks and ships branches together. The one-second cold-name target and public-host CORS remain open.
## Napplet tabs (2026-12-01)
Protocol 24 runs [napplet artifacts](interface-napplets.md) in sandboxed tabs; shared links pass relay hints. Protocol 27 adds [picks](napplet-picks.md).
## Own emoji history and management (2026-11-30)
Protocol 21 adds [own reactions](emoji-sets.md): at most 500 newest kind-7 events, a lazy ten-minute cache and merged device/account picks.
[Emoji home](emoji-home-data.md) adds scoped catalogs. [E6](interface-emoji.md#e6-ready-before-the-picker-opens) bounds composer warm-up.
Core refreshes write relays before merging 10030, preserves opaque fields and rejects stale signatures. Worker signer checks also cover Retry.
Local rows update immediately after verification; Saved counts only accepting relays. Public-relay publication remains unproven.
## Visible reference reads (2026-12-02)
Visible exact-ID reads precede account bootstrap; focused heads reclaim silent slots after the [first-event budget](orchestration.md#reading-and-freshness).
Explicit subscription-count refusals retire only the named current wire and learn a bounded relay-local slot cap; recovery retains valid readers.
## Profile cache orchestration (2026-11-28)
Profile header-only replay can reuse a permitted sibling-kind snapshot without mixing note windows.
Deep reading keeps the header within the 64-row cap. Focused profile metadata and outbox discovery
share bounded hydration, and fresh implicit people lookups skip network work. Directed follow-list
reads use a five-minute observation TTL; cached lists without evidence refresh in the background of
the retained display. See [public view cache](public-view-cache.md).
## Pinned notes (2026-11-27)
Protocol 18 adds [public pins](pinned-notes.md), live profile/account list reads, missing-note hydration and
serialized one-member edits preserving unknown tags and opaque content. Pin/Unpin offers inverse Undo; a stale
signing base is rejected. Profile keeps a separate finite section and preserves its chronological anchors/rail.
The restrained [P3 surface](interface-profile.md#p3-pinned-notes) has paired English/Japanese strings and explicit
pending/unavailable states. Opus approved the paired copy and Profile spacing.
## Cache reload and Home parity (2026-11-26)
Home and Their Home both include the feed owner's posts. Visible Their Home follows and author metadata use the same GDSF reuse weights;
its public follow and mute lists are read dependencies, without granting account authority. Their Home applies public p/e/t/word mutes;
other users' encrypted private mutes cannot be read. The bounded metadata checkpoint now uses the resident
scorer and durable access hints, retaining signed deletion evidence ahead of optional cache entries. See [cache-retention.md](cache-retention.md).
Merged feeds and rails share an admitted chronology and keep unanswered history owed ([fetch orchestration](fetch-orchestrator.md)).
The [compact event store](compact-event-store.md) uses binary identities, shared dictionaries and pointer-only persistence batches. Count caps
remain 16000/4000; the managed budget includes indexes, evidence and pending leases. Native allocation density improved 2.51x on the frozen fixture.
Real Worker warm-IDB testing passes 120/120 cases and all four paired timing gates against fixes-only. First-note DOM/rAF improves 16.8/14.2 ms
for Home/Their Home; eight named rows improve 16.6/14.6 ms, with lower p95 in the same 30 pairs/source. See [Home catch-up](engine-performance.md).

[Durable GDSF](durable-cache.md) bounds disk pressure and proof recovery; its fault, reader and warm-reload controls pass.
[Thin links](thin-link.md) bound startup and reads. Protocol 20 adds optional [device push](push.md) with fast first alerts and high delivery urgency.
Profile and Their Home stop initial loading after ten seconds without a relay result. Settled Worker maintenance checks deadlines every 500 ms.
[Resource lifetimes](long-session-resources.md) cover storage callbacks, query/feed work, image-consumer release and the idle reader's pace.
## Kind capabilities (2026-11-22)

N1 centralizes kind policy and public ID/address access. Quotes carry their kind, optional previews and a one-line reference to their first quote.
Shipped S4 [N2/N7](interface-view.md) adds generic/list faces and profile Articles/Lists/All; private/ephemeral events stay out. Act actions await S6.
Lists use finite kinds. Profile Posts always shows kind 6 and 16 reposts in the interface; older wire queries may still exclude them.
All uses authored time without repost context.
The detailed [2026-11-16 keys/messages implementation and verification](status-messages.md) is retained separately.
## Follow-up lifetime fixes (2026-11-16)

Protocol 7 adds atomic private-view visibility and acknowledged upload cancellation. Attachment removal, clear and disposal cancel queued
authorization, HTTP response/body waits and processing polls. Late replies cannot settle a replacement job. Intermediate transmitted bytes remain
unavailable under fetch's redirect-rejection/body-limit guarantees; XHR would weaken them. Cancellation does not delete an accepted remote blob.

Successful lock/remove synchronously prunes decrypted private-list policy and derived rows, including hidden views, before acknowledgement. Previously
old policy survived until the next status pass. Revoked private anchors are rejected on replay; failed account transactions preserve authorized state.
The subsequent private-list read support is described below.

Full historical predecessors now retain their ordinary route slot at an inclusive cursor, preventing false exhaustion after quality reranking.
Native and Worker route checks passed ([history route](engine-history-route.md)). Visitor Global falls back to older matching notes.

Recovering relays retain their missing span without displacing healthy live fallbacks. History waits for verification; queue loss revokes completion
and retries the unchanged span with bounded backoff. [Verification](engine-verification-pressure.md) uses speed-optimized k256 and drains ready backlog
in 4 ms timer intervals. Indexed retained-row diffs acquire and store all 5,000 loopback notes. Thread ancestors precede the focus despite timestamp
ties or clock skew. The preceding landing passed 338 real Worker checks and the [required gates](engine-lifetime-verification.md).
## Engine stream (2026-11-16)

Protocol 6 introduced DM, encrypted-key and relay authentication operations. Protocols 7/8/9/10/11/12/13 are additive; exact shapes are in
[engine-proposals.md](engine-proposals.md). Unreached operations remain in [interface-needs.md](interface-needs.md).
- Core/Worker DM supports local, NIP-07 and NIP-46 signers. NIP-17 text/group
  messages use NIP-44 seals and NIP-59 wrappers sent to each participant and self.
  Delivery waits for every envelope. Normal conversations and history use NIP-17. Protocol 26 adds a separate read-only NIP-04 archive.
  Private bodies stay out of public caches. Lock and signer replacement revoke them. Reconnect overlaps wraps by 48 hours. See [dm.md](dm.md).
- NIP-49 import/export and explicit lock/unlock commit accounts transactionally.
  Encrypted imports persist ciphertext only; session keys do not survive Worker
  restart. Existing plaintext accounts remain usable until explicit protection.   K1-K4 supply verified password/import/unlock/backup/migration controls.
  Unlock is Worker-scoped; strict per-page permission needs   a vault/cache lease, not a visual flag. See [keys.md](keys.md).
- NIP-42 auth-required reads/writes use all signers. A challenge alone causes no
  signature. Demand, original owner and authority are checked on asynchronous
  completion. AUTH never enters public history. Optional NIP-67 hints remain   unsupported; see [relay-auth.md](relay-auth.md).
- Current signed mute, bookmark and people lists decrypt locally or through
  extensions/bunkers using NIP-44 or read-only NIP-04. Visible external reads have owner-scoped leases;
  local mutes qualify background unread counts. Public rows paint and page during private reads. Stats show page-local extension load. Post has first priority.
  NIP-07 note and sign-in waits distinguish injection from approval; Cancel drops the unsigned request.
  Discovery requires its pending page action. Native signer fixtures check exact ownership,
  cancellation and absent fields against the mock, page and real Worker loopback.
  See [private-lists.md](private-lists.md) and [signing-latency.md](signing-latency.md).
- NIP-57 providers authorize receipt actors/totals and finite zapper queries.
  Explicit local/extension/bunker invoice requests are HTTPS-only and return
  unpaid intents; the Zap tab uses Nostr Wallet Connect, WebLN or invoice handoff. See [zaps.md](zaps.md).
- Failed/silent relays do not veto healthy history forever. Paging waits for
  completion or the original deadline, advances successful pages and preserves   failed-route cursors. Failure never establishes empty history.
- Real builds install a complete hash-verified offline shell with CacheStorage
  and Web Locks. Open clients check on boot, return and periodically, and   adopt verified updates once visible and idle. Drafts defer reload with a notice.
  Previous hashed assets remain during handoff,   and interrupted cleanup recovers on fetch. Events, keys and media are excluded.
  Loopback cases cover corruption, rollback, offline links and two-tab races ([offline-shell.md](offline-shell.md)).

The separate `pnpm real:hour` uses fresh read-only public-account data and fail-closed guards
([engine-performance-evidence.md](engine-performance-evidence.md)).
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

Verified events power Home, Global, replies and read-watermark ties. Notification badges share group indexing; only windowed groups build cards.
Channel messages remain separate from ordinary feeds. Search accepts all-word text, phrases, exclusions, media/link filters, author unions,
language-array OR and inward-rounded dates. Date-only end boundaries follow local calendar days across daylight-saving time. Six retained
verified-directory people precede note windows without shifting budgets, anchors, Fresh or time counts. Eleven native and seven Worker checks pass;
remote people discovery remains absent. Profile views retain posts/replies/reposts/reactions and media selections. See [search.md](search.md).

Following rows/counts share the newest valid distinct kind-3 p tags. Metadata never removes or reorders a list member. People hydrate in bounded
window batches. Followers, thread descendants, bookmarks and joined channels page full replies; settings collects finite pages beyond 500 before
replacing a snapshot. Muted windows refill themselves; only visible rows request references/counts. Unavailable references distinguish a failed lookup
from a completed absence. Named-list queries and profile hydration include cached private members only when the query names the signed list owner;
other readers keep public tags. The reproduced isolation fix is documented in [private-list-scope.md](private-list-scope.md).
[Reply parents](engine-proposals-history.md#reply-parents-2026-12-02) project one-level notes in timelines and notifications.
Window sides cap at 800 rows; retainAbove caps at 6000. Returning to the newest rows retains the loaded tail within the 6800-row bound.
[Older paging](live-feed.md) starts 2.5 pane heights early with a 60-row buffer. The [time rail](time-rail.md) counts down to five-minute parts.
Visitor Global covers repeats and author bursts. Missing profile metadata never excludes a valid post. See [note visibility](hidden-note-visibility.md).
[Absolute windows](absolute-time-window.md) provide bounded relay coverage on both sides for Their Home and keep covered reposts at their verified reading time.
Notes project client names and valid NIP-89 handler coordinates. Explicit presses resolve verified app metadata; signing honors the account preference.
Notes retain reactions, mentions, warnings and media. Bare URLs keep their target. NIP-19 paths open in-app. [Client attribution](client-attribution.md).
Notes, reactions, names and bios use signed emoji tags. The picker preserves set coordinates in note and reaction tags. See [emoji-sets.md](emoji-sets.md).
[Articles](articles.md) read and write NIP-23; Home can query published articles by follows. 30024 drafts lack a surface. Reaction detail awaits one.
[P1](interface-profile.md) edits kind 0. Deletes check authorship.
## Accounts, routing and publication
Account writes compare durable revisions; strict boot and schema fencing preserve rows across Worker graphs. Protocol13 separately reports account-load
failure, retains client accounts and uses existing feed error wording. [Completed production proof](engine-availability-verification.md).
Read-only/external accounts cannot export keys; Debug redacts secrets. Signing is owner-bound via [bounded NIP-46](bunker-auth.md#ownership-and-lifetime).

Every saved account refreshes profile/follow/relay/mute/server records without an open account view. Verified NIP-65 usage wins, with retained
indexer/hint lookups and kind-3 JSON fallback. Search-only relay routes remain independent. NIP-11 documents constrain filters, page limits and
subscription counts. SharedWorker and Web Locks/BroadcastChannel share visible wants; hidden/detached views release bounded cache and relay work.
[Relay orchestration](relay-orchestration-20261119.md) adds progressive reads, gap repair, NIP-65 routes and a ten-second startup soft bound.
Stats shows relay data; [Relay tabs](interface-relay.md) follow one relay live. [Public writes](orchestration.md) resolve on the first matching positive OK.
Signed notes appear in Home, Profile and Thread before any relay reply. Cached write lists and connected write relays send while discovery runs.
The outbox checkpoint tolerates newer account revisions within the same removal generation for a still-saved signer. It commits before sending and
surfaces checkpoint retries. Delivery retries use jittered 2-60 second backoff until relay OK, hard refusal or discard.
A post leaves at once: a relay's read rate-limit cooldown and reconnect backoff never hold it. Each route connects when admitted
and again 1.5 seconds after a failure while the post waits. Only a rate limit answered to an EVENT rests that relay's posts.
Routes get ten seconds to connect and eight after the first frame. Inbox checks yield to writes. Receipts route deletes. Lists retain opaque fields.
Lists wait for lookup and reject unsupported private removals. Row patches retain moved rows. Signed reactions share the next planning pass.
[Signing measurements](signing-latency.md).

Blossom honors kind 10063; NIP-96 is the fallback. All signer kinds support upload authorization. Required-response evidence, explicit server
selection, bounded processing and aggregate deadlines preserve truthful outcomes. Optional BUD-06 failure stays unknown. See
[Media uploads](media-uploads.md) and [media host deletion](media-uploads.md#media-host-deletion) use separate operations.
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
limitations. Earlier `541e4a1e` passed all required gates and 545 real interface checks. [interface-verification.md](interface-verification.md)
records dates, load, the 468-state matrix and K2 differences. The completed third public hour has a [scoped audit](engine-performance-third.md); the
private-list scope follow-up has separate evidence. Protocol 9 and its startup/distribution corrections passed all required gates;
[engine-zap-verification.md](engine-zap-verification.md) records the runtime and measurement evidence. Protocol-10 private-list and layout integration
passed all required gates, 452 main Worker checks and 31 private-list checks; the dated record is
[engine-private-verification.md](engine-private-verification.md). The [sixth public hour](engine-performance-sixth.md) and faults are complete: 1903
of 2000 requested notes and seven unresolved Home coverage candidates. Productive-route recovery and verification-queue guards pass native and
production Worker before/after proof and combined gates. Public availability is still unknown; see [engine-live-route.md](engine-live-route.md).
The sixth prescribed ship stopped before deployment at 16:35:57 UTC: separate package validators still required a direct HTML WASM preload.
The archive graph and numeric-token corrections pass 80 package cases and 19 xtask tests; all required combined gates and exact packaging passed.
The seventh ship's stale host validator was corrected through GitOps. Account-safe 07e88178 shipped at 02:07 UTC with schema-2 rollback and HTTPS proof;
A1/A2 shipped at 972ef776. [Receipts and hashes](engine-shipping.md).
Q1: 894 -> 567 requests; 100/100 witnesses. Worker 543/549, mock, upload and offline gates pass; ship pending. [Score](q1-public-score-20261117.md).
Protocol-11/12 gate records: [variants](engine-variants-verification.md), [device](engine-device-verification.md).
The [ninth hour](engine-performance-ninth.md) and [coverage audit](engine-performance-ninth-coverage.md) record hidden quotes and evidence limits.
The owner's 2026-11-16 delegation authorizes rebased pushes and the prescribed ship script. Tests use fresh ports and fixture data, clean their
processes and never publish to public relays or touch a saved owner account. The public hour uses REQ/CLOSE only. Docker and unrelated host services remain untouched.

Native Cashu wallet read path (NIP-60/61, draft): protocol 27, account-scoped Worker-only decrypt for device and bunker signers, finite relay discovery, rollover/deletion and NUT-07 balance projection. Unverified and pending amounts are separate from state-checked UNSPENT amounts. No ecash mutation, publication, automatic redeem or setup; NIP-07 wallet decrypt is not supported because its page bridge would receive plaintext. NWC and Lightning Zap remain separate.
