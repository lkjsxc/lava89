# Act rows

## Purpose

One line per act: mark, face, actor name, what follows the name, time, then the react/repost/Undo controls
(`web/src/views/act-controls.ts`). Notifications, Activity, the act context line over a note, the repost line and
each reactor in the reactors list use it.

## When the row runs out of room

Kept longest first (lead, 2026-12-03):

1. Controls and time never shrink.
2. The actor name: whole when it fits; at least 5em of rendered width otherwise. It has no minimum width of its own,
   so a short name leaves no gap.
3. " and 4 others" becomes a muted "+4".
4. " - your reaction" / " - your repost" becomes the reader's own reaction emoji (or the repost icon); it goes away
   when the row is narrower than 250px.

The row's own width decides (container query `arow`, not the viewport): the target mark under 520px, "+N" under 460px.
The repost line follows its view's width. The words stay in the mark's `title` and accessible name and in the row's
`title`. Words and marks are both drawn (`act-short.ts`, `ui/act-short.css`); CSS shows one.

Check: `scripts/check-act-row-names.sh` (390 and 1440 px, light and dark, English and Japanese).
