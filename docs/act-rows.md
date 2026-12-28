# Act rows

## Purpose

One line per act: mark, face, actor name, what follows the name, time, then Like, emoji, Repost and the act's menu ("...")
(`web/src/views/act-controls.ts`). Notifications, Activity, the act context line over a note, the repost line, an act
inside a nested card and each reactor in the reactors list use it.

- The row starts at the tile's edge (owner, 2026-12-03: start much further left): the mark is as wide as
  itself, not an avatar column, and what the act is about spans the row under it. The repost line and the act line
  over a note start at the note's edge too.
- The menu is last, right after Like, emoji and Repost (owner, 2026-12-03). It opens the act itself (the thread route
  takes kind 6, 7 and 16 ids), copies its `note1` link and id, and mutes who did it. It only reads, so it works signed
  out; a row without an exact id has it off like the others.
- Like sends the account's quick reaction (design.md, "Action row"), to the act's own id.

## Zaps

A named, provider-confirmed zap is an act too (owner Post 418302; what is offered and why:
[Answering a zap](design.md#answering-a-zap)). Its row has Reply where the others have Repost.

- A reply is a NIP-22 comment, kind 1111: NIP-10 forbids a kind 1 reply to any other kind.
  - Parent: `e` the receipt (with a relay hint and the receipt's signer), `k` 9735, `p` the zapper.
  - Root: `E` or `A`, `K` and `P` of the zapped event, so the answer sits in that note's conversation. For a zapped
    comment it is that comment's root; for a profile zap, or when the zapped event is not held, the receipt (`P` the zapper).
  - A reply to such a comment is a comment with the same root.
  - It is listed in the timelines and Activity and counted as an ordinary reply is.
- A reaction is kind 7 with `e` the receipt, `k` 9735 and `p` the zapper, not the wallet server that signed it.
- An unnamed or unconfirmed receipt is refused (`target-unavailable`): nobody known would receive the answer.

Check: `scripts/check-zap-acts.sh` (reply and reaction from the real Worker to a loopback relay, 390 and 1440 px).

## When the row runs out of room

Kept longest first (lead, 2026-12-03):

1. Controls and time never shrink.
2. The actor name: whole when it fits; at least 5em of rendered width otherwise. It has no minimum width of its own,
   so a short name leaves no gap.
3. " and 4 others" becomes a muted "+4".
4. " - your reaction" / " - your repost" becomes the reader's own reaction emoji (or the repost icon); it goes away
   when the row is narrower than 250px.
5. A zap keeps its amount, as a small zap mark and the number. Under 460px its heart (until it is on) and emoji
   fold into the "..." menu and Reply stays: a zap from before today shows its whole date, which with four buttons left the
   name 4px on a phone.

The row's own width decides (container query `arow`, not the viewport): the target mark under 520px, "+N" under 460px.
The repost line follows its view's width. The words stay in the mark's `title` and accessible name and in the row's
`title`. Words and marks are both drawn (`act-short.ts`, `ui/act-short.css`); CSS shows one.

Check: `scripts/check-act-row-names.sh` (390 and 1440 px, light and dark, English and Japanese).

## Times (owner, 2026-12-04)

Repost and reaction headings end with the action's time, before the act controls, using the post timestamp style.
A named repost line uses the named actor's own act. Grouped notifications and Following Activity show the newest act's time, with a Latest
tooltip naming that actor in the reader's language. Each opened actor
row retains its own time. The terminal post's header shows authorship time, not the action time. The existing
relative-time setting applies to headings, cards and lists; one visible-page clock refreshes relative labels
in place without rebuilding their rows. Times open the actor's Home at that exact moment through the same button as the post header. Day
separators and row ordering are unchanged.
