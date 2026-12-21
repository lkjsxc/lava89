# Own emoji history and management

## Purpose

Describe the implemented picker history, Settings management and collecting
surface, with their account and publishing boundaries.

## Design authority

Lead's assigned design, 2026-11-30, implements the owner's 2026-11-26 direction:
frequent choices learn from own reactions; management belongs in Settings;
search and selection stay in the picker. This is the E8 surface specification.

## Frequently used

The picker opens immediately with device choices; Core returns cached or retained history.
A finite lookup reads the 500 newest own kind-7 reactions, page by page, including public
key readers. Positive/negative shorthand and ordinary text are not emoji picks.
Unicode choices and exact custom source/code/image identities share two rows.
The latest pick leads; other counts decay with age. Refresh on opening when the
account history is older than ten minutes. Closing releases pending lookup work.

## Settings

One searchable Custom emoji entry uses ordinary Settings sizes, lines and
colours. Search finds emoji, custom emoji and their Japanese labels. The direct
emoji grid precedes referenced sets, in their list order. Each direct item shows
its picture and shortcode. Set rows show title, author face/name, count and a
small preview. Missing sets remain visible as unavailable references.

Add emoji accepts a shortcode and image address or an upload through the same
media server operation as the composer. The engine validates the NIP-30 input;
a duplicate code and image is refused in one line without Retry. Add set accepts an naddr,
nostr link or lava89 address. Remove offers inverse Undo on the same account;
when membership returns by another route, its toast and callback are withdrawn.
The section line reports signing, sending, relay acceptance count or a publishing
failure with Retry. Local validation refusals have no Retry. Public-key and signed-out readers retain the controls, drawn off,
with the composer's why line and route to Accounts.

## Collecting

A custom emoji's existing note popover keeps its large picture and code, then
adds Add to my emoji and Add set when its signed provenance supplies a set.
It accepts pointer and keyboard focus while those actions are used. Down from
the originating control enters the actions; Tab does so only from a standalone
focused custom emoji. Names, mentions, reaction buttons and excerpts keep their
normal Tab order, so collecting does not interrupt navigation between primary controls.
Escape returns to the origin; outside press and scrolling close the popover.
No catalogue or management tab is added.

## Publishing

One-member edits merge into the newest verified 10030 read from the retained
store and write relays. They preserve opaque content and unrelated tags, reject
a base superseded during signing, and update open picker/list subscriptions.
Public relay publication is outside the mock acceptance check.
