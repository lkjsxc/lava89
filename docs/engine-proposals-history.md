# Earlier engine proposals

## Purpose

Preserved proposal context and earlier protocol notes. Historical passages describe their original
state, not current limitations. See [status.md](status.md) for current behavior.

## Protocol 10 private list additions (2026-11-16, owner authorized)
- Add `Query.privateLists?` for visible, account-scoped external list-read opt-in.
- Add `open.visible?` to make initial ordinary subscription visibility atomic.
- Add `crypt.context?` with `{kind:'private-list',sub,event}` for purpose and view ownership.
- Add `crypt.cancel {req}` to invalidate a queued or in-flight private crypto request.
- Add `SubState.privateLists?` with phase, pending/failed container counts and optional error.
- Add `lists.retry {as}` to reset only this account's private-list refusal/capability failures.
- Add `Account.privateLists?` to qualify unread policy, including unknown without admitted work.

## Protocol 17 generic public views
- Protocol 17 (S4): `NoteRow.face?` carries bounded `{type:'generic', alt?, form, tags, moreTags}`. `GenericTagLine.ref?` carries typed public references.
- Protocol 17 (S4): `NoteRow.copyLink?` carries the canonical path `/n/nevent` (kind/author) or `/a/naddr` (exact address); `bech32` and Copy ID are unchanged.
- `NoteRow.shareEvent?` carries an exact public nevent with the author, kind and up to three observed relay hints for sharing.
- Protocol 17 (S4): `Query.show` adds profile `articles`, `lists`, `all`; signed-in and signed-out public snapshot boundaries and source filters remain.
- `NoteRow.hidden.reason` and `revealed.reason` add `their-muted-person`, `their-muted-thread`, `their-muted-word`, `their-muted-hashtag`.
  These name the viewed Home owner's public policy and remain distinct from viewer reasons.
- `Quote.reason?` carries the same scoped hidden reason when `state:'muted'`; no body is included.

## 1. Extension account discovery

Add a correlated main-thread capability request for NIP-07 getPublicKey, answered with the public key or a stable failure code. The current sign
bridge already requires a pubkey, so account.add/extension cannot discover the first account through that bridge. Keep arbitrary signer error strings
out of engine logs. The headless harness proves exact-event signing and relay delivery once a public key is known; account discovery remains
unsupported.

## 2. Bootstrap and relay settings

Add explicit relay configuration to EngineConfig (or a separate configure message), including read/write flags and search capabilities. Currently it
contains language, heuristics and prefetch only. A reader must be able to pick relays before loading an account's kind 10002 or signing a relay-list
change. The engine currently bootstraps two existing app defaults; harness builds use only explicit loopback relays. Preserve per-relay usage flags on
relay-list save; the current action adapter still needs that completion.

## 3. SharedWorker detach and recovery

Agree on a client heartbeat/detach mechanism, including a reconnect signal and reopening visible queries after worker loss. No healthy silent client
should be expired by an undocumented timeout. Two-tab browser tests prove a single socket, visibility isolation and release when both clients hide.
Abrupt loss of one port can still retain bounded wants while another keeps the worker alive. The dedicated fallback needs a Web Locks leader plus
BroadcastChannel; a wall-clock lease can split leadership during suspension or clock changes.

## Query and failure evidence

Keep relaysAsked/Answered and expose failure distinctions for embedded quotes. The quote union lacks an error state: an absent event after EOSE is
different from nobody answering. Native tests cover two-relay not-found and silent-peer failure. Partial counts remain lower bounds even after every
chosen relay answers; no finite relay sample proves network-wide completeness.

## Reply parents (2026-12-02)
- `NoteRow.replyTo` keeps the direct parent ID and typed lookup state. OK references include author, excerpt and a full one-level parent note.
- `NotificationRow.reference` carries the same state plus reply/quote kind. A reply notification keeps the child as its source.
- Terminal lookup evidence is bounded to 4096 IDs for five minutes. Only verified references carry the parent body and author.
- Snapshot reconciliation preserves valid profiles and revalidates older references. It clears reference bodies when their evidence is invalidated.

## List editing and references

Refuse edits until a NIP-02/NIP-51 list is loaded; preserve unknown public tags and opaque private content. Empty-list creation needs a
remote-completion proof or an explicit create action. Native tests prove refusal before load and preservation during edits. Multi-language OR filters,
NIP-05 search resolution, addressable/private lists and complete notification grouping remain follow-up.

## Scheduling and measured indexing

Share visible wants and release them promptly. Use stable keys and hold anchors. The measured 100000-event sparse-author workload improved from
3087.80 ms to 1.88 ms for 100 queries by merging existing author indexes. WASM measurements are in engine-performance.md. This supports keeping
filtering/indexing in Rust and sending bounded finished windows; it does not prove a cold 100000-row disk startup. Add disk compaction and that
browser benchmark before claiming it.

## Count contract resolution (2026-11-15)

The frontend's protocol 2 remains authoritative. The proposed estimate objects were rejected during integration. Unknown profile fields are absent;
known numbers use the existing partial flag. No alternate unknown representation.

## Protocol 5 owner decisions (2026-11-15)

Accepted by the frontend owner: another person's Home, bounded local mention
suggestions, explicit device profile requests, validated UTF-16 mention ranges
and kind-0 picture revisions. The frontend protocol.ts is authoritative.
The Rust mirror and mock implement it; see [wishes.md](wishes.md). Relay
selection and prioritization remain outside this change.
## Upload feedback (2026-11-15, accepted in frontend contract)

Upload actions may select one `server`; absent uses the first owner/default server. Progress optionally includes `server` and `phase` (discovering,
signing, uploading, processing). Upload-specific failure codes distinguish network/CORS, timeout, payment, discovery and invalid response. Existing
byte progress and result shapes remain compatible. ServerRow.ok records positive upload confirmation, not a live health check. The frontend owns the
additive fields in protocol.ts. See media-uploads.md for bounds and browser evidence.

## Media server evidence

Additive frontend contract: ServerRow.checked distinguishes unknown from a fresh required-request verdict; error carries the same translated code as
upload. servers.check retries required NIP-96 discovery or optional BUD-06. Optional failures stay unknown. Evidence is session-only and shared across
subscribers.

## Look corrections (2026-11-15)

Frontend protocol 5 adds optional Stats relay `route` words (reading, writing, both, search, own, unused). The engine derives these from configured
relay usage. Note `Counts.partial` now means an observed full relay page, not an unanswered request; the wire shape is unchanged. Preview failures and
untitled answers project no cards until cache expiry.

## Composer delivery lifetime (2026-11-15)

The frontend-owned Hint gains optional deliveryWatches, at most 128 action req IDs per client. Existing delivery/result shapes stay unchanged. First
success resolves the action; delivery updates continue while that result is displayed. Replacing the result or unmounting after settlement releases
the listener; detach releases its namespaced watches. Engine receipts retain the last 32 publications plus watched results, bounded by 32 clients.
Wire delivery includes only attempted routes and retains relay refusal messages. Timeout means unknown; no protocol contract number change or new
user-facing state is needed.

## Protocol 6 interface boundary

All existing protocol messages and fields retain their meanings. No visible
surfaces are added without a specification. See [dm.md](dm.md), [keys.md](keys.md)
and [interface-needs.md](interface-needs.md) for contracts and remaining design.

## Protocol 7 private-list revocation

Successful lock/remove commits clear unauthorized decrypted list policy and replace
derived row caches before account/result output. Other authorized accounts and
query/window intent remain.

## Extension signing admission

- Optional `sign.expiresAt` gives extension signing its Worker deadline in epoch milliseconds.
- Optional `getPublicKey.expiresAt` gives extension discovery its Worker deadline in epoch milliseconds.
- Optional `crypt.expiresAt` gives extension crypto its Worker deadline in epoch milliseconds.
- Optional `sign.weight` selects the engine-assigned class for extension signing.
- Optional `crypt.weight` selects the engine-assigned class for extension crypto.
- `sign.cancel {req}` releases an auxiliary signer request when its Worker demand or deadline ends.

## Protocol 7 lifetime additions (2026-11-16, owner authorized)
- `ToEngine.dm.open.visible?` supplies initial private visibility atomically; omission keeps the existing visible default.
- `ToEngine.upload.cancel {req}` cancels only that client's pending upload request and its authorization, HTTP and processing waits.
- `FromEngine.result.cancelled?` confirms cancellation by its owning queue or Worker, with `ok:false` and no pending effect.
- `FromEngine.sign.actionReq?` identifies the action owning an auxiliary signing request so cancellation discards its queued work.
- `Engine.dm.open(query,receive,{visible?})` supplies the optional initial private visibility through the existing client API.
- `ActWatch.uploadSignal?` connects the existing attachment removal/clear/dispose controls to upload cancellation.

## Protocol 11 signer authorization additions (2026-11-16, integration candidate)
- `signer.auth {id,peer,method,url,expiresAt,account?,actionReq?}` exposes one verified, ephemeral challenge only to its initiating client.
- `signer.auth.clear {id}` withdraws that challenge on completion, cancellation, expiry or revoked authority.
- `signer.auth.cancel {id,reason?:'unsupported'}` cancels only the originating client's exact opaque handle.
- `Engine.signerAuth?` exposes an in-memory pending signal and explicit cancellation; it never opens, fetches or persists URLs.
- Current method names, deadlines, recipient ownership and unsupported fallback paths are specified in [bunker-auth.md](bunker-auth.md).

## Protocol 21 own emoji (2026-11-30)
- Own reaction history and public-list management: [contract shapes](engine-proposals-emoji.md#protocol-21-history-and-management).
## Protocol 20 device push (2026-11-30)
- Protocol 20 adds `Action.push.request {as,mode,body}` for exact same-origin NIP-98 subscribe, remove and test requests, using the existing action result.

## Custom tab additions (2026-11-30)
- Protocol 22 adds source `custom` with `Query.customFeed` for a Custom Feeds expression.
- Protocol 22 adds `SubState.customFeedNotices` for named limitations and compile refusals.
- Protocol 22 adds source `custom-feeds` for own or addressed public feed definitions.
- Protocol 22 adds `NoteRow.customFeed` for a verified kind 31890 definition and its address.
- Protocol 22 adds publish variant `customFeed` for signing a kind 31890 feed.
- Protocol 22 includes the canonical identifier in successful `link.check` results.

## Applet additions (2026-11-30)
- Protocol 23 adds `Query.applet` with a public NIP-01 filter, optional relay hints and a raw-event projection flag for source `custom`.
- Protocol 23 adds `AppletEventRow` with a verified public event for raw applet queries, after visibility rules.
- Protocol 23 adds `Publish.applet` with the event kind, content and tags for a reader-confirmed publication.

## Signer app pairing additions (2026-11-29)
- `account.add` adds `how: 'pair-start' | 'pair-cancel'` for durable client-initiated NIP-46.
- `signer.pairing.watch` claims or resumes a live pending connection.
- `signer.pairing {phase,uri?,expiresAt?}` reports the pending connection state.
- `Engine.signerAuth.pairing` exposes an in-memory state signal and a view lease; the first Worker reply confirms support.

## Avatar lease additions (2026-11-22)
- `ToEngine.avatar.want {req,url,rank?}` requests a finite exact-URL image for its client; rank 0/1/2 orders queued work (2026-11-28).
- `ToEngine.avatar.close {req}` releases that client's pending request; hide/detach releases the client.
- `FromEngine.avatar {req,result,blob?,image?}` returns ready/fallback/deferred/rejected; ready uses an actual structured-cloned Blob.
- `Engine.avatars` owns live page leases, visibility and disposal. Bounds and persistence: [avatars.md](avatars.md).

## Zap sheet (2026-12-01)
- `ZapQuoteInput.retry?` retries failed provider discovery within the bounded engine scheduler.
- `ZapQuoteRecipient` adds `address?`, `hasLightning?`, `commentAllowed?` and `author?` for display and provider limits.
- `ZapInvoiceInput.recipient?` renews one member of the original signed split without redistributing its amount.
- `ZapInvoice.requestId?` identifies the signed request committed by that invoice.
- `ZapReceiptInput.paymentHashes?` asks for up to 32 observed canonical payment matches alongside the newest receipt rows.
- `ZapReceiptPage.matching?` carries those verified matches independently of the visible page.
- `ZapReceipt` list rows add `paymentHash?`, `requestId?`, `comment?` and `author?`.
- `NoteRow.mine.zapped?` marks an authorized public zap by the window's reader.
- `EngineConfig.mock.zapReceiptAfterMs?` enables a delayed receipt for an unpayable mock invoice.

## Media host deletion (2026-12-02)
- `Media.sha256?` carries the signed imeta or canonical URL hash; explicit null blocks inference on conflicts.
- `Action.media.delete {as,url,sha256}` requests one same-origin media host deletion, not a note publication.
- `result.mediaDelete?` carries a classified host result, protocol, hash and optional HTTP status.

## Napplet picks (2026-12-03)
- Protocol 27; optional `ActivityOutput.failed` signals a timed-out picks stage.
- ActivityQuery kind `napplet-picks` selects bounded follow-network discovery through the activity planner;
  ActivityOutput rows may be `NappletPick` (stable key, verified manifest or resolution, source, followed actors and count).
- `NappletManifest.tags?` carries signed nonempty t-tag values.

Further protocol notes: [recent earlier engine proposals](engine-proposals-history-recent.md).
