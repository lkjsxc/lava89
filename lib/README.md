# lava89lib

[Project home, examples and issues](https://github.com/lkjsxc/lava89lib).
The implementation and package source remain in the lava89 repository.
See the [changelog](CHANGELOG.md) for release details.

## Purpose

Browser-only Nostr read and publish API using the Rust/Wasm relay scheduler,
verified event store and protocol codecs from [lava89](https://github.com/lkjsxc/lava89).
It has no account, key vault, UI, backend or default relay list.

## Contents

- Install
- Tiles
- Read
- Send
- API
- Browser support and bundlers
- Limits
- License

## Install

```sh
npm install lava89lib
```

Once a release is available, you can optionally install `lava89lib` from its
GitHub tarball.

```sh
npm install https://github.com/lkjsxc/lava89/releases/download/lava89lib-v0.3.0/lava89lib-0.3.0.tgz
```

## Tiles

Import layout helpers separately to use them without loading the Nostr
client, Worker or Wasm. TypeScript resolves the bundled declarations.

```js
import { pane, split } from 'lava89lib/tiles';

const layout = split('row', [pane(['home']), pane(['inbox'])]);
```

The modules come from the [lava89-tiles 0.1.0 release](https://github.com/lkjsxc/lava89/releases/tag/lava89-tiles-v0.1.0).
The package builder verifies the archive SHA-256 before copying its ESM,
declarations, LICENSE and NOTICE. Set `LAVA89_TILES_TARBALL` to an existing
copy of that archive to build offline.

## Read

```js
import { createClient } from 'lava89lib';

const client = createClient({ relays: ['wss://your-relay.example'] });
await client.ready;
const recent = await client.query({ kinds: [1], limit: 20 }, { timeout: 5000 });
console.log(recent);

const sub = client.subscribe([{ kinds: [1], limit: 0 }], {
  onEvent: event => console.log(event.content),
  onEose: () => console.log('Historical reads complete'),
  onError: error => console.error(error),
});
await sub.ready;
// When this view is no longer needed:
sub.close();
await client.close();
```

Each client owns one dedicated module Worker, relay connections and a bounded
verified event cache. Memory is the default. For persistent caching, set
`storage: { namespace: 'my-reader' }`; a same-origin exclusive Web Lock prevents
two concurrent clients from using the same namespace. Distinct namespaces
never share state. A namespace can be reopened after its client closes.
Wasm compilation can overlap Worker loading. Verification reuses bounded
public point tables. A relay copy reuses a verified event only when every
field, including the signature, matches that client's in-memory record.
All other events, including those restored from storage or submitted for
publication, undergo ID and signature checks. The shared cache keeps valid
kind-0 metadata when a malformed revision arrives.
Ready means the Worker, storage and relay configuration are ready, not that
every socket has opened. Explicitly configured sockets warm during startup
and for one second after a subscription closes, then idle sockets close.
The scheduler batches filters within a subscription, honors relay cooldowns
and slot limits, and can give an aged historical read a turn. Each
subscription uses the caller's configured relays and filters. Author-based
Following shards and relay discovery belong to the lava89 app.
A live subscription reconnects after a socket loss. When its Worker timer
resumes after suspension, the engine checks open relays and replaces
unresponsive connections. An established read can replay with timestamp
overlap after reconnect. A subscription still reports EOSE at most once,
and reconnect still depends on the relay and the requested filters.
Storage errors during periodic persistence are reported through
`onStorageError(error)`. No secrets or signer objects enter storage.

## Send

```js
const client = createClient({
  relays: ['wss://your-relay.example'],
  signer: window.nostr,
});
const result = await client.publish({
  kind: 1,
  created_at: Math.floor(Date.now() / 1000),
  tags: [],
  content: 'Hello, Nostr',
});
console.log(result.id, result.relays);
await client.close();
```

A NIP-07-shaped signer provides `getPublicKey()` and `signEvent(event)`.
An already signed event (including id and sig) needs no signer. A signer
cannot substitute a different payload; the engine verifies the ID and signature.
The library never creates, requests or persists a secret key.

## API

| Method | Result |
| --- | --- |
| `createClient({ relays, storage?, signer?, onStorageError? })` | Client, with a `ready` promise |
| `subscribe(filters, { onEvent, onEose?, onError? })` | Subscription, with a `ready` promise and idempotent `close()` |
| `query(filters, { timeout? })` | Promise of unique verified events until all requested historical reads reach EOSE or the deadline |
| `publish(event)` | Promise of `{ id, relays: [{ url, ok, message }] }` |
| `setRelays(relays)` | Promise, reconfigures current subscriptions |
| `close()` | Promise, releases all owned resources; idempotent |

A filter is a NIP-01 object or an array of filters (OR). Event timestamps and
filter times are Unix seconds. The query timeout is milliseconds (default
10000, maximum 300000), including startup. Subscription EOSE is reported once,
when all current relay/filter reads have returned EOSE, not when an unreachable
relay times out. A query timeout returns collected events, not proof of
absence. `onEvent` can also receive locally verified cached matches before
relay results; cache matches may come from earlier relays of the same client.
Relay search terms are opaque and are not evaluated against the cache.

Publication returns one result per normalized configured relay. `ok: true`
requires its actual OK response; a negative OK carries its relay message.
Missing responses return `ok: false, message: 'timeout'` within 30 seconds
of entering the engine. A disconnected or unwilling relay is not success.
No implicit recipient discovery or fallback relays are used. NIP-42 relay
authentication is not part of this API. The signer may need user approval.
Publication work uses the shared bounded relay scheduler for the lifetime of
the pending request. The lava89 app's durable account outbox is separate.
Closing a client rejects its pending operations and stops its Worker;
a final bounded storage checkpoint is attempted, with a 3-second
termination fallback. Await close before reopening a named namespace.

## Browser support and bundlers

Modern Chromium, Firefox and Safari/WebKit with WebAssembly, dedicated
module Workers and secure-context browser APIs. Named persistence additionally
requires IndexedDB and Web Locks. No SharedWorker, cross-origin isolation,
Node.js, SSR or secret-key implementation. All assets are resolved relative
to the installed package; serve them from your own origin and allow the
Worker and configured WebSocket endpoints in your CSP.

- **Vite**: exclude `lava89lib` from dependency prebundling
  (`optimizeDeps: { exclude: ['lava89lib'] }`). The module Worker uses
  `new URL('./worker.js', import.meta.url)`; Vite resolves it and the Wasm asset.
- **webpack 5**: import the package normally; its statically analyzable Worker
  and Wasm URLs are asset references. Use an ESM-compatible Worker output.
- **esbuild**: esbuild does not automatically emit Worker URL assets. Copy
  `index.js`, `worker.js`, `lava89_engine.js` and
  `lava89_engine_bg.wasm` from the package to one served directory; mark
  `lava89lib` external and map it to the copied index using an import map.
- **Plain ESM**: serve the installed package directory with JavaScript and
  application/wasm MIME types and import its index.js via a relative URL.

The example directory is a minimal plain ESM app. Serve the installed package
root and open its example/index.html.

## Limits

Up to 24 normalized relays, 32 subscriptions, eight filters per subscription,
32 pending operations and 32 KiB of filters per subscription. IDs and authors
must be full lowercase hex values. Relay requests respect negotiated/engine
limits (default historical cap 200 per filter). Relays with scarce slots
may delay some reads. A query collects at most 4096 distinct events.
Subscription deduplication is bounded to 4096 IDs; very long sessions can
receive an old ID again. Memory cache uses the engine's bounded store;
persistence retains up to 512 recent events or 4 MiB. Cache results are
not guaranteed complete; expired, replaced or evicted events may be absent.
Raw frames are capped at 1 MiB.

## License

Apache-2.0, copyright lkjsxc. See LICENSE, NOTICE and THIRD_PARTY_NOTICES.txt
in the package.
The optional Bergamot entry in `NOTICE` belongs to the app. This package
contains no translation assets.
