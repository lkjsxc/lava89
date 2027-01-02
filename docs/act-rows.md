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
[Answering a zap](design.md#answering-a-zap)). Its row has Reply and "...", no reaction button
(owner Post 499585) and no Repost.

- A reply is an ordinary kind 1 reply (owner Post 434153, 2026-12-28: many clients do not support kind 1111, so by
  default lava89 writes as little of it as it can). This departs from NIP-10, which keeps kind 1 replies to kind 1.
  - `e` "root": the root of the zapped event's conversation, else the zapped event. `e` "reply": the receipt.
    A zapped reply is also named between the two, unmarked, so that opening it finds the answer.
  - For a zap of a person, or of an address that is not held, the receipt alone, as "root".
  - `p`: the zapper, and the zapped event's author unless that is the writer.
- A thread lists the answers to a zap under what was zapped, since the zap itself is no row there.
- Only a reply to somebody's comment (kind 1111) is still a comment: whoever wrote it reads that kind, and its
  conversation is found by NIP-22 tags. There is no setting. Comments on a zap by other clients are read as before.
- The interface starts no reaction to a zap. One that is already there can be added to or taken back from its chip in
  the zap's thread. It is kind 7 with `e` the receipt, `k` 9735 and `p` the zapper, not the wallet server that signed it.
- An unnamed or unconfirmed receipt is refused (`target-unavailable`): nobody known would receive the answer.

Check: `scripts/check-zap-acts.sh` (reply from the real Worker to a loopback relay, 390 and 1440 px).

## When the row runs out of room

Kept longest first (lead, 2026-12-03):

1. Controls and time never shrink.
2. The actor name: whole when it fits; at least 5em of rendered width otherwise. It has no minimum width of its own,
   so a short name leaves no gap.
3. " and 4 others" becomes a muted "+4".
4. " - your reaction" / " - your repost" becomes the reader's own reaction emoji (or the repost icon); it goes away
   when the row is narrower than 250px.
5. A zap keeps its amount, as a small zap mark and the number. Its two buttons
   leave room for the whole date of a zap from before today.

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
