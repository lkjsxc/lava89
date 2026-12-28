# Login tab (LG1)

## Purpose

The owner asked (Posts 258300 and 258418, 2026-12-14) to separate the Login tab from the Account tab, to design
Login fresh, to keep the Account tab's buttons inside the account area, to say clearly which account is in use
after a switch and whether a follow applied and persisted, and to open lava89 tabs from Welcome and Documentation.

## Where it is

- A view of its own, `login` (`web/src/views/login.ts`, `ui/login.css`), offered on New tab and in the command field
  ("Login", "sign in", "create", "nsec", "bunker"). Its ways in are `views/account-add.ts`, unchanged in behaviour.
- Opened by the bar's Sign in, Welcome's Create account, Sign in and Open Login, every signed-out or read-only "Sign
  in" or "Change sign-in", Accounts' Add account, the bar menu's Add account and Documentation's `[[open:login]]`.
  Where the workspace already has a Login tab it comes forward (`env.go`), with the keyboard on the way named.
- `/t/login` opens it from a link; the Worker accepts `login` and `welcome` among its own-tab links.

## Structure

1. Head: the icon, "Sign in to lava89", one line on what an account is here. Signed in, a tinted line says as whom
   and offers Manage accounts, so a sign-in on this tab plainly adds an account beside it.
2. "I have an account": Browser extension, Key or signer address (the field is never behind a disclosure; owner,
   2026-11-29) and Signer app (only once the engine offers pairing). Each way has its name, one line on what it
   needs, its control, and its own status line under it.
3. "New to Nostr?": one line on what Create does, then Create a new account and its status line.
4. Foot: How keys and signing in work, which opens Documentation at Keys and safety.

The two cards stand side by side from 700 px of tile (3:2, the way in first) and stack below that; under 480 px every
primary control is the width of its card, 44 px high on a touch screen.

Signing in from a visitor's layout shows the reader's own layout and drops the Login tab (`main.ts`). Signed in, an
account this tab added and that is now in use brings Accounts forward (with Back up key open for a created key) and
closes Login.

## Accounts and the account in use

- Accounts (`views/account.ts`, `account-row.ts`, `account-head.ts`) keeps no sign-in form: a head with Add account,
  one card per account with every action inside it, and an empty state that leads to Login.
- `views/account-switch.ts` says "Now using {name}" whenever the engine's active account changes, and reports a
  refused switch from the bar or the composer menu instead of dropping it.
- Follow and the other cancel-window actions say Sending, then Saved on n relays or Couldn't {verb} {target} with
  Retry, with the acting account's face through every phase ([interface-action-window.md](interface-action-window.md)).

## Checks

- `tests/login-account.test.ts`: the ways in and the key field, the hand-over to Accounts, the cards and their
  actions, the empty state, the account-change toast, and the Documentation open markers in both languages.
- `tests/cancel-window.test.ts`: a successful retry is said as saved, with its relay count and account.
