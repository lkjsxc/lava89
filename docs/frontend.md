# Frontend

## Purpose

How the interface in `web/` is built, where things live, where it stops and
the engine begins, and how to run its gates. The look and the interaction
rules are in [design.md](design.md); what the static host must do is in
[hosting-needs.md](hosting-needs.md).

## Shape

TypeScript with no framework, built the way ytenrich is: `h()` for DOM,
small signals, `create*` factories instead of classes, one stylesheet set,
esbuild for bundling. The main thread draws and nothing else: it never parses
an event, opens a socket or touches the event store. Everything beyond drawing belongs to the engine, which runs in a Worker;
it also derives and stores avatar stills.

The default development worker is the mock engine (`src/engine/mock/`), which is also the
test double. The Rust/WASM engine replaces it at build time with
`--engine=<dir>`; nothing in the interface changes.

## Layout of `web/`

| Path | What it holds |
| --- | --- |
| `src/main.ts`, `src/boot.ts` | Start: theme and scale before first paint, engine, window manager, incoming public links |
| `src/engine/protocol.ts` | The contract with the engine. Owned by the frontend; the engine mirrors it |
| `src/engine/client.ts`, `client-avatars.ts` | Subscriptions, actions, hints, signing bridge and live avatar leases |
| `src/engine/mock/` | Mock engine and fixtures (Japanese and English notes, media, threads, slow and failing relays) |
| `src/wm/` | Window manager using [lava89-tiles](../tiles/README.md): controller, strips, tab drag, resize, menus, launcher, workspaces, store |
| `src/views/` | One file per kind of tab or piece of one; `registry.ts` lists the kinds |
| `src/shared/` | `h`, signals, settings, storage, i18n and the two string tables, key table, formats, icons |
| `src/ui/*.css` | All styles: `ui.css` (frame, WM), `notes.css`, `views.css`, `people.css`, `pages.css` |
| `src/static/` | Static privacy policy and public-page stylesheet |
| `scripts/` | `build.ts`, `serve.ts`, `check.ts`, `smoke.ts`, `shots.ts`, `guide-media.ts` (`pnpm guide-media`: the guide's pictures from the real flow; needs ImageMagick with WebP) |
| `tests/` | vitest: layout, words, keys, formats, undo, the mock engine |

Seams worth knowing inside `src/views/`:

- `feed.ts` is every list of rows (home, global, hashtag, search, bookmarks,
  thread, profile, people, notifications). It decides which window of rows to
  ask for. `feed-draw.ts` stages new rows before fitting their bodies and keeps unchanged rows mounted. `feed-place.ts` keeps the
  reading position as an anchor row plus offset (`feed-pin.ts` the edge it holds while rows change), `feed-keys.ts` is the
  keyboard, `feed-bar.ts` and `filter-bar.ts` are the filter row (`bar-choice.ts`: whether it is shown),
  `row-time.ts` a row's time and the row at the top of a tile, `feed-moment.ts` a moment tab, `profile-kinds.ts` the
  profile kinds and records pending scroll before redraw. `docs.ts` is one Documentation page with contents first,
  shortcuts and release facts from `pages.ts`. `wm/tab-search.ts` finds a tab; `wm/tab-fit.ts` decides when a narrow tile's
  tabs show marks. `media.ts` is a picture tab: `zoom.ts` its map-like gestures, `zoom-handle.ts` the percentage handle.
- The feed maintainer checks the filter, rows, new-notes pill and time rail together during rapid scrolling. The
  overlap smoke drives a prepend, pane resize and window trim in desktop Chromium and iPhone WebKit emulation.
- `thread.ts` is a thread tab's own part of `feed.ts`: `thread-plan.ts` arranges its rows (compact notes above,
  folds, the room of a missing note, grouped replies), `thread-parts.ts` draws what is not a note, the reply
  field is the composer under `:say`, and `note-thread.ts` is what a note in a thread draws differently.
- `note.ts` draws the note, `note-media.ts` reserves its media boxes, and `note-actions.ts` draws its actions and menus.
  `count-actions.ts` draws reactions and reposts while the engine answers and prevents duplicate presses.
  `shared/media-source.ts` blocks special-use domains and private or loopback IP literals. Public HTTP loads over HTTPS while original links stay available.
  The [inline image lane](fetch-orchestrator.md#inline-feed-images) shares a page budget,
  keeps boxes in place, and releases images as the reader moves on. [Animated images](animated-images.md). Failed requests stay
  unavailable across tiles and remounts until reload. [Avatar owners](avatars.md) keep every mounted face and a session picture cache.
- `login.ts` is the Login tab, `account.ts` the Accounts tab (`account-head.ts` its head), `account-add.ts` the ways in,
  `account-key.ts` owns protected backup and its folded raw-key part. Password
  forms are disposable; account-vault.ts routes unlock, account-idle.ts locks idle
  protected sessions; `account-switch.ts` names the account in use. `can.ts` says
  whether the reader can write and what a press says when they cannot.
- `channels.ts` is the Channels tab, `channel-desk.ts` the head and the
  composer of a channel tab (which is `feed.ts`), `channel-parts.ts` what
  both share. `gated.ts` keeps a view from an engine too old to serve it.
  `compose-media.ts` retains failed files and their retry/server controls;
  `stats.ts` is the Stats tab (`Engine.stats()`, asked while in front).
- `emoji-picker.ts` is the one emoji picker; `emoji-sections.ts` decides what its grid holds, `emoji-grid.ts`
  draws and walks it, `emoji-preview.ts` is its strip and `emoji-peek.ts` the popover over any emoji
  (Unicode ones are found by `shared/emoji-text.ts`). The
  Unicode table is made at build time by `scripts/emoji-table.ts` and fetched by `shared/emoji-table.ts`.
- `wm/presets.ts` has two layout families: `main` for an account and `guest` for a visitor (`main.ts` shows the
  one that fits); `startState` is what a default's tab first holds (lkjsxc's Home), put there by `wm/own-views.ts`.
- `wm/controller.ts` owns one workspace; `wm/open-tab.ts` decides where an opened tab goes (a quote: the Post
  tab), `wm/pane-menu.ts` what a tile menu offers; `wm/closed.ts` is its stored list of
  closed tabs (read before every change, so browser tabs share it; entries
  have ids), `wm/choices.ts` what the New tab page offers (Documentation
  once; its pages by typed name), `wm/reset.ts` the reset that sends the tabs
  a default lacks to the closed tabs, and whose Undo lapses once it could lose
  a tab's state. `wm/store.ts` never writes back a layout it already holds.
  `shared/migrate.ts` moves an untouched old default to the current one once.

## The engine boundary

`protocol.ts` is plain structured-clone messages:

- `open {sub, query}`, `window {sub, anchor, before, after}`, `close {sub}`
  from the interface; `rows`, batched `patch`, `fresh` and `state` back. A row
  is a finished view model; the interface virtualises and never reorders
  (a thread groups replies under what they answer for drawing; paging keeps the engine's order).
- `act {req, action}` returns `result`, `progress` and per-relay `delivery`. `publish.signed` carries a kind-1 note's checkpointed ID, or a signed
  article's or emoji list's. A result can settle before the remaining answers. `hint.deliveryWatches` retains up to 128 displayed watches per client.
  `note.outbox` follows the durable Worker record by the draft's key across reloads. `note.discard` cancels its retries.
- `sign` from the engine when the account uses a browser extension, answered
  with `signed` (NIP-07 exists only on the main thread). `getPublicKey` is
  answered by the real transport itself, and by `client.ts` for the mock.
- Accounts: `account.add` (extension, key, create), `account.use`,
  `account.remove`, and since protocol 2 `account.key`, whose result carries
  the `nsec` of a local account for the "Back up key" box. The interface
  offers "Create a new account" only to an engine that reports 2 or more.
- Protocol 3 adds the query fields `phrases`, `exclude`, `has`, `from`,
  `notifications` and `show`. The interface draws their controls only for an
  engine that reports 3 (`views/can.ts`: `rich`).
- Protocol 5 adds optional `NoteRow.previews`, `linkPreviews` configuration,
  and the `preview` near-note hint. The Worker probes same-origin health once;
  absent service means absent cards. UI hints carry near, uncovered note or quote IDs.
- Protocol 4 adds channels (NIP-28): the sources `channels` and `channel`,
  `ChannelRow`, `NoteRow.channel`, `Draft.channel` and the actions
  `channel.join`, `channel.save`, `channel.seen`. Nothing about channels is
  drawn for an engine that reports less.
- Their Home receives scoped `their-muted-*` hidden reasons and optional muted `Quote.reason` from the Worker.
- Protocol 5 adds `their-home`, the bounded local `people` directory, selected
  mention ranges and kind-0 picture revisions; see [wishes.md](wishes.md).
- Protocol 5 adds exact cached month counts and per-window ordinals (`timeline`),
  plus month/ordinal anchors on the existing `window` input. Supported lists
  use the [time rail](time-rail.md); unsupported sources retain native scrolling.
- `hint` (visible subscriptions, page hidden, idle, network quality) and
  `configure` (engine-side settings; the interface owns their storage).

Rules:

- Add one file per slice under [engine-proposals](engine-proposals/README.md). `protocol.ts` changes only on the frontend side.
- The interface keeps on this device, in `localStorage` under `lkjstr:`, its own
  settings, layouts, each tab's state and reading position,
  closed tabs, the active account's pubkey and face (name, picture, kind of
  signer: public data, so a reload starts as the reader). Events, keys and
  relay state belong to the engine. A typed or shown key is never stored. See also [reload records](offline-shell.md#reload-evidence).
  The second owner note permits bounded public row replay and media dimensions;
  engine permission fences it from private projections. See [public-view-cache.md](public-view-cache.md).
- Home draws the composer's retained draft while the signature is pending.
  The signed row carries the draft's `noteKey` while pending, before its id is durable; one post is one row.
  Reactions and reposts draw at once. The device's Notes setting can hold them for eight seconds with Undo before publishing.

## Commands

Run in `web/` with Node 24 and pnpm 11.

```sh
pnpm install
pnpm dev            # rebuild ../dist on change (mock engine)
pnpm serve          # serve ../dist on 127.0.0.1:8417 with the production headers
pnpm check          # the gate: repo rules, tsc, biome, vitest; prints "ok check"
pnpm build          # mock ../dist, prints "ok build"
pnpm build:real     # Rust package plus real-engine ../dist
pnpm smoke:real     # real app against loopback fixtures only
pnpm package        # pack current dist into ../tmp/lkjstr-dist.tar.gz
pnpm exec playwright-core install webkit # once for the pinned WebKit browser
pnpm smoke          # iPhone WebKit, mock UI, then fresh and lived-in loopback stores
pnpm shots          # screenshots to ../tmp/screens (all sizes, themes, languages)
pnpm vitest run tests/undo.test.ts   # one test file
pnpm fix            # biome --write
```

`pnpm build -- --engine=<dir>` consumes the package described in
[engine-package.md](engine-package.md). All engine imports, worker entries and
WASM assets receive hashed names in place of the mock. Startup loads the
package Transport adapter. `pnpm package` never rebuilds dist. It requires Python 3 for archive preflight:
allowed file suffixes, safe paths, at most 4096 entries, nonempty regular files,
local index references and external scripts under the edge CSP. Network-path
references are rejected for index links and all scripts, and base elements are
rejected in every HTML file. Errors name the file.

`pnpm shots` takes `--only=<width>-<theme>-<lang>` and `--scenes=home,thread`; `LAVA89_CHROME=<path>` picks the browser for `smoke` and `shots`.
Each shots artifact (PNG, sheet HTML/JPEG) writes `<filename>.json` with the run's full git commit and dirty flag; keep it with the artifact.
Verify native focus, keyboard dismissal and pinch on an iPhone for mobile viewport changes. Playwright's iPhone WebKit checks field sizes at
normal and smallest scales and keeps `maximum-scale=1` on iPhone only; its Linux runner has no native iOS keyboard or focus zoom.
Finish with `pnpm check`, `pnpm build` and `pnpm smoke`. In a fresh checkout, `sh scripts/check-mock-smoke.sh` installs dependencies and runs the smoke.
Real smoke and quick upload smoke require each check in the selected inventory exactly once.
`LKJSTR_SHOTS=1` selects the inventory with screenshot checks.
The two-tab smoke requires at most one settled main socket per fixture path, a search needle REQ on a main socket and a complete bounded trace. It writes
`smoke-real-sockets.json` in the attempt after the probe, including on refusal. Peak, overlap, receive interleave and wire ID succession are diagnostic.
Ownership attribution needs a causal witness. `pnpm check` covers these rules without a browser.

## Rules `pnpm check` enforces

- Source files at most 300 lines (the protocol, string tables, fixtures and
  the smoke script are exempt as data).
- No classes, no HTML string sinks, no sockets or IndexedDB outside
  `src/engine/`.
- Both string tables have the same keys and placeholders, and the Japanese
  one contains no English sentence.

## Product boundary

web/ is the only interface. The Rust Worker lives in crates/lava89-engine-worker, and Cargo.toml is a virtual workspace.
Root pnpm build and quiet release gates build this frontend with that Worker.
[Workspace](workspace.md) describes the tree and gestures. Run `pnpm --dir tiles test` from the root for the pure model.

## Public pages

Build-time scripts/site.ts emits eight page pairs under /docs/en/ and /docs/ja/, one directory each so that no address shows a file name,
/docs/privacy/, sitemap.txt, sitemap.xml, llms.txt and robots.txt. Public copy lives in the paired site-words-en.ts and site-words-ja.ts;
shared About, Docs prose and shortcuts come from the app string tables and key definitions. The shared card image is icon-512.png.

The About page of Docs links to every public page and the static privacy policy.
The app shell supplies crawler metadata and bilingual noscript links.
Run pnpm shots -- --scenes=site-about,site-features,site-guide for dark shots at
1440 and 390 pixels in tmp/shots/site-{about,features,guide}-{1440,390}-{en,ja}.png.
