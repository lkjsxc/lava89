# Zap notification context (2026-12-22)

## Purpose

Owner Post 352180: zap notifications showed "Note not loaded yet" for a zap of
an article and for a zap of the reader's profile. One additive field value.

## Additions

- `EventContextLink.relation` gains `zap`: a zap `NotificationRow` with a
  `sourceId` carries `eventContext: [link]` to the zapped event, resolved by the
  same Worker reference path as reaction and repost targets (any openable public
  event, not only kinds 1 and 42). A zap row whose `zapReceipt.target.k` is
  `profile` has no `sourceId` and no context.
