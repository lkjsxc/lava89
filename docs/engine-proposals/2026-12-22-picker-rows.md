# Picker rows and older zaps

## Purpose

Remove two silent walls a reader could reach (owner Post 346645, 2026-12-22).

- `emoji` source: rows rise from 400 to `emoji::MAX_ROWS` 4096 and its window side may reach that bound
  (`windows::side`); other sources keep 800. The frontend mirrors it as `EMOJI_ROWS` to disclose a cut list.
- Zap receipts: the frontend now pages with the existing `before` cursor; no engine change.
