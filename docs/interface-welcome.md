# Welcome tab (WL1)

## Purpose

The owner asked for a welcome page like Misskey's (Post 231358, 2026-12-12). This item is the first thing a visitor
reads: what lava89 is, the ways in, and timelines to read before deciding. The owner then asked (2026-12-12):

- Post 235477: Welcome shown first to a newcomer at every screen size; "Look around" replaced by "Open lkjsxc's
  timeline", "Open fiatjaf's timeline" and "Open the global timeline"; the words written by Gemini, and the content
  chosen by Gemini as well, since the first page said mostly unimportant things.
- Post 235492: a plain tagline such as "a decentralized social network" is enough.
- Post 235504: no stream of drifting notes.
- Post 244309 (2026-12-13): a first-time visitor sees just one Welcome tab.

Content and words were chosen and written by Gemini Neon through Web Task on 2026-12-12 from the three posts and a
fact sheet; Claude built the page from that answer and corrected only what did not match the build.

## Where it is

- A view of its own, `welcome` (`web/src/views/welcome.ts`, `ui/welcome.css`), offered on New tab and in the command field
  like any other ("Welcome", "start", "intro").
- The visitor's default of workspace 1 (`wm/presets.ts`): one tile holding only Welcome, at every width. What a
  visitor needs opens from it as tabs beside it; the bar keeps Sign in and the commands button. The reader's default
  does not have it. A layout saved before is left as it was; a reset gives the new default.
- An ordinary tab: x closes it, nothing reopens it by itself, and a saved tab comes back with the layout.

## Structure

1. The card: the icon and the name, `welcome.tagline`, `welcome.lead`, then `welcome.create` (filled) and
   `welcome.signIn` (outlined). Both bring the workspace's Login tab forward (or open one) with the keyboard on
   Create a new account or on the browser extension button; there is no page of its own for creating an account
   (owner, 2026-12-02; Login: [interface-login.md](interface-login.md)).
2. Under a hairline in the same card, `welcome.read` and three buttons: `welcome.tl.lkjsxc` and `welcome.tl.fiatjaf`
   open that person's Home (Their Home: the notes of the people they follow), `welcome.tl.global` opens Global. Each
   opens a new tab right after Welcome in the same tile, as any tab opened from another. fiatjaf's key is the one
   behind `_@fiatjaf.com`, read on 2026-12-12 (`FIATJAF` in welcome.ts).
3. Three cards, each a name, a sentence or two and one button that opens Documentation at its page: `welcome.nostr.*`
   (What Nostr is, `nostr-what`), `welcome.keys.*` (Keys and signing in, `keys`) and `welcome.guide.*` (Using lava89,
   `guide-workspace`; owner Post 437190). The keys card also has
   `welcome.keys.login`, Open Login, beside its Documentation button (owner Post 258418).
4. A foot line: `welcome.docs` opens Documentation and `view.settings` opens Settings, as plain links, since a
   visitor starts on this tab alone; `welcome.licence`.

Signed in, the two account buttons and `welcome.read` are not drawn: the reader has an account, Accounts is in the
bar, and "without signing in" would not be true. The three timelines and the keys card's Open Login (which adds an
account) stay.

## Layout

- One centred column at most 600 px wide that scrolls with the tab; the cards are one column, two side by side from
  560 px of tile with the third across both.
- Tokens only (`--bg`, `--line`, `--sep`, `--accent`, `--muted`); radius 10 px for the card and cards; no shadow
  and no motion. Classes are `wl-`, since Write owns `w`.

## States and checks

- Scenes: `firstrun` (a visitor, Welcome in front) and `welcome-reader` (signed in, from New tab), at 1440, 1024
  and 390, both themes and languages.
- `tests/workspace-defaults.test.ts` and `tests/accounts.test.ts` hold where it stands in the defaults; smoke holds
  the ways in, the three timelines, no drift, and that fiatjaf's opens right after Welcome.
- The guide part Tiles, tabs and workspaces has a section on it, also written by Gemini.
