# lava89lib

Read, follow and publish Nostr events from a web page. Relay connections,
signature checks and duplicate removal run in a Web Worker, so your page
stays responsive.

- One `subscribe()` call reads from several relays, verifies every event and
  keeps listening for new ones.
- A slow or silent relay does not hold back the others.
- Posting uses the visitor's NIP-07 extension. The library never handles
  secret keys.

It is for browsers only, with no backend, account system or default relays.
The Wasm engine adds about 450 kB gzipped, or about 300 kB for
[pages that only read](#read-only-with-a-smaller-download). If you only
need to encode or sign events, or you run in Node.js, a smaller toolkit such
as nostr-tools fits better.

[Examples, project home and issues](https://github.com/lkjsxc/lava89lib) |
[Changelog](CHANGELOG.md)

## Install

```sh
npm install lava89lib
```

With Vite 7 or earlier, add this to `vite.config.js`. Vite 8 works without it.

```js
export default { optimizeDeps: { exclude: ['lava89lib'] } };
```

For other bundlers, see
[Browser support and bundlers](#browser-support-and-bundlers).

## Examples

The three examples below are complete scripts, tested on every change. To run
them with their HTML:

```sh
git clone https://github.com/lkjsxc/lava89lib
cd lava89lib/example
npm install && npm start
```

### Show a profile

```js
import { createClient } from 'lava89lib';
import { toPubkey } from 'lava89lib/nip19';
const relays = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

const $ = id => document.getElementById(id);
const notes = [];
let newest = 0;

function show(event) {
  if (event.kind === 0) {
    // Relays can hold different versions of a profile. Keep the newest.
    if (event.created_at <= newest) return;
    let profile;
    try { profile = JSON.parse(event.content); } catch { return; }
    newest = event.created_at;
    $('name').textContent = profile?.display_name || profile?.name || 'No name';
    $('about').textContent = profile?.about ?? '';
    $('picture').hidden = !/^https:/.test(profile?.picture);
    if (!$('picture').hidden) $('picture').src = profile.picture;
    return;
  }
  notes.push(event);
  notes.sort((a, b) => b.created_at - a.created_at).splice(5);
  $('notes').replaceChildren(...notes.map(note => {
    const row = document.createElement('li');
    row.textContent = note.content;
    return row;
  }));
}

try {
  const pubkey = toPubkey(new URLSearchParams(location.search).get('who') ?? '');
  // subscribe() shows each event as it arrives. query() waits for every relay.
  createClient({ relays }).subscribe([
    { kinds: [0], authors: [pubkey], limit: 1 },
    { kinds: [1], authors: [pubkey], limit: 5 },
  ], {
    onEvent: show,
    onEose() {
      if (!newest) $('name').textContent = 'No profile found';
      if (!notes.length) $('status').textContent = 'No notes found.';
    },
    onError: error => { $('status').textContent = error.message; },
  });
} catch (error) {
  $('name').textContent = 'Cannot show this profile';
  $('status').textContent = error.message;
}
```

### Follow a hashtag live

```js
import { createClient } from 'lava89lib';
const relays = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

const $ = id => document.getElementById(id);
const tag = (new URLSearchParams(location.search).get('tag') ?? 'nostr').replace(/^#/, '').toLowerCase();
const notes = [];
$('title').textContent = '#' + tag;

createClient({ relays }).subscribe({ kinds: [1], '#t': [tag], limit: 20 }, {
  // Events arrive verified and without duplicates, first stored ones, then live ones.
  onEvent(event) {
    notes.push(event);
    notes.sort((a, b) => b.created_at - a.created_at).splice(20);
    $('status').textContent = '';
    $('notes').replaceChildren(...notes.map(note => {
      const row = document.createElement('li');
      row.textContent = note.content;
      return row;
    }));
  },
  onEose() { if (!notes.length) $('status').textContent = 'No notes yet. New ones will appear here.'; },
  onError: error => { $('status').textContent = error.message; },
});
```

### Post with a NIP-07 extension

```js
import { createClient } from 'lava89lib';
const relays = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

const $ = id => document.getElementById(id);

$('form').addEventListener('submit', async submit => {
  submit.preventDefault();
  const button = submit.submitter;
  button.disabled = true;
  $('results').replaceChildren();
  $('status').textContent = 'Waiting for your signature and the relays...';
  // Read window.nostr on click: extensions can add it after the page loads.
  const client = createClient({ relays, signer: window.nostr });
  try {
    await client.publish({
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: $('text').value,
    }, {
      onResult({ url, ok, message }) {
        const row = document.createElement('li');
        row.textContent = `${url} ${ok ? 'accepted' : message}`;
        $('results').append(row);
      },
    });
    $('status').textContent = 'Done.';
  } catch (error) {
    $('status').textContent = 'Not posted: ' + error.message;
  } finally {
    button.disabled = false;
    await client.close();
  }
});
```

## Read only, with a smaller download

New in 0.6.0, `lava89lib/read` is for pages that only show profiles or notes
and never post. Startup files are about 314 kB gzipped, instead of about
463 kB for the main entry.

```js
import { createClient } from 'lava89lib/read';

const client = createClient({
  relays: ['wss://relay.damus.io', 'wss://nos.lol'],
  budgets: { cacheBytes: 0 }, // keep no events after they are shown
});
const list = document.querySelector('ul');

client.subscribe({ kinds: [1], '#t': ['nostr'], limit: 20 }, {
  onEvent(event) {
    const item = document.createElement('li');
    item.textContent = event.content;
    list.append(item);
  },
  onError: console.error,
});
```

- `ready`, `subscribe`, `query`, `setRelays` and `close` work as in the main
  entry, and every event is still verified.
- It cannot publish, sign in to relays (NIP-42) or report per-relay query
  results (`queryDetailed`). Import from `lava89lib` for those.
- Each filter gets up to 200 stored events per relay and does not page
  further back.
- Import only one entry on a page. Loading both downloads both engines.

## Good to know

- Events arrive in relay order, so sort them by `created_at`. Profiles and
  other replaceable events can arrive in several versions. Keep the newest.
- Use `subscribe()` to show results as they arrive. `query()` returns once,
  after every relay has answered or the timeout has passed.
- `onEose({ complete })` runs once. `complete` is `false` when a relay is
  still silent after `eoseTimeout`. Live events continue either way.
- Result URLs are normalized: `wss://relay.example` becomes
  `wss://relay.example/`.
- If the visitor declines to sign, or the extension fails, `publish()` rejects
  with an `Error` whose `code` is `'signer-failed'`. Its `cause` is what the
  extension threw. Extensions do not report the two cases consistently.
- Create one client per page and reuse it. Call `close()` when finished.

## Identifiers

`lava89lib/nip19` converts public identifiers without loading the Wasm engine.

| Function | Result |
| --- | --- |
| `toPubkey(value)` | Hex public key from an npub, nprofile or hex key |
| `decode(value)` | Typed fields of an npub, note, nprofile, nevent or naddr |
| `encodeNpub(pubkey)`, `encodeNote(id)` | The npub or note form of a hex value |

`toPubkey` and `decode` accept an optional `nostr:` prefix and refuse `nsec`
secret keys. All functions throw a `TypeError` for invalid input.

## How it works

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
and slot limits, and can give an aged historical read a turn. A
subscription that has reached EOSE stays open without using a read slot, unless
the relay refuses more subscriptions. A relay that is slow to answer is not
asked again for 30 seconds, or 5 while another read waits for a slot. Each
subscription uses the caller's configured relays and filters. Author-based
Following shards and relay discovery belong to the [lava89 app](https://lava89.lkjsxc.com/).
A live subscription reconnects after a socket loss. When its Worker timer
resumes after suspension, the engine checks open relays and replaces
unresponsive connections. An established read can replay with timestamp
overlap after reconnect. A subscription still reports EOSE at most once,
and reconnect still depends on the relay and the requested filters.
Storage errors during periodic persistence are reported through
`onStorageError(error)`. No secrets or signer objects enter storage.

A NIP-07-shaped signer provides `getPublicKey()` and `signEvent(event)`.
An already signed event (including id and sig) needs no signer. A signer
cannot substitute a different payload; the engine verifies the ID and signature.
The library never creates, requests or persists a secret key.

## API

| Method | Result |
| --- | --- |
| `createClient({ relays, storage?, signer?, auth?, budgets?, onStorageError? })` | Client, with a `ready` promise |
| `subscribe(filters, { onEvent, onEose?, onError?, eoseTimeout? })` | Subscription, with a `ready` promise and idempotent `close()` |
| `query(filters, { timeout?, maxEvents? })` | Promise of unique verified events until all requested historical reads reach EOSE or the deadline |
| `queryDetailed(filters, { timeout?, maxEvents? })` | Promise of `{ events, relays: [{ url, status, cause?, reason? }] }` |
| `publish(event, { timeout?, onResult? })` | Promise of `{ id, relays: [{ url, ok, message }] }` |
| `setRelays(relays)` | Promise, reconfigures current subscriptions |
| `close()` | Promise, releases all owned resources; idempotent |

A filter is a NIP-01 object or an array of filters (OR). Event timestamps and
filter times are Unix seconds. The query timeout is milliseconds (default
5000, maximum 300000), including startup. Subscription EOSE is reported once,
with `complete: true` when all current relay/filter reads have returned EOSE,
or `complete: false` after `eoseTimeout` milliseconds (default 5000,
`Infinity` to wait for every relay). A query timeout returns collected events, not proof of
absence. `onEvent` can also receive locally verified cached matches before
relay results; cache matches may come from earlier relays of the same client.
Relay search terms are opaque and are not evaluated against the cache.

Publication returns one result per normalized configured relay. `ok: true`
requires its actual OK response; a negative OK carries its relay message.
`onResult` receives each result as soon as that relay answers. Relays that
have not answered after `timeout` milliseconds (default 10000, maximum
300000, not counting the signature) return `ok: false, message: 'timeout'`.
Such a relay may still have stored the event. A disconnected or unwilling relay is not success.
No implicit recipient discovery or fallback relays are used. The signer may need user approval.
Publication work uses the shared bounded relay scheduler for the lifetime of
the pending request. The lava89 app's durable account outbox is separate.
Closing a client rejects its pending operations and stops its Worker;
a final bounded storage checkpoint is attempted, with a 3-second
termination fallback. Await close before reopening a named namespace.

### Relay authentication

Optional `auth: { pubkey, signEvent }` enables NIP-42 for eligible reads and
same-author writes refused with `auth-required:`. The client calls
`signEvent(event, { signal })` for one AUTH at a time. One-argument signers
still work. The signing deadline is 60 seconds. Query and publication
deadlines still apply. A challenge alone never prompts.

Resolve to `null` to decline a normalized relay for this client, including
after reconnects and `setRelays`. When refusal storage fills (256 by default), the client
stops prompting for new relays and reports `auth-required` for those reads.
Throws, rejections and invalid signatures are retryable on a new challenge.
The client aborts the signal when a job becomes obsolete or the client
closes or fails. Late replies are ignored. If a signer ignores cancellation,
further AUTH calls wait for it to settle.

### Signer consent

Each `signEvent` outcome maps to one user choice. A signed event signs in.
`null` means "refuse this relay": the client will not ask it again, and a
new client starts over. A throw means "not now" or "the signer said no";
the relay can ask on a later read. Ask before calling an external signer so
the user sees which relay is asking.

An aborted `signal` means the library no longer needs the signature. It
cannot close a window owned by an extension or remote signer, so tell the
user that window may still be open. Settle your promise promptly, for
example with a Stop waiting button, because an open call holds the only
signing slot. A late result is discarded.

### Detailed query causes

Each normalized relay gets one result. Both query forms count unique verified events
including cache hits. Set `maxEvents` to a positive safe integer for an additional limit.
Optional `reason` is untrusted relay text for display only (up to 512 characters).

| `status` | `cause` |
| --- | --- |
| `eose` | omitted |
| `truncated` | `page-full` for a full relay page or `event-cap` for the local cap |
| `disconnected` | `connection-lost` or `reconfigured` by `setRelays` |
| `timeout` | `auth-pending` while awaiting a signature, otherwise `no-answer` |
| `closed` | `auth-required`, `auth-declined`, `auth-failed` (signer), `auth-timeout`, `auth-rejected` (relay) or `refused` (other CLOSED) |

## Browser support and bundlers

Modern Chromium, Firefox and Safari/WebKit with WebAssembly, dedicated
module Workers and secure-context browser APIs. Named persistence additionally
requires IndexedDB and Web Locks. No SharedWorker, cross-origin isolation,
Node.js, SSR or secret-key implementation. All assets are resolved relative
to the installed package; serve them from your own origin and allow the
Worker and configured WebSocket endpoints in your CSP.

- **Vite 7 and earlier**: exclude `lava89lib` from dependency prebundling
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

The example directory is a plain ESM app with a signer consent card and a
relay ledger for `queryDetailed`. Serve the installed package root and open
its example/index.html.

## Limits

Pass optional integer fields in `createClient({ relays, budgets: { verificationBytes: 0 } })`.
Zero disables point caching. Every signature still receives the same checks.
All budgets apply to one client. A byte reservation estimates retained work,
excluding transient buffers and browser or allocator overhead.

| Field | Default | Range | Resource |
| --- | --- | --- | --- |
| `verificationBytes` | 512 KiB | 0-8 MiB | Public author and generator tables and identifiers |
| `cacheBytes` | 64 MiB | 1-64 MiB | Store managed memory, including indexes |
| `snapshotBytes` | 4 MiB | 2 bytes-16 MiB | Serialized recent events |
| `maxRestoreEvents` | 512 | 1-4096 | Synchronous verification work at startup, also limits snapshot rows |
| `subscriptionBytes` | 64 MiB | 1 byte-128 MiB | All filters, relay routes, page state and deduplication windows |
| `dedupBytes` | 1 MiB | 1 KiB-4 MiB | Per subscription, 192 bytes charged per recent ID |
| `declineBytes` | 8 KiB | 32 bytes-1 MiB | AUTH refusal digests, 32 bytes each |
| `publicationBytes` | 32 MiB | 1 byte-64 MiB | Pending serialized events plus 8 KiB per destination |
| `queryBytes` | 32 MiB | 1 byte-64 MiB | Collected event strings and structure across active queries |
| `maxRelays` | 24 | 1-64 | Distinct normalized routes |
| `maxPending` | 64 | 1-64 | Outstanding publish and relay changes |

Wider filters and more destinations consume more capacity. A rejected
`setRelays` leaves live routes intact. A query hitting either local limit
returns what fits. Detailed queries report `event-cap` for unfinished routes.
A long subscription can receive an old ID again after its window rolls over.
Cache results may be incomplete. Lowering the snapshot budget can skip an
oversized previous snapshot. Raw frames are limited to 1 MiB, normalized
relay URLs to 4 KiB and filters to 32 KiB per subscription. IDs and authors
must be full lowercase hex. Relay pages default to 200 events per filter.

## Source

The implementation is part of [lava89](https://github.com/lkjsxc/lava89).
Each version is also a
[GitHub release archive](https://github.com/lkjsxc/lava89/releases/tag/lava89lib-v0.6.0).

## License

Apache-2.0, copyright lkjsxc. See LICENSE, NOTICE and THIRD_PARTY_NOTICES.txt
in the package.
The optional Bergamot entry in `NOTICE` belongs to the app. This package
contains no translation assets.
