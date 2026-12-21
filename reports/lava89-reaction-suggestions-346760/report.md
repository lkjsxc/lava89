# Reaction suggestions, mis-tap protection, past reactions (Post 346760)

Owner Post 346760 (2026-12-22 03:24 JST, tentative): reaction suggestions,
including mis-tap protection and auto-populating past reactions, may not be
working properly. Checked on 2026-12-21 UTC against live v0.4.225 (866503c8).

## Summary

| Feature | Result |
| --- | --- |
| Past reactions in the picker's frequently used row | Broken. Only the newest 200 own reactions were read. Fixed. |
| Mis-tap protection (Posts 234032, 234231) | Works at phone and desktop widths. No change. |
| Quick reaction and device picks | No fault found. No change. |

## Past reactions: cause

The picker's frequently used row merges device picks with the account's own
kind-7 history (E8, docs/interface-emoji-own.md). The engine reads that history
with one finite REQ that asks for the "newest 500". Every relay REQ is capped
at 200 (`max_limit` is clamped to 200 in network_limits.rs and
network_config.rs). The read settled on the first EOSE, so only the newest 200
reactions were ever counted. For the owner's account, all of their custom emoji
reactions are older than that and never appeared.

Fix (crates/lava89-core/src/engine/emoji_history_pages.rs): after each page
the read asks again from the oldest held second (inclusive; the store keeps
one copy of each event). It stops when 500 events are held, a page adds none,
six pages were asked, or the existing eight-second deadline passes. Waiters get
the picks so far as `pending:true` after each page, so an open picker fills
in. A page counts as answered only by requests serving its own `until`. No
protocol or UI change.

## Past reactions: evidence on real data

The live origin was unreachable from the build host: both its LAN address and
its public address time out. Instead, the same revision was built with the
production Worker and served on loopback. It read the owner's public relays
(read-only, no publishing) in headless Chromium at 1280 x 860. The account was
the owner's public key added as a public-key reader. The probe sent the
picker's own `emoji.history` request through the page's engine transport and
recorded every answer.

Reference: the newest 500 kind-7 events from wss://nos.lol, wss://yabu.me
and wss://r.kojira.io (identical apart from one 👀 and one late event).
wss://relay-jp.nostr.wirednet.jp sends at most 200.

```
relays, newest 500: ❤️403 👀42 +22 💪7 :sounanda:5 :oaa:4 🆗3 🤔2 🫂2 :ari:2 🫠2
                    🕺1 👍1 :mn_no:1 💸1 😳1 😂1
```

Before (v0.4.225), settled 0.3 s after asking, 8 picks, no custom emoji:

```
pending  ❤️x161 👀x15 💪x3 🆗x1 🕺x1 👍x1 🤔x1 🫂x1
settled  ❤️x161 👀x15 💪x3 🆗x1 🕺x1 👍x1 🤔x1 🫂x1
```

After (fdbcc65d), settled 2.75 s after asking, 16 picks (the row shows 16):

```
pending  ❤️x172 👀x15 💪x3 🤔x2 🆗x1 🕺x1 👍x1 🫂x1
pending  (same, second relay page under way)
pending  ❤️x330 👀x34 💪x4 🆗x3 :sounanda:x5 :oaa:x3 🤔x2 🫂x2 :ari:x2 🫠x2 ...
settled  ❤️x403 👀x42 💪x7 🆗x3 :sounanda:x5 :oaa:x4 🤔x2 🫂x2 :ari:x2 🫠x2
         🕺x1 👍x1 :mn_no:x1 💸x1 😳x1 😂x1
```

The settled counts match the relays' newest 500. `+` is a like, not an emoji
pick, by design. The picker itself cannot be opened by a public-key reader
(signing is required), so this check used the engine answer the picker draws
from. The picker's drawing code did not change.

Native test crates/lava89-core/tests/engine_emoji_history_pages_test.rs uses a
relay that sends 200 per REQ. Before the fix:

```
reactions_older_than_one_relay_page_reach_frequently_used: left 200, right 400
the_read_stops_at_its_500_event_bound: left Some(200), right Some(400)
```

After the fix both pass: 450 reactions are read in four REQs, with the oldest
50 custom ones included; 700 reactions stop at the newest 500 in three REQs.
engine_emoji_history_network_test now also covers the second page.

## Mis-tap protection: evidence

`web/scripts/smoke-arrival-press.mjs` in headless Chromium, mock engine with
live arrivals pushing rows under a resting cursor or finger. Mouse at
1440 px, native touch at 390 px:

```
mouse press 2568ms after an arrival: aimed
mouse press 63ms after an arrival: none
mouse press 183ms after an arrival: none
touch press 2566ms after an arrival: aimed
touch press 79ms after an arrival: none
touch press 308ms after an arrival: none
ok arrival press
```

A press made before the rows move reaches the note it was aimed at. A press
inside the guard (0.25 s mouse, 0.4 s touch) sends nothing, so no reaction goes
to a note that slid under it (Post 234231). This was not checked on real data,
because tests never publish to public relays.

## Checks

- `pnpm check:repo`: ok.
- `cargo clippy --workspace --all-targets -- -D warnings`: ok.
- `scripts/lava89-gate.py verify` (`pnpm verify:quiet`: repo, fmt, Clippy,
  tests, real build, dist check): see the hand-in commit.

