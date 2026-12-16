// Follow care's write and lifecycle safety: no Follow while a relay holds a newer or same-second list, a replaced read
// waits instead of reclaiming the one request, a cancelled read keeps nothing, and profiles load one page at a time.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFollowCare } from '../src/engine/client-follow-care.ts';
import type { Transport } from '../src/engine/client-transport.ts';
import type { FollowCareUpdate, Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import {
  chunk,
  DAY,
  DEVICE,
  DEVICE_KEYS,
  k,
  OLD,
  OLD_KEYS,
  person,
  progress,
  setup,
  started,
} from './follow-care-fixture.ts';

const NEWER =
  'A relay holds a newer list than this device. Following from here would replace it and drop what only it has, so no one is offered until this device has that list.';
const done = (kind: 'completeBounded' | 'partial' | 'cancelled'): FollowCareUpdate => ({
  kind: 'finished',
  outcome: { kind },
  progress: progress(),
});
const probe = (x: ReturnType<typeof setup>): void => {
  vi.advanceTimersByTime(0);
  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  setLang('en');
});

it('offers no one to follow while a relay copy is newer or signed in the same second', () => {
  for (const at of [1100 * DAY, 1000 * DAY])
    for (const outcome of ['completeBounded', 'partial'] as const) {
      const x = setup();
      probe(x);
      x.push(
        started(),
        chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS),
        chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS),
        chunk('wss://new.example', k('f'), at, [...DEVICE_KEYS, k('9')]),
        done(outcome),
      );
      expect(x.text('.fc-lost'), `${at} ${outcome}`).toBe(NEWER);
      expect(x.people).toEqual([]);
      expect(x.el.querySelector('.fc-people')).toBeNull();
      const verdict =
        at > 1000 * DAY ? 'Newer than this device' : 'Another list signed at the same second';
      expect(x.text('.fc-relays')).toContain(verdict);
      x.unmount();
    }
});

it('tells the replaced owner apart from scope loss, and that owner waits for a press', () => {
  const posts: unknown[] = [];
  const transport = { post: (m: unknown) => posts.push(m) } as unknown as Transport;
  const care = createFollowCare(transport, new AbortController().signal);
  care.receive({ t: 'ready', version: 33 } as never);
  const first = vi.fn();
  const second = vi.fn();
  const query = { kind: 'recovery', mode: 'cacheOnly' } as const;
  care.start(query, () => {}, first);
  care.start(query, () => {}, second);
  expect(first).toHaveBeenCalledExactlyOnceWith('replaced');
  expect(second).not.toHaveBeenCalled();
  expect(posts.map((m) => (m as { t: string; req: string }).t)).toEqual([
    'follow-care.start',
    'follow-care.cancel',
    'follow-care.start',
  ]);

  const x = setup();
  vi.advanceTimersByTime(0);
  x.push(started(), chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS), done('completeBounded'));
  x.lose('replaced');
  expect(x.el.dataset.state).toBe('elsewhere');
  expect(x.text('.fc-say')).toBe('Another Follow care tab on this page is reading now.');
  vi.advanceTimersByTime(10_000);
  expect(x.queries).toHaveLength(1);
  x.press('fc-here');
  vi.advanceTimersByTime(1100);
  expect(x.queries).toEqual([query, query]);
  expect(x.el.dataset.state).toBe('reading');
});

it('keeps nothing a cancelled probe assembled, then reads this device again', () => {
  const x = setup();
  probe(x);
  x.push(
    started(),
    chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS),
    chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS),
    done('cancelled'),
  );
  expect(x.el.querySelector('.fc-relay')).toBeNull();
  expect(x.text('.fc-lost')).toBe('');
  expect(x.people).toEqual([]);
  expect(x.text('.fc-act .fc-note')).toBe('Stopped. The relay answers were dropped.');
  vi.advanceTimersByTime(1100);
  expect(x.queries.at(-1)).toEqual({ kind: 'recovery', mode: 'cacheOnly' });
});

it('loads profiles 32 at a time through one subscription and shows each batch exactly', async () => {
  const keys = Array.from({ length: 70 }, (_, i) => i.toString(16).padStart(64, '0'));
  const x = setup();
  probe(x);
  x.push(
    started(),
    chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS),
    chunk('wss://old.example', OLD, 900 * DAY, keys),
    done('completeBounded'),
  );
  const live = (): number => x.subs.filter((s) => !s.close.mock.calls.length).length;
  const shown = (): number => x.el.querySelectorAll('.fc-people > .person:not(.fc-wait)').length;
  expect(x.people).toEqual([keys.slice(0, 32)]);
  expect(x.text('.fc-page')).toBe('1–32 of 70');
  await Promise.resolve();
  expect(shown()).toBe(32);
  // The source drops someone: their row goes back to waiting.
  x.subs[0]!.handlers.rows(keys.slice(1, 32).map(person) as unknown as readonly Row[]);
  expect(shown()).toBe(31);
  x.press('fc-next');
  x.press('fc-next');
  expect(x.people.slice(1)).toEqual([keys.slice(32, 64), keys.slice(64)]);
  expect(live()).toBe(1);
  expect(x.text('.fc-page')).toBe('65–70 of 70');
  expect(x.el.querySelector<HTMLButtonElement>('[data-f="fc-next"]')!.disabled).toBe(true);
  await Promise.resolve();
  // A closed page's late answer changes nothing.
  x.subs[0]!.handlers.rows(keys.slice(0, 32).map(person) as unknown as readonly Row[]);
  expect(shown()).toBe(6);
  x.press('fc-prev');
  expect(x.people.at(-1)).toEqual(keys.slice(32, 64));
  expect(live()).toBe(1);
  x.unmount();
  expect(live()).toBe(0);
});

it('does not start a replacement if the prior owner shuts down the client', () => {
  const life = new AbortController();
  const post = vi.fn();
  const care = createFollowCare({ post, listen() {}, close() {} }, life.signal);
  care.receive({ t: 'ready', version: 33, engine: 'test' });
  const query = { kind: 'recovery', mode: 'cacheOnly' } as const;
  const lost = vi.fn();
  const closeFirst = care.start(query, vi.fn(), () => life.abort());
  const closeSecond = care.start(query, vi.fn(), lost);
  closeFirst();
  closeSecond();
  expect(post.mock.calls.map(([m]) => m.t)).toEqual(['follow-care.start', 'follow-care.cancel']);
  expect(lost).toHaveBeenCalledExactlyOnceWith('unavailable');
});
