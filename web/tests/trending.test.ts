import { describe, expect, it, vi } from 'vitest';
import { createTrending } from '../src/engine/client-trending.ts';
import type {
  ToEngine,
  TrendingCoverage,
  TrendingOutput,
  TrendingQuery,
  TrendingUpdate,
} from '../src/engine/protocol.ts';
import { TRENDING_SINCE } from '../src/engine/trending-types.ts';

const query: TrendingQuery = { window: 'h6', cohort: 'all', mode: 'cacheOnly' };
const account = 'a'.repeat(64);
const coverage: TrendingCoverage = {
  configuredRelays: 2,
  sourceRelays: 0,
  cohortSize: null,
  indexVisits: 0,
  scopedNotes: 0,
  scopedReactions: 0,
  scopedReposts: 0,
  admittedNotes: 0,
  admittedReactions: 0,
  admittedReposts: 0,
  noSourceEvidence: 0,
  unresolvedTargets: 0,
  oversized: 0,
  resourceOmitted: 0,
  authorCapped: 0,
  termPairs: 0,
  targetPairs: 0,
};
const outcome = { kind: 'completeBounded' } as const;
const start: TrendingUpdate = {
  kind: 'started',
  coverage,
  scope: {
    account,
    window: 'h6',
    sinceS: 8400,
    untilS: 30000,
    cohort: 'all',
    followBase: null,
    cohortSize: null,
    configuredReadRelays: 2,
    algorithmVersion: 1,
  },
};
const snapshot: TrendingUpdate = {
  kind: 'snapshot',
  coverage,
  phase: 'cache',
  result: { hashtags: [], notes: [], terms: [] },
  outcome,
};
const token = { req: 'trending-1', generation: '9007199254740993', accountEpoch: '5' };
function message(sequence: number, update: TrendingUpdate): TrendingOutput {
  return { ...token, t: 'trending.state', sequence, asOfS: 30000, update };
}
const ready = (version: number) => ({ t: 'ready', version, engine: 'test' }) as const;
function fixture(version: number | null = TRENDING_SINCE) {
  const sent: ToEngine[] = [];
  const listener = vi.fn();
  const client = createTrending({ post: (m) => sent.push(m), listen: vi.fn(), close: vi.fn() });
  client.receive({ t: 'accounts', accounts: [], active: account });
  if (version !== null) client.receive(ready(version));
  const close = client.watch(query, listener);
  return { client, sent, close, listener };
}

describe('Trending transport', () => {
  it('keeps one published generation for revocation and discards stale envelopes', () => {
    const { client, sent, close, listener } = fixture();
    expect(sent).toEqual([{ t: 'trending.start', req: token.req, query }]);
    client.receive(message(2, snapshot));
    client.receive(message(1, start));
    client.receive({ ...message(2, snapshot), generation: '1' });
    client.receive({ ...message(2, snapshot), accountEpoch: '4' });
    client.receive(message(2, snapshot));
    client.receive(message(2, snapshot));
    client.receive(message(3, { kind: 'finished', coverage, outcome }));
    const revoke: TrendingOutput = {
      ...token,
      t: 'trending.invalidated',
      sequence: 4,
      reason: 'invalidated',
    };
    client.receive(revoke);
    client.receive(revoke);
    expect(listener).toHaveBeenCalledTimes(4);
    expect(listener).toHaveBeenLastCalledWith(revoke);
    close();
    expect(sent).toHaveLength(1);
  });

  it('cancels on account changes, supersession, timeout and reconnect', () => {
    vi.useFakeTimers();
    try {
      const { client, sent, close, listener } = fixture();
      client.receive(message(1, start));
      client.receive({ t: 'accounts', accounts: [], active: 'b'.repeat(64) });
      client.receive({ t: 'accounts', accounts: [], active: account });
      client.receive(message(2, snapshot));
      expect(listener).toHaveBeenLastCalledWith(undefined);
      expect(sent[1]).toEqual({ t: 'trending.cancel', req: token.req });
      const next = vi.fn();
      client.watch(query, next);
      close();
      client.receive(message(1, start));
      expect(next).not.toHaveBeenCalled();
      client.watch(query, listener);
      expect(next).toHaveBeenCalledWith(undefined);
      vi.advanceTimersByTime(5000);
      expect(sent.at(-1)).toEqual({ t: 'trending.cancel', req: 'trending-3' });
      client.watch(query, listener);
      const before = sent.length;
      client.receive({ t: 'reconnect' });
      // The replacement engine never saw trending-4: nothing is sent to it.
      expect(sent).toHaveLength(before);
      expect(listener).toHaveBeenLastCalledWith(undefined);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing to an engine that has not said it speaks Trending', async () => {
    // A start before `ready` waits for it, then goes out once.
    const early = fixture(null);
    expect(early.sent).toEqual([]);
    early.client.receive(ready(TRENDING_SINCE));
    expect(early.sent).toEqual([{ t: 'trending.start', req: token.req, query }]);
    // A reconnect to an older engine: the held watch is lost, no frame reaches it.
    early.client.receive({ t: 'reconnect' });
    early.client.receive(ready(TRENDING_SINCE - 1));
    const listen = vi.fn();
    const close = early.client.watch(query, listen);
    await Promise.resolve();
    expect(listen).toHaveBeenCalledWith(undefined);
    close();
    expect(early.sent).toHaveLength(1);
    // Waiting for `ready` that turns out older: lost, still nothing sent.
    const held = fixture(null);
    held.client.receive(ready(TRENDING_SINCE - 1));
    expect(held.listener).toHaveBeenCalledWith(undefined);
    expect(held.sent).toEqual([]);
  });
});

it('keeps the newest watch when a loss listener replaces the incoming watch', () => {
  vi.useFakeTimers();
  const { client, sent, listener, close } = fixture();
  try {
    const incoming = vi.fn();
    const latest = vi.fn();
    let release: (() => void) | undefined;
    listener.mockImplementationOnce(() => {
      release = client.watch(query, latest);
    });
    const stop = client.watch(query, incoming);
    close();
    stop();
    const starts = sent.filter((m) => m.t === 'trending.start');
    expect(starts).toHaveLength(2);
    expect(listener).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(incoming).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(vi.getTimerCount()).toBe(1);
    const update = { ...message(1, start), req: starts[1]!.req };
    client.receive(update);
    expect(latest).toHaveBeenCalledExactlyOnceWith(update);
    release?.();
    client.dispose();
    expect(sent.filter((m) => m.t === 'trending.cancel').map((m) => m.req)).toEqual(
      starts.map((m) => m.req),
    );
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    client.dispose();
    vi.useRealTimers();
  }
});
