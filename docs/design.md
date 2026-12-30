# Design

## Purpose
How lava89 looks and behaves, as built in `web/`. This document and the owner's brief decide questions of look and feel; change it in the same change
as the code. Structure and commands are in [frontend.md](frontend.md).
## Character
A calm reading and writing tool that stays open all day beside other work. It is the same family as ytenrich: the same window manager, tab bars, menus,
launcher, workspaces and settings page, with lava89's own colours. When in doubt, do what ytenrich does.

- Text first. The content is the interface; a tab starts with its content: no
  heading repeating the tab title, no explanatory text. The one tab that explains is Welcome, a visitor's first
  (owner, 2026-12-12 Post 231358; [interface-welcome.md](interface-welcome.md)).
- Tiles meet at hairlines. Rounded corners are for things inside content
  (media 8px, quoted notes 8px, chips, buttons 6px) and for things that float.
- Nothing moves under the reader. Media boxes have their shape before they
  load, counts have fixed slots, a redraw keeps the row on screen where it was.
- A redraw never undoes the reader: what was unfolded, shown, chosen or sorted stays so, with the tab, across a reload.
- Shadows only under what floats: menus, pickers, commands, toasts.
- A field that has the keyboard is never rewritten or replaced by a redraw; half-typed text stays as typed.
- Relay text has no length limit; rows do. Where a shortened name, address or label still reads (note headers,
  context lines, notifications, account and channel rows, tabs, chips, cards, commands), it is one line cut with
  an ellipsis, each name on its own so the verb beside it stays, and the whole text is its tooltip. Where the whole
  matters (a profile, its About, note text) it wraps, anywhere if it must. Names are isolated from the text around
  them, so a right-to-left one keeps its order. A name is always one line: line breaks and blank padding in it become
  one space, and a name that draws nothing counts as none (Post 377484, 2026-12-24). Inside a sentence of the interface
  (a field's hint, a toast, a question, a menu item, "Followed by") it is cut to 28 columns, 14 kana or kanji, or to
  the short name its writer set apart with a break or padding (`shared/names.ts`: `saidName`, never `plainName`). A
  profile's heading folds past 80 columns behind Show more, as a paragraph there pushed the profile off a phone. On a
  short act row a zap says only its amount, so the name keeps its room. Where the reader acts on one of several people
  whose names a sentence cannot tell apart (their accounts, a mention), the end of the key follows it. Nothing pushes a time, an action or a close button out of view; the
  mock's `stress` world and `scripts/smoke-stress.ts` hold this at 1440 and 390.

## Custom tabs

New tab lists the usual views, Home first, so Enter on an empty filter opens it; My profile and My activity follow
Bookmarks, and one Napplets row (its hint is the saved count) follows Articles. The small utility tabs (Zaps, Follow
care, Follow packs, Trending, Calendars, Live, Badges, Check; owner Post 245043) come last under a quiet "Tools" / "ツール" label,
so each new tool leaves the everyday views where they were. Typed text gives one ranked list without the label. Napplet Home puts the filter first,
then the people and tag chips, with the paste field beside the filter from 680px of tile or below the chips on a
narrow tile. Sections use ordinary event rows in reading order. Narrow previews show three feed rows. Wide previews
show six cards in a grid, with a 320px minimum column, 12px gaps, and a 1px separator border with a 10px radius.
A card opens its exact post. The compact outlined Open button matches the action row height and opens the runner (outlined, as every card in a
list has one). A version line shows only a version the author declared, never a hash prefix. Saving sits in the event menu. The running tile
menu opens the same post and offers saving and copying its link. Limitations occupy a faint line above the content.
A kind-31890 link opens a standard read-only feed, with Copy link in its tile menu. Open custom feeds keep their tab
and reading position. See [Custom tabs](interface-custom-tabs.md) and [Napplets](interface-napplets.md).

## Hubs
The tab title names the hub. Inside each hub, underline scope tabs sit on the left of a compact header and one
filled action sits on the right. One search or filter field follows. An address field is present when opening an
address is a regular task. The front scope shows what people the reader follows wrote, reacted to, zapped or use,
then what the reader made, saved or drafted, then the open-ended list in its normal reading order, without the items a preview above already shows.

The two previews show up to four items on a wide tile, two on a medium tile and three stacked on a narrow tile.
See all switches to the matching scope. Tiles below 440px stack the cards. Between 440px and 820px, grid hubs
(Custom emoji and Napplets) use two columns. Wider grid hubs use up to four columns. List hubs (Articles and
Wallet activity) keep one column and center it at about 720px on wide tiles.

Items use the shared event renderer with the author, title, excerpt and actions. A grid card narrower than 360px
drops the author's address from its header so the name keeps its room. A saved item's Saved toggle shows as on
(tinted, with a check); pressing it unsaves. An item's metadata is one muted
line at timestamp size. A compact inline primary action matches the height of the action row. There is at most one
filled action per card. An empty section has one muted line; Articles' reacted-to preview leaves once it settles
empty, and the list heading under it goes too, as the scope tab already names the list. Signed-out readers can browse the open list. Their
personal sections are hidden, and an action that needs a key offers sign-in in place. Wallet's header has Receive
filled and Send outlined. Its balance replaces search once the wallet is available.

## Colour
The app icon uses the same dark lava lamp drawing in both themes, with two
floating blobs above the glowing pool from the napplet. The SVG fills the
square to its edges and supplies every icon size, including the browser favicon.
PWA maskable, Android adaptive and round, and Apple touch icons keep both floating
blobs within the area preserved by the launcher mask.
Apart from the warm brand mark and its chip, two colours carry meaning: indigo (`--accent`) is action and selection, vermilion (`--seal`) is news (unread, the new-notes
pill). Tokens live at the top of `web/src/ui/ui.css`. `--faint`, the weakest text, still reaches 4.5:1 on `--bg`. The theme follows the device or Settings.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--paper` | `#f4f3ee` | `#14161a` | Frame, tab bars, day dividers |
| `--bg` | `#fdfcf9` | `#1a1d21` | Tile content |
| `--raised` | `#ffffff` | `#21252a` | Menus, quoted notes, fields |
| `--hold` | `#eae8e0` | `#262a30` | The box of a picture that has not loaded |
| `--line`, `--sep` | `#e2e0d8`, `#cfcdc4` | `#2a2f35`, `#3a4048` | Hairlines; stronger rules and rails |
| `--fg` | `#1c1c1a` | `#e7e5df` | Text |
| `--muted` | `#55544f` | `#a9a8a2` | Secondary sentences, inactive tabs |
| `--faint` | `#706f69` | `#8c8b85` | Times, NIP-05, counts, icons at rest |
| `--accent`, `--wash` | `#27598c`, `#e3ebf3` | `#8fb4e3`, `#1f2c3b` | Links, active marks; their tint |
| `--seal` | `#d2432c` | `#ec6a4f` | Unread bar, new-notes pill |

## Type
- One system sans stack with the Japanese families named. No web fonts.
- Interface 13.5px / 1.45. Note text 15px / 1.6 (a setting); the focused note of a thread is 1.5px larger. Headers and context lines 12.5 to 13.5px.
- Editable controls use at least 16px text in every pointer mode. Keep them outside scaled bars so iOS can reveal a
  focused field at normal page zoom (owner, 2026-11-22). On iPhone and iPad WebKit the page never zooms: the viewport
  keeps `maximum-scale=1`, as focus zoom stayed enlarged and the owner prefers no zoom there (owner, 2026-11-29).
  Other devices keep pinch zoom.
  When iOS scrolls the page to lift a field above the keyboard, an open panel (the emoji picker) stays, and the page
  returns to the top after editing (owner, 2026-11-26).
  With the iPhone keyboard open, a floating panel with a field (commands, the emoji picker) moves up as a whole
  so its choices stay visible and tappable, however few; a list too long for the room scrolls in what is left
  (owner Post 231559, 2026-12-12).
- Names are 600; everything else regular. Numbers that change are tabular.
- Note text uses `line-break: strict`. Interface sentences break by phrase in Japanese (`word-break: auto-phrase`), never inside a word.

## The frame
- Bar, 38px (48px at the bottom): name, nine workspace chips, commands (`>_`), new note, account. The lava89 name and
  lava mark form a quiet warm chip in both themes; other controls retain their existing semantic colours.
  The name is a menu (Settings, Stats, Documentation, Install app). The relay count is off by default and opens Stats on All relays.
- On a phone (480px and narrower) the bar sits at the bottom edge by default (owner, 2026-12-02), within thumb reach:
  it is the frame's last row above the safe-area inset, tiles, toasts and the collapsed Post bar end above it, every
  control is 44px, and its menus rise from it. Settings, Layout: Bar position, puts it at the top or the bottom at any
  width; its default, "Bottom on a phone, top elsewhere", keeps wider screens on top. A bottom bar on a wider screen
  keeps its 38px controls (owner, Post 258471, 2026-12-14).
- Tile tab bars (owner, Post 258471, 2026-12-14): Settings, Layout: Tab bar position, is "Same as the bar" by default,
  so a phone starts with every row of tabs under its tile's content too; Top or Bottom sets them apart from the bar.
  Only rows move: a column of tabs stays at the tile's left and an upright folded strip stays upright. At the bottom
  the active edge is drawn on the tab's top, menus and the command field rise from the row, toasts rise clear of it, and an
  installed app keeps the frame's safe-area inset so no tab lies over the home indicator. Both choices are stored on
  the device only when they differ from the default and apply at once, without a reload.
- Offline (owner, 2026-11-29): the existing bar, never an extra row. A quiet Offline / No relay label sits in its
  free space before the commands button without moving the chips; on a phone a small mark beside the name takes its place.
  It appears after the browser is offline for 2 seconds, or no relay is connected for 10 seconds of a visible page while lava89 is
  trying at least one: a page that reads nothing, such as Welcome, says nothing.
  Hover for the full explanation in the ordinary popover. Pressing No relay opens All relays, and pressing Offline
  shows its explanation. The indicator leaves immediately on reconnection.
- Install app (owner, 2026-11-29): one entry in the name menu, absent in standalone or the native desktop shell.
  A browser install prompt is invoked only by pressing it; otherwise a small modal sheet explains the device's steps
  in the reader's language. On iPhone, use Safari's Share and Add to Home Screen. No banners or repeated prompts.
  The frame respects all four device safe-area insets; system theme colours follow the paper tokens.
  System share opens a blank or fresh Post with title, text and URL as plain text; it never sends a note. If signed
  out, the existing login-required line leads to Login and the incoming share goes with the reader's sign-in.
  Post and Notifications shortcuts open their existing views. External web links open outside the installed window.
- Signed in, the account is the active account's face (remembered on the
  device; read-only has a mark) and a menu of the reader's own: their row,
  which opens their profile, the other accounts, Accounts and Add account (Login). Signed out
  it is one filled button, "Sign in", which opens Login, and there is no new-note button.
- Whenever the account in use changes (the bar's menu, Accounts, a sign-in, a removal, another lava89 page), one
  toast says "Now using {name}" (owner Post 258300: a switch was hard to trust, and the workspace follows the
  account's own synced layout, so tabs can change with it). A refused switch says why; nothing is dropped silently.
- The account is pressed anywhere in the room around its face (34px; 40 by 38 on a touch screen), padding
  included; so are the people in its menu (rows of 36px) and the Accounts tab's names (44px; 52px on a touch screen).
  Each account card puts its actions on a line of their own under the name, inside the card, Remove at the far end.
- Menus from the bar's right end hang under their button, right edges together; the command field
  hangs from its button the same way, opened by a press or by its key (owner Post 418843), each kept 4px inside the
  window (owner, 2026-11-25).
- The bar's right end holds × (closes the tab in front), one commands button (`>_`) and Post, one size and rhythm, then the account (owner Posts 437314
  and 437356, 2026-12-28: one button that can do anything, not a plus beside a magnifier). A press opens the command field.
  A held tab or divider is let go by its button coming up, and the change then on screen stays. Losing the pointer's
  capture, the window losing focus or a cancelled mouse is not a release; a release the page was never told of lands
  what the last frame showed. Escape, a hidden page or the browser taking a touch over gives the change up
  (`wm/pointer-grab.ts`; owner Post 435328, 2026-12-28).
  Dragging the commands button, or New tab in a tile's menu, places a fresh tab in a strip, a tile or a split. Escape or
  releasing outside the tiles once its preview is gone cancels the grab. The pointer that grabbed first keeps it
  until the gesture ends.
- At phone width (owner, 2026-11-22, as ytenrich's masthead) the name stays and ×, commands, Post and the account stay at
  the right; under 400px the name is its mark alone (a 44px target) so the chips keep room for two; the chips narrow to 26px and their row gives up the room, scrolling sideways with a fade at a side that
  hides more.
- Tab bars are 1.2 times the interface scale by default. The active tab has
  an indigo underline; every tab shows its close button; middle click closes. On a phone (480px) no tab has its own:
  picking a tab cannot land on a ×.
  The top bar's × stands left of the commands button, in one row with Post, at every width (owner Post 442519;
  `wm/bar-close.ts`). It closes the tab in front of the tile in use, which its name and tooltip say, and never moves. With
  that tile folded it closes the only open tile's tab; with no tab to mean, or a lone New tab, it is switched off in
  its place. Reopen in "…" is the way back.
  The title and close button are separate controls. Enter or Space on a title
  selects the tab and gives its content the keyboard.
  Swipe a full bar to scroll its tabs, tap to select, or hold still for 400 ms to lift a tab and drag it. Mouse and pen drag on movement.
  Nothing in a tab is natively draggable, its face included: a long press lifts the tab, never the picture (Post 293051).
  The dragged tab and its drop marks are above every tile border and bar; a preview's border lies inside its tile (Post 357107).
  A release lands where the preview shows (owner, 2026-12-09); a release point within 12px of it does not move it,
  unless the preview showed no drop or the tab's own place: a release that crossed into a target in that frame lands there.
  A release on no tile (a quick flick carried past an edge into the bar, a divider or off the window) keeps the drop the
  last frame showed; once a frame shows no preview, nothing drops.
  The wheel scrolls the tabs too. A horizontal row fades toward hidden tabs and its buttons stay in place (owner, 2026-11-22).
  Selecting a tab brings it into view. The default width is 95px before the tab scale. Set it to 0 to fit titles.
  Long titles end in an ellipsis and the tooltip shows the whole title. On a phone a full bar narrows every tab alike, to 88px, before it scrolls.
  Marks (owner, Post 258380, 2026-12-14): a tile under 520px wide (the rail's threshold) whose row would give each tab
  less than 88px (or the tab width, when set narrower) shows every tab as its mark: the kind's icon, the person's face,
  else the title's first letter, 32px wide. The title stays the tooltip and accessible name. The tab in front keeps
  its close button and a wash behind its indigo edge, so the marks never shift under the pointer; middle click closes
  any. The choice counts room and tabs, not drawn widths, so it never flickers. Wider tiles keep titles and scroll.
- A tile's bar starts with "…" (its menu: New tab, Maximize and Collapse (Restore tile and Expand when on), Vertical
  tabs, the tab's own items, reopen, close tile) at every width; the head was too cramped for zoom icons (owner, Post
  244263, 2026-12-13). Only while a tile is maximized or collapsed does one indigo icon follow "…", undoing that state,
  so the way back stays one press and the state shows. New tab is not a button in the head.
  "Vertical tabs" (checked when on) turns that tile's tabs into a 168px column at its left (owner, 2026-12-02): the buttons on its first line,
  one tab per line under them, titles cut by an ellipsis, the close glyph on hover or focus, the active tab marked by
  an indigo edge; dragging reorders within it and drops between tiles as in a row. A tile under 520px wide shows a 44px
  rail where each tab is its mark (its title is the tooltip). It is saved with the layout and touches no other tile.
  Maximize and collapse (owner, 2026-11-22): from either state the other menu item acts at once.
  Maximized, the tile fills the workspace alone. The others keep their tabs and state behind it. Choose Restore tile in
  the menu or use the indigo head button, Escape or `Alt+Shift+F` to restore it. Collapsed, the tile is its bar alone and its siblings take its room:
  in a column a bar of tab titles, in a row an upright strip whose titles read downwards (the fold arrows turn with
  it). Its indigo icon or Expand tile, a press on the bar or a tab, or a tab dropped or opened into it opens it again, and
  Maximize tile fills the workspace with it at once. A lone tile offers neither; the last open tile of a split cannot collapse. A handle beside a collapsed tile moves the nearest open tiles,
  and the collapsed one keeps its share for when it opens. While a tile is maximized, a tab brought forward in
  another (commands, tile keys, a reopen) maximizes that tile instead, and a split shows every tile again. Both
  states are layout: saved, shared by browser tabs on the workspace, kept through a reload, cleared by a reset.
- The tile that keys go to is marked; `Alt+Shift` chords move between tabs
  and tiles, reopen (the closed-tab list survives a reload) and open. `X`
  closes the tab in front. `O` opens the command field at the bar's button: open tabs,
  then what a new tab could be; Enter goes there. An empty query omits kinds already open in this tile and ends with the
  New tab page. Typed words also find commands (`wm/commands.ts`): the current tile's menu, closing its tab, the theme,
  the other accounts and workspaces. `>` first, or the button beside the field, lists commands alone; what cannot be done now
  is left out, and a command's key shows at the right except on touch.
  Double-clicking or double-tapping the empty space after the last tab, or below the last tab in a column,
  opens New tab in that tile when its tabs fit. A single press leaves the current tab and focus in place.
  Keyboard activation of the unmarked space sends focus to the tile's active tab. (owner, 2026-12-05)
  The field also finds the tabs of the other workspaces, marked with their number.
  People found while it is open, and other late results, join the list where the reader scrolled it; only typing
  and the arrows move the list (owner Post 258017, 2026-12-14).
  The New tab page lists each kind once, Documentation among them; a page of it
  (Shortcuts, Terms) comes up once its name is typed. A title that is the typed
  text, or starts with it, goes before a word found in a description.
  With a coarse primary pointer, opening New tab leaves the filter unfocused. Tapping
  the filter still focuses it. The New tab shortcut focuses the filter on every device,
  and a fine primary pointer also focuses it when New tab opens.
  `N` goes to the Post tab that is open (a setting: always a new one).
- Menus and panels close on outside press, Escape, a reader's scroll (a wheel or a drag) and after choosing. The press
  that closes a menu does not also open the row under it; a button under it still works. A list that moves by itself, as
  posts arrive or a picture settles, closes nothing (owner Post 435251). A note's or act's three-dot menu and its emoji
  picker follow the exact row through redraws and reading-position corrections, keeping the keyboard focus; if the row
  leaves the list, the menu closes and the picker stays. An emoji's own pop-up opened by a tap or a key stays too.
  No close buttons on menus. Shortcuts are a page of Documentation, in the platform's names.
  Documentation ends in a chapter, "Nostr, explained": eleven short parts (nostr-what to nostr-more) for a reader
  who never learned Nostr. Each states only what lava89 does.
  Documentation also has "Guide to every feature" (owner, 2026-12-09): one part per area (`GUIDE_PARTS` in
  `web/src/shared/guide-parts.ts`; tabs, posting, sounds, push, accounts, wallet, offline and so on), written in
  Japanese and English, then "Every setting", drawn from the settings schema with each setting's label, description and
  default. The public Getting started page carries the same parts. `web/tests/guide.test.ts` fails when a setting has no
  description or a section of Settings is not named in some part, so the guide grows with the app.
- Messages say what failed and what the reader can do next (owner, 2026-12-09): which post, that it was kept and can
  be retried, and the relay's or server's own reason when there is one (`web/src/views/failure-words.ts`). Raw error
  codes are never shown.
- Opening a note or a person opens a tab in the same tile, right after the current one, in front. Shift-click splits, middle click opens behind.
  Nothing opens in another tile by itself, and nothing takes the place of the tab being read: closing an opened
  tab brings back the one it came from (owner, 2026-11-22). The note or article a tab already shows is not a press
  target: a press on its words, pictures or margins opens nothing; its links, names, hashtags and cards open what they
  name, and a press that ends a selection opens nothing (owner Post 195876, 2026-12-10). Choosing a note, article,
  person, hashtag or channel that already has a tab opens it again in a new tab, as any open does (bringing the
  open tab forward shipped in v0.4.148 and was withdrawn: owner Post 198021). A press opens at once, and the second
  click of a mouse double-click opens nothing more (instant opens win; lead, 2026-12-10); a tap always opens. Only a selection made by
  the press itself stops it; one left over from before does not.
- Incoming note, profile and address paths open a Thread or Profile tab, then
  return the address bar to `/`. An invalid path keeps the workspace as it was
  and shows one toast.
- The default layout, also what a reset gives: Home at the left (lkjsxc's Home behind it: the people the maker of
  lava89 follows, in Global's old place), in the middle Documentation open at what lava89 is, in front of
  Notifications, and at the right Post over Accounts and Settings in equal halves; widths 40/30/30. Under 1200px
  the middle tile joins the lower right one. Under 760px at first open (a phone; owner, 2026-11-22) one tile holds
  the rest over Post collapsed to its bar at the bottom (60/40 once opened), and there is no Notifications tab: the
  reader's Home starts with notifications flowing in (its filter's Notifications: Show; that narrows nothing, so
  it neither marks the filter as set nor goes with Clear). Views respond to their tile (container queries).
- Workspaces 2 through 9 start on New tab. A saved workspace 2 moves to New tab when it still has the former
  Global and Bookmarks preset, with Global in front and no saved edits or closed tabs.
- Phone Post (owner Claude, 2026-12-02; width under 760px): pressing the folded Post bar, its tab, or the top bar's Post
  opens the composer as a full-screen layer over the workspace (a 0.2s rise and fade, none under reduced motion): a
  44px head with a back chevron ("Back (the draft stays)") and the composer under it. It is the Post tab's own view,
  so the draft is the tab's. It closes itself when the first relay accepts the note and returns to where the reader
  was (focus goes back to what had it); Escape or the chevron closes it and keeps the draft. Its height follows
  `visualViewport` except on iPhone and iPad while the keyboard is open (owner, 2026-12-04): the workspace and Post
  layer keep their full size. The keyboard covers the bottom; the focused editor scrolls into the visible area and
  its action row stays above the keyboard. Dismissal restores the previous scroll position and removes the inset.
  Maximize still opens the tile as before; wide screens keep the Post tab as it is.
- On a phone, opening Post from the top bar or with the compose key remembers the tab in front. The first
  accepting relay brings that tab back at its saved scroll position and puts the keyboard away. Post stays open
  with its other drafts. A missing origin or leaving the composer cancels the return. Waiting and failed posts stay put.
- Posts, rows and menus carry what a reader does, not what a developer checks (owner Post 196288, 2026-12-10:
  unneeded buttons such as the copy of the send log). Diagnostics live in one quiet place, Settings › About: Version,
  whose Copy for a report adds reload evidence and the send log (`post-timing.ts`) of this session's last five posts to the version line.
  So the composer, its outbox and Home drafts have no send-log button; the room kept in a Home draft for the note's
  action row stays empty. A note's … menu has Open as JSON (the signed event and its ID, with Copy JSON) but no Copy
  event ID; a reaction, repost or zap row's … has neither. A Relay tab copies its address from the head only.
- A "…" never opens a single choice: that choice is the button itself, or it goes when the row already has it
  (2026-12-10, after Post 196288; `web/scripts/check-menus.ts`). A direct message has Reply and Copy text; a
  conversation head has Add a person (off, saying why, at 32 people). A reaction or repost drawn as a row, an unnamed
  zap, and an act without an exact id have no "…" for Timeline around this: their time opens it. A "…" that
  holds one item only in an unusual state (a profile's on an engine before contract 24 without a petname) and the
  composer's Edit when empty, which asks before it replaces a draft, stay.
- A saved arrangement is the reader's until they reset it (Settings: Layout); one never rearranged takes up a
  new default once.
  Reset closes the tabs the default lacks the ordinary way, so what they held
  waits in the closed tabs (as one batch, which later closes do not push out),
  and offers Undo until a tab is opened or closed. Reset every layout does the
  same in every workspace. A device with no room to keep those tabs keeps the
  layout and says so. It touches layout only.
- A list fills its tile. Only media, single form controls and prose pages keep a measure of their own.

## Signed out, and accounts
- A visitor's layout is their own and starts as one tile holding only Welcome, at every size (owner, Posts 235477
  and 244309); a reader's starts on Home, Documentation and Accounts. Welcome, whose
  content and words Gemini chose (Post 235477), says lava89 is a decentralized social network, with Create account,
  Sign in (both open Login), three timelines to read without an account (lkjsxc's, fiatjaf's, Global) and three cards,
  on Nostr, on keys and on using lava89, the keys card with Open Login beside its Documentation button; nothing on it moves (Post 235504; [interface-welcome.md](interface-welcome.md)). Its foot opens
  Documentation, which says the rest, and Settings. Signing in shows the reader's own layout and closes the tab that signed in; signing out shows the
  visitor's again.
- Login and Accounts are separate tabs (owner Post 258300, 2026-12-14). Login ([interface-login.md](interface-login.md))
  is the one sign-in surface, designed fresh: a short head, then a card "I have an account" with every way in
  (browser extension, the field for an nsec, ncryptsec, npub or bunker address, never behind a disclosure (owner,
  2026-11-29), and Signer app once the engine offers it), each under its name and one line, and a card "New to Nostr?"
  with Create; side by side from 700px of tile, stacked with full-width buttons on a phone. Signed in, its head says as
  whom, so a sign-in there adds an account; once that account is in use, Accounts comes forward and Login closes.
- Accounts is the accounts on this device: a head ("Accounts on this device", Add account, one line on what the account
  in use does), then one card per account. The one in use says "In use" and has an indigo edge; another offers "Use
  this account" (a press on its name switches too); each offers its profile. Every action sits inside its card, on a
  line under the name that wraps within it, Remove at the far end (owner: buttons stay inside the account's area).
  With no account it says so and offers Sign in. On a touch phone, Open signer app is the primary action, with Show QR and Copy link
  beside it. Desktop shows the QR and Copy link directly. A short caption below the QR names signer apps that can
  scan it. The muted waiting line offers Cancel and changes to a timeout line with Retry after five minutes.
  A paired signer appears as an ordinary remote account.
- Keys: the field never echoes, is emptied the moment it is sent, and what
  was typed appears nowhere. A secret key is shown only in the "Back up key"
  box of a local account, covered until "Show" and again when the page is
  hidden. A created account opens on that box. An engine that cannot hand
  a key back is not asked to create one.
- The "Back up key" box (owner, 2026-12-02; Claude) is kind to a new account: the key part is open from the start, with
  no outer "Show the unprotected key" toggle, under one calm line (this key is the account, keep it somewhere safe).
  The covered field with Show and Copy is unchanged. A password is a quiet text button below ("Protect with a
  password") that opens its form; the form is closed until asked and never shown large first.
- There is no Create account page (owner, 2026-12-02 23:46). A new account is made from Login's "Create a new
  account", which brings Accounts forward on the Back up key box. Saved and synced layouts drop tabs
  that name the removed page. If the workspace empties, it opens New tab.
- Every way in says what it waits for and, on failure, what happened and what
  to do, in one line under what was pressed; the keyboard returns to it.
- An account with a local key uses the inline [key removal confirmation](interface-keys.md#k6-remove-a-local-key).
  A signer app connection has a short inline confirmation. Extension and public-key accounts go with Undo.
- A reader who cannot write sees it before pressing anything, and no press does nothing. Signed out (owner,
  2026-11-29), Post stays in its place drawn off; one calm line under the composer's bar says posting needs a sign-in
  and that what is written stays, and ends in Sign in; a press on Post or the send key says it again in a toast with
  Sign in. Signing in carries the visitor's unsent Post into the reader's own (a blank Post, or a new one; one with a picture still uploading is not blank). Actions
  that publish are drawn off (those without a count are not drawn: a
  visitor never had them) and Follow is off. Signed in with only a public key (owner, 2026-11-28), everything stays
  in its place, drawn off: Post, Attach, every note action, the menu's Mute, Pin and Delete, Follow, Join, New
  channel, Edit profile. One calm line under the composer's bar says why and what to do ("You are signed in with a
  public key only, so you cannot post. Sign in with a key or a signer to post."; a reply and a channel message say
  their own verb) and ends in Change sign-in, which opens Login. Messages and the message relay setting carry the
  same line. A press on anything drawn off says the reason in a toast that leads the same way. A locked key is drawn
  the same and its toast offers Unlock. An account's own list, signed out, shows Sign in in place of an empty line.
- Old messages (NIP-04) (owner, 2026-12-02: DMs are NIP-17 only, old history stays readable): a quiet row under the
  Messages search (clock, name, "Read-only", chevron), shown only on an engine with protocol 26. It opens a room list
  and a room as ordinary tabs. Both are read-only: no editor, reply, seen marking, unread or "old format" tag, and one
  plain note says why and that some messages may be missing. The room is opened by its key, never by its people.
## A note
- Avatar circle (36px, a setting) in its own column; header line with name,
  NIP-05 with a tick when verified, and the time right-aligned. A person's face in a note or people list
  opens the profile, as the name does. Small, list and channel faces use one centred
  square still of at most 160px, without enlarging smaller sources. The letter disc holds while loading or on failure.
  Original-image fallbacks may animate in ordinary motion. Under reduced motion a fallback is drawn once into a
  face-sized canvas without pixel readback or storage; a known uniform still keeps the letter with no original request.
  A picture this session has drawn never falls back to the letter: mounted faces keep it through scrolling,
  redraws and tab switches, and the next rows are asked for ahead of the scroll. [Avatars](avatars.md).
- A long name never widens what holds it: it is cut with an ellipsis (whole in its tooltip) while buttons, times and
  payment addresses beside it stay. Only a profile's own header wraps: the name folds behind Show more, and the NIP-05
  address takes up to three lines, because its domain is at the end.
- A note that names its client says so by its time: "via {name}" in `--faint`, 12px, on the same line, the first
  thing in the header to give way and not drawn under 340px of tile ([interface-client.md](interface-client.md)).
  The name is relay text, drawn as text and bounded. With a handler address it is a button: a press asks once and
  shows the verified app's name and site, or that it could not be verified; nothing navigates by itself.
- A person whose name has not arrived is shown by a short npub, never by
  hex. When the name comes the header line is redrawn and the face's initial
  updates in place. Text, folds and loaded pictures stay. Tab titles follow.
- Absolute times under day separators say `HH:mm` when the note and divider share a local day; cross-day reposts retain the original date. Elsewhere older rows include the full date; every time tooltip has the full date and time. Relative time applies in every feed and is off by default.
- Above the header, in `--faint`: who reposted. The words follow the name at any width; a short name leaves its room at the
  line's end, not inside the sentence. A line of words alone (a kind, Pinned, a channel) starts where the name below does.
- Replies (owner, 2026-12-02: show what a reply answers in timelines and notifications). Outside a thread a reply
  carries its direct parent above it as a threaded pair, as X, Misskey and nostter do: the parent in the same avatar
  column (full-size face, name, time, at most three lines of text in `--muted`, its pictures small, a mark for quotes,
  its warning's reason instead of its text and a mark instead of its pictures), joined by the thread's 2px `--sep` line from 4px below the parent face to
  4px above the reply face. Timeline rows have 17px top and 12px bottom padding, with 22px below a parent's text;
  pairs stay closer than adjacent rows (owner, 2026-12-04). Unsigned Home rows reserve the same padding and action
  height. Compact contexts and thread rows keep their spacing. The shared avatar column and line say "this answers that" without a label and keep the parent
  readable at a glance; a box would read as a quote. A press on the parent opens it; a press on its name opens the
  profile. One parent only: the parent never shows its own. A parent that is not here is one calm `.ctx` line in the
  same place, never an empty box: loading "Loading replied-to note…" / 「返信先のノートを読み込んでいます…」,
  missing "Replying to a note not found" / 「返信先のノートが見つかりません」, muted "Replying to a muted note" /
  「ミュートしたノートへの返信です」, deleted, expired, error "Couldn't load the replied-to note"; loading, missing, muted and
  error carry Open / 「開く」 (a muted parent opens to its thread, where its usual Show is). In a thread the parent
  is already in view and nothing is added.
- Quiet references (owner Post 258113, 2026-12-14): a replied-to parent and the compact card of the note a reaction or
  repost is on keep their subdued look and end their head with Reply, Repost and ⋯ as the act line's small 22px
  buttons in `--faint`, without counts (40 by 32px on a touch screen, with the line's height kept). They act on the
  referenced note's own id, never on the reaction or repost that brought it into view; ⋯ is the note's own menu and
  also offers Bookmark and Zap. Their pictures are the note's own boxes at a 120px height (`.refmedia`), with the same
  sensitive cover and release; in a list they wait in its four-slot image lane with the note's own pictures, and a
  video without a poster waits for a press (`preload=none`). A repost or reaction pressed on a reference is drawn as
  pending on that note at once, as on a note's own line, so the opposite press undoes it; it is held per account.
- Attribution with two or more actors (reposts, reactions, zaps, notifications, "followed by"; owner brief, lead,
  2026-12-02; owner Claude) never joins names: one name and a count. English "Alice and 1 other" / "Alice and 3
  others"; Japanese counts everyone, 「alice ら2人」 / 「alice ら4人」: 「ほか3人」 can mean three in all or three more, and
  beside all three faces it read as wrong (owner Post 435328); the short "+3" is the same in both. The name is the most recent actor the reader follows
  (`Author.followed`), else the most recent. One actor reads as before. The count includes actors not sent (`others`).
- Text with each quote and address card where it was written (Embedded posts below), media after the last words
  (one picture keeps its ratio up to the media height; two to four share a grid). Article cards show two lines each
  of title and summary, then the author, with a cached cover up to 2:1 and 120px high. Other addresses show their
  kind where it says something (below), title and author face and name. Loading holds the card's place. Settled cards fit their content and preserve the reading
  anchor. An unavailable item uses the same one-sentence card as an unavailable quoted note.
  A press opens the item in its tab, or in njump for kinds without a dedicated view.
  A further quote is a link line. Inline references say the title, or the known author, or the short id. Their tooltip
  keeps the full Nostr URI.
- Embedded posts (owner, 2026-12-02 23:58 JST: show the post itself, not "Post · name"; 2026-12-03 05:12 JST: quotes
  do not all go to the end). A body reads in order (`shared/reading-order.ts`): a note's quote written in its text
  carries `Quote.place` (the segment index it stood before) and a reference the engine could resolve
  (`ReferenceSegment.quote`) is the quote card, the same family and press. The card stands
  where the post was written and its link leaves the words, inside a sentence too, so a post is never said twice
  (owner Post 370888). Marks left on the line stay before the card; an empty pair of brackets goes. A profile named
  in a sentence stays a word of it. Only where no card is drawn does a short link stay, after a small quote mark: the
  author's name and first words (28 characters, or "Picture"; an address says its title). A quote with no place (a q tag
  alone, a repost's target) follows the words. The note's pictures keep one grid after its last words. Named posts have no count limit; a post is drawn once per body, never beside a quote card the note already has.
  Offscreen cards keep the loading card in place and draw near the viewport; folded content waits until shown. Looking: the quote's quiet card, at least as high as
  the smallest settled card, so nothing below moves up. Deleted, missing or unanswered: one line at its place, "Post
  unavailable" / 「投稿を表示できません」 with the reference's own words as its accessible name and tooltip.
  Muted authors keep the quote's muted line.
- A reference never says a kind word with a name ("Note · Mina", "Article · Mina"; owner, 2026-12-03 04:59 JST). Before
  its target is known it says whose it is, "Mina: …", else its own short id (`note1abcdefg…wxyz`). Address cards say
  their kind only where a press opens something other than a post (napplet, custom feed, emoji set, list, calendar,
  live, community); an article is its cover, title and author.
  A card inside another card is a preview: face, name, time, words and pictures, with no action row (Post 370888); its
  link leaves the words above it, or becomes a plain "…" inside a sentence, and so does a post named again beside its card.
  A quote's words end without the blank lines a link or picture left. A
  reference that has actions (a reply's parent, an act's target) moves them to a second line before its name shrinks away.
  Quote tails (`nextRef`), profile text and direct messages keep the short link only. The default height limit is 16 note line heights across text, media, quotes and link cards.
  Long bodies fade over their last visible lines above Show more; Show less folds them again. Quote text fades
  after six lines. A content warning covers until pressed. An unavailable quoted note is one quiet sentence.
- Until it arrives, the short npub is muted at weight 500. The name that replaces it fades in once (0.24s, from
  0.35 opacity) in every tile drawing it then; later redraws and reduced motion draw it plainly. Each tile lays out
  and paints alone (`contain: layout paint style`), so a row arriving in one tile never re-lays out its neighbours.
- Bare web links show the whole host without `www.`, then up to 32 characters of path, query and fragment, with an ellipsis when cut.
  The label reads valid UTF-8 escapes as text except spaces, controls and `/?#&=%+`. It drops the trailing slash, empty query or fragment,
  `utm_*`, `fbclid`, `gclid`, `igsh`, `igshid`, `si`, `ref_src`, and `s` and `t` on X and Twitter. The destination and tooltip keep the original.
  Links wrap anywhere. A bare URL ends before surrounding non-ASCII text or closing punctuation. A full path component with a valid
  NIP-19 public reference opens as a mention, quote or address.
  A bare note1, nevent1 or naddr1 (no `nostr:`) is not a quote (owner Post 434032): the whole string stays as its author wrote it and is a
  link that opens the post, with no card, name or quote mark. Only `nostr:` (NIP-27), a q tag or a web link to the post draws a card. A bare person is a mention.
  A leading @ is part of a person mention. Markdown links with an author label keep that label.
- Links have up to two distinct 88px cards below text and media, at most 560px wide, aligned with the text, in link order, in the
  quoted-note surface: raised, hairline, 8px corners. Loading reserves the same
  height on hold with the host; failure, timeout or no title closes the slot using the reading anchor. Failed answers reserve nothing for their cache time. Pictures are 120x88
  (88x88 below 440px of tile), cover, absent when unknown. Site is faint 12.5px;
  title 600, two lines; muted description two lines, omitted for two-line titles.
  One accessible link opens a browser tab with noopener; no players or frames.
  A link to a post on X (x.com or twitter.com) whose preview carries `post` draws as a post card instead: author (face, name,
  handle), the full text with its links, up to four pictures in one 16:9 frame (one picture keeps its own shape, 3:4 to 2.4:1)
  with a play mark on a video poster, one nested quote, the time and a source mark (none on an X post, owner Post 392976: the whole card is its link). The card grows with its content, is not
  cut by Show more, and its source link stretches over it, so a tap, a click or Enter opens the original; author, text and quote
  links open their own addresses. Loading is a grey skeleton; partial is text only,
  with a quiet row that says a picture or video is on X when the text names one (X's `pic.twitter.com` address is never read out, a `t.co` one is a link); unavailable and restricted are one sentence
  and the source mark. The card is provider-shaped (X, Bluesky, Mastodon, YouTube, niconico, Vimeo). Pictures
  and link cards load by themselves; sound, a video's playback and content marked sensitive wait for a press.
  An X post whose picture X keeps to itself loads X's official frame by itself (owner Post 392969, 2026-12-25; sandboxed, `credentialless`
  where the browser knows it, no script in our page) from one and a half screens away, and gives it up four screens away or with its tab.
  The words stay in the post's expected room until X has drawn it; then the frame stands alone, without our border and source mark (owner
  Post 392976). On screen the room never changes: a taller post fades out with Show more until it is pressed or passed. X learns the
  reader's address, so Settings, "Load posts from X" turns it off and a button on each card loads it. A post X does not show keeps its
  words, says so and offers the button; after 12s without any answer other cards ask nothing for five minutes or until the network returns.
  A YouTube video link (`watch?v=`, `youtu.be/`, `shorts/`, `live/`, `embed/`, `m.`/`music.` hosts, `t=`/`start=`) draws a
  video card from YouTube's oEmbed (owner Post 346460): the poster first in 16:9 (a Short keeps a tall 320px frame) with
  a play mark, the title in 600, the channel quiet beside the source mark; it opens the canonical page, start time kept.
  A niconico (`watch/sm…`, `nico.ms/`) or Vimeo video draws the same card, and a Bluesky post the same card as an X post.
  Loading is a poster-shaped skeleton; a removed or private video says "This video can't be shown here."
  Cards count toward the note's height. Covered notes fetch nothing until opened. Link
  previews are on by default, off with data saver, and disclose the service.
- A press on a picture opens the note's pictures as a new tab right after the one being read, in the same tile;
  Escape or the tab's × closes it and brings that tab back where it was. A picture handles like a map (owner,
  2026-11-22): a finger or the mouse drags it and a release carries it on, slowing down; two fingers pinch about
  where they are while they move it; the wheel zooms about the pointer; a double tap or double click goes closer, or
  back to the whole picture, about that point (a single click does nothing). Jumps in scale slide in 220ms. The
  percentage in its bar is a handle, a pill with a grip: held and slid right or up it zooms twice as close per 100px
  about the middle, left or down away, without an end (slid again, it goes on), so one finger zooms; a press fits or
  goes closer. The scale runs from a 32px picture to 256 times its size; let go within 5% of the fit, it fits.
  From four screen pixels per picture pixel the pixels show as they are.
- A picture's box has its final size before the file loads, tinted `--hold`
  (the note's dimensions, otherwise 3:2). A picture of unknown size only ever makes the box smaller: a narrower one
  keeps the height, a wider one takes its own height, whole and without bands, and the reading place is held. Only
  a strip wider than 8:1 keeps an 8:1 box. A picture posted here carries its size. A file that cannot
  be had leaves its box with the host's name; a custom emoji, its code.
- Action row in `--faint` at rest: reply, repost (menu: repost, quote),
  reaction, zap in four equal slots with their counts, then pick an emoji, bookmark and more on the same rhythm, at least 44px apart where the row has 400px. At 440px of tile or less the bookmark folds into the
  menu (a set one shows as a mark by the time). At 330px or less the zap folds too. Beside the 44px rail on touch, the row
  can use some of the avatar gutter to keep room for its buttons and counts.
- Packed timelines (owner Post 438365, 2026-12-28): Settings, Notes has two switches, both on by default. "Buttons
  under notes" off leaves only "…", at the end of the name's line and of each act line; its menu starts with every
  button the row is not showing and its count, a set bookmark is the mark by the time, and the keys still work. Rows then close up to
  8px above and below, 12px under a parent's text (`ui/dense.css`). "Reactions on notes" off removes the chip row, and
  the heart (or its menu item) carries the total. The note a thread was opened on keeps both, so nothing is out of reach.
- The reply count is the note's direct replies; replies to those replies count on their own rows
  (owner Post 293288, 2026-12-16).
- The reaction slot sends the account's quick reaction (owner, 2026-12-03: 「リアクションのボタンがlike以外にも設定でき
  るようにしてほしい」): the heart by default, or any emoji or custom emoji the picker offers, chosen in Settings, Notes:
  Reaction button (per account, on this device; layout sync does not carry it) or by holding the button (a right click
  with a mouse), with Undo on the toast. Another than the heart is drawn in its slot, grey at rest and whole once it is
  the reader's own; pressed again it is taken back. Act rows use the same choice ([act-rows.md](act-rows.md)).
  Reaction chips sit under the row. When chips are drawn the heart has no number; otherwise it carries the total. A trailing `+` means an observed relay limit, never a count still arriving.
- Who reacted and reposted (owner Claude, 2026-12-02; owner Posts 346460, 353056, 353255, 353268, 353282, 2026-12-22):
  one list of people behind one disclosure button at the start of the chip row (24px round, outlined, a fold mark,
  34px on touch; `aria-expanded`). Its name says what it opens: who reacted, who reposted, or both. The panel (at most
  520px wide) starts with the reposters, then the people of each reaction together, newest first.
  - One person per line: what they did (the repost icon or their emoji, a custom one as its picture), a 16px face, a
    quiet name, xN when repeated, the act controls and the short time at the right end (the full time is the tooltip).
    The marks share one column as wide as the widest, so faces line up. The name is cut first. A press on the rest of
    the line opens the profile. Lines are 26px, 40px on a phone or touch; a phone folds React, Emoji and Repost
    into the line's "...". The keyboard stops at the first emoji of a kind only.
  - No reactions, and a "reposted by" line above the note: no chip row. The words "reposted" of that line are a button
    with a fold mark that opens the reposters under it (`.repost-panel`), drawn the same way.
  - No reactions and no such line (in a thread, say): the disclosure carries the repost icon and count beside its fold
    mark. Without the mark it looks the same as the Repost button above it. It never reposts.
  - Collapsed it costs nothing: no watch, the cached counts only. Open it watches only the counted lists, 10 people a
    page each, with `fetch:true`; "More people" / `people.more` pages every list that has `next` with `fetch:false`. A
    quiet "Loading..." line while pending; "No reactions or reposts found yet." when all settle empty. Closing, hiding or
    scrolling the note away releases the watches. Readable signed out; absent only without an activity channel.
- Phone notifications (owner Claude, 2026-12-09; under 760px): inside a notification's note, the repost line keeps
  only its ⋯, and that menu then starts with React, Emoji and Repost on the repost itself, above its usual items. Its
  header row, the note's actions and every wider screen keep the full act controls.
- Reaction details by tap (owner Claude, 2026-12-03): a short tap or click on the emoji of a reaction mark (note chip,
  reactor group, act chip, notification and Activity marks) opens the shared popover and runs nothing else; a second
  press or Escape closes it. On a chip the emoji (padded to a finger on touch) is the details and the count and rest
  of the chip is the reaction. Keyboard: a chip shows details on focus; a focusable mark opens them with Enter or
  Space. Text-only reactions show their text already. Names and mentions in text keep hover, focus and long press.
- Translate (owner, 2026-12-09) in the note's "..." menu puts the translation under the body in a `--sep`-ruled
  block with one `--faint` line saying what happened; on this device only ([interface-translate.md](interface-translate.md)).
  A downloadable model is asked for in that block (size, source, notes stay here) and fetched only on Download, with
  its percentage and Cancel in the same line; Settings, Reading, lists stored models with an inline-asked Remove.
- A `+` or empty reaction is a like: drawn and counted as the heart. `-` is 👎.
- On is indigo. Keyboard selection is a wash with an indigo bar at the
  left; unread is a vermilion bar at the left. Both bars are a background layer of the row, so they snap with the
  row's own box and hairline and span exactly the row at any fractional height or scroll offset (an inset shadow
  snapped on its own and stood a pixel out on a phone; owner, 2026-11-29).
- The media tab moves between a note's files in place (2026-12-02; owner Claude, after the owner's 「タブを消して次の
  つけてってしなきゃいけない」): round 40px arrows (44px for a finger) on the stage's left and right edges, "2 / 4" in a
  pill at its top, both a dark glass over the picture in either theme; the arrow keys, PageUp/PageDown and a sideways
  flick on a fitted picture do the same. No arrow past either end; a single file draws none. Once a shown picture has
  loaded, one neighbour each side is fetched at low priority and let go with the view. The bar keeps the caption,
  zoom handle, original and copy.
- Delete a file from its server (2026-12-02; owner Claude, from the owner's request to delete one's own pictures from
  "…"): an entry above Delete in the note's "…" menu, red, only on a note of the account active now that has a file a
  host could delete (an entry that can only fail is not drawn); off, saying why, while that account cannot sign. One
  sheet in the install-sheet face: with several files a square picture of each with its host (one no host can delete
  is greyed with its reason), then "Delete this file from {host}?" with the picture and four plain facts (only this
  file on that host; the signed note stays and may show a broken picture; other copies are untouched; the same file
  elsewhere on that host goes too, and it cannot be undone), Cancel holding the keyboard. The answer names the host:
  only the host's own success reads "Deleted from {host}" with a check; not found, refused, unsupported, asked to
  wait, not signed, not sent (account), account changed and no answer each say what is known and that nothing (or
  perhaps nothing) was deleted, with the HTTP code when there is one.
- Polls (owner Post 438020, 2026-12-28): a kind 1068 is a post like any other, in the same lists and with the same
  actions, a reply included. Its options stand under the words in the author's order, one box each: the label, then how
  many people chose it and their share, with a bar of that share in `--wash` behind. The reader's own vote has a check
  and an `--accent` border. The line below says how many voted, whether several choices are allowed, and when it ends or
  ended. Until a relay has answered for the votes nothing is said about them; "No votes yet" is said only after one has.
  A new vote moves the numbers and bars without redrawing the post.
- Voting (2026-12-28): on its own row an open poll's boxes are buttons, led by a circle for one choice or a square for
  several. A vote is public and cannot be taken back, only changed, so pressing a box only picks it: the line below then
  says that votes are public and offers "Vote" or "Change vote", in room kept for it so nothing moves. Pressing the pick
  again leaves the vote as it stood. The numbers move once a relay has accepted the vote; if none does, the pick stays
  marked to try again. Inside a quote, and once it has ended, a poll is only read (`web/src/views/poll-vote.ts`).
## Lists
- New notes are always loaded into the feed as they arrive, after a reload too. At the top they slide in from above (0.22s, none under reduced motion) and the list stays at the top (on a page nobody has touched for five seconds, arrivals are gathered for up to a second first, so an idle page stays light). Anywhere else they are inserted above while the reading position holds (the anchor note keeps its place on screen); the pill counts the unread notes above, scrolling up reaches them with no click, and pressing the pill goes to the top (at once when the arrivals are already drawn above). A row selected by the keyboard holds the list too. The feed keeps its bounded window: when more arrive above than the window holds, the pill says so, and pressing it reloads the head.
- A list in use at its top holds still (owner Post 435262, 2026-12-28): while a cursor moves over it or for 3s after, a
  finger is down, a pop-up is open, words in it are typed or selected, or sound plays in it, arrivals wait above and the
  pill counts them. Once the reader has let go it glides back up to them, unless they scrolled elsewhere meanwhile
  (`web/src/views/feed-flow.ts`, `web/scripts/check-arrivals-browser.mjs`).
- Something arriving never takes what the reader holds in a list: the focused control, the caret, the selected words and
  an open list of who reacted survive a row drawn anew or moved (`web/src/shared/keep-reader.ts`), and the marked
  person in the @ list stays marked when an answer reorders it (owner Post 435251).
- Keyboard steps (j/k and Up/Down) put the selected row's top a quarter down the visible list, without smoothing or padding.
  At the scroll limits, the native position wins; a pointer selection does not scroll (owner, 2026-12-04).
- The reading position is an anchor note plus offset: it survives reload,
  another tile width, a moved or reopened tab, late media. While rows change, the screen holds the edge nearest the
  top of the tile (the first row's top, the bottom of one of its quote slots, or the next row's top), so a late card,
  quote, picture or name inside a row mostly scrolled away never moves what is read below it; at another width the
  first row's top rules again, since every row wraps anew; one owner keeps it.
  While the reader moves the list (a finger on it, or a scroll in the last 150ms), nothing writes the scroll, so a
  fling coasts on (owner, 2026-11-25). Anchor corrections move the filter and rows together. The new-notes pill (30px lower where a tile meets an iPhone's status bar, whose soft edge would fade it) and
  time rail stay pinned, and the shift goes into the scroll once the list rests (owner, 2026-11-26).
- For 0.4s after rows move under the finger (a reaction, an arrival at the top, a row that grows), a tap on a moved
  note, notification, or one of its controls is ignored. The reply form remains usable while it grows (owner, 2026-11-26).
  A mouse or pen click gets 0.25s while its cursor rests over the tile where it was when the rows moved; a cursor moved
  since, or off the tile when they moved, was aimed at the new places (owner, 2026-12-12, Post 234032);
  an ignored press sends nothing, so a reaction meant for another note never goes out (Post 234231).
  A press that begins before the rows move and ends after them, on anything but what it began on, is ignored too:
  a finger's tap would land on the note that slid under it (Post 234231).
  The emoji picker follows the same rule for a redraw the reader did not ask for (a set or Frequently used arriving):
  a press in that moment on a cell whose spot showed something else does nothing; the reader's own redraws are aimed.
  When the tile changes width, the feed tracks the new positions for the next tap.
- A thread ([interface-thread.md](interface-thread.md)) opens on its focused note about a third down the tile, with
  what it answers in view above it, whole, its text 1.5px larger, untinted; the reply field is under it. The notes it
  answers are above, compact (two lines and the action row, one height) and joined by a rail that ends in a stub on
  the focus; more than three fold behind one row. Reply anywhere (a list, Notifications, a profile, R) opens the
  note's thread in the same tile with the keyboard in that field; nothing opens a separate reply screen.
  Replies read as a conversation: one step in at most, quiet elbows in `--sep`, whom a reply answers above its
  header when its line does not say it, branches past three folded. Thread times carry the date (date alone under 340px). A note still
  looked for, or not found, holds the room of the note it would be; skeletons hold the focus and first replies.
- A profile's header (banner, bio, counts, "Follows you") scrolls away with
  the notes. The npub copies on click. A count is shown once it is known;
  until then the label stands alone and still opens the list. The 76px profile-header face uses the original
  image in ordinary motion and the still path under reduced motion; a custom 72px list face uses the 160px still.
  A loaded profile face or banner and a channel header face open their original in a media tab, with Shift
  splitting and Ctrl/Cmd or middle click opening the browser link. Placeholders and editor previews are inert
  ([interface-profile.md](interface-profile.md#p4-open-header-pictures)).
- Profile pins use the ordinary note face and a quiet Pinned context line in a separate section below the kind
  tabs. Its thin separator and bounded Previous/Next links add no colour or floating control. It scrolls with
  the header; chronology and its rail keep their own positions ([P3](interface-profile.md#p3-pinned-notes)).
- The reader's own header, when that account can publish, offers Edit profile: a tab after the profile with a live
  preview (banner, face, name), the picture and banner as an address or an upload, then the other fields; Save
  closes it, a failure stays in words under the buttons ([interface-profile.md](interface-profile.md)).
- A list keeps what was read (up to 800 rows): nothing vanishes above and
  the scrollbar keeps its span. A list in time order has a time rail
  instead: it spans the notes available to read by rank, as a native scrollbar
  would, so busy weeks keep their room over a few short old posts; a quiet month stays reachable and empty time
  takes none. An isolated stretch of sparse old notes shares a short end band, with every note still reachable.
  A 6x32px accent grip in the rightmost 16px marks the reading place, with 4px beyond it at both ends. On touch it is
  grabbed anywhere in 48x64px to the screen edge, held where it stands; beside it the notes keep their taps and swipes (owner, 2026-11-29).
  It appears with the first dated row at the share scrolled, beside provisional marks from the loaded rows. The counted rank map and its marks take over as counts arrive.
  Hover and hold highlight it. On a tile of 340px or more, the right-aligned ruler starts at local years.
  A gutter separates the labels from ticks on the grip axis. Each labelled span shows its next unit when
  the rank map gives it room, from months and days through hours, quarter hours and five minutes. Rounder boundaries are darker (owner, 2026-11-27) and larger (owner, 2026-11-28):
  labels and their ticks mix `--fg` into `--paper` on one ladder, 50% for :05 up 3.5% a rank to 92% for years,
  through :10, :15/:45, :30, hours, 06/18, 12, midnight, days, the 11th/21st, the 1st, quarter months and January.
  On the wide rail, label text grows on the same ladder, 9px for :05 up 0.25px a rank to 12px for years, on one 12px line.
  Years are also 600, the current year in text colour. Finer ticks can stand without a label. While held, a short column around the pointer shows one finer
  unit with the reading time still beside the grip. A fine pointer draws a `--sep` line and the time under it.
  Pressed or dragged it goes to that time (near a label, to that period's newest note); while the rows load the grip
  waits there, dimmed, and nothing is left on the rail (owner Post 233956); `[` and `]` step a day, Backspace returns
  ([interface-time.md](interface-time.md) C2, C3). The tile's own width decides the rail from the first frame.
  From 520px it takes 56px. From 340px to under 520px it takes 44px, with 10.5px labels at rest and the same vertical
  spacing. Labels wider than the 28px beside the grip are omitted whole. Below 340px it takes 16px, with years on hover
  or hold. Link-card pictures and the folded action row also follow the tile width. An eligible view keeps the track
  while empty and shows its grip, marks and scroll-share navigation
  as soon as it has dated rows. Partial, late or unexpected data can delay exact counts and ordinal seeks.
  Views outside the supported scope keep a 14px scrollbar with a slim thumb that widens under the pointer.
- Home and other merged chronological lists end at the time their expected
  sources have reached. The rail ends at the same place. Older notes appear
  in order as pages arrive, with the usual quiet loading end in the meantime.
  A source at its end or without a page answer after four seconds releases its hold.
- Nothing floats over the notes while a list scrolls (owner, 2026-12-05): no date and time beside the thumb, the
  rail's grip or the pointer. The rail's marks say where the reader is ([interface-time.md](interface-time.md) C1).
- Filters are saved with the tab. The filter row (like the notification
  toggles and the settings search) is the first row of the content: it
  scrolls away, never floats. "Show filter row" and "Hide filter row" in the tile's "…" menu are the tab's own choice, saved
  with it (owner Post 438297). A tab without one follows the setting Reading: Filter row, which starts as hidden on a
  phone (480px) and shown elsewhere: the row is used now and then, and a phone's first screen goes to notes. A row that
  leaves something out is always drawn, so there the item reads "Clear filter and hide its row". One query field
  whose placeholder shows what can be typed (words, from:, has:image), a
  period with two optional edges, people to keep, notifications flowing in; own Clear. An unchanged query keeps results and reading position.
  Dates include the entire local day at either edge. An explicit time includes that second and is saved as a Unix second.
  The text fields accept common date forms and relative days, with optional hours, minutes and seconds.
  The calendar button opens a desktop popover or a phone sheet with a day grid and an optional clock.
  Escape and an outside press discard picker edits. A missing local time during a clock change is refused.
  A repeated local time chooses its earlier instant.
- Search (owner Post 436891) is one typed line, and that line is the only state; the grammar is in [search-line.md](search-line.md).
  Under it stands a chip for each condition, in words, with the person's face and name even where the line holds an npub.
  Plain words get no chip, since the field shows them. A dashed chip leaves something out. Pressing a chip offers only,
  leave out and remove. One quiet line under the chips says what was not understood, that nobody has that name, or that
  only the newest notes can be looked through. It never comments on the piece being typed, never turns red and never
  blocks. Filter opens the panel: people, kind, what a note holds, language, tags and period. A choice goes from any to
  only to left out, and changes only its own piece of the line. Older tabs and links carry their controls into the line.
- A profile lists by kind under its header: Posts, Replies, Reposts, Reactions, Media, Articles, Lists, All, Relays, Zaps and Napplets. Posts always includes reposts (owner, 2026-11-28). A comment (kind 1111) answers something, so it is under Replies, and it goes wherever a reply goes: Home, Global, search, hashtags, Activity and the reply counts (owner Post 433960). `thread::parent` is the one rule for what a post answers, also for a first reply that names its parent as `root` alone. Choices wrap in order, up to four visible rows; a taller bar scrolls vertically and passes scroll at its end to the feed.
  Only a top or bottom edge with hidden rows fades by 12px.
  The selected tab is revealed on mount or selection; header replacements and returning to a hidden tab preserve the reader's vertical bar position.
  Relays show public read/write markers; Zaps split received and publicly attributed sent receipts; Napplets show published and publicly bookmarked manifests.
  Pins appear only on Posts, with a single 24px status line while unresolved and no space when absent.
  Left/Right and Home/End move focus in order; Enter or Space selects.
  Public lists use the generic face until N5; authored act rows have no action row or reaction chips until S6 defines their targets. A press anywhere on a notification opens it.
  Notification toggles cover reactions, replies/mentions, reposts and zaps.
- Notifications show their source in full (owner, 2026-12-02). A reaction, repost or zap: the sentence as before,
  then the note it is about drawn exactly as the timeline draws it (same size, media, counters, its own reply parent),
  edge to edge under the sentence with no box. A reply, mention or quote is the event itself, an ordinary note: a
  reply with its parent above it as under Replies (from `note.replyTo`, else from a `reference` of kind reply;
  exactly the same layout as Home, including face, text, and spacing; owner, 2026-12-03), a
  quote with its quoted card inside. A zap of an article or another public event that is not a note shows that
  event as the compact reference card (an article: its title), from the exact `zap` context link. A zap sent to the
  reader's profile is about no event, so no card is waited for (owner Post 352180); one quiet line says so, "For the
  profile" / 「プロフィールへのザップ」, or the row would look like a post that failed to show (owner Post 422653). A zapped event that is not here yet is the context line every view uses: looking for it,
  then not found or no relay answered, with Open. A source that is not here keeps the older excerpt if there is
  one, else the placeholder "Note not loaded yet" / 「ノートをまだ読み込めていません」 with "Open by id" / 「IDで開く」;
  never an empty row. A direct act on a quote note keeps its full source and first quote card; the wrapper does not spend
  the note's quote depth. Only an excerpt fallback uses the muted Quote label when the target has no own text.
  Deeper quotes end with the existing cut or cycle line. The repost attribution and its controls appear once,
  in the notification header. A loading quote reserves the height of a loaded quote with one line of text.
- Activity (「アクティビティ」, owner Claude, 2026-12-02): an ordinary tab kind on the New tab page, listing what the
  people you follow did, newest activity first. One row per target note, with distinct actors and the latest kind of act: a type mark at the row's edge ([act-rows.md](act-rows.md))
  (heart or the reaction's emoji, repost, zap, reply, quote), the sentence "Alice and 2 others reposted" /
  「alice ら3人がリポスト」 (one name, `ctx.other(s)`, a verb: reacted, reposted, zapped, replied, quoted /
  がリアクション, がリポスト, がザップ, が返信, が引用), the time at the right. The row is a notification's act row
  (owner Post 258132, 2026-12-14: Activity follows the newer Notifications drawing; `act-frame.ts`): up to three faces,
  the newest act's controls, and under it what the act is about as the timeline draws it, edge to edge. A reaction,
  repost or zap shows the note itself (a repost row's own line is the only repost attribution); a reply or quote shows
  the followed person's own post, with the note it answers above it or the note it quotes inside; an act on an act
  keeps its act card. A press elsewhere on the row opens what it is about. The same scrolling, reading anchor, fresh marker and time rail as Home; older windows request finite
  time-bounded relay pages as needed, with no fixed date cutoff. Signed out, loading and empty use ordinary feed states.
  Reads are released when the tab goes behind another.
- The Channels tab (NIP-28): joined ones first, a rule, the others by
  latest message; a name/address field saves drafts at once. Enter waits for matching
  results. Joined rows show a vermilion unread count; others offer Join.
- A channel is a feed, newest first. Its head and the composer under it are
  the first row and scroll away: the newest end of a chat is its top here.
  The field is free at once. Pending and failed messages stay below it, with
  Retry, Edit and discard for failures, preserving attachments across reload. Elsewhere a message says `# name` above it.
- What the engine cannot serve (protocol below 3; channels: 4) is not drawn.
- Loading, empty, failed and end-of-list are one quiet centred line (a thread holds skeletons instead).
- A profile offers its owner's Home: the notes of the people they follow, as a tab of its own. Their public mutes
  apply there with distinct hidden reasons and the same Why/Show/Hide; these reasons offer no reader mute settings.
- A note's time and Timeline around this in its menu open that Home around the note's moment ([interface-moment.md](interface-moment.md)): a tab of its
  own, `name yyyy/mm/dd hh:mm`, with no live head and no filter row. A moment line where the time falls carries the
  author's face, the time, the follow list's own date and "From this device only" while that is true; each end says
  its own state. The text of a note still opens its thread.

## Link hints

F marks visible pointer targets in reading order, or only those in the topmost menu,
dialog or popover. Shift+F uses the target's Shift-click action. A short label uses
one, two or three letters, and pressing its complete label runs the target's own
action. Backspace erases a letter. Escape, a press, scrolling, a resize, a change
of tile, tab or workspace, and window blur dismiss the hints. Editable fields, IME
composition and the media viewer keep their keys.

The indigo pills sit inside their tiles and below toasts. In a matching pill, typed
letters fade to 45 percent. Feedback on the target uses the selection wash for
160 ms, with no flash under reduced motion. The Documentation shortcuts section
explains how built-in hints coexist with Vimium.

## Writing and acting
- The composer is the Post tab: text at note size, who is posting (a button
  that switches accounts), content warning, emoji, media, Post. A primary button that cannot
  act yet is neutral. Sending and failed drafts stay below the field; failed Edit swaps keep both drafts.
  Reopened tabs restore drafts; fresh tabs start empty. A picture shows from the moment it is chosen; pressed, it opens
  full size in a media tab, as in a note (owner, 2026-11-26). Hidden composers release mention lookups.
- A still picture in a draft (JPEG, PNG or WebP; not a GIF or an animated one, which would lose their motion) has an
  Edit pill over its lower left corner (owner Post 294140, 2026-12-16: edit before uploading, done well). It never
  holds up the upload, which starts when the file is chosen. The editor is a floating sheet on a wide screen and
  the whole screen on a phone: Cancel, the title and Done at the top; the picture on a neutral dark stage, which is
  the same in both themes; under it the crop shapes (Free, Original, Square, 4:5, 16:9) and Rotate left, Flip and
  Reset, with the copy's pixel size at the right. Outside the crop is dimmed; its corners are brackets and its edges
  short bars, each holding a wider area than it draws (44px or more by touch); thirds show while it is held. A
  finger or the mouse drags the inside to move it and a corner or edge to resize it; arrow keys move it and Shift
  with arrows resizes it; Enter is Done and Escape is Cancel. These are the edits people make before posting in
  the editors of X, Bluesky, Telegram and Signal (crop to a shape, a quarter turn, a mirrored selfie); drawing,
  filters and blurring are left out. Done replaces the picture with the edited copy, which uploads in its place;
  the chosen file stays unchanged on the device, and Edit reopens on it with the last edit, so a second edit never
  degrades the first. Done with nothing changed keeps the upload. A picture whose upload removed its place says
  "No location" under its server (docs/media-uploads.md#location).
- A typed or pasted profile address (owner, 2026-12-04) keeps its exact text
  and sends no recipient tag by default. Under the editor a quiet row carries
  a 20px face, the name or short address, and "link only" with an inline
  Mention text button. When selected the status reads "will be notified" in
  the normal text colour and the button reads "Don't mention". Only the name
  truncates; the button has a 44px hit area and follows the status by 12px.
  The @ picker keeps its selected-person chips. Selections persist with drafts.
- In any Post tile the action bar (account, warning, emoji, attach, Post) stays at the bottom of the visible tile
  while the text scrolls above it, so a short tile never cuts Post off (owner Claude, 2026-12-02). Status lines
  (sending, relays) read above the bar.
- Pin and Unpin in a note's menu ask first (mis-tap guard; owner Claude, 2026-12-02), in the install sheet's face:
  "Pin this note to your profile?" [Pin] [Cancel] / 「このノートをプロフィールにピン留めしますか？」
  [ピン留め] [キャンセル]; Unpin: "Unpin this note from your profile?" / 「このノートのピン留めを外しますか？」.
  Cancel has the focus; a signed-out or key-less press asks nothing and only says why. Pin is offered on the
  reader's own kind-1 notes (not replies in channels or articles).
- Quote (the repost menu) writes in the Post tab, never over what is being read: an open Post tab holding nothing
  takes the quote; otherwise a new Post tab opens right after the read tab, in its tile. The keyboard goes into the
  field. The quoted note is a card under the field and the media, in the quoted-note surface: face, name, time, its
  first four lines (or its warning) and a media count, × in its corner to drop it. A quote needs no text to post.
- A view that sends the reader to one Settings entry (Choose relays in Messages, Edit relays, a hidden note's reason)
  goes to the Settings tab already open in the workspace, its search cleared, at that entry; only with none open
  does a Settings tab open right after the tab it came from. A second Settings is opened only on purpose (split).
- The content warning is a muted outline triangle in the composer's bar when off. When on, the triangle sits
  on a solid accent square, and a dashed row above the text shows the Content warning label, an optional reason,
  and a remove button. The row keeps the inline reply bar visible. The note goes out with the warning even if
  the reason is empty, and while it sends Home shows the reader's cover. Post, thread replies and channels share it.
- @ in any composer (Post, the field under a thread's focus, Quote, a channel) opens one person picker at the caret, or
  above it when there is more room there. A bare @ offers the answered note's author, its thread's people, then follows;
  a name, NIP-05 address or npub narrows or finds one. Arrows with Enter or Tab, or a tap, choose; Escape closes. No match
  is one quiet line and Enter stays a new line. Chosen people are chips under the field, and a waiting or failed draft
  already shows them as the links the published note will have.
- Sent appears on the first accepting relay answer, about a second after the signature whenever one write relay is healthy. A relay's
  read rate limit or reconnect backoff does not hold a post (owner, 2026-11-28). Only accepting replies add to its count, including replies that arrive
  before the action settles. The composer lists at most five refused or unanswered relays and points to the remaining count. If saving the signed note
  for delivery has to retry, the composer shows Retrying, as it does after an unanswered delivery attempt. The same event resumes on reconnect,
  network return, tab return and reload. A failed post has one Retry button, on the retained draft in Home or below
  the composer if no Home tile is visible. During an active retry the row shows the
  attempt number. A hard relay refusal stays stopped until the reader retries. Retry uses the retained signed event
  when available. Edit and Remove remain available.
- A draft's files stand in one row of 64px pictures under the text, scrolling sideways (at most eight), so the field keeps
  its room however many there are (owner Post 442473, 2026-12-28; `compose-media.css`). One line under a picture says how
  its upload goes, then where it is or that its place was left out.
- A file that did not upload keeps its place and size there, outlined in red. Under the row one line per reason (owner Post
  463361, 2026-12-30) says how many files, which server and why, with Retry and Use another server for all of them at once.
  Another server is a menu that starts the upload when chosen: the reader's servers, then known ones under "Not in your
  server list", never the one that just failed. It is absent where a server is not the cause (signer, offline, a file that
  could not be read); a file over 20 MB offers only Remove. No server is named before the engine has tried it.
- Pressing Post leaves the caret in the field. On a touch screen a tap puts the keyboard away; the send key keeps the caret (owner, 2026-11-25).
  With uploads underway, the draft stays in the composer with a wait line and Cancel until every attachment is ready (owner, 2026-11-27).
  Editing cancels the wait. An upload failure or removal stops the post and keeps the draft. Otherwise posting empties the field and shows the pending draft.
- When posting begins, the retained draft appears in the visible Home, or below the composer if no Home tile is visible. Home shows the
  Posting mark and the room of an action row. Posting (投稿中) holds until the note is signed, since nothing has left the browser yet; Sending
  (送信中) starts with the signature. An extension follows P2 (looking and approval after one second, Cancel while awaiting approval); a remote signer
  still waiting after ten seconds gets its own mark. Refused or failed
  signing keeps the draft with Retry, Edit and discard. The signed note takes the draft's place, by its draft key and then its exact id, without moving it; one post is one row.
- A send that failed before leaving (a cancelled signature, a refusal) is said once on the kept draft beside its
  Retry, Edit and Remove. A status line breaks Japanese between phrases, so no syllable stands alone on its last line.
- A signed note appears locally in Home, the author's profile and its thread with the existing Sending mark. At the head it follows the live list.
  While reading farther down, the new-notes pill counts arrivals above the held row and says "Your note" with an up arrow
  when the newest above is the reader's own. Pressing the pill returns to the top. The same row shows its time after confirmation, or remains marked unconfirmed.
- `@` and letters offer people under the caret: follows first; Enter takes one.
- One emoji picker serves the composer, reactions and messages ([interface-emoji.md](interface-emoji.md)): search
  and tone, categories, then frequently used, the custom tab (own list and sets) and the Unicode categories. Its strip at the foot
  describes the pointer, keyboard or finger in a fixed space that takes no press. Emoji use a colour emoji font before any text font.
- Frequently used merges device choices with the selected account's newest own reactions, including a public-key reader (owner,
  2026-11-26; [E8](interface-emoji-own.md)). The latest choice leads, then age-weighted frequency; two rows keep exact custom source,
  code and picture identities. Opening draws at once; the finite background lookup refreshes after ten minutes. Device choices remain
  for composer-only emoji and a signed-out reader. Closing or switching accounts releases the lookup.
- Any emoji has a small descriptive popover. A custom emoji adds Add to my emoji and, when its signed tag names a set, Add set.
  Its actions accept a pointer or keyboard. Down from the originating control enters them; Tab does so only from a standalone
  focused custom emoji. Names, mentions, reaction buttons and excerpts keep their normal Tab order, so collecting does not interrupt
  navigation between primary controls. Escape returns to the origin; hover never takes a key from another field. Unicode popovers
  remain inert; outside presses, scrolling and blur close either kind.
- Selecting a reaction or repost updates its pressed state and count at once,
  with a pending mark until the engine answers. Publishing is immediate by default.
  Pressed again before that answer, it shows taken back at once and the deletion is sent once the first is
  accepted (nothing is sent if it was refused); pressing a third time forgets the take-back. A double click is
  one press. (2026-12-10: such a press used to be dropped; `web/scripts/check-post-row-ui.mjs` "quick".)
  The Notes setting beside Reaction button offers the existing Undo toast for
  eight seconds before sending. Undo discards the action, and publication failure
  rolls back the mark and count. Hiding the page leaves the timer running. Closing or
  reloading the page discards a held action because the engine transport closes.
  Removing a bookmark, a mute or a relay offers Undo.
- Errors are said in words, in a toast, in the reader's language. The longer the words, the longer it stays (2 to 8 s).
## Zaps

- The zap slot on a note and the button beside Follow open a Zap tab in the
  same tile, right after the current tab and in front. Shift-click splits and
  middle click opens behind. A second press for the same target brings its
  open Zap tab forward. Closing it returns to the source tab with its place
  and unfolded notes intact. Tab search finds it by name. It needs a target
  first, so the New tab page leaves it out.
- The tab is named "Zap · {name}". It starts with the note in the quoted-note
  surface, or the person's face, name and lightning address for a profile.
  There is no repeated title. The recipient line, split shares and amounts
  follow in the thread's reading column. Pick 21, 100, 500, 1k, 5k or 10k sats
  or enter another amount. The device remembers the last amount used, starting
  at 100 sats. A one-line comment follows when the provider accepts comments,
  cut to the shortest limit of the recipients. The connected wallet is named
  beside the payment controls when one is present.
- The button says "Zap 500 sats". It stays neutral with one line why when the
  recipient has no lightning address, the wallet server did not answer, or
  the reader needs to sign in. A failed lookup offers Retry. The zap slot
  keeps its place. Only pressing the button confirms the amount and starts
  signing. A payment cannot be undone.
- Zap signs with the same marks as posting and offers Cancel while preparing.
  An unpaid invoice is always offered first. A connected or browser wallet
  can pay only after a separate press. A touch phone shows Open wallet,
  Show QR and Copy invoice. Desktop
  shows a 240px code and Copy invoice. The quiet waiting line keeps the amount
  beside the time left, followed by Invoice expired and New invoice. A new invoice keeps the
  amount and comment, and a late receipt for the one it replaced still counts, also after a reload. Split
  invoices are handled in turn ("1 of 2").
- A wallet reply says "Paid 500 sats, waiting for the receipt". The provider's
  receipt for this request turns the line indigo, "Zapped 500 sats". The note's
  count rises in its own tab and the Zap tab stays open. The foot lists the
  reader's zaps first, newest first within each group, with face, name, amount
  and comment. A hidden payer says Anonymous. It shows the newest 32; a quiet
  Show older zaps link under them adds the next 32 until none are left, and a
  failed page says so on the same link, which tries again. The slot is indigo on a note the
  reader has zapped. The plus mark still means incomplete evidence.
- Reload keeps the tab, amount and comment. An unexpired unpaid invoice that
  was offered for manual payment can be opened or copied again. Otherwise the
  amount step returns. Reload and redraw never sign or pay an invoice.
- Settings has Wallet. Paste a Nostr Wallet Connect address in a covered field
  that clears on send. The Worker holds the secret beside the account keys.
  Once connected the entry shows the wallet name, its balance when allowed and
  Disconnect. One wallet serves each account.

## Zaps tab

- New tab and the command field offer Zaps (ザップ): confirmed zaps as relays deliver them, newest on top, in the ordinary feed, so
  arrivals above the reader only raise the pill and the row being read stays put (Lists). Owner, 2026-12-13, Post 245043.
- The head is the hub header: Everyone, Following, Me as underline scope tabs on the left, and on the right the total
  of the listed zaps in muted tabular figures ("12 zaps · 123,401 sats"). A visitor sees only Everyone.
- Under it one line ranks who received the most sats among the listed zaps (Most zapped, 受け取り上位): a faint rank,
  a 16px face, the name cut on its own and the sats in muted figures, up to five, as many as fit the width; a person
  who would not fit whole is left out rather than cut. Ties go to more zaps, then to the most recent. A press opens the
  profile. The line changes only when a place, sum or face changes, and it covers the loaded rows, never all of Nostr.
- One faint line then says what is listed: only zaps the recipient's own wallet server confirmed are counted,
  and its receipt is not proof of payment. When some of the latest receipts are unconfirmed it ends with
  "· Unconfirmed among the latest receipts: 37" (its tooltip: of the latest receipts for this view, not checked yet or
  not signed by that server). Under Everyone and Following these are never rows: a row would show a
  claimed amount nobody vouched for, and the total and Most zapped read the rows.
- A row is a ledger line. The amount leads in a right-aligned column of tabular figures with "sats" small under it; from
  10,000 sats the figure takes the accent. A confirmed row carries no mark. In Me and on a profile a zap whose
  wallet server could not be asked has a muted figure and "Unverified" / 「未確認」 under it, as beside the amount in
  Notifications; its tooltip says why, and it has no controls and no part in a total. Beside it: payer face and
  name, a faint chevron, recipient face and name,
  each name cut on its own, and the time at the end of that line. An anonymous or private payer is a muted italic word.
- The public comment follows in body text and wraps. What was zapped follows as the reference card a reply, repost or
  quote uses, with the same states (looking for it, not found, deleted) and controls; a zap of a person says "For the
  profile" instead. One function draws both for Notifications, the Zaps tab and a profile's Zaps (`zap-subject.ts`;
  owner Post 422653). In a tile of 440px or less the card takes the whole row, under the amount.
- A named zap ends with its own controls (next section): on the line of words, or on a line under the card.
- Checks and limits are in [zap-flow.md](zap-flow.md).

## Answering a zap

Owner Post 418302 (2026-12-27): a zap can be answered as a note can. The words of a zap are the zapper's, though a wallet
server signs the receipt, so every answer goes to the zapper. The same controls stand on a zap in Notifications,
Activity, the Zaps tab and a profile's Zaps, and under the zap in its own thread.

| Action | Offered | Where, or why not |
| --- | --- | --- |
| Reply | yes | in Repost's place; opens the zap's thread with the field ready ([tags](act-rows.md#zaps)) |
| React, emoji | yes | as on a reaction or repost; in "…" on a narrow row, until the heart is on |
| Repost, quote | no | other clients show a receipt as a bare event |
| Zap back | yes | in "…", to the zapper's profile; a zap of the receipt would pay the wallet server |
| Open profile | yes | the face and the name, as everywhere; no second button |
| Copy link | yes | in "…"; no raw ID (owner Post 196288) |
| Mute | yes | in "…", the zapper |

- The heart and the emoji stay in the columns they have on every act row. In the zap's own thread Reply leads, as on a
  post, with a post's button size, and the reactions are chips under it, so an emoji picked there can be taken back.
- "…" also opens the zap itself (not in its own thread) and its moment, as on other acts. The reader's own zap offers
  neither a zap nor a mute of themselves.
- An anonymous or private zap has no controls: nobody is named to receive an answer.
- The zap's thread shows the amount and words as the zapper's post, then what was zapped under it (a zap of a profile
  names the person after the amount), then the answers.
- A profile's Zaps use the Zaps tab's row. Received ones leave out the recipient; sent ones name both, as the controls
  answer the sender.
- A line at the foot of the payment form has no buttons: a press opens the zap, where the controls are.
- An answer to the reader's own zap arrives in Notifications as a reply, and a reaction there says "your zap".

## Posting rhythm

- A profile's More menu opens Posting rhythm (投稿リズム) after the profile: when the person posts, as a weekday by hour
  map of their latest loaded events (owner Post 245043). A centred column of at most 680px; Posts / Replies / All in the
  profile kind row's look at the top.
- The head line names the busiest hour and day (label muted, value 600), or says why it cannot: still asking, nothing
  came, too few to mean much (under 20), or nothing stands out (more than two places tie).
- The map is one hue: the accent mixed into the page in four equal steps of the busiest cell over a `--hold` empty
  cell, 2px corners, 2px gaps (1.5px on a narrow tile). Hour labels every three hours, faint day totals at the row ends,
  one muted bar per hour under it, and a Fewer / More key at the right. Counts are in tooltips, never in the cells.
- One faint sentence says how many were counted, over which local days, and in which time zone; the window is never
  called the person's history. Include older widens it by 200 up to 800. Details in
  [interface-profile.md](interface-profile.md#p5-posting-rhythm).

## Check tab

- New tab and the command field offer Check (確認), owner Post 245043, utility tab 2: what a NIP-05 name, a Lightning
  address, a post or a key resolves to, in plain words. It is a tool the reader opens; nothing about it appears on
  posts or in menus (Post 196288). One centred column like the list hubs, up to 720px.
- Under the hub's underline tabs (Name, Lightning, Post, Person) one 16px field and one filled button. A pasted
  npub, nprofile, note, nevent or naddr code moves the tabs to its kind; an address typed on Post or Person moves them
  to Name. Only what the text cannot say is asked: 64 hex characters on Name or Lightning say "choose Post or
  Person" and the button is off; name versus Lightning address is the reader's tab.
- Name and Lightning: the button is "Ask example.com", the only control that reaches the network (one anonymous
  HTTPS GET by the Worker), and the faint line under it says that server learns the name and that nothing is signed,
  paid or saved. "Look on this device only" beside it reads saved evidence. Post and Person read only this device;
  their line says no relay is asked. Enter presses the button.
- A pasted nsec or ncryptsec is never sent or kept: the line turns to the danger colour and says where a secret key
  belongs. The tab keeps its kind and field text across a reload, except such a key; answers are never stored.
- One answer card under the form: the subject in one faint cut line, one sentence saying what happened, then a
  label/value list (stacked under 440px of tile), then Open post or Open profile. A sentence that confirms everything
  has a check in the ok colour; trouble a warning mark in the danger colour; everything else neither.
- The sentences keep apart what the engine keeps apart: a name's mapping and its key's profile claim; payments and
  zaps; held, not held (with "no relay was asked") and deleted or expired. A browser refusal is one sentence naming
  both possible causes, CORS or the connection, because the browser does not say which; HTTP status, timeout,
  invalid document and an expected-key mismatch each have their own. Relay lines are where this device received a
  post, up to six, with a faint line that other relays may have it and none was asked now.
- While a server is asked the card says "Asking example.com..." with Stop; a local answer that takes over 200 ms says
  "Looking on this device...". Hiding the tab, unmounting it or Stop closes the operation and leaves "Stopped";
  nothing is replayed on return. An account change closes it and drops its answer. A visitor sees one line (checks
  read with the account's mutes) and Sign in.
- Checked by `web/tests/check.test.ts` and the `check-*` scenes of `pnpm shots`.

## Follow care

- New tab and the command field offer Follow care (フォロー整理), owner Post 245043, utility tab 3: whether your relays still
  hold older copies of your signed follow list, and who only those copies name. One centred column like Check, up to
  720px. A visitor sees one line and Sign in; a read-only account reads everything with its Follow buttons off.
- Open reads this device's list once (no relay traffic): a faint label, then "412 people · signed 2026/12/03 14:02" in
  15px tabular figures, or that the device holds no list yet, or that its list could not be used and why. A list with
  muted people left out says so. Under it one filled button, Ask relays, and the faint sentence that it asks up to twenty
  connected relays once, the reader's own first, and signs or saves nothing. The button is the only control that reaches relays.
- While asking, the button reads Stop (the same node, so the keyboard keeps it) and the sentence counts the relays.
  Relay copies follow as ledger lines at hairlines: the relay's address cut on its own, its state on the right
  (Waiting, Asked, Checking the signature, No follow list here, or one plain reason such as no answer in 15 seconds),
  and once settled the copy against this device: Same as this device, Older copy, Newer than this device, or another
  list signed at the same second, with a faint line of its size, date and how many it names that yours does not.
  The head carries the time of the ask; the answers are a sample, never "your relays". Past six relays only copies
  that differ from this device stay out; one closed line counts the rest and opens to list them.
- One faint coverage sentence follows: asked N of your M relays (sent requests, not receipts), the ones not asked by
  reason (offline, private or needing sign-in, reading off, past the first twenty), and that other relays may hold other
  copies. It adds how many open relays outside the reader's list were asked too, since a lost list often survives only
  there, and each such copy says so. Those that could not be asked are counted only in its tooltip.
- Only in relay copies, with the count, lists the people some copy names and this device's list does not, most copies
  first, then the newest copy. They are ordinary person rows (face, name, about, Follow) with one faint line of how
  many copies name them and the newest copy's date; 32 at a time through one subscription, Previous and Next with
  "33–64 of 412" between them. Each Follow is one press on the usual follow action. Above them one filled button,
  Follow all N again, returns everyone in one signed edit that removes nobody; the sentence beside it gives the size
  of the list before and after, and the one under the heading says the names include people the reader unfollowed.
  Without a list on this device, or while some copy is newer or signed at the same second, no one is
  offered and one sentence says why: following from there would replace that copy. The Worker refuses such an edit
  too (follow-list-newer), from any tab, while the read that saw the copy lives.
- Answers live only in the tab. Hiding the page, a change of account, mutes or relay settings clears them with one
  sentence saying so, as does deletion or expiry of the compared list; Stop, a cancelled read and a failed ask (too
  soon after another, data saver on) say why, and each reads this device again. A second Follow care tab on the page
  takes the one read; the first says so and waits for Read here. Nothing is stored or replayed. Quiet follows and history are not offered: the engine does not serve
  them yet (engine-proposals/2026-12-14-follow-care.md).
- A list that became much smaller by a change not made in this lava89 is said once, on whatever tab is open: a raised card with
  the toasts, the sizes before and after, and that a copy of the longer list may still exist. Close, or the filled Look for the
  longer list, which opens Follow care. It waits for one of them, also through a reload, since the reader was often away when it happened; it goes by
  itself once the list is whole again. Only the active account's is drawn. [Rule](engine-proposals/2026-12-23-follow-drop.md).
- Checked by `web/tests/follow-drop.test.ts`, `web/tests/follow-care*.test.ts` and the `follow-care*` scenes of `pnpm shots`.

## Trending tab

- New tab and the command field offer Trending (トレンド): hashtags, terms and the most-reacted notes among the posts this
  device kept from the reader's relays, counted by the engine ([proposal](engine-proposals/2026-12-14-trending.md)).
  Owner, 2026-12-13, Post 245043; ranked fourth in the tab survey. It never claims all of Nostr.
- The head is the hub header: All on your relays and Follows as underline scope tabs, then 1h, 6h and 24h as one
  joined segmented control (6h first) and an outlined Count again. On a phone the controls wrap to a second row.
- One faint line under it always says the scope in words: the last N hours of posts that came from your relays and
  are kept on this device, not all of Nostr; Follows adds that both the post and the reaction are by follows.
- A status line (role=status) follows: Counting..., or what the counts rest on ("412 posts and 1,174 reactions or
  reposts from 5 of 6 relays · as of 14:05", with the follow count first for Follows). A partly counted result adds
  one muted line naming why, and one faint line names what was seen but not counted (no record of its relay,
  reactions to posts not kept here, too large, past the limit, past one person's share). Nothing here is a raw
  counter name.
- A count runs only while the tab is in front for a committed account. Hiding the tab, closing it, a new choice or
  another account closes the watch and drops every rank; nothing refreshes by itself, so Count again is the way to
  a newer count. Withdrawn counts, a lost count, a cancelled one and each failure say so in one line with no ranks;
  a missing relay list offers Edit relays, signed out offers Sign in. A mute list not yet read (or not yet known to
  be absent) fails rather than risk muted people. A reconnect to an engine too old for Trending sends it nothing and
  shows the unsupported line.
- Three sections follow, side by side from 900px of tile (the notes widest), hashtags and terms paired with notes
  below from 540px, stacked below that. Each is a ranked list: a faint rank, the key cut on one line, and the number
  of people in muted tabular figures under a faint "people" caption. Ten show; "Show all N" unfolds the rest and the
  choice stays with the tab. A hashtag opens its tab, a term opens a search, a note opens its thread.
- Japanese is counted in fragments: a fragment has a faint dotted underline and a tooltip, and one faint line under
  the terms says a dotted piece may be part of a longer word.
- A note row has the author's 28px face and name (known faces first, then one `people` request for the rest), the
  relative time, and "45 reacted · 2 reposted" (distinct people). The engine sends no note text, so none is shown.
- An empty sample says so once instead of three empty sections; what it rests on follows in the faint line.
## Calendars

- New tab and the command field offer Calendars (カレンダー): NIP-52 events the reader's relays hold. The head is the hub
  header: Upcoming and Past as underline tabs on the left; on the right, for a signed-in reader, Everyone and
  Following as a small segmented control. One faint line says these are only the events the relays hold, and while
  some relays have not answered it adds "· 2 of 5 relays answered".
- Upcoming lists what has not ended, soonest first, so an event under way stays on top with a small accent "Now"
  pill. Past lists ended events, most recent first. Which side a row is on is taken at each draw by the reader's
  clock; a row does not jump while it is read, only when rows change or the tab comes back to the front.
- A row is a date leaf (month small and muted, the day number in tabular figures, a hairline box; a past row's leaf
  goes quiet) beside the title (600, one line cut), when, where, a two-line blurb, and the organizer's face and name
  with the number of people named. When is in the reader's zone: a date event is its days and "All day" (the
  exclusive NIP-52 end day is not shown, the last day is); a timed one is its range and length. When the organizer
  gave another real zone, a faint line under it gives the same times there ("7:00 - 9:00 PM in Asia/Tokyo"); an end
  in a zone other than the start's is given in that zone. A place that is a web address is a link. Pressing the row
  or its title opens the event in its own tab (middle click and the usual modifiers split or open behind).
- The event tab, centred at 720px: an optional 3:1 picture box, the title (20px, wraps), when and where lines with
  faint 16px icons (a Map link to OpenStreetMap when the event has a geohash), the organizer, then one hairline band
  with Your answer (Going, Maybe, Can't go as a segmented control; the chosen one tinted) and Copy naddr and Event
  data. A choice being sent stays pressed; it stays chosen only if a relay takes it, and a toast says when none
  confirmed it. An ended event says so instead of offering answers. A visitor or a public-key account sees the
  answers drawn off; a press says why and leads to Accounts. The description keeps its line breaks; hashtags are
  chips that open the tag; links follow. People lists the named participants with their role. Answers gives the
  counts and the people by answer, then one faint line: each person counts once by their latest answer, from the
  relays only.
- Loading, failed and empty say what is happening; an event no relay has, deleted or by a muted person says it is
  not available. An naddr of kind 31922 or 31923 opens this tab. Checks and limits are in
  [calendar-events.md](calendar-events.md).

## Live

- New tab and the command field offer Live (ライブ): NIP-53 streams the reader's read relays carry. A faint first line says so:
  the list is never all of Nostr. Owner, 2026-12-13, Post 245043. Relay rules and states are in [live.md](live.md).
- Rows are grouped under small heads in a fixed order: Live now, Planned, No recent update, Ended. Live now always shows;
  with nothing on air it says so in one muted line. No recent update carries a tooltip: the stream claims live or
  planned but sent nothing for over an hour, so it may have ended without saying so. Empty groups are left out.
- A row: a 16:9 thumbnail (128px, 96px in a tile under 380px) with a small Live mark in the seal colour, then the
  title in two lines at most, the host's face and name, and one muted facts line (watching count, since, starts, last
  update or ended, up to three topics). Quiet and ended thumbnails are desaturated. A press opens the stream tab.
- When someone other than the host published the stream, a faint "published by" and that name follow the host. The
  host name's tooltip says whether the host confirmed it with a signature or the publisher only names them; an
  unconfirmed host is never drawn as the host's own word.
- The stream tab heads an ordinary feed. A dark 16:9 stage holds the poster and one centred action; it never plays by
  itself. Play, Try to play (quiet or planned) or Play recording (ended) starts the native video element; no player
  library is loaded. Planned streams also say when they start. A hidden tab pauses playback.
- Every failure is a sentence in the stage with a way out: the stream did not answer; it could not be played (offline
  or a format this browser cannot play); it did not start in 20 seconds (offline, or its server refuses other sites).
  Each offers Try again, Open elsewhere (njump.me) and Copy stream address. A browser without native HLS says so before
  any press and offers Open elsewhere and the copy. No playback address, or an ended stream without a recording, says
  that and offers Open elsewhere. An address that is not a public web address (a local or private host) is never
  played; the stage says so and offers Open elsewhere.
- Under the stage: the title, the Live mark with the facts, the host and up to six others, then the summary. When the
  stream names more people than the faces show, a muted "+N" follows them (LiveRow.participantCount less the faces). The tile
  menu copies the stream's naddr or playback address and opens it elsewhere. When the engine stops sending the
  stream (deleted, expired, or muted for this account), the stage, facts and chat field go and one line says the
  stream is no longer shown.
- Chat is kind 1311 newest last, one compact line each: a small face, the name, the text, the time. A muted sender
  is not shown. A signer gets a one-line field (Say something, grows to 120px; Enter sends, Shift+Enter breaks); sent
  text clears only if unchanged. A typed line belongs to its account and stream: switching accounts gives a fresh
  field, and it comes back only for the same pair. An own line no relay has taken yet is faint with "Sending…" in
  place of its time; if none takes it, it goes away and the typed text stays in the field. A visitor reads "Sign in to
  chat." and a read-only account a line that says why, each with the account button.
## Badges tab

- New tab and the command field offer Badges (バッジ): NIP-58 badges as the read relays return them. Read-only: nothing is
  issued and no profile list is edited. Checks and limits are in [badges.md](badges.md).
- The head is the hub header: Everyone, Following, Yours as underline scope tabs, no filled action (there is nothing to
  make), then one field that filters the badges shown by name, issuer or description; a pasted npub, nprofile, naddr
  or 64-hex key opens that person's badges or that badge in place. A visitor sees only Everyone.
- Everyone follows the hub front: up to the preview count of badges awarded to people the reader follows, then the
  reader's own, each with See all, then Recently awarded on your relays without the ones above. A preview leaves
  once it settles empty. Following and Yours are the full lists; the scope tab names them, so Following has no heading.
- A card is a 64px picture with 12px corners on the hold colour and a hairline, beside the name (one line, cut), a
  muted "Issued by" with the issuer's name, and one muted line: in lists up to five 16px faces that overlap, then
  "Held by 3 you follow · 2h" (or "Held by 5", or "No awards seen yet"); for a person "Awarded 3d". Cards follow the
  hub grid (one column below 440px with hairlines, then 2 or 4 bordered columns). The picture and the name open the
  badge; the issuer's name opens their profile.
- A picture is the engine's chosen thumbnail; the badge's own view loads the full image, as opening it is the reader's
  action. Without a picture, or when it fails, a monogram: the first letter on a square tinted from the badge address.
- Yours and a person's view put On profile first, in the list's order, then Also awarded. A pinned badge whose award
  is still being read says "Checking the award…". One whose award no read relay returned is greyed, its picture
  outlined with a dashed line, and carries an Unverified chip and "Award not found on your relays" (its tooltip says it
  is not counted as earned). Forged claims are never drawn: one muted line above says "Left out: 2. Their award is not
  from the badge's issuer to this person."
- A badge's own view: a way back, then the picture at 128px (96px below 440px) beside the name, the issuer's face and
  name, "Held by 12 · Last awarded 2h" in muted tabular figures, and Copy naddr and Issuer's badges as outlined
  buttons. The description follows, wrapped. Holders lists each person once, newest award first, in columns of at
  least 220px: a face that opens the profile, then the name and "Awarded 3d" that open their badges here.
- A person's view: a way back, their face, name and an outlined Profile button, then their badges as above. A person
  the reader muted gets one muted line saying their badges are not shown, never "none found".
- Every list ends with one faint line: only what the read relays return; other badges may exist elsewhere. The way
  back names the scope, or says Back after a step inside the tab; at most eight steps are kept.

## Follow packs

- New tab (under Tools) and the command field offer Follow packs (フォローパック): public NIP-51 follow packs (kind 39089) that
  the reader's own relays return, newest first, at most 200. No indexer is asked; one faint line under the head says so
  and that other relays may have more. Owner, 2026-12-13, Post 245043.
- The head is the hub header with Following (packs by people the reader follows, the default when signed in) and
  Everyone. A visitor sees only Everyone. An empty Following list offers "See everyone's packs".
- A card is one row: the title on one line, cut; the author's face and name, Yours on the reader's own pack, and the
  age; the description in two lines at most; then up to six overlapping faces of the first members and the counts
  ("12 people · 3 you follow"). A cover image sits at the end as a 72px square (56px in a narrow tile); a pack without
  a usable picture draws no placeholder. The card opens the pack's own tab.
- The pack's tab shows the cover as a 3:1 banner, the title, the author line and the whole description, then a sticky
  bar with the counts and, while someone is left to follow, Select everyone new, Follow N selected (once some are
  ticked) and Follow N new (primary). With every member followed the bar says so instead.
- Each member is an ordinary person row in the pack's order: a tick box while they can be followed, face, name, Follows
  you, the first line of their about and the usual Follow / Unfollow toggle. The reader is You; a muted member is
  dimmed and marked Muted, and is never added by Follow new. Without a usable key the boxes are not drawn and the
  buttons are drawn off and say why.
- The people, and who can be ticked, come only from the pack row's own membership, read for the account in use; the
  member list only brings newer names and faces. Ticks belong to that account and that revision of the pack and are
  dropped when either changes or the pack goes, so the bar waits until the membership for the current account is in.
- Follow new and Follow selected are one signed edit of the reader's follow list (`follow.many` with the pack's
  address and revision) through the same staged action as a single follow: existing follows, petnames and other tags
  stay, and nobody is added twice. The engine refuses the edit if the pack changed or a person became ineligible.
- The tab menu copies the pack's naddr; an naddr of a pack in a note or a link opens this tab. Names and faces load
  around the rows on screen. A pack that is gone, replaced away or on no relay the reader uses says so.

## Articles
The Articles hub puts Following, Everyone and Yours beside Write. Search finds articles by words, topics or people.
Following starts with articles that follows reacted to or zapped, newest first, then their own articles.
Everyone shows recent articles with topic chips and is the default for signed-out readers and readers with no follows.
Yours shows drafts before published articles. Write opens the editor in the tab. Sign in to write opens Account.
Article cards retain their title, summary, length and topics, with a cover thumbnail at the right.

NIP-23 long-form ([articles.md](articles.md)), read and written with care (owner, 2026-11-29).
- In a list an article is a note row whose body is a card in the quoted-note surface: the cover at 2:1, the title
  (600, two lines), the summary (three lines) and a faint foot "3,214 characters" with topics. One press opens it.
- Its Thread tab draws a page at a reading measure (42em, centred): cover, title, lede, byline (face, name, dates,
  character count), then the body at the note size plus 2px, 1.75 line height. Code and tables scroll inside their own
  boxes; the page never scrolls sideways. Replies follow as in any thread. The engine parses the Markdown; raw HTML
  is never interpreted.
- Articles is the main page for long-form: the articles of the people the reader follows are its body, cards paged as
  the reader scrolls, starting on the first screen of a phone. The bar above is one row: a quiet Following / Yours
  switch (the profile kind row's look) and Write at the right. Yours holds the reader's own published cards; drafts kept
  on this device sit under the bar as one-line rows while any exist. Write is a place inside the tab, entered from it,
  with a back button "Articles" first in its bar to return. No tagline, bound or explanatory line on any of it.
- Write is a quiet editor at the same measure: cover, title, summary, a Markdown body that grows with its
  text, topics. Its bar is the one bar that stays at the top while its tile scrolls, so Publish and the formatting
  buttons stay above a phone keyboard; the buttons keep the caret. The native textarea shows metric-matched
  styled Markdown source, with faint marks, indigo links and list marks, stroke-bold text, and code tints.
  The formatting strip stays visible with a fine pointer and scrolls sideways. Write, Preview (the same renderer)
  and, from 900px of tile, Both (the default there for a fresh tab). The independently scrolling sticky preview
  follows the caret or source scroll until the reader moves it, then resumes on a keystroke. Every change is
  kept on this device; Publish and Update say each step in one line under the bar.
## Settings, Stats, Documentation
- Settings is ytenrich's settings page in a tab: one searchable list,
  group headings over plain titles (no "Group:" prefix: the heading stays
  above its entries while searching; owner, 2026-12-09), a description, numbers where a number is meant, a
  mark and a reset on changed entries. The list starts right under the
  search: no index of groups. Settings opens at its top unless it was opened
  for one entry (the relay list, from All relays or a Relay tab).
- Which lava89 this is (owner, 2026-12-05) is one press from the name: its menu ends with About lava89 and, under it,
  `version (commit)`. The press opens Settings at its last entry, About: Version, with the build, the engine (Starting,
  or Ready with its name and protocol), how it runs (browser tab, installed web app, desktop or Android app), Copy for
  a report (with this session's send logs; a failed copy says so) and the way to Version and licence in Documentation. The build is part of the bundle, so it reads the same
  offline and before the engine answers; the engine line follows the engine's own word and asks nothing. If the engine
  cannot be loaded at all, the page says so in one panel with Reload and the build. Nothing of this is on the bar.
  The number is the release tag the build was made for (`web/scripts/build.ts`): the tag on its commit, or the one after
  the newest tag, which the release train gives the next build it ships.
- Reading's Open notes with content warnings checkbox controls whether notes that carry a warning are shown
  immediately. The composer controls whether a post carries a warning.
- Mutes (owner, 2026-12-02) is one searchable list, grouped by People, Words, Hashtags and Threads. Each row has
  Public and Private choices (a lock on Private), and removal with Undo. The add form shows both choices; Private
  is the default where the signer can encrypt. An unreadable private list says why, never that the list is empty.
  Changes made together go as one edit. Timelines skip muted notes; a muted profile has one Muted / Show bar,
  and muted replies in a thread collapse to one line. Show is local to that view and never changes a mute.
- Layout (owner, 2026-12-02) has Sync window layout across devices, on by default. Phone and wide layouts are
  separate, encrypted to the reader on their own write relays; unavailable sign-ins show it off with the reason.
  While on, one quiet status line (role=status, fixed height) says Syncing, Synced with its relative time, or what
  failed: the signer declined or the pass did not finish (Retry makes one new attempt and reads Trying again), no
  write relay (a button to the relay list). Off or unavailable shows no line; another account's status is ignored.
- Notifications includes [Push notifications on this device](push.md) on hosts
  with a push service. The reader turns it on explicitly. The existing notification
  words and icons mark the per-kind choices, which wrap as complete labels.
  Send a test sits below them with its result beside the button. A muted line
  explains a blocked browser or signer. The desktop wrapper hides the control.
- Custom emoji management belongs in Settings (owner, 2026-11-26): a searchable entry, first the reader's own pictures and codes,
  then the referenced sets in list order with title, author face/name, count and a few pictures. Missing sets remain removable.
  Add emoji takes a code plus an image address or the composer's media upload; duplicate code and picture is refused in one line.
  Add set accepts an naddr, nostr link or lava89 address. Removal offers account-bound inverse Undo, including after a successful Retry.
  Restored membership withdraws its Undo toast and callback. Local validation refusals have no Retry.
  Signing, Sending, Saved on N relays, or a publishing failure with Retry share one status line. A saved mark needs an accepting relay.
  The engine merges each edit into the newest verified list across the store and write relays, preserving opaque content; picker rows
  change as soon as the signed list is accepted locally. Public-key and signed-out readers keep drawn-off controls and a why line.
- A Relay tab ([interface-relay.md](interface-relay.md)) shows what the relay says about itself (NIP-11), then the
  notes it served as a dated feed with the time rail. Media servers offer a few choices with one press, Blossom first.
  A media server is marked as not answering only by a request an upload needs; a server not yet checked is not drawn as down.
- Stats (owner, 2026-12-02) starts with four cumulative traffic figures since counting began, the busiest relays
  by payload bytes, and links to All relays, overview, requests and signer. Reset asks first; a quiet line says
  that the counts are payload, not TLS or framing. Each section opens as a subpage with one way back.
  The overview has four figures; All relays is a sortable row per relay, trouble first; three publication columns group accepted/planned,
  pending/failed and exclusions by own/inbox/capacity limits; absent is a dash.
  Route words, followed-author coverage and weights are sortable columns. Never-connected traffic and all-zero compound cells show one dash; nonzero publication counts show even before a connection. Heads and cells name every compound part in localized tooltips.
  A relay name opens its Relay tab. In narrow tiles, the rest of the row unfolds the other labelled values.
  Relay names elide inside the host and keep the tail. The All relays tile menu opens the configured relays as
  individual tabs or opens Settings at the relay list. Saved Relays tabs and links to `/t/relays` open All relays.
  Stats shows a plain empty state until the first measurement and keeps the last measured figures through missed polls.
  The Signer card reuses the figures' style and places labels left and values right. It updates at most once per second and
  shows a muted line while waiting or when the extension is absent.
  A second table shows request purposes, weights, counts and completion marks; narrow tiles show Purpose and Relay, with the request id and other values in retained unfolded lines.
- Custom emoji home opens from New tab. Everyone, Following and Yours share a header with New set, which opens
  the editor inside the tab. One field searches set names, creators and shortcodes, or looks up an address.
  Everyone starts with sets used by follows, then the reader's sets and recent sets seen on their relays.
  Following reads the public emoji lists of follows. Yours joins saved and made sets, with made sets marked.
  Each ordinary event card shows the emoji count and up to 12 emoji at 28px. Pressing the title or pictures opens
  the full grid in place. Save or Saved and Edit stay with the set. The full grid can copy its codes or share its
  address and shows the source relays seen.
  Yours also keeps single emoji, with Remove and the [cancel window](interface-action-window.md). The editor has
  title, optional description, emoji rows (picture, `:shortcode:`, image address, cover star, remove)
  added from image files (uploaded through the existing upload, with progress, cancel and Retry; the local file is only a
  preview) or by address, a live preview of the set as others see it (beside the form when the tile is 760px or wider),
  "Also add it to my emoji", Publish. Problems are one line under the form, before anything is signed. Publishing the set and
  adding it to the reader's emoji are two lines (Set, My emoji) because they can fail apart; only the failed one is retried.
  Edit loads the whole set (a set seen only in part is refused) and adds Delete with an inline confirmation. Write controls
  are drawn off with the reason as text (signed out, read-only, locked); "Accepted by N relays" needs acceptances; an unknown
  saved list is never shown as unsaved. Nothing new is coloured. Captured by `pnpm shots` scenes `emoji-tab-new` and
  `emoji-home-*`.
- Documentation is one tab and one page (owner, 2026-11-22): its contents come first, groups side by side where
  there is room, then every part in order: what lava89 is, release and licence, keys and safety, messages, relays,
  filters, shortcuts, the privacy policy, the terms. An entry slides the tab to its part (at once with reduced
  motion); each part ends with a small "↑ Contents" that slides back to the contents, on that part's entry, marked,
  and beside it "Next: <name> →" that slides on to the part after it. "About this tab", last of the tab's own items
  in the tile menu and so a command too, opens Documentation at the part for that kind of tab (`views/docs-for.ts`);
  a kind without a part does not have it (owner Post 437190).
  A group of more than 12 entries (the guide to every feature) is folded to its name and count, so the first lines
  of what lava89 is stay in view under the contents on a desktop tile; it opens on a press, and opens itself when
  the reader comes back from one of its parts or a tab is restored on one.
  The address bar never changes (no fragment). A part is found by its name in the command field and opens a Documentation
  tab there; restoring a tab keeps its position.
  A `[[open:<kind>]]` block is a plain button, "Open {tab}", that brings that tab forward or opens it (owner Post
  258418): Keys and safety and the accounts guide open Login and Accounts. The public pages draw it as a link to the
  tab's `/t/<kind>` address. Only `OPENABLE` kinds (`shared/guide-figures.ts`) are drawn.
  Pictures stand in the prose where a `[[figure:<id>]]` block is (owner, 2026-12-12 Post 231358: show splitting a
  tile). They are made from the real flow on the mock (`pnpm guide-media`), never drawn: a looping WebP per language
  and theme, the app's theme shown, full width with the media radius and a hairline, a one-line caption with Pause.
  Reduced motion shows the still of the moment before release, and no Pause. The public guide page shows the same,
  its theme and motion chosen by the reader's system.
## Wallet tab
Wallet uses Activity and Mints scopes. The header and body share one centred column. Receive is filled and Send
is outlined. Deposit and Withdraw open from the header menu. The first block shows the checked balance and per-mint amounts, with a Claim link when a
nutzap is waiting. Claim opens the existing receive controls. Activity orders movements and nutzaps by time and
shows senders on nutzaps. Mints gives each mint its own card and state. Signed-out readers see the four disabled
actions and one Sign in button.

Wallet (owner, 2026-12-03: 「NIP-60 / NIP-61 のメインページみたいなタブ」, native, not a napplet) is an ordinary New tab entry in
the same window rules, with a purse mark in the rail. It draws only what the engine's wallet watch knows (protocol 27) and
never a secret, proof or invoice.
- Head: the signer ("Key in this browser", "Remote signer (NIP-46)") and Refresh. Refresh is a read; while it runs one
  status line says the step (looking on relays, waiting for the signer, asking the mints) and Refresh is drawn off.
  A remote signer adds one line: it sees the wallet contents when it decrypts them.
- Balance: one figure per unit, the sum of amounts the mints confirmed unspent (NUT-07 state check, not a signature or
  solvency check). The amounts omit unverified mints. The mint pills show the state of each mint beside the total.
- Mints (the ones the wallet trusts): one block per mint, a line per unit with Unspent, Pending and Not checked kept apart.
  A mint being checked, not answering (with the reason) or not yet checked shows a dash for Unspent and Pending.
- Receiving Nutzaps: the public kind 10019 info (key shortened, relays, mints and units); missing, mismatched or unreadable
  info is one plain line. History: received and sent, newest first, amount and unit, time, Nutzaps redeemed.
- A partial read heads the page in the danger colour: some relays or mints did not answer, amounts may be missing or old.
- Not shown, with the reason as the only text: signed out (Sign in opens Account); read-only key; locked account; browser
  extension (NIP-07 would hand the decrypted wallet to the page); no wallet found; failure with its cause.
  Blocked signers start no watch. The watch lives while the tab is in front.
- Set up opens an inline panel: up to four manually entered mints with individual preflight status, read-only write relays,
  explicit small-amount trust, one-use confirmation and relay readback progress. Failed mints are excluded.
- Receive opens under Balance: incoming sender, amount, mint, time and state. Redeem all serializes trusted claims.
  Interrupted journals show recovery or explicit Retry. Untrusted-mint modification is not supported by the engine.
- Send remains drawn off with "Not available yet." Wide tiles (760px and up) put Balance and Mints beside Nutzap info and History.
- Checked by `scripts/check-wallet-tab.sh`: 390 and 1440, light and dark, Tab reach, explicit setup and redemption interactions.

## Language, and checking the look
Every visible string comes from the two tables in `web/src/shared/`. Japanese is written as Japanese, in the plain
statements of ordinary software: no slogans, no clipped or teasing phrases, and kanji where kanji are usual (owner
Post 437430). Nostr protocol terms stay as they are, untranslated: kind, nevent, npub,
NIP names (owner Post 438020). A tab's one-line description is a short noun phrase without a full stop. A name or `{placeholder}` runs
straight into the Japanese after it (「{name}をミュート」, 「{n}件」), held by `tests/words-ja.test.ts`. Searching views works in both languages. `pnpm shots` in `web/` writes every scene at 1440, 1024 and 390, in both themes and languages, to
`tmp/screens/`: judge a visual change there (a host without Japanese fonts shows names in the wrong weight).

## Public documentation

The script-free English and Japanese pages under /docs/en/ and /docs/ja/ use
the same paper, background, ink and action tokens. A plain header offers the
name, a language switch and Open lava89. Navigation wraps at phone width; prose
keeps a readable measure. System light/dark preference chooses the palette.
The app remains at /; the public pages never replace its workspace.
