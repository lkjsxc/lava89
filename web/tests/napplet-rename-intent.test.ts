import { expect, it, vi } from 'vitest';
import { createNappletIntent } from '../src/napplets/napplet-intent.ts';
import type { ViewEnv } from '../src/views/registry.ts';

it('advertises the new handler name and accepts both old and new selections', async () => {
  const open = vi.fn();
  const env = { open, visible: { get: () => true } } as unknown as ViewEnv;
  const intent = createNappletIntent(env, new AbortController().signal);
  const send = vi.fn();
  await intent({ type: 'intent.available', id: '1', archetype: 'hashtag' }, send);
  expect(send.mock.calls[0]?.[0].availability.candidates[0].id).toBe('lava89:hashtag');
  for (const handler of ['lkjstr:hashtag', 'lava89:hashtag']) {
    await intent(
      {
        type: 'intent.invoke',
        id: '2',
        request: {
          archetype: 'hashtag',
          action: 'open',
          convention: 'napplet:hashtag/open',
          payload: 'nostr',
          handler,
        },
      },
      send,
    );
    expect(send.mock.calls.at(-1)?.[0].result).toMatchObject({
      ok: true,
      handler: 'lava89:hashtag',
    });
  }
  expect(open).toHaveBeenCalledTimes(2);
});
