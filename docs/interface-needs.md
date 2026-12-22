# Interface needs

## Purpose

Engine capabilities and remaining interface needs for Claude's specifications.
No unrequested strings, CSS, layout or controls are implied by this list.
K1-K4, M1-M6 and D1 are implemented under [interface-specs.md](interface-specs.md).
Their required integration gates passed; exact review evidence is in
[interface-verification.md](interface-verification.md).

## Check diagnostics
[Check](engine-proposals/2026-12-13-check.md) is built as the Check tab
([design.md](design.md#check-tab), CK1). An expected-key field for NIP-05 waits
for the engine to accept an npub there; the tab sends no `expectedPubkey` yet.

## Follow care recovery
Built as the Follow care tab ([design.md](design.md#follow-care)) over [protocol 33](engine-proposals/2026-12-14-follow-care.md)
recovery reads. Waiting for the engine: dormancy and history (both `unsupported`), and one signed edit that adds
several people, so a large loss can be followed again in one press instead of one Follow per person.

## Activity data
The interface can use `engine.activity?.watch` for reactor and following lists and `NotificationRow.source` /
`reference` for expanded notification content. See [activity-data.md](activity-data.md). Built on it (2026-12-02):
reactor disclosure on notes, the Activity tab, notification targets drawn as timeline notes and reply parents
(`NoteRow.replyTo`); copy and layout in [design.md](design.md).

## Profile address quotes

The [kind-0 quote data](engine-proposals/2026-12-05-profile-address-quotes.md) supports inline and tag-only
cards, Profile navigation, and loading, missing and muted states. The card's appearance and state copy
await interface design. The composer recognizes a pasted profile `naddr` without a dedicated quote control.

## Trending note text

The Trending tab ([design](design.md#trending-tab)) lists most-reacted notes by author, time and counts only:
`TrendingNote` has no text and no source serves cached notes by id. A bounded first line on the note, or a
cache-only notes-by-id read, would let each row show what it says.

## Implemented specified controls

Keys now expose encrypted import/export, explicit protection, unlock/lock and
shared idle lock. Messages expose private lists/conversations, history, unread
marks, text composition, private encrypted recovery and inbox relay editing.
The contract is additive protocol 8; each addition is in
[engine-proposals.md](engine-proposals.md). Behavior and bounds are in
[keys.md](keys.md), [frontend-dm.md](frontend-dm.md), [dm-drafts.md](dm-drafts.md)
and [dm-editor-locks.md](dm-editor-locks.md).

Strict per-page unlock still needs an engine permission scope: a client-bound
vault lease and matching decrypted-cache ownership. Current lock/unlock applies
to all clients sharing the Worker; see K2's recorded difference. A UI flag alone
cannot provide the required isolation.

## Existing operations still without controls

| Capability | Contract and user need |
| --- | --- |
| Person relays | `ProfileRow.relays` projects known outbox URLs. The user wants to inspect where a person's public notes can be read. |
| People lists | `open {sub,query:{source:"list",tag:"30000:<pubkey>:<identifier>",account?,privateLists?}}` projects current signed public and authorized private members. The user wants to open a saved people list without treating it as a feed. |
| Group subjects | `dm.send {as,draft:{recipients,text,subject?}}` and private snapshots support the subject field. A subject-editing surface remains deliberately unspecified. |
| Old messages (NIP-04) | At protocol 26, `engine.dm.open({account, archive: true}, callback)` lists old conversations. Pass `conversation` and optional `before`/`limit` to read one. Show it as a separate read-only destination. Use the existing close/visibility lifecycle and require signer consent. |

Stored reaction/repost actors still lack a detail-query shape. Missing bookmark
IDs lack placeholder rows; pins lack dedicated discovery/projection/editing.
These require engine work as well as the future design batch, as corrected in
[status.md](status.md).

## Background work and cancellation

Hidden private openings and replayed page visibility avoid unsolicited signer
prompts. Existing compose removal/clear/disposal own `upload.cancel {req}`;
`result.cancelled:true` confirms no pending owned effect. A remote blob already
accepted by a server is not deleted.

Measured transmitted-byte progress still needs suitable transport support.
Queueing is not evidence of transmitted bytes; no new progress wording has been
introduced. Private files, reactions and message deletion remain unspecified
and lack a complete runtime operation.

## Private list read follow-up

- `lists.retry {as}` resets private-list failures independently of Messages consent; a Retry control needs a specification.
- `query.privateLists` and `state.privateLists` support existing feeds/Mutes; named people-set navigation still needs a surface.
- `SubState.privateLists {phase,pending,failed,error?}` identifies unresolved private reads while public rows remain usable;
  current shared failure wording does not explain that distinction.
- `Account.privateLists` qualifies `unread`; unknown dependencies need treatment wherever a future badge uses that number.
- Mute visibility edits and cumulative traffic are available through [mute-traffic.md](mute-traffic.md).
  [Private list reads](private-lists.md) describes the bounds of the read feature. Other private-list edits are outside its scope.

## Remote signer authorization

`signer.auth {id,peer,method,url,expiresAt,account?,actionReq?}` and
`signer.auth.clear {id}` expose a verified, temporary request through
`engine.signerAuth.pending`; `cancel(id)` sends the owned cancellation.
The user needs to identify the signer and explicitly open or cancel its URL.
No URL is opened automatically. Subscribe to `pending` before starting the
action; that subscription owns the presenter lifetime. Without a presenter,
or after its last subscription closes, the client cancels as unsupported.
No current surface handles this intent, so existing actions fail promptly
instead of retaining an invisible authorization wait.
SharedWorker/direct ports and the fallback leader's own port are supported;
a fallback follower returns unsupported because its BroadcastChannel is not
private. Background relay authentication also cannot choose a page on behalf
of the user. Details and current verification status: [bunker-auth.md](bunker-auth.md).

## Finite storage observations

`storage.inspect {req}` / `storage.close {req}` and `storage {req,report}` expose
separate memory payload counts, exact event-store row counts (including cached
encrypted relay payloads) and approximate origin usage/quota, with independent ready/unsupported/failed/
timeout states and Worker-monotonic observation times. `engine.storage.inspect`
provides the finite client helper. The user needs a way to inspect these
limits without labeling payload bytes or origin estimates as physical cache
size. No inspection/clear control exists; clear remains unimplemented.
Source and verification limits are in [storage-inspection.md](storage-inspection.md).

## Account storage conflict recovery

An account action can fail `rejected` after another Worker changes the durable
account revision. Existing private editors/session keys are retained, and no
key operation is automatically retried. The user needs safe recovery without
losing unsaved editors; the current engine requires an explicit reload and
has no cross-Worker editor quorum or automatic credential reconciliation.

## Account loading availability

Protocol 13 adds `Ready.accountError` and `Engine.accountState` without clearing
retained accounts. Existing feeds show the existing `error.internal` line in
`.fstate`, ahead of Sign in or nonempty/end branches, while keeping rendered rows.
Automatic availability in Accounts/topbar and safe recovery from blocked or
failed loading still have no specified surface. No automatic alert, toast,
new control or popup is added; an attempted action keeps its existing failure.
The user needs to distinguish unavailable account storage from a loaded empty
account set and recover without discarding unsaved editors or retained keys.

## Merged chronological history

The engine now limits the list and rail to the recent preview and settled
history. A later coverage-state surface needs to distinguish the newest
provisional rows, settled history, an owed interval, and an unavailable
interval at the older edge. Use the same interval for scroll and rail status.
The current protocol still uses the existing row and rail bounds.

Relay sync uses the default-on `relaySync` setting; the settings slice owns the visible opt-out. See [sync](sync.md).
## Own-post media deletion

The engine exposes `inspectMediaDelete`, `mediaDeleteCapability` and
`deleteMedia` for a selected attachment. Require an own post and an explicit
confirmation in the interface. A successful host request leaves signed notes,
relays, other hosts and caches untouched. Distinguish unsupported, already
absent, refusal and uncertain failure from confirmed host success.

## Duplicate tab recovery

The current workspace controller exposes `Wm.duplicateCandidates()` (groups
of kind and current tab id/title), and `Wm.cleanupDuplicates(ids)` for a
reader-confirmed selection. A candidate group does not establish duplicate
identity: titles can match for distinct targets. Never preselect same-kind
instances for removal. Keep at least one instance of each affected kind;
reject ids no longer in a candidate group. The operation uses the existing
durable closed-tab batch path, retains drafts and outboxes for reopening,
and returns false on archive failure. Normal bounded closed-tab retention
applies. It changes only the current workspace layout. No interface or copy
is supplied here.

## Articles home

The engine now supports `{source: "home", show: "articles", account}` for the followed-author section.
Use ordinary feed windows; the reader's own articles remain in the existing profile subscription.

## Native Cashu wallet (NIP-60 / NIP-61)
The wallet tab uses the optional `Engine.wallet` contract (protocol 27). Watch only the active
account, close the lease on hide/unmount, and discard balances on account change. Render discovery
and state-check coverage separately; an UNSPENT state is not a signature or solvency guarantee.
Refresh, two-stage setup, redeem and journal retry are accepted; invoice receive and send remain unsupported. Use
`engine/mock/wallet-fixtures.ts` for the later design work; do not add a secret or proof field.
The Wallet tab ([design](design.md#wallet-tab)) draws this contract. Later UI slices light up the drawn-off Receive, Send and
Set up buttons in `views/wallet-parts.ts` (`offActions`); until the reviewed UI flow is implemented they stay without handlers.
The tab asks `Engine.wallet` only when the account's signer is a local key or a NIP-46 bunker.

Native wallet funding/send data: see [wallet send](wallet-send.md) for quote, expiry, payment, error and retry states; no new view in this slice.

## Resource limits

- [Live participant count](engine-proposals/2026-12-22-live-participants.md) supplies the remainder beyond the displayed people.
- Custom feed relay errors should describe the shared planner budget across the feed (currently 20 distinct explicit routes).
  The old eight-per-rule copy is stale.
- [Emoji set coverage](engine-proposals/2026-12-22-emoji-limits.md) signals extra sets even below the picker row budget.
