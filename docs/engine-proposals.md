# Engine proposals
## Purpose
Additive protocol ledger (owner, 2026-11-16). See [status](status.md), [parity](parity.md) and [history](engine-proposals-history.md).
[Activity data](activity-data.md): finite reads, timeline windows, and exact `FollowingActivityRow.eventContextRoot?` and `eventContext?` (2026-12-03).
## Articles (2026-11-29)
- Protocol 19: `NoteRow.article?` carries a kind 30023 row's parsed article, or the reader's own kind 30024 draft; its `segments` are empty.
- `Article {identifier,address,title,summary?,image?,publishedAt?,topics,chars,blocks,source?,draft?}`; `source` only on own rows.
- `ArticleBlock` kinds: heading, paragraph, quote, list (`start?`, `checks?`), code (`lang?`), media, rule, table.
- Text segments add optional `mark` (1 emphasis, 2 strong, 3 both), `code` and `strike`; raw HTML stays literal text.
- `Draft.longForm` adds `summary?`, `image?` (http or https), `publishedAt?`, `topics?` (at most 12) and `draft?` (kind 30024).
- `ToEngine.article.preview {req,markdown}` is answered once by `FromEngine.article.preview {req,blocks,chars}`.
- Top-level blocks in `article.preview` carry an optional one-based `line` (first source line); published rows and nested blocks are unchanged.
- Kind 30023 joins the Home, relay and profile Posts feeds; kind 30024 is in no feed, only the author's own profile Articles.
- Home query with `show: "articles"`: NIP-23 by follows, ordinary windows. Parser limits: [articles-engine.md](articles-engine.md).
## Protocol 18 pinned notes (2026-11-27, assignment authorized)
- `Query.source: 'pins'` reads public kind-10001 `e` members for `pubkey/ref` in list order, separately from Profile chronology.
- `Action.pin {as,id,on}` edits one own-list membership; Undo applies its inverse to the latest verified list.
- `NoteRow.pinned?` marks a row's finite pins-section placement and excludes that placement from persisted snapshots.
- `NoteRow.mine.pinned?` carries the active account's public pin membership on ordinary and pinned rows.
- `SubState.pins? {pending,unavailable}` reports unresolved or unusable public references independently of relay phase.
- `Failure.code`: `stale-list` rejects a signature for a replaced or removed kind-10001 base; `list-edit-pending` reports an edit awaiting its signer.
- `Engine.open(query,receive,owner?,{visible?})` supplies initial visibility atomically through the existing protocol-10 `open.visible` field.
See [pinned-notes.md](pinned-notes.md) for merge preservation, ownership, bounds and local validation scope.
Protocol 17 public-view additions remain in [history](engine-proposals-history.md#protocol-17-generic-public-views).
Protocol 6 private-message, signer and account additions are retained in [the early DM ledger](engine-proposals-dm.md).
## Protocol 8 interface additions (2026-11-16, owner authorized)
- `Account.inbox?` exposes the verified kind-10050 list; absent means unknown, and an empty array means no usable advertised inbox.
- `DmQuery.participants?` asks the engine to canonicalize a new conversation including the account, without frontend event hashing.
- `DmQuery.unreadOnly?` asks for counts without conversation previews, message bodies or people; the frame gates this on protocol 8.
- `DmMessage.segments?` provides inert engine-parsed text/link/mention/emoji parts without media or link-card requests.
- `DmMessage.reply?` gives the answered ID, author and first-line excerpt only from the same account and conversation.
- `DmConversation.recentAuthors?` supplies at most two recent distinct other authors for the specified group faces.
- `DmSnapshot.conversation?` returns the canonical conversation identity, including a conversation with no messages.
- `DmSnapshot.people?` provides public author projections needed by the private tab, independently of message bodies.
- `DmSnapshot.blocked?` names participants with confirmed missing or unusable inboxes; unknown discovery is not a confirmed absence.
- `DmSnapshot.unread?` reports unread messages across the bounded private inbox before the 200-conversation display cap.
- `DmDraft.emoji?` supplies used validated custom-emoji tags for the signed rumor and its recipient envelopes.
- `FromEngine.result.dmDelivery?` reports accepted/total participant envelopes, including self, with duplicate relay replies counted once.
- `Action.dm.draft.load {as,tab}` loads that account/tab's encrypted private state through its current signer session.
- `Action.dm.draft.save {as,tab,state,expected?}` saves encrypted state; a supplied stale revision cannot replace another editor's committed state.
- `Action.dm.draft.clear {as,tab,expected?}` removes only that private tab state, with the same optional revision guard.
- `DmDraftState {draft,failed}` retains an unsent draft and bounded failed sends without automatic publication or resend.
- `DmFailedDraft {key,draft,error?,dmDelivery?,id?}` retains retryable private content and observed outcomes inside the encrypted archive.
- `FromEngine.result.dmDraft?` returns loaded private state only to the requesting client; absence is an empty saved slot.
- `FromEngine.result.dmDraftRevision?` returns an opaque account/tab/generation revision even for absence and after successful save/clear.
- `Failure.code:signer-timeout` distinguishes an observed signer deadline from a missing signer or a relay/network timeout.
- `ToEngine.crypted.error:signer-timeout` lets a bounded extension call release its queue and discard a late reply.
- `Action.dm.editor {as,editor,open,dirty?}` acknowledges bounded private editor admission and tracks pending encrypted writes across page expiry.
- `FromEngine.dm.flush {req,account,phase}` holds participating editors during lock preparation and releases them after commit or failure.
- `ToEngine.dm.flushed {req,ok}` acknowledges only that port's exact lock preparation after its latest encrypted state commits.
The draft archive is local and encrypted for every signer kind, not account setup sync or a public list.
Bounds, atomic removal, conflicts and the Worker-scoped unlock limit are in [dm-drafts.md](dm-drafts.md).
## Protocol 9 zap additions (2026-11-16, owner authorized)
- `ToEngine.zap.quote {req,query:{target,amountMsat?}}` requests finite read-only provider/split evidence.
- `FromEngine.zap.quote {req,quote}` carries phases, ranges and distinct no-address, amount-refused, network and offline failures.
- `ToEngine.zap.receipts {req,query:{target,before?,limit}}` requests a bounded trusted receipt page.
- `FromEngine.zap.receipts {req,page}` carries provider-authorized actors, exact amounts, provenance and independent relay coverage.
- `ToEngine.zap.close {req}` closes that client's finite read or cancels its invoice, including queued pre-ready work.
- `Action.zap.invoice {as,intent:{target,amountMsat,comment}}` explicitly signs HTTPS-only requests for unpaid invoices.
- `FromEngine.result.zapIntent?` carries only a validated complete unpaid intent; it never reports payment. See the zap error codes in protocol.ts.
- `Counts.zapState?` distinguishes unresolved provider authority from relay truncation.
- `Counts.zapUnverified?` counts retained unresolved receipt candidates.
- `Counts.zapAmountMsat?` carries the exact decimal millisatoshi sum.
- `Counts.zapLimited?` marks fractional rounding or the numeric safe-integer cap.
- `NotificationRow.zapReceipt?` carries the same validated receipt provenance as the detail query.
- `SubState.zapEvidence?` reports unresolved notification trust separately from existing relay phase.
- `Account.unreadZap?` adds unread trust evidence and a bounded Seen-exception limit.
- `Engine.zaps?` exposes finite quote/receipt helpers with explicit close/dispose ownership.
- `ActWatch.zapSignal?` connects caller cancellation to invoice lifetime without an added control.
- Protocol 9: `reading {sub,key}` carries one delivered reading anchor independently of retained-window bounds; null restores window-anchor fallback.
See [Protocol 10 private list additions](engine-proposals-history.md#protocol-10-private-list-additions-2026-11-16-owner-authorized).
## Protocol 12 storage inspection additions (2026-11-16, verified)
- `storage.inspect {req}` requests one owner-scoped, finite observation; it does not mutate storage.
- `storage.close {req}` cancels only that client's pending observation and suppresses late effects.
- `storage {req,report:StorageReport}` returns independently settled memory, row-count and origin components.
- `StorageReport.startedAt` records admission in this Worker's monotonic millisecond clock.
- `StorageReport.finishedAt` records report settlement in that same clock; neither time is UTC.
- `StorageReport.memory.events` counts retained signed-event records at admission.
- `StorageReport.memory.eventPayloadBytes` sums retained event string bytes, preserving existing Stats semantics.
- `StorageReport.memory.at` records the memory observation, separate from later browser callbacks.
- `StorageReport.persistedEvents.phase` is ready, unsupported, failed or timeout; unknown has no numeric substitute.
- `StorageReport.persistedEvents.count` exists only for a successful readonly events transaction's exact row count.
- `StorageReport.persistedEvents.at` records that transaction's completion callback, only when ready.
- `StorageReport.origin.phase` independently describes the browser estimate's ready/unsupported/failed/timeout outcome.
- `StorageReport.origin.usage` carries only the returned safe-integer approximate origin usage when ready.
- `StorageReport.origin.quota` carries only the returned safe-integer approximate origin quota when ready.
- `StorageReport.origin.approximate` is always true for a ready origin estimate; it is not physical event-cache size.
- `StorageReport.origin.at` records the estimate callback in the same Worker clock, only when ready.
- `Engine.storage?` offers `inspect({signal?})` with bounded cancellation and no replay across Worker lifetimes.
See [inspection bounds](storage-inspection.md) and [merged gate and production evidence](engine-device-verification.md).
## Protocol 13 account availability (2026-11-17, owner authorized)
- `FromEngine.ready.accountError? {code:"internal"}` marks failed account loading without inventing an Accounts snapshot or exposing storage details.
- `Engine.accountState?` separates account availability from the capability handshake and retains the last account collection.
- `AccountState.phase` is loading on initial/reconnected clients, ready only after Accounts, or failed after the fixed Ready marker.
- `AccountState.error` is the fixed internal code on failure; an ordinary Ready alone does not clear that failure.
Feeds reuse `error.internal`. Accounts availability and recovery need an [interface specification](interface-needs.md).
## Protocol 13 public cache additions (2026-11-17, owner authorized)
- `cache.policy {sub,allow}` authorizes only public projected rows for a bounded pre-Worker rendering cache.
- Private-list-derived rows and all DM/key/action messages remain ineligible.
- `cache.hold {sub,rows:[{key,id?,profiles?:[{pubkey,id}],quotes?:[{id}]}]}` announces up to 64 held rows and bounded verified-reference IDs.
- `cache.reconcile {sub,removedKeys,invalidProfileIds,removedQuoteIds}` invalidates announced public references on verified deletion. Mock arrays are empty.
- Holds are separate from engine-delivered rows and release on close or cache-policy revocation; absence, EOSE and arbitrary cache content confer no authority.
- `Counts.context?` carries a contributor lineage, canonical decimal generation, opaque token, restored flag and current flag.
- `Counts.context.selection?` binds account and committed public-mute ID/time to the token. Older, unknown or pending selection preserves held counts.
- Restored same-lineage counts can replace a held basis at higher generations or at equal generations with equal tokens.
- New lineages require explicit navigation. Only current committed count models persist.
See [public-view-cache.md](public-view-cache.md). These cache additions remain unshipped and retain all prior protocol meanings.
## Protocol 14 act chains and public link validation
- `Action.link.check {route,ref}` validates a public NIP-19 entity for its path and returns a result without a signer or relay lookup.
- `LinkPreview.post?` carries a typed external post, with provider, state, canonical URL and optional content, quoted post and reply URL.
- `ActRef` identifies one verified act with `id`, `eventKind:6|7|16`, `actor`, `type`, `emoji?`, `counts`, `reactions` and `mine`.
  See [engine-acts.md](engine-acts.md).
- Add `NotificationRow.target.act?` for the reader's own targeted reaction/repost; existing target fields describe only the terminal note.
- Add `NotificationRow.pendingAct? {act,state:'loading'|'missing'|'failed'}` while that note is unresolved; `target` remains absent.
- Add `NoteRow.act?` for the selected profile person's own act; that event supplies the row time and chronological position.
- Add `NoteRow.actOn?` for the immediately targeted act in profile Reactions/Reposts; terminal note counts and content stay unchanged.
- Add `ProfileRow.edit?: ProfileEdit` on the active writable account's own row: published kind-0 edit values, omitted from public view snapshots.
The bounded resolution and representative policy follow [interface-acts.md](interface-acts.md). The implementation records source and proof limits.
- Optional `window.liveAbove` lets newly projected rows fill the explicit before budget, including grouped notifications.
- `publish.signed {req,id}` delivers a verified note id to the initiating client before its first signed row or a delivery result.
- `publish.fallback {req}` reports the first actual frame sent to a default relay while the author's relay list is unknown.
- `relays {account,cached,defaults,usesDefaults}` bootstraps the account's write routes independently of background discovery.
- `accounts.accounts[].writeRelays {id,at,urls,readOnly}` exposes verified write routes and opt-outs for device-local startup reuse.
- `NoteRow.connecting` marks a signed, unconfirmed note still waiting for its first relay connection after three seconds.
- `fresh.ownHead` is true when the newest countable row above the Home window is the reader's own note.
- Optional `crypt.background` marks a passive inbox read.
- `crypted.error: 'rate-limited'` defers a passive read while writing.
- The [emoji ledger](engine-proposals-emoji.md#discovery-and-tagging) records the catalog, picker prefetch query and tag fields.
- `Query.scope` adds recent, following, author (pubkey), and mine catalog scopes.
- `EmojiDiscoveryRow.image?` and `description?` expose bounded set metadata.
- `Action.emoji.set {as,change}` signs a kind-30030 draft or a kind-5 coordinate deletion; optional membership is a separate `emoji.edit` write.
- `NoteRow.thread.parent` (thread source): the id of the note a row answers, also when it is not stored.
- Relay Stats add optional `firstEventMs`, `requestUses` and `readTimeouts`. Inactive routes report null without retained transport observations.
- Protocol 15 adds absolute `Anchor.at` and `timeWindow` for [absolute windows and edge coverage](absolute-time-window.md).
- Protocol 15 Their Home uses `loading | partial | stalled | end` on both `timeWindow` edges for bounded relay reads.
- Absolute-time windows carry optional `NoteRow.readingAt`, the verified slot time in Unix milliseconds, preserved through Show and Hide.
- `Timeline.days` past 400 occupied days names the newest 400 instead of being left out; older notes have no part.
- Optional `Timeline.clock` carries up to 4096 occupied local five-minute parts as `[at, month, offset, count]`.
- Optional `Timeline.positions[].at` gives the timestamp of the original note or repost that placed the row at that ordinal.
Mock-only `EngineConfig.mock`: `slow` delays a note (and an emoji set, by title), `stress` makes relay text absurdly long; the real engine ignores it.
## Public signing timing and feed status
- Optional `act.signingTiming: { at, hidden, boot, restart }` records enqueue for public signing actions. Existing callers can omit it.
- Optional `stats.signing` reports bounded `recent` and `slow` timings. See [signing-latency.md](signing-latency.md) for stages and retention.
- Optional `window.headThrough` on a top window retains its delivered tail key while following new rows, up to 6800 rows.
- Optional `NoteRow.unconfirmed` marks the signed-in author's settled note while a retained receipt still has zero accepted deliveries.
## Client attribution
- `NoteRow.clientAddress?` carries a valid kind-31990 coordinate next to the existing tag name in `client`.
- `Action.client.info {address}` resolves one handler on explicit request, or returns `not-found`.
- `FromEngine.result.clientInfo?` carries the verified handler name and optional HTTP(S) website.
- `EngineConfig.clientTagAccount?` scopes `clientTag` to one device account. Omit it for the device fallback.
## Note visibility
- Existing `NoteRow.hidden` gains `revealable?` and a bounded optional matching mute entry `detail?`; the same row key carries a body-free slot.
- `NoteRow.revealed?: {reason}` preserves the reason while displaying an explicitly revealed verified note.
- `Action.note.reveal {sub,key,reveal}` is a local scoped Show/Hide operation on the currently delivered retained verified note.
- `SubState.unshown?` lists typed bounded observations as `{reason,count?,exact}` independent of relay phase.
- `EngineConfig.signedOutGlobalFilter?` exposes the visitor Global repeated-content and author-frequency policy, enabled by default.
- `NoteRow.expiresAt?` and `NotificationRow.expiresAt?` name the earliest applicable expiry for content they carry and suppress snapshot replay.
- `Quote.state` adds `expired` for a verified expiry, with no quoted body.
- `Quote.previews?` carries at most two cards for a resolved quote; `preview.ids` also accepts delivered quote IDs.
- `Quote.nextId?` carries the first nested quote's ID for a single-line reference.
- `Quote.nextRef?` supplies that line as a readable segment with its full URI.
- `Quote.address?` carries an address card's URI, kind, title, summary and cover metadata.
- Unresolved address quotes can carry `Quote.author?` from the pointer's public key.
- `Segment.fallback?` is a reference's kind and cached author; `ReferenceSegment.quote?` (2026-12-03, at most 12 per row) adds its resolved target `Quote`.
- `cache.policy.snapshotWindow?` supplies `{maxAgeMs,through?}` in milliseconds for capture and replay of merged previews.
- Diagnostics add cacheManagedBytes and pendingPersistenceOverheadBytes (managed vs eventPayloadBytes); debug adds pressureScratchBytes (GDSF epochs).
- `relay` rows: a `RelayRow` head (`relay:<url>`), then notes that relay served; its NIP-11 fields are listed in interface-relay.md.
- `open.window?` carries a keyed initial window and its usual row bounds for atomic reopening.
- Optional `EngineStats.extensionSigner` adds availability, pending requests, median method latency, calls per minute and timeouts.
- Optional `Publish.noteKey` binds a persisted composer draft to its signed note across Worker lifetimes.
- `note.outbox {keys}` queries up to 128 composer keys for their signed delivery state.
- `note.outbox {keys,statuses}` reports each retained note ID, phase, attempt count and relay deliveries.
- `note.discard {key}` cancels retries for a queued signed note.
- `note.wake` wakes queued notes when the page returns or the browser comes online.
- P2: `signed` and `publicKey` accept `error: 'cancelled'`; the action returns the same failure code without publication.
Avatar leases are recorded in [history](engine-proposals-history.md#avatar-lease-additions-2026-11-22).
Signer pairing is recorded in [history](engine-proposals-history.md#signer-app-pairing-additions-2026-11-29).
## Napplet artifacts (2026-12-01)
- Protocol 24 adds `napplet.artifact {req,event,bundled?,account?}` and the correlated `napplet.artifact {req,manifest,html}` or `{req,fault}` reply.
- `napplet.artifact.close {req}` cancels the request and its active HTTP stream.
- `Query.applet.filters` OR-combines up to four public NIP-01 filters in one subscription.
- `Query.applet.manifests` adds validated `AppletEventRow.manifest` metadata to raw rows.
- `NappletManifest.reference` holds a canonical NIP-19 pointer and `NappletManifest.source` holds a validated source location.
- `NappletManifest.shareReference?` holds a NIP-19 pointer with up to three observed manifest relay hints.
- `ReferenceKind` adds `napplet` for inline references and address cards. Napplet cards use the existing `AddressQuote.summary` field.
- Protocols 22 and 23 custom-feed and applet fields are in [history](engine-proposals-history.md#custom-tab-additions-2026-11-30).
The [zap sheet ledger](engine-proposals-history.md#zap-sheet-2026-12-01) records its quote and receipt projections.
Relay sync, NWC, attribution and repost additions are recorded in [recent history](engine-proposals-history-recent.md).

## Native Cashu wallet (2026-12-03)
- Protocol 27: optional native account-bound `wallet.watch` / `wallet.close` / `wallet.command`, returning `wallet.state`; no secret or proof fields.
  Contract in `web/src/engine/wallet-types.ts`, mock states in `mock/wallet-fixtures.ts`.
- Protocol 27 setup: `wallet.command` setup preflights the proposed mints and write routes. The operation returns
  `awaiting-trust` and `setupPreview`; repeat setup with its one-use `confirm` token to authorize signing and publication.
- Optional `setupRelays`, `setupMints`, `setupProgress`, incoming `author` and operation `event` project the UI steps.
- Protocol 27 redemption: optional `incoming` rows and `operations[].journal` expose discovery and durable recovery.
  Explicit `redeem` takes the nutzap event ID; `retry` takes the journal operation ID. See [wallet receive](wallet-receive.md).
<<<<<<< HEAD
- Protocol 27 funding and send: deposit/check, send, quote expiry, paymentEvent and fee cap; see [wallet send](wallet-send.md).
- Napplet reactions publish verified coordinate targets; raw applet rows project canonical reaction keys.
||||||| parent of c55f793e (Share public timeline tabs with portable filters)
- Protocol 27 funding and send: deposit/check and send commands, quote expiry, paymentEvent and fee cap; see [wallet send](wallet-send.md).
=======
- Protocol 27 funding and send: deposit/check and send commands, quote expiry, paymentEvent and fee cap; see [wallet send](wallet-send.md).
- `link.check` accepts route `t` for portable tab links, returning validated view-state JSON in `id`; see [public deep links](public-deep-links.md).
>>>>>>> c55f793e (Share public timeline tabs with portable filters)
