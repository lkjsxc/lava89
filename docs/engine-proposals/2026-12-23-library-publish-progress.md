# Library publication progress

## Purpose

A page should show each relay's answer when it arrives. One silent relay
must not hold back the others or decide how long the caller waits.

## Messages

- `publish` accepts optional `timeout` in milliseconds, 1 to 300000. The
  library client sends 10000 unless the caller chooses another value.
  Signing happens first and is not counted.
- `publish-relay` carries `req` and one `{ url, ok, message }` result. It is
  emitted once per relay, on its first OK or a declined sign-in.
- `published` is unchanged and still ends the request. Relays without an
  answer appear there with `timeout`.

A disconnect or failed send is not an answer, because the relay can
reconnect and accept the event before the deadline. The app contract,
scheduler, store and budgets are unchanged.

## Verification

Run `sh scripts/check-lava89lib-fast.sh`. Native tests cover repeated OKs,
declined sign-in and a short deadline on the timer path. The packed browser
check covers prompt answers beside a silent relay.
