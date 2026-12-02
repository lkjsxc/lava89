# Public deep links

## Purpose

Path templates for opening public Nostr entities in the workspace.

| Path | NIP-19 entities | Tab |
| --- | --- | --- |
| `/<bech32>` or `/nostr:<bech32>` | Any of the entities below | Thread, Profile, Napplet, or Custom feed |
| `/n/<bech32>` | `note`, `nevent` for any public, non-ephemeral kind | Thread |
| `/p/<bech32>` | `npub`, `nprofile` | Profile |
| `/a/<bech32>` | `naddr` for any public replaceable or addressable kind | Thread, Napplet, or Custom feed |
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
card. The Worker validates the same references. Napplet links open in a new
foreground tab right after the active tab in the current tile. Napplet
reads use the pointer's relay hints. Other choices replace New tab.

Public kinds not assigned a dedicated display face use N2's bounded generic face, with typed tag details.
Copy Link uses the engine-encoded naddr for normal/parameterized replaceable kinds (including empty `d`),
and nevent with kind and author otherwise. Copy ID preserves its previous note representation.
Copy lava89 link in the note menu copies `https://lava89.lkjsxc.com/<nevent>`
for the exact public event, with its author, kind and up to three observed
relay hints when available.
Unknown, malformed, private and ephemeral pointers retain rejection and availability behavior.
