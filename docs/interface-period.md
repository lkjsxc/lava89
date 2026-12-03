# F1 Period filters

## Purpose

The owner asked on 2026-12-04 for minute and second precision, with a calendar and clock.

## Behavior

From and To accept the existing date formats, including relative days, with optional `HH:mm[:ss]`.
A date-only value is stored as `YYYY-MM-DD` and uses the first or last instant of that local day.
A timed value is stored as a Unix second and displayed in the viewer's local time.
The From and To seconds are both inclusive. A nonexistent local time is refused.
A repeated local time resolves to its earlier instant on entry.

The calendar button opens an anchored popover or a phone bottom sheet. The picker names the edge
it edits and the day grid starts on Sunday.
Arrows move between days, Page Up and Page Down change month, and Enter selects the focused day.
Set time reveals hour, minute and second fields with typing, arrow keys and step buttons.
Now fills the current day and time. Clear removes the edge and Done applies the selection.
Escape and an outside press close the picker without applying edits.

Tab links encode the edges as `from` and `to`. Each value is a date-only string or an integer Unix second.
The existing Worker query accepts inclusive millisecond bounds.
