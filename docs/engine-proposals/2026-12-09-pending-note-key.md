# Pending note key on rows (2026-12-09)

## Purpose

- `NoteRow.noteKey`: the `noteKey` a page published a note with, present only while the row is `pending`.
  The Worker draws a signed note at once but reports its id after the durable checkpoint; the key lets
  the page replace its draft with this row in that gap, so one post never shows twice.
