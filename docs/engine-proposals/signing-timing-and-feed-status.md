# Public signing timing and feed status

## Purpose

- Optional `act.signingTiming: { at, hidden, boot, restart }` records enqueue for public signing actions. Existing callers can omit it.
- Optional `stats.signing` reports bounded `recent` and `slow` timings. See [signing-latency.md](../signing-latency.md) for stages and retention.
- Optional `window.headThrough` on a top window keeps the rows loaded down to that delivered key (at most 6800); later arrivals replace the oldest rows.
- Optional `NoteRow.unconfirmed` marks the signed-in author's settled note while a retained receipt still has zero accepted deliveries.
