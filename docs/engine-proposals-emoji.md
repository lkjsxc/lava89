# Emoji and related protocol additions

## Purpose

Record the emoji contract, its earlier kind/time-rail additions and protocol 21
history and public-list management. See [emoji-sets.md](emoji-sets.md) for
identity, bounds, authority and validation scope.

## Protocol 21 history and management

These shapes and field meanings extend [the ledger](engine-proposals.md) for
the picker and [E8 Settings](interface-emoji-own.md).

- `ToEngine.emoji.history {req,account}` first returns retained/cached picks and whether a
  finite refresh is pending; its later responses have the same request and account: one
  `pending:true` per older relay page read so far, then the settled one.
- `emoji.history.close {req}` cancels that client's waiter. Closing the last
  waiter releases the account's temporary relay wants; client detach also closes.
- A response's `picks` contains at most 48 `EmojiUsage` objects: `emoji`,
  `url?`, `address?`, `source?`, `set?`, `n` and `at`.
- `n` counts matching picks among the newest 500 own reactions; `at` is the
  latest matching event time in Unix milliseconds. Non-emoji reactions still
  consume slots in that 500-event input bound.
- `refreshedAt` is the last completed observation time in milliseconds; zero
  means no prior cached observation. `pending:false` also follows a deadline
  and does not certify complete relay history.
- `Query.source:'emoji-prefetch'` projects picker rows at prefetch priority, using one owner-list read and up to two uncached named-set reads.
  Each read uses one connected configured relay.
- `Query.source:'emoji-list'` returns direct `EmojiRow` entries first, then
  `EmojiSetRow` references in public list order, including unavailable sets.
- `EmojiSetRow` carries `key,address,title,author,count,preview,available`.
  Count and previews describe only validated, bounded retained set entries.
- `emoji.edit {as,change,on}` adds or removes one membership. An emoji change is
  `{type:'emoji',code,url,address?}`; a set is `{type:'set',reference}`.
  Core validates the shortcode/image and parses coordinates, naddr, nostr or
  lava89 address links. Duplicate emoji code/URL is refused.
- `emoji.retry {as,id}` retransmits the original signed 10030 while it remains
  newest. `stale-list` requires a fresh edit, not another resend of that ID.
- Existing `publish.signed`, `delivery` and `result` messages separate a local
  verified list from accepting relay replies. Unknown tags/ciphertext survive.
- `FromEngine.emoji.history {req,account,picks,refreshedAt,pending}` is the reply shape.
- `Failure.code` adds `emoji-duplicate`, `invalid-emoji` and `invalid-emoji-set`;
  existing stale and busy list errors are reused.
- `Engine.emojiHistory?.watch(account,listener)` returns the finite observation's disposer.
- The Worker requires a saved signing account for edit and retry, including
  local, extension and bunker accounts. Public-key readers can only observe.

History is lazy, at prefetch priority; no startup gate or persistent reaction
watcher is added. Its 10-minute cache is account-scoped. Settings and popover
writes share one publication status; a successful retry offers the same Undo.

## Protocol 16 public kinds

- `NoteRow.eventKind?`: public kind other than notes (1) and channel messages (42).
- `Quote` in state `ok` carries the same optional `eventKind`. Public snapshots retain it.

## Emoji identity and provenance

- `EmojiRow.source`: required owner-list or exact set coordinate; independent of provenance.
- `EmojiRow.key`: opaque identity includes source, code and SHA-256 of the exact picture URL.
- `Emoji.set?`: title of the exact tagged set already retained on this device.
- `Segment[k=emoji].address?`: valid set coordinate from that event's own emoji tag.
- `Segment[k=emoji].set?`: locally known title of that exact tagged coordinate.
- `Reaction.address?`: optional provenance from a contributing reaction's own emoji tag.
- `Reaction.set?`: locally known title for that reaction's exact tagged coordinate.
- `ActRef.emoji.address?`: provenance from the displayed reaction event's own tag.
- `ActRef.emoji.set?`: locally known title of that exact tagged coordinate.
- `NotificationRow.emoji.address?`: provenance from the represented reaction's own tag.
- `NotificationRow.emoji.set?`: locally known title of that exact tagged coordinate.

Every optional set title requires that the retained, explicitly tagged set holds
the exact picture URL. The code may differ because a draft can allocate an alias.

Author names and profile bio segments use the same emoji metadata. Incoming
pictures never consult the reader's list. No new network work or E6 preloading
is introduced. Public snapshots retain these additive public view fields;
private draft storage retains code and picture only on the encrypted private path. Snapshots without
the required emoji source are discarded; other public snapshots retain their identity.

## Discovery and tagging

- `emoji-sets` lists verified kind-30030 sets with account membership and local search. Optional `ref` takes a coordinate or naddr. `emoji.edit` saves sets.
- `EmojiRow.address?` identifies the selected kind-30030 set or a direct entry's declared set.
- `Draft.emoji[].address?` carries the optional NIP-30 set coordinate into a public note tag.
- `Publish` reactions take optional `address` (4th custom emoji tag element); deletes take optional `url` for an exact image ('' for text).

## Time rail days

- `Timeline.days?: {at,month,offset,count}[]` and `Timeline.zone?` give the Worker's local day parts newest first, left
  out past 400 occupied days ([interface-time.md](interface-time.md#additive-engine-change)).
