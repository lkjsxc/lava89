# Protocol 29 action window

## Purpose

Record additive Worker messages for pre-signing cancellation and delivery retry.

## Wire additions

- Input `action.window` with `op: "stage"`, `req` and `action` opts into the Worker's pre-signing window for eligible actions.
- Input `action.window` with `op: "cancel"` and `req` cancels that client's action while the window is open.
- Input `action.window` with `op: "flush"` makes that client's windows due when the page hides.
- Input `action.window` with `op: "retry"`, `req`, `as` and `id` resends a retained signed event under its original account.
- Output `action.window` with `phase: "pending"`, `req`, `account`, `deadline` and `label` describes an open window with a Unix-millisecond deadline.
- The pending `label` contains `verb` and an optional `target` for localized display.
- Output `action.window` with `phase: "sending"`, `"cancelled"` or `"superseded"` and `req` reports a transition for the original action.
- Output `action.window` with `phase: "snapshot"` and boolean `hold` pauses persistent rendering snapshots while the read model contains provisional edits.

Existing `act` and `result` retain their shapes. The mock fixture forwards
staged actions to its ordinary fixture actions. The real Worker and a
loopback relay verify signing and publication timing.
