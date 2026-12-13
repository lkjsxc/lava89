// Follow care: the read model keeps each source apart and assembles chunks only in order; the tab reads this device
// on open, asks relays only on a press, drops evidence on loss, stop or failure, and offers no Follow without a base.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  FollowCareProgress,
  FollowCareQuery,
  FollowCareState,
  FollowCareUpdate,
  Row,
} from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { mountFollowCare } from '../src/views/follow-care.ts';
import { applyCare, candidates, createRead, notIn } from '../src/views/follow-care-model.ts';
import { PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

const k = (c: string): string => c.repeat(64);
const DEVICE = k('d');
const OLD = k('e');
const DAY = 86_400;
const progress = (extra: Partial<FollowCareProgress> = {}): FollowCareProgress => ({
  eligibleRelays: 3,
  skipped: { offline: 1, blocked: 1, disabled: 0, unconfigured: 9 },
  selectedRelays: 3,
  scheduledFilters: 3,
  sentFilters: 3,
  terminalFilters: 3,
  verifiedFilters: 2,
  omitted: 0,
  ...extra,
});
const ZERO = progress({
  eligibleRelays: 0,
  selectedRelays: 0,
  sentFilters: 0,
  skipped: { offline: 0, blocked: 0, disabled: 0, unconfigured: 0 },
});
const chunk = (
  relay: string | null,
  id: string,
  at: number,
  members: string[],
  offset = 0,
  last = true,
): FollowCareUpdate => ({
  kind: 'recoveryChunk',
  relay,
  offset,
  members,
  last,
  snapshot: {
    id,
    createdAtS: at,
    distinctMembers: members.length + offset,
    redacted: false,
    evidence: { kind: 'canonicalCache' },
  },
});
const started = (base: 'held' | 'notRetained' = 'held'): FollowCareUpdate => ({
  kind: 'started',
  account: PUBKEY,
  cohortBase:
    base === 'held'
      ? { kind: 'held', id: DEVICE, createdAtS: 1000 * DAY }
      : { kind: 'notRetained' },
  planned: progress(),
});
const seen = (
  relay: string,
  kind: 'sent' | 'eoseVerified' | 'eoseNoMatching',
): FollowCareUpdate => ({
  kind: 'relayProgress',
  observation: { relay, status: { kind }, snapshot: null, verifiedCount: 0 },
});
const DEVICE_KEYS = [k('1'), k('2'), k('3')];
const OLD_KEYS = [k('1'), k('4'), k('5')];

function setup() {
  vi.useFakeTimers();
  const x = vaultEnv({}, 33);
  const queries: FollowCareQuery[] = [];
  const closes: ReturnType<typeof vi.fn>[] = [];
  let receive: (s: FollowCareState) => void = () => {};
  let lost: (r: 'unavailable' | 'revoked') => void = () => {};
  let sequence = 0;
  const start = vi.fn((query: FollowCareQuery, r: typeof receive, l: typeof lost) => {
    queries.push(query);
    [receive, lost, sequence] = [r, l, 0];
    const close = vi.fn();
    closes.push(close);
    return close;
  });
  const people: string[][] = [];
  const open = vi.fn(
    (query: { authors?: string[] }, handlers: { rows(rows: readonly Row[]): void }) => {
      people.push(query.authors ?? []);
      const rows = (query.authors ?? []).map((pubkey) => ({
        kind: 'person' as const,
        key: pubkey,
        author: {
          pubkey,
          name: `n-${pubkey.slice(0, 1)}`,
          npub: `npub-${pubkey.slice(0, 1)}`,
          profileId: 'p',
        },
        about: '',
        followed: false,
        followsYou: false,
        self: false,
      }));
      queueMicrotask(() => handlers.rows(rows as unknown as readonly Row[]));
      return { id: 'p', near() {}, window() {}, visible() {}, close: vi.fn() };
    },
  );
  Object.assign(x.env.engine, { followCare: { start }, open });
  const unmount = mountFollowCare(x.el, x.env);
  const push = (...updates: FollowCareUpdate[]): void => {
    for (const update of updates)
      receive({
        t: 'follow-care.state',
        req: 'r',
        generation: '1',
        accountEpoch: '1',
        sequence: sequence++,
        asOfMs: 0,
        update,
      });
  };
  const text = (sel: string): string => x.el.querySelector(sel)?.textContent ?? '';
  const press = (f: string): void =>
    x.el.querySelector<HTMLButtonElement>(`[data-f="${f}"]`)!.click();
  return {
    ...x,
    queries,
    closes,
    people,
    unmount,
    push,
    text,
    press,
    lose: (r: 'revoked' | 'unavailable') => lost(r),
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  setLang('en');
});

it('assembles chunks by offset per source and names only people that relay copies alone hold', () => {
  const read = createRead(true);
  const at = (update: FollowCareUpdate, sequence: number): FollowCareState => ({
    t: 'follow-care.state',
    req: 'r',
    generation: '1',
    accountEpoch: '1',
    sequence,
    asOfMs: 5,
    update,
  });
  applyCare(read, at(started(), 0));
  applyCare(read, at(chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS.slice(0, 2), 0, false), 1));
  applyCare(read, at(chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS.slice(2), 2, true), 2));
  applyCare(read, at(chunk('wss://a', OLD, 900 * DAY, OLD_KEYS), 3));
  applyCare(read, at(chunk('wss://b', k('f'), 950 * DAY, [k('4')], 0, false), 4));
  applyCare(read, at(chunk('wss://b', k('f'), 950 * DAY, [k('6')], 5, true), 5)); // out of place: never patched
  expect(read.device?.members).toEqual(DEVICE_KEYS);
  expect(read.device?.complete).toBe(true);
  expect(read.relays.get('wss://b')?.list?.complete).toBe(false);
  expect(notIn(read.relays.get('wss://a')!.list!, read.device!)).toBe(2);
  expect(candidates(read).map((c) => c.pubkey)).toEqual([k('4'), k('5')]);
  applyCare(read, at(chunk('wss://c', k('a'), 960 * DAY, [k('5')]), 6));
  // Two copies first, then the newest copy.
  expect(candidates(read).map((c) => [c.pubkey, c.copies, c.newestS])).toEqual([
    [k('5'), 2, 960 * DAY],
    [k('4'), 1, 900 * DAY],
  ]);
});

it('reads this device on open and asks relays only on a press, one second after the last start', () => {
  const x = setup();
  vi.advanceTimersByTime(0);
  expect(x.queries).toEqual([{ kind: 'recovery', mode: 'cacheOnly' }]);
  expect(x.el.dataset.state).toBe('reading');
  x.push(started(), chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS), {
    kind: 'finished',
    outcome: { kind: 'completeBounded' },
    progress: ZERO,
  });
  expect(x.text('.fc-value')).toMatch(/^3 people · signed \d{4}\/\d\d\/\d\d \d\d:\d\d$/);
  expect(x.text('.fc-relays')).toBe('');
  x.press('fc-ask');
  expect(x.queries).toHaveLength(1);
  vi.advanceTimersByTime(1100);
  expect(x.queries[1]).toEqual({ kind: 'recovery', mode: 'probe' });
  expect(x.closes[0]).toHaveBeenCalled(); // the device read is replaced, not left open
  x.push(
    started(),
    chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS),
    seen('wss://same.example', 'sent'),
    seen('wss://old.example', 'sent'),
  );
  expect(x.el.dataset.state).toBe('asking');
  expect(x.text('.fc-act .fc-note')).toBe('Asking 3 relays…');
  expect(x.el.querySelector('[data-f="fc-stop"]')).not.toBeNull();
  x.push(
    seen('wss://none.example', 'eoseNoMatching'),
    chunk('wss://same.example', DEVICE, 1000 * DAY, DEVICE_KEYS),
    chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS),
    { kind: 'finished', outcome: { kind: 'partial' }, progress: progress() },
  );
  const relays = [...x.el.querySelectorAll('.fc-relay')].map((r) => r.textContent);
  expect(relays[0]).toBe('same.exampleSame as this device');
  expect(relays[1]).toMatch(
    /^old\.exampleOlder copy3 people · signed \d{4}\/\d\d\/\d\d · 2 not in yours$/,
  );
  expect(relays[2]).toBe('none.exampleNo follow list here');
  const coverage = x.el.querySelector('.fc-relays > .fc-note')!;
  expect(coverage.textContent).toBe(
    'Asked 3 of your 5 relays. Not asked: 1 offline, 1 private or needing sign-in. Other relays may hold other copies.',
  );
  expect(coverage.getAttribute('title')).toBe('9 not in your relay list');
  expect(x.text('.fc-lost .fc-head')).toBe('Only in relay copies · 2');
  expect(x.people).toEqual([[k('4'), k('5')]]);
  return Promise.resolve().then(() => {
    expect(x.el.querySelectorAll('.fc-people > .person:not(.fc-wait)')).toHaveLength(2);
    expect(x.text('.fc-people .fc-copies')).toMatch(/^In 1 copy · \d{4}\/\d\d\/\d\d$/);
    expect(x.text('[data-f="fc-ask"]')).toBe('Ask again');
  });
});

it('drops relay answers on loss, stop or failure, then reads this device again', () => {
  const x = setup();
  vi.advanceTimersByTime(0);
  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
  x.push(
    started(),
    chunk(null, DEVICE, 1000 * DAY, DEVICE_KEYS),
    chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS),
    { kind: 'finished', outcome: { kind: 'partial' }, progress: progress() },
  );
  expect(x.el.querySelector('.fc-relay')).not.toBeNull();
  x.lose('revoked');
  expect(x.el.querySelector('.fc-relay')).toBeNull();
  expect(x.text('.fc-act .fc-note')).toBe(
    'Relay answers were cleared: the page was hidden, or your account, mutes or relay settings changed.',
  );
  vi.advanceTimersByTime(1100);
  expect(x.queries.at(-1)).toEqual({ kind: 'recovery', mode: 'cacheOnly' });

  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
  x.push(started());
  x.press('fc-stop');
  expect(x.closes.at(-1)).toHaveBeenCalled();
  expect(x.text('.fc-act .fc-note')).toBe('Stopped. The relay answers were dropped.');
  vi.advanceTimersByTime(1100);
  expect(x.queries.at(-1)?.mode).toBe('cacheOnly');

  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
  x.push({ kind: 'finished', outcome: { kind: 'failed', error: 'busy' }, progress: ZERO });
  expect(x.text('.fc-act .fc-note')).toMatch(/^Relays were asked a moment ago/);
  vi.advanceTimersByTime(1100);
  expect(x.queries.at(-1)?.mode).toBe('cacheOnly');
  x.unmount();
  expect(x.closes.at(-1)).toHaveBeenCalled();
});

it('offers no one to follow without a list on this device, and asks a visitor to sign in', () => {
  const x = setup();
  vi.advanceTimersByTime(0);
  x.press('fc-ask');
  vi.advanceTimersByTime(1100);
  x.push(started('notRetained'), chunk('wss://old.example', OLD, 900 * DAY, OLD_KEYS), {
    kind: 'finished',
    outcome: { kind: 'partial' },
    progress: progress(),
  });
  expect(x.text('.fc-value')).toBe('This device has no follow list for this account yet.');
  expect(x.text('.fc-lost')).toMatch(/^Without this device's list nothing can be compared/);
  expect(x.people).toEqual([]);
  x.accounts.set({ accounts: [] });
  expect(x.el.dataset.state).toBe('signed-out');
  expect(x.text('.fc-say')).toBe('Sign in to check your follow list.');
  expect(x.el.querySelector('.fc-relay')).toBeNull();
});
