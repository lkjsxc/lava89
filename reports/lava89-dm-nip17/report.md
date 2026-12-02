# lava89 direct messages

## Recipient selection

Baseline e4944567 failed a single click on the search result avatar at
1440x900, a touch tap at 390x844, and Space on the focused row. Enter worked.
The avatar had a separate profile button that stopped click propagation.
The directory also replaced every result node on refresh, even when the
same result was still present. Commit 38556fbb makes the face part of the
selection row in both new-recipient results and filtered existing
conversations. It keeps unchanged results mounted and makes Enter and Space
activate the row. The ordinary inbox still offers profile actions on faces.

Project lesson for the DM view maintainer. Give recipient result rows one
activation target and preserve unchanged rows across inbox and directory
updates. Test the face and keyboard, since clicking a row's text misses the
profile-button interception.

## Baseline on disposable loopback accounts

| Signer | Send | Normal reads | Display and in-app unread |
| --- | --- | --- | --- |
| Local | Two kind-1059 copies | Kind 1059 and live kind 4 | Two unread wrapped messages became three after a live kind-4 arrival. The normal inbox and detail displayed it. |
| NIP-07 fixture | Two kind-1059 copies | Kind 1059 and live kind 4 | Same. The extension received NIP-44 and NIP-04 operations. |
| NIP-46 fixture | Two kind-1059 copies | Kind 1059 and live kind 4 | Same. The bunker received NIP-44, signing, and NIP-04 decryption RPCs. |

Each send with an unadvertised recipient failed without publishing. The
unread measurement exercised the Worker count-only query used by the frame
badge. Device push already admitted kind 1059 only for messages, so baseline
kind-4 arrival affected the in-app badge and normal DM surfaces. Device push
was inspected in source and no real notification was sent.

## Current behavior

Normal Messages, conversation tabs and the frame watch use NIP-17 exclusively.
Private-list NIP-04 decrypt and other uses of the protocol remain available.
Contacts with NIP-04-only clients can no longer exchange new messages with
lava89 through the normal inbox. Resuming two-way messaging requires NIP-17 and
advertised inbox routes. [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) and [NIP-04](https://github.com/nostr-protocol/nips/blob/master/04.md)

The archive retains the encrypted data under the existing cache rules.
A visible request shares one bounded relay page per direction and route with a
fixed upper time bound. The engine closes each page at EOSE and also reads
available session ciphertext. A page of 200 events can be incomplete and
events missing from the session cache and returned pages may be unavailable.

Claude follow-up. Use the separate Old messages (NIP-04) entry point. Gate it
on engine protocol 26. The neutral hook is
`engine.dm.open({account, archive: true}, receive, {visible})`.
Pass the chosen `conversation` and optional `before` and `limit` to read one
room. Reuse normal signer consent and visibility and close ownership.
The mock supplies an old incoming message for its default local account.
The archive returns zero unread and is read-only. Compose, reply and seen
controls do not belong on the archive surface.

## NIP-17 follow-up inventory

| Improvement | Size | Visible |
| --- | --- | --- |
| Show whether the saved kind-10050 list is missing, empty or confirmed before the first send, and explain which inboxes were tried. Reuse bounded list discovery and never choose ordinary post outboxes for private text. | Medium | Setup and per-person state |
| Retain verified relay acceptance per recipient and retry the existing encrypted copies for the unresolved recipients. This would make partial delivery actionable without resending copies already accepted. | Large | Delivery details and Retry |
| Verify reconnect coverage with a delayed, backdated wrap and dense same-second pages. Keep the authenticated rumor time for display and use randomized wrap times only for relay paging. | Medium | Engine work, with optional partial-history state |
| Reduce duplicate signer prompts on first open and group sends. Measure NIP-07 permission prompts and NIP-46 RPC waits separately. Preserve serialized consent, bounded waits and Post priority. | Medium | Signer status and interruption frequency |

## Verification

The focused entry point is `sh scripts/check-dm-nip17.sh`. The release train runs
the full smoke after admission. Browser comparisons use isolated storage and
loopback. No real account, conversation, push service or public relay is used.

- Original Worker: 13 baseline checks at 12:56 JST on 2026-12-02, package WASM
  SHA-256 `465e4a22bb4d85d4fce2c8007f11cbc73f6203286016535cc3391f7aaff0bdb5`.
- Updated Worker: 35 checks at 13:02 JST on 2026-12-02. Each signer kept the
  badge at two, disclosed the legacy body only in the archive, closed the
  historical requests after EOSE, and read the retained ciphertext with
  relay replay disabled. Bunker archive refusal left the normal inbox usable
  and reopening retried the refused decrypt. Package WASM SHA-256
  `4d555aeae67a08f715c2aaa9353e6d4e86f0989c6f44fca2b06555332562c130`.
- The focused check also passed 26 native cases, six web unit cases, and all
  eight desktop and phone recipient cases. For both new and existing
  recipients, the baseline passed Enter and failed click, Space and tap on
  the conversation-open assertion.

- TypeScript and six existing native private-list gate and wire cases passed.
  The broader signer harness passed its first 37 checks, then timed out at
  the extension draft load after account replacement. The exact baseline
  showed the same timeout. The new focused signer check covers current
  messages and legacy history independently of that draft fixture.
