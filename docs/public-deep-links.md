# Public deep links

## Purpose

Path templates for opening public Nostr entities in the workspace.

| Path | NIP-19 entities | Tab |
| --- | --- | --- |
| `/<bech32>` or `/nostr:<bech32>` | Any of the entities below | Thread, Profile, Napplet, or Custom feed |
| `/n/<bech32>` | `note`, `nevent` for any public, non-ephemeral kind | Thread |
| `/p/<bech32>` | `npub`, `nprofile` | Profile |
| `/a/<bech32>` | `naddr` for any public replaceable or addressable kind | Profile for kind 0; Thread, Napplet, or Custom feed for other kinds |
| `/open/<bech32>` | `naddr` for a napplet or custom feed, `nevent` for a napplet | Napplet or Custom feed |

These paths work signed out. The Worker checks the encoding and route before
the app adds a new tab to the current workspace for each deliberate open.
It then replaces the URL with `/`. Reloading or revisiting the browser history
entry restores the workspace without opening the link again.
Address reads use the exact author, kind and identifier and show
the newest matching event. Normal replaceable kinds use an empty identifier.
Private kinds 4, 13, 14 and 1059, ephemeral kinds 20000 to 29999, and invalid
kinds stay outside this public path. A valid link with no retrievable event
uses the existing tab availability state.

Paste a bare reference, `nostr:` URI, or an HTTP(S) link such as lava89,
njump, Nostter or Primal into New tab and press Enter or choose the matching
card. Public profile and thread links carry a validated public key/event ID or NIP-19 reference;
published custom feeds carry their public address, and bundled napplets carry a known bundle ID.
Loaded napplets keep their existing verified public links. Unpublished local custom feed expressions
are not shared. Recipient-local tabs, including activity, bookmarks, messages, wallet, compose,
settings and the catalogs, carry only their tab kind: all query parameters are ignored.
Individual private conversations and zap drafts do not offer a share action.

The Worker validates the same references. Napplet links open in a new
foreground tab right after the active tab in the current tile. Napplet
reads use the pointer's relay hints. Other choices replace New tab.

Public kinds not assigned a dedicated display face use N2's bounded generic face, with typed tag details.
Copy Link uses the engine-encoded naddr for normal/parameterized replaceable kinds (including empty `d`),
and nevent with kind and author otherwise. Copy ID preserves its previous note representation.
Copy lava89 link in the note menu copies `https://lava89.lkjsxc.com/<nevent>`
for the exact public event, with its author, kind and up to three observed
relay hints when available.
Unknown, malformed, private and ephemeral pointers retain rejection and availability behavior.

## Portable tab links

`/t/global`, `/t/their-home?person=<hex>`, `/t/hashtag?tag=<tag>`,
`/t/search?q=<query>`, and `/t/relay?relay=<ws-url>` carry public view
state. Home copies as Their Home for the active public key. Their Home may
also carry `at` (a public moment in milliseconds). Public following and
followers lists and Posting rhythm carry `person`; a stream, a calendar event and a follow pack carry `address`
(`kind:pubkey:d`, one of the kinds that tab shows); a public channel carries `id`.
The query uses UTF-8 URL form encoding: `q` is the literal filter text,
`replies=0` and `reposts=0` hide those kinds, `media=only|none`,
`from` and `to` each carry a calendar date (local to the recipient) or an absolute Unix second.
Repeated `author` values are the people as typed. Missing filters use normal defaults. UI expansion,
drafts, positions, device settings and the account-specific notification
overlay are not portable. Unsupported filter keys/values are dropped and
reported in the received view.

Public profile and thread links carry a validated public key/event ID or NIP-19 reference;
published custom feeds carry their public address, and bundled napplets carry a known bundle ID.
Loaded napplets keep their existing verified public links. Unpublished local custom feed expressions
are not shared. Recipient-local tabs, including activity, bookmarks, messages, wallet, compose,
settings and the catalogs, carry only their tab kind: all query parameters are ignored.
Individual private conversations and zap drafts do not offer a share action.

The Worker validates `link.check` with route `t` and the path plus
query in `ref` (up to 8192 UTF-8 bytes). On success, `id` contains JSON
`{kind,state}` with only validated public fields and an optional
`unsupportedFilters: true` in state. Invalid view parameters reject the
link. No reads or writes occur during validation; opening uses the existing
bounded view subscriptions, waits for the workspace account, and consumes
the navigation exactly once as above.
