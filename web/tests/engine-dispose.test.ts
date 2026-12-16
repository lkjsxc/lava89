import { afterEach, expect, it, vi } from 'vitest';
import { createEngine } from '../src/engine/client.ts';
import type { EngineStats, FromEngine, ToEngine } from '../src/engine/protocol.ts';

afterEach(() => vi.useRealTimers());

it.each([1, 8])('settles %i outstanding stats requests on engine disposal', async (count) => {
  vi.useFakeTimers();
  const sent: ToEngine[] = [];
  let receive: (m: FromEngine) => void = () => {};
  const close = vi.fn();
  const engine = createEngine({
    post: (m) => sent.push(m),
    listen: (fn) => {
      receive = fn;
    },
    close,
  });
  await Promise.resolve();
  const answered = engine.stats();
  const req = sent.find((m) => m.t === 'stats')!.req;
  const stats: EngineStats = {
    relays: [],
    totals: {
      eventsStored: 2,
      cacheBytes: 0,
      subscriptions: 0,
      servedFromCache: 0,
      servedFromNetwork: 0,
    },
    orchestration: { relaysCoveringFollowSet: 0, requestsCoalesced: 0 },
  };
  receive({ t: 'stats', req, stats });
  expect(await answered).toMatchObject(stats);
  const settled = vi.fn();
  for (let i = 0; i < count; i++) void engine.stats().then(settled);
  const preview = engine.articles!.preview('test');
  engine.dispose();
  expect(close).toHaveBeenCalledTimes(1);
  expect(await preview).toBeUndefined();
  expect(sent.filter((m) => m.t === 'stats')).toHaveLength(count + 1);
  expect(vi.getTimerCount()).toBe(0);
  expect(settled.mock.calls).toEqual(Array.from({ length: count }, () => [undefined]));
});
