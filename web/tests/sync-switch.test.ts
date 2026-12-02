import { afterEach, expect, it, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import { createSignerOrchestrator } from '../src/engine/signer-orchestrator.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('cancels an in-flight extension read and never starts a later decrypt or signer reply', async () => {
  vi.useFakeTimers();
  const account = 'd'.repeat(64);
  let answer!: (key: string) => void;
  const getPublicKey = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        answer = resolve;
      }),
  );
  const signEvent = vi.fn();
  const encrypt = vi.fn();
  const decrypt = vi.fn();
  vi.stubGlobal('nostr', { getPublicKey, signEvent, nip44: { encrypt, decrypt } });
  const messages: ToEngine[] = [];
  const client = createSyncClient(
    { post: (msg) => messages.push(msg), listen() {}, close() {} },
    createSignerOrchestrator(),
  );
  client.session(account, 'extension');
  const read = client.request(account, { op: 'read', tags: ['lava89:wm:wide'] });
  await vi.advanceTimersByTimeAsync(0);
  const req = messages.find((m) => m.t === 'sync.request')!.req;
  const signer = {
    t: 'sync.signer' as const,
    weight: 2 as const,
    req,
    call: 'delayed',
    account,
    operation: 'nip44.decrypt' as const,
    data: 'ciphertext',
    expiresAt: Date.now() + 60_000,
  };
  client.receive(signer);
  await vi.advanceTimersByTimeAsync(0);
  expect(getPublicKey).toHaveBeenCalledTimes(1);
  client.session(account, 'extension-opt-out');
  expect(await read).toMatchObject({ status: 'cancelled' });
  expect(messages.at(-1)?.t).toBe('sync.cancel');
  answer(account);
  client.receive(signer);
  await vi.advanceTimersByTimeAsync(120_100);
  expect(getPublicKey).toHaveBeenCalledTimes(1);
  for (const method of [decrypt, encrypt, signEvent]) expect(method).not.toHaveBeenCalled();
  expect(messages.map((m) => m.t)).toEqual(['sync.request', 'sync.cancel']);
  expect(client.status.get()).toMatchObject({ state: 'disabled', reason: 'opt-out', pending: 0 });
  client.cancel();
});
