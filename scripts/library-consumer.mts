// Type-check against the installed tarball, including existing one-argument signers.
import {
  createClient, type ClientOptions, type NostrEvent, type QueryRelayResult, type Signer,
} from 'lava89lib';

import { decode, encodeNpub, toPubkey } from 'lava89lib/nip19';

declare const signer: Signer;
const pubkey = await signer.getPublicKey();
const auth = { pubkey, signEvent: signer.signEvent };
const legacy = createClient({ relays: [], signer, auth });
const rows: NostrEvent[] = await legacy.query({ kinds: [1] });
await legacy.close();

const consent: NonNullable<ClientOptions['auth']> = {
  pubkey,
  async signEvent(event, options) {
    const signal: AbortSignal | undefined = options?.signal;
    if (signal?.aborted) throw new Error('canceled');
    return event.kind === 22242 ? null : signer.signEvent(event);
  },
};
const client = createClient({ relays: [], signer, auth: consent, budgets: { verificationBytes: 0, queryBytes: 65536 } });
const result = await client.queryDetailed({ kinds: [1] }, { maxEvents: 5000 });
for (const relay of result.relays) {
  if (relay.status === 'closed') {
    const cause: 'auth-required' | 'auth-declined' | 'auth-failed' |
      'auth-rejected' | 'auth-timeout' | 'refused' = relay.cause;
  }
}
const decline: QueryRelayResult = { url: '', status: 'closed', cause: 'auth-declined' };
// @ts-expect-error Declines cannot be reported as timeouts.
const invalid: QueryRelayResult = { url: '', status: 'timeout', cause: 'auth-declined' };
// @ts-expect-error Publication always requires a signed event.
const publish: Signer['signEvent'] = consent.signEvent;
// @ts-expect-error The publication signer has no second argument.
await signer.signEvent(rows[0], { signal: new AbortController().signal });
const key: string = toPubkey('npub1');
const pointer = decode('nevent1');
if (pointer.type === 'nevent') { const relays: string[] = pointer.relays; }
const npub: string = encodeNpub(key);
client.subscribe({ kinds: [1] }, { onEvent() {}, eoseTimeout: 3000, onEose({ complete }) { const all: boolean = complete; } });
await client.publish(rows[0], { timeout: 5000, onResult({ url, ok, message }) { const line: string = url + ok + message; } });
await client.close();

import { createClient as createReader } from 'lava89lib/read';
const reader = createReader({ relays: [], budgets: { cacheBytes: 0 } });
reader.subscribe({ kinds: [0, 1] }, { onEvent(event: NostrEvent) {} });
const cached: NostrEvent[] = await reader.query({ kinds: [1] });
// @ts-expect-error The reader cannot publish even signed events.
await reader.publish(cached[0]);
// @ts-expect-error The reader cannot authenticate.
createReader({ relays: [], auth });
await reader.close();
