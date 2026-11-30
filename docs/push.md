# Device push notifications

## Purpose

Optional browser notifications from the lkjstr host, including opt-in,
relay coverage and deployment.

## In Settings

Sign in with a local key, browser extension or remote signer. Open Settings
and turn on Push notifications on this device under Notifications. The
browser asks for notification permission. The account signs a request for
this browser subscription. Choose which kinds to receive and press Send a
test. Replies and mentions, reactions, reposts, zaps and messages start
selected. A selection belongs to the signed-in account on this browser.

- On iPhone or iPad with iOS/iPadOS 16.4 or newer, open lkjstr in Safari,
  use Share > Add to Home Screen, then open the Home Screen app.
- On Android, enable push in lkjstr in a supported browser. Allow
  notifications in the browser and in Android settings.
- On Brave desktop, go to `brave://settings/privacy` and enable Use Google
  services for push messaging. Then enable push in lkjstr.
- An account added with only its public key cannot sign enrollment.
  The desktop app hides the setting. A host without the service hides it too.

Turn push off in Settings to revoke its host registration. Removing the
account uses the same revocation before discarding its signer. An exclusive
browser subscription can be revoked on this device even if the host or
signer is unavailable. An inactive endpoint is removed from the host when
the provider returns 404 or 410.

## Service

`GET /push/key` returns JSON with the base64url P-256 VAPID public key.
`POST /push/subscribe` stores `{endpoint,keys,kinds,language}`.
`DELETE /push/subscribe` and `POST /push/test` take `{endpoint}`. Writes require a
signed NIP-98 kind-27235 event over the exact HTTPS request URL, HTTP method
and SHA-256 body, with a 60-second clock window. The host rejects replayed
authorization IDs. The app never publishes these authorization events.
A test is acknowledged only after the push provider accepts it.
The host accepts HTTPS endpoints from Google, Mozilla, Apple, and Microsoft
push services. These include Chromium's `jmt17.google.com/fcm/send/` route
and WNS hosts ending in `.notify.windows.com`.

SQLite keeps at most 500 accounts and five devices per account. It stores
the public key, endpoint, Web Push encryption keys, chosen kinds, language
and enrollment time. The service creates the VAPID private key once in its
state directory at mode 0600. Keep the database and key together when
moving the service. Neither the service nor the edge records request bodies,
push endpoints or signing data.

A watcher reads verified events tagging enrolled accounts. It follows
their newest public NIP-65 read relays or a small default set. Gift wraps
use advertised NIP-17 inbox relays when available. One account
uses at most eight relay URLs and the process opens at most 64 connections,
shared by accounts. Live subscriptions use zero history and open after EOSE.
The public event clock starts at enrollment. Kind 1059 gift wraps use
randomized timestamps, so their live-only filter relies on the EOSE boundary
and a bounded set of already delivered event IDs. The host cannot read gift
wraps and sends only a generic message notice. Relays requiring account AUTH
for gift wraps stay private to the browser. Public notices omit self
events and apply verified public mute tags. The host has no private mute keys.
Recent IDs are deduplicated per device (up to 2,048 for up to three days).
A 30-second window opens per account and kind. The first public notice for each
device waits up to two seconds for the actor's display name from the bounded
kind-0 lookup and falls back to a public-key prefix.
The first gift-wrap notice goes out immediately. Later events yield at most
one follow-up per device when the window closes. Public follow-ups use the
first later event and count all later events. Message notices stay generic.
Zaps use the signed receipt's amount.

The host sends RFC 8291 aes128gcm records with RFC 8292 VAPID, a 300-second TTL
and high urgency. Public replies and mentions can include up to 120 characters
on the lock screen. The
browser's push provider sees delivery timing and the subscription endpoint.
The host can see the enrolled account and public notification data. It never
receives an account's signing key or private message content.

## Host operations

Build with `cargo build --release -p lkjstr-host --bin lkjstr-push`. On the
management host, `ops/lkjstr.py push-plan BINARY SHA256 SOURCE_REVISION`
records the pinned binary and edge change. Run
`ops/lkjstr.py push-apply PLAN_ID PLAN_SHA256` after reviewing the saved plan.
`ops/lkjstr.py push-status` reports the route and running artifact.
`ops/lkjstr.py push-rollback PLAN_ID PLAN_SHA256` removes the route and
stops the unit. The state directory is retained for recovery. See
[hosting-needs.md](hosting-needs.md#optional-push-route).

Measure batching latency from the loopback relay's EVENT frame to the fake
provider's HTTP POST using identical fixtures. Verify handset delivery
separately.
