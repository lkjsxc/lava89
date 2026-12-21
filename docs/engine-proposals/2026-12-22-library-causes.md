# Library query outcomes

## Purpose

Keep detailed read outcomes separate from untrusted relay text. Only the
browser library Worker and its client use these additions.

- `relay.result.cause` identifies the terminal cause for each status except `eose`. See the [API table](../../lib/README.md#detailed-query-causes).
- `{ t: 'relay-wait', sub, relay }` marks a detailed read waiting for the active or queued AUTH signature.
- `{ t: 'relay-resume', sub, relay }` clears that wait once signing ends and the read still needs a relay response.

The client fills missing results on a local cap or deadline. A terminal
receipt always wins over a fill. Each client issues one AUTH call at a time,
including during challenge replacement. See [relay auth](../relay-auth.md).
