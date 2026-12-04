# Post timing

## Purpose

- Add optional recentPublications[].timing to Stats: actual socket EVENT send
  times and correlated relay OK time for kind 1, per attempt and destination.
  Existing public relay labels are used; private addresses stay redacted.
- The composer keeps the click, action dispatch, NIP-07 request/call/reply,
  signed event ID and latest status times. Copy timing requests the existing
  bounded Stats history; unavailable Worker evidence is marked as such.
- The Worker records at most one timing entry per route in each of the last
  32 publication plans. A retry appears as another plan for the same ID.
