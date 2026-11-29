import { afterEach, expect, it, vi } from 'vitest';
import { createPairingClient } from '../src/engine/client-pairing.ts';
import type { ToEngine } from '../src/engine/protocol.ts';

afterEach(() => vi.useRealTimers());

function fixture() {
  const sent: ToEngine[] = [];
  const client = createPairingClient({
    post: (message) => {
      sent.push(message);
    },
    listen() {},
    close() {},
  });
  return { client, sent };
}
const pending = () =>
  ({
    t: 'signer.pairing',
    phase: 'waiting',
    uri: 'nostrconnect://fixture?secret=fixture',
    expiresAt: Date.now() + 300_000,
  }) as const;
it('claims a pairing only for a live view, and claims again after reconnect', () => {
  const { client, sent } = fixture();
  const off = client.acquire(),
    second = client.acquire();
  expect(sent).toEqual([{ t: 'signer.pairing.watch' }]);
  expect(client.state.get()).toBeUndefined();
  client.receive(pending());
  expect(client.state.get()?.phase).toBe('waiting');
  client.receive({ t: 'reconnect' });
  expect(client.state.get()).toBeUndefined();
  client.receive({ t: 'ready', version: 13, engine: 'fixture' });
  expect(sent).toHaveLength(2);
  off();
  off();
  second();
  client.receive({ t: 'ready', version: 13, engine: 'fixture' });
  expect(sent).toHaveLength(2);
  client.dispose();
});
it('retires the URI when the peer binds, on expiry, and on disposal', async () => {
  vi.useFakeTimers();
  const { client } = fixture();
  const first = pending();
  client.receive(first);
  expect(client.state.get()).toMatchObject({ phase: 'waiting', uri: first.uri });
  await vi.advanceTimersByTimeAsync(120_000);
  client.receive({ t: 'signer.pairing', phase: 'waiting', expiresAt: first.expiresAt });
  expect(client.state.get()).toEqual({ phase: 'waiting', expiresAt: first.expiresAt });
  await vi.advanceTimersByTimeAsync(180_000);
  expect(client.state.get()).toEqual({ phase: 'expired' });
  client.receive(first);
  expect(client.state.get()).toEqual({ phase: 'expired' });
  client.receive(pending());
  client.dispose();
  client.receive(pending());
  expect(client.state.get()).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});
