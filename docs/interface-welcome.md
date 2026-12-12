# Welcome tab (WL1)

## Purpose

The owner asked for a welcome page like Misskey's (Post 231358, 2026-12-12). Post 231559 said tab search is good
but little used. lava89 counts no use, so that is read as a matter of being found. This item is the first thing a
visitor reads: what lava89 is, the ways in, and three things a newcomer otherwise finds late. It takes Misskey's
landing page as a model of the experience (a card over a stream of real notes, two ways in), not of its look.

## Where it is

- A view of its own, `welcome` (`web/src/views/welcome.ts`, `welcome-drift.ts`, `ui/welcome.css`), offered on
  New tab and in tab search like any other ("Welcome", "start", "intro").
- The visitor's default of workspace 1 (`wm/presets.ts`) puts it in front of Documentation in the middle tile, and
  in front in the single tile of a phone. The reader's default does not have it. A layout saved before this item is
  left as it was; a reset gives the new default.
- An ordinary tab: x closes it, nothing reopens it by itself, and a saved tab comes back with the layout.

## Structure

1. The drift: the newest plain notes of lkjsxc's Home (the visitor's default timeline), or Global on an engine
   before protocol 5. No replies, content warnings, hidden notes, reposts or other kinds. One batch of at most 14,
   taken once the rows settle, drawn twice and rising one batch per loop at about 14 px a second. The query is open
   only while the tab is in front. The column is `aria-hidden`, holds nothing to focus or press, pauses under the
   pointer, and stands still under reduced motion. No rows: no drift, nothing in its place.
2. The card: the icon and the name, `welcome.tagline`, `welcome.lead`, then `welcome.create` (filled),
   `welcome.signIn` (outlined) and `welcome.look` (a text button). Create account and Sign in bring the workspace's
   Accounts tab forward (or open one) with the keyboard on Create a new account or on the browser extension button.
   There is no page of its own for creating an account (owner, 2026-12-02). Look around opens Global. Signed in, the
   two account buttons are not drawn: the reader has an account and Accounts is in the bar.
3. Three cards, each a small drawing made of boxes, a name, one sentence and at most one action:
   `welcome.tiles.*` (How it works opens Documentation at Tiles, tabs and workspaces), `welcome.search.*` (Try it
   opens tab search, as O does) and `welcome.spaces.*` (no action). The tiles drawing plays the gesture once when
   pointed at.
4. A foot line: `welcome.docs` opens Documentation; `welcome.licence`.

## Layout

- Under 820 px of tile: one scroller. The drift is a 230 px band at the top; the card starts 150 px down, over the
  band's lower part, and the band scrolls away with it. Cards are one column, the drawing beside the words.
- 600 to 819 px, and from 1000 px: the three cards stand upright side by side.
- From 820 px: the page scrolls on its own at the left; the drift is a 320 px column at the right on the frame's
  paper colour, full height, named by `welcome.drift` or `welcome.driftGlobal`.
- Tokens only (`--bg`, `--paper`, `--line`, `--sep`, `--accent`, `--wash`, `--muted`, `--faint`); radius 10 px for
  the cards and drifting notes, 6 px for drawings; no shadow. Classes are `wl-`, since Write owns `w`.

## States and checks

- Scenes: `welcome` (visitor, notes drifting), `welcome-reader` (signed in, from New tab) and `firstrun`, at 1440,
  1024 and 390, both themes and languages.
- `tests/workspace-defaults.test.ts` and `tests/accounts.test.ts` hold where it stands in the defaults.
- The guide part Tiles, tabs and workspaces has a section on it.
