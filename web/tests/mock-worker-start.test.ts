import { expect, it, vi } from 'vitest';
import type { FromEngine, ToEngine } from '../src/engine/protocol.ts';

it('the browser Worker waits for the configured account fixture', async () => {
  vi.useFakeTimers();
  const messages: FromEngine[] = [];
  const scope = {
    postMessage: (message: FromEngine) => messages.push(message),
    onmessage: null as ((event: MessageEvent<ToEngine>) => void) | null,
  };
  vi.stubGlobal('self', scope);
  const send = (data: ToEngine) => scope.onmessage?.(new MessageEvent('message', { data }));
  try {
    await import('../src/engine/mock/worker.ts');
    vi.advanceTimersByTime(200);
    expect(messages).toEqual([]);
    send({
      t: 'configure',
      config: {
        language: 'en',
        heuristics: true,
        prefetch: true,
        mock: { live: false, accounts: 'none' },
      },
    });
    expect(messages[0]).toMatchObject({ t: 'ready', engine: 'mock' });
    expect(messages.find((message) => message.t === 'accounts')).toEqual({
      t: 'accounts',
      accounts: [],
    });
  } finally {
    send({ t: 'detach' });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
