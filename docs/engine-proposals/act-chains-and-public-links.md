# Protocol 14 act chains and public link validation

## Purpose

- `Action.link.check {route,ref}` validates a public NIP-19 entity for its path and returns a result without a signer or relay lookup.
- `LinkPreview.post?` carries a typed external post, with provider, state, canonical URL and optional content, quoted post and reply URL.
- `ActRef` identifies one verified act with `id`, `eventKind:6|7|16`, `actor`, `type`, `emoji?`, `counts`, `reactions` and `mine`.
  See [engine-acts.md](../engine-acts.md).
- Add `NotificationRow.target.act?` for the reader's own targeted reaction/repost; existing target fields describe only the terminal note.
- Add `NotificationRow.pendingAct? {act,state:'loading'|'missing'|'failed'}` while that note is unresolved; `target` remains absent.
- Add `NoteRow.act?` for the selected profile person's own act; that event supplies the row time and chronological position.
- Add `NoteRow.actOn?` for the immediately targeted act in profile Reactions/Reposts; terminal note counts and content stay unchanged.
- Add `ProfileRow.edit?: ProfileEdit` on the active writable account's own row: published kind-0 edit values, omitted from public view snapshots.
The bounded resolution and representative policy follow [interface-acts.md](../interface-acts.md). The implementation records source and proof limits.
- Optional `window.liveAbove` lets newly projected rows fill the explicit before budget, including grouped notifications.
- `publish.signed {req,id}` delivers a verified note id to the initiating client before its first signed row or a delivery result.
- `publish.fallback {req}` reports the first actual frame sent to a default relay while the author's relay list is unknown.
- `relays {account,cached,defaults,usesDefaults}` bootstraps the account's write routes independently of background discovery.
- `accounts.accounts[].writeRelays {id,at,urls,readOnly}` exposes verified write routes and opt-outs for device-local startup reuse.
- `NoteRow.connecting` marks a signed, unconfirmed note still waiting for its first relay connection after three seconds.
- `fresh.ownHead` is true when the newest countable row above the Home window is the reader's own note.
- Optional `crypt.background` marks a passive inbox read.
- `crypted.error: 'rate-limited'` defers a passive read while writing.
- The [emoji ledger](../engine-proposals-emoji.md#discovery-and-tagging) records the catalog, picker prefetch query and tag fields.
- `Query.scope` adds recent, following, author (pubkey), and mine catalog scopes.
- `EmojiDiscoveryRow.image?` and `description?` expose bounded set metadata.
- `Action.emoji.set {as,change}` signs a kind-30030 draft or a kind-5 coordinate deletion; optional membership is a separate `emoji.edit` write.
- `NoteRow.thread.parent` (thread source): the id of the note a row answers, also when it is not stored.
- Relay Stats add optional `firstEventMs`, `requestUses` and `readTimeouts`. Inactive routes report null without retained transport observations.
- Protocol 15 adds absolute `Anchor.at` and `timeWindow` for [absolute windows and edge coverage](../absolute-time-window.md).
- Protocol 15 Their Home uses `loading | partial | stalled | end` on both `timeWindow` edges for bounded relay reads.
- Absolute-time windows carry optional `NoteRow.readingAt`, the verified slot time in Unix milliseconds, preserved through Show and Hide.
- `Timeline.days` past 400 occupied days names the newest 400 instead of being left out; older notes have no part.
- Optional `Timeline.clock` carries up to 4096 occupied local five-minute parts as `[at, month, offset, count]`.
- Optional `Timeline.positions[].at` gives the timestamp of the original note or repost that placed the row at that ordinal.
Mock-only `EngineConfig.mock`: `slow` delays a note (and an emoji set, by title), `stress` makes relay text absurdly long; the real engine ignores it.
