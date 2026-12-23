# A follow list that became much smaller (2026-12-23, protocol 40)

## Purpose

Tell the reader once when their follow list shrinks by a change not made on this device, instead of waiting for them to
notice. The recovery is [Follow care](2026-12-14-follow-care.md); this only says when to look.

## Additions

- `Account.followDrop` gives `from` and `to`, the people in the list before and after. The Worker decides; the page draws.
- The action `follow-drop.told` (`as`) removes it. That loss is not told again.
- One key in `kv` (`follow_drop::KEY`) holds one record per device account: the known list's ID, signing time and size, when
  this device first knew the account, and an untold drop. Sizes only, no names. Removing the account removes it.

## Rule

A list from elsewhere is a drop when it is newer than the known one, was signed after this device first knew the account,
and has lost at least five people and at least a quarter of its size.

On 2026-12-23 eight public relays held 643 pairs of successive signed lists of one person, among 3,816 people. In 80 the later list was shorter:

| Lost | Pairs | Sizes |
| --- | --- | --- |
| 1 to 4 people | 60 | ordinary unfollowing |
| 5 or more, up to 17% | 8 | 888 to 743, 164 to 136, 638 to 573; most added people in the same step |
| 17% to 32% | 0 | |
| 32% or more | 12 | 690 to 8 in 76 seconds, 71 to 0, 752 to 174, 205 to 119, 450 to 308 |

- A quarter lies in the empty range. Every pair past it lost twenty people or more.
- Five people, because one or two unfollows are a quarter of a short list. A list of four that is wiped is not told.
- A relay keeps only one list a person, so these pairs can hide steps between, as can a device that was closed for a month.
- The size alone cannot tell a loss from a deliberate clear-out in another client. The notice therefore states the sizes and
  that another app or browser made the change, and never says that something is broken.

## Silence

- First load and slow relays: a list signed before this device first knew the account was already there.
- An older list never replaces a newer one.
- The reader's own edits here are recorded as known when signed. A napplet cannot shrink the list (`follow-list-smaller`).
- Records are per account, so switching compares nothing across accounts, and only the active account's drop is drawn.
- A list whole again, less than a drop below the size before, clears an untold drop by itself.
- Two Workers can be open across a release. Each compares its record with the saved one before it shows a drop: for the same
  list, one that was closed or was the reader's own edit in the other stays closed.
