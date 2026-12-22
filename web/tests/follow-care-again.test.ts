// One press follows everyone only the relays' copies still name, and many relay rows fold to those that differ.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import type { Action, FollowCareUpdate } from '../src/engine/protocol.ts';
import {
  chunk,
  DAY,
  DEVICE,
  DEVICE_KEYS,
  k,
  OLD,
  OLD_KEYS,
  progress,
  seen,
  setup,
  started,
} from './follow-care-fixture.ts';
import { PUBKEY } from './vault-ui-fixture.ts';

type X = ReturnType<typeof setup>;
const probe = (x: X, ...updates: FollowCareUpdate[]): void => {
  vi.advanceTimersByTime(0);
  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
  x.push(started(), chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS), ...updates);
};
const done = (extra = {}): FollowCareUpdate => ({
  kind: 'finished',
  outcome: { kind: 'completeBounded' },
  progress: progress(extra),
});
const old = chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it('follows everyone again in one edit, saying what the list becomes, then reads this device', async () => {
  const x = setup(39);
  let answer: (r: ActResult) => void = () => {};
  const act = vi.fn((_: Action) => new Promise<ActResult>((r) => (answer = r)));
  Object.assign(x.env.engine, { act });
  probe(x, old, done());
  const button = (): HTMLButtonElement => x.el.querySelector('[data-f="fc-all"]')!;
  expect(button().textContent).toBe('Follow all 2 again');
  expect(x.text('.fc-lost .fc-act .fc-note')).toMatch(/^Your list goes from 3 to 5 people/);
  x.press('fc-all');
  expect(act).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ a: 'follow.many', pubkeys: [k('4'), k('5')] }),
  );
  expect(act.mock.calls[0]![0]).not.toHaveProperty('address');
  expect(button().disabled).toBe(true);
  answer({ ok: true } as ActResult);
  await vi.advanceTimersByTimeAsync(1100);
  expect(x.text('.fc-device .fc-act .fc-note')).toBe('2 people are on your list again.');
  expect(x.queries.at(-1)).toEqual({ kind: 'recovery', mode: 'cacheOnly' });
});

it('never offers the reader, whom many old lists also name', () => {
  const x = setup(39);
  probe(x, chunk('wss://old.example', OLD, 900 * DAY, [PUBKEY, ...OLD_KEYS]), done());
  expect(x.text('[data-f="fc-all"]')).toBe('Follow all 2 again');
  expect(x.text('.fc-relays')).toContain('2 not in yours');
});

it('keeps the people and the button after a refusal', async () => {
  const x = setup(39);
  Object.assign(x.env.engine, {
    act: vi.fn(async () => ({
      ok: false,
      error: { code: 'not-found', message: 'list-not-fresh' },
    })),
  });
  probe(x, old, done());
  x.press('fc-all');
  await vi.advanceTimersByTimeAsync(0);
  expect(x.el.querySelector<HTMLButtonElement>('[data-f="fc-all"]')!.disabled).toBe(false);
  expect(x.queries).toHaveLength(2);
});

it('offers the one press to no older engine and to nobody beside a newer copy', () => {
  const x = setup();
  probe(x, old, done());
  expect(x.el.querySelector('[data-f="fc-all"]')).toBeNull();
  x.unmount();
  const y = setup(39);
  probe(y, old, chunk('wss://new.example', k('f'), 1100 * DAY, DEVICE_KEYS), done());
  expect(y.el.querySelector('[data-f="fc-all"]')).toBeNull();
});

it('folds relays with nothing to compare once there are more than six', () => {
  const x = setup(39);
  const plain = Array.from({ length: 7 }, (_, i) => `wss://r${i}.example`);
  probe(x, ...plain.map((relay) => seen(relay, 'sent')));
  expect(x.text('.fc-more summary')).toBe('0 of 7 relays answered');
  x.push(
    ...plain.map((relay) => seen(relay, 'eoseNoMatching')),
    {
      kind: 'relayProgress',
      observation: {
        relay: 'wss://old.example',
        outside: true,
        status: { kind: 'eoseVerified' },
        snapshot: OLD,
        verifiedCount: 1,
      },
    },
    old,
    done({ eligibleRelays: 8, outsideRelays: 5, sentFilters: 8 }),
  );
  const open = [...x.el.querySelectorAll('.fc-relays > .fc-list > .fc-relay')];
  expect(open).toHaveLength(1);
  expect(open[0]!.textContent).toContain('2 not in yours · not in your relay list');
  expect(x.text('.fc-more summary')).toBe('7 more relays with the same list, no list or no answer');
  expect(x.text('.fc-relays > .fc-note')).toContain(
    'Asked 3 of your 5 relays and 5 others already open.',
  );
});
