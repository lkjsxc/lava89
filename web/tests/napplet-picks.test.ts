import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivityOutput, ActivityQuery } from '../src/engine/activity-types.ts';
import type { Accounts, Engine } from '../src/engine/client-api.ts';
import { mockNappletPicks } from '../src/engine/mock/napplet-picks.ts';
import { SECOND, SELF } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import {
  type NappletPick,
  type NappletPicksSnapshot,
  watchNappletPicks,
} from '../src/napplets/napplet-picks.ts';
import { createSignal } from '../src/shared/signal.ts';

const now = 1794000000000;
const primary = SELF.author.pubkey;
const secondary = SECOND.author.pubkey;
const pick = (key: string): NappletPick => ({
  kind: 'napplet-pick',
  key,
  resolution: 'unavailable',
  source: 'reacted',
  reactors: [],
  reactorCount: 1,
  lastReactionAt: now,
});
const response = (
  rows: readonly NappletPick[],
  pending: boolean,
  failed?: boolean,
): ActivityOutput => ({
  t: 'activity',
  req: 'fixture',
  rows,
  next: null,
  pending,
  failed,
});
afterEach(() => vi.useRealTimers());

describe('Napplet picks data watcher', () => {
  it('isolates accounts, ignores late replies, releases visibility and reports honest state', () => {
    vi.useFakeTimers();
    const accounts = createSignal<Accounts>({ accounts: [], active: primary });
    const info = createSignal<{ engine: string; version: number } | null>(null);
    const calls: ActivityQuery[] = [];
    const listeners: ((out: ActivityOutput) => void)[] = [];
    const releases: ReturnType<typeof vi.fn>[] = [];
    const engine = {
      accounts,
      info,
      me: () => accounts.get().active ?? '',
      activity: {
        watch(query: ActivityQuery, listen: (out: ActivityOutput) => void) {
          calls.push(query);
          listeners.push(listen);
          const release = vi.fn();
          releases.push(release);
          return release;
        },
      },
    } as unknown as Engine;
    const snapshots: NappletPicksSnapshot[] = [];
    const watcher = watchNappletPicks(engine, (snapshot) => snapshots.push(snapshot));
    watcher.visible(true);
    expect(snapshots.at(-1)).toEqual({ state: 'loading', picks: [] });
    expect(calls).toHaveLength(0);
    info.set({ engine: 'fixture', version: 27 });
    expect(calls[0]).toEqual({ kind: 'napplet-picks', account: primary, fetch: true, limit: 64 });
    listeners[0]!(response([pick('old')], true));
    expect(snapshots.at(-1)?.state).toBe('partial');
    accounts.set({ accounts: [], active: secondary });
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(snapshots.at(-1)).toEqual({ state: 'loading', picks: [] });
    listeners[0]!(response([pick('stale')], false));
    expect(snapshots.at(-1)?.picks).toEqual([]);
    listeners[1]!(response([pick('current')], false));
    expect(snapshots.at(-1)).toEqual({ state: 'complete', picks: [pick('current')] });
    accounts.set({ accounts: [] });
    expect(snapshots.at(-1)).toEqual({ state: 'signed-out', picks: [] });
    listeners[1]!(response([pick('stale')], false));
    expect(snapshots.at(-1)?.state).toBe('signed-out');
    accounts.set({ accounts: [], active: primary });
    listeners[2]!(response([], false, true));
    expect(snapshots.at(-1)?.state).toBe('partial');
    vi.advanceTimersByTime(70_000);
    expect(calls).toHaveLength(4);
    watcher.visible(false);
    expect(releases[3]).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(140_000);
    expect(calls).toHaveLength(4);
    watcher.visible(true);
    listeners[4]!(response([], false));
    expect(snapshots.at(-1)?.state).toBe('empty');
    watcher.dispose();
  });

  it('has a design-ready mock with ranked distinct actors, versions, fallback and late/missing manifests', () => {
    vi.useFakeTimers();
    const replies: ActivityOutput[] = [];
    const core = {
      world: createWorld(now),
      now: () => now,
      post: (out: ActivityOutput) => replies.push(out),
      later: (ms: number, callback: () => void) => setTimeout(callback, ms),
    };
    mockNappletPicks(core as never, 'fixture', primary, true, 64);
    const picks = (out: ActivityOutput) =>
      out.rows.filter((r): r is NappletPick => r.kind === 'napplet-pick');
    const initial = picks(replies[0]!);
    expect(initial.filter((p) => p.manifest).length).toBeGreaterThanOrEqual(12);
    expect(initial[0]?.manifest?.title).toBe('Sketch pad');
    expect(initial[0]?.manifest?.description).toContain('updated');
    expect(initial[0]?.reactorCount).toBe(5);
    expect(new Set(initial.map((p) => p.key)).size).toBe(initial.length);
    expect(initial.some((p) => p.resolution === 'loading')).toBe(true);
    expect(initial.some((p) => p.resolution === 'unavailable')).toBe(true);
    expect(initial.some((p) => p.source === 'followed-author')).toBe(true);
    vi.advanceTimersByTime(900);
    const final = picks(replies.at(-1)!);
    expect(final.some((p) => p.resolution === 'loading')).toBe(false);
    expect(final.some((p) => p.manifest?.title === 'Weather station')).toBe(true);
    expect(final.some((p) => p.resolution === 'unavailable')).toBe(true);
    mockNappletPicks(core as never, 'second', secondary, false, 64);
    const other = picks(replies.at(-1)!);
    expect(other.length).toBeGreaterThan(0);
    expect(other.every((p) => p.source === 'followed-author')).toBe(true);
    expect(other.some((p) => p.manifest?.title === 'Sketch pad')).toBe(false);
  });
});
