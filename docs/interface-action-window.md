# Cancel window

## Purpose

Specify the local cancellation surface for signed actions.

## Appearance and behavior

The owner's December 4 design uses the existing snackbar position: the
foot of the tile the change was made in, above its tabs when they are at
the bottom. The notices stay in that tile while the reader goes on
elsewhere. Following the focus put them over the composer the reader had
turned to (owner Post 437836). If the tile is gone they stand at the foot
of the page. Neither they nor an ordinary toast cover a composer's button
row or its line about delivery: they rise above both. Show up to three notices, newest first. A notice from a
different account starts with that account's 16 px avatar, in every phase,
named in its title.

The action appears locally as soon as the Worker accepts it. A text
button says Undo in English. A separate, regular-weight countdown follows
the button in the secondary text color and includes a seconds unit.
Escape cancels the newest eligible action. A completed cancellation shows Cancelled
for two seconds. After the countdown the secondary text reads Sending; once a
relay holds the change it reads Saved on n relays (Saved when no count is known)
for three seconds (owner Post 258300: whether a follow applied and persisted
must be plain). After a publication fails, show Couldn't {verb} {target}, the
reason in full on the next line, and Close and Retry under the words. It stays
until pressed, or until the reader changes the same thing again: one follow
never shows as sending and as failed at once. No words are cut off. Ordinary toasts rise above the notices instead of under them.

The matched copy in both string tables uses `actionWindow.*`. A mute,
unmute, follow or unfollow names the person or target. The other notices
say Deleted your note, Unpinned or Removed from {list}.

The Worker starts signing and publication once the window expires or the
originating page hides or closes. A surviving Worker can finish a local
signer's publication after that page closes. A browser that terminates the
last Worker, or a signer that needs a reply from a closed page, can
interrupt delivery. The notice keeps the account selected at the time of
the action. Repeated changes to the same member in the window settle on
the last choice.

The window covers mutes, follows, note deletions, unpinning, bookmark
removal and signed emoji list removals. Existing confirmations stay in
front of the window. Reactions and reposts retain their own behavior.
