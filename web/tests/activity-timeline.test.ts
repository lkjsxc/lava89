import { describe, expect, it, vi } from 'vitest';
import { openActivityFeed } from '../src/engine/activity-feed.ts';
import type {
  ActivityOutput,
  ActivityQuery,
  FollowingActivityRow,
} from '../src/engine/activity-types.ts';
import type { Engine } from '../src/engine/client-api.ts';
import { activityInput } from '../src/engine/mock/activity.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';

const now = 1794000000000;
const me = SELF.author.pubkey;

describe('following activity', () => {
  it('uses exclusive tie-safe cursors across the mock retained history, without duplicate groups', () => {
    const world = createWorld(now);
    let result!: ActivityOutput;
    const core = {
      world,
      now: () => now,
      post: (m: ActivityOutput) => {
        result = m;
      },
    };
    let cursor: ActivityQuery['cursor'] = { at: Number.MAX_SAFE_INTEGER, key: '' };
    const rows: FollowingActivityRow[] = [];
    let count = 0;
    while (cursor && count++ < 300) {
      activityInput(core as never, {
        t: 'activity',
        req: 'page',
        query: { kind: 'following', account: me, cursor, limit: 3 },
      });
      rows.push(...result.rows.filter((r) => r.kind === 'following'));
      cursor = result.cursor;
    }
    expect(cursor).toBeUndefined();
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.some((r) => r.at < now - 7 * 86400_000)).toBe(true);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(
      rows.every(
        (r, i) =>
          i === 0 ||
          rows[i - 1]!.at > r.at ||
          (rows[i - 1]!.at === r.at && rows[i - 1]!.key < r.key),
      ),
    ).toBe(true);
    const grouped = rows.find((r) => r.others > 0)!;
    expect(grouped).toBeDefined();
    expect(new Set(grouped.actors?.map((a) => a.pubkey)).size).toBe(grouped.actors?.length);
    // A cache window around a later page contains exactly the same group projection as the cursor.
    activityInput(core as never, {
      t: 'activity',
      req: 'window',
      query: {
        kind: 'following',
        account: me,
        window: { anchor: { key: grouped.key }, before: 0, after: 1 },
      },
    });
    expect(result.rows[0]).toEqual(grouped);
    const ordinal = result.window!.timeline.positions.find((p) => p.key === grouped.key)!;
    activityInput(core as never, {
      t: 'activity',
      req: 'ordinal',
      query: {
        kind: 'following',
        account: me,
        window: {
          anchor: { month: ordinal.month, offset: ordinal.offset },
          before: 1,
          after: 1,
        },
      },
    });
    expect(result.window?.timeline.anchor).toBe(grouped.key);
  }, 30_000); // Pages the whole mock history without a pause; ~2.5s idle, past 5s on a loaded host.

  it('reads older relay cursors only at the cache edge, then merges a newly learned actor in the window', async () => {
    const world = createWorld(now);
    let sample!: FollowingActivityRow;
    activityInput(
      {
        world,
        now: () => now,
        post: (m: ActivityOutput) => {
          sample = m.rows.find((r): r is FollowingActivityRow => r.kind === 'following')!;
        },
      } as never,
      { t: 'activity', req: 'sample', query: { kind: 'following', account: me } },
    );
    const watches: ActivityQuery[] = [];
    const callbacks: ((m: ActivityOutput) => void)[] = [];
    const release = vi.fn();
    const engine = {
      activity: {
        watch: (q: ActivityQuery, cb: (m: ActivityOutput) => void) => {
          watches.push(q);
          callbacks.push(cb);
          return release;
        },
      },
    } as unknown as Engine;
    const deliver: string[] = [];
    const rows = vi.fn(() => void deliver.push('rows'));
    const sub = openActivityFeed(engine, me, {
      rows,
      timeline: () => void deliver.push('timeline'),
      patch: vi.fn(),
    });
    sub.visible(true);
    await Promise.resolve();
    const frontier = { at: sample.at - 86400_000, key: '' };
    const answer = (
      values: FollowingActivityRow[],
      cachedEnd: boolean,
      cursor?: typeof frontier,
    ): ActivityOutput => ({
      t: 'activity',
      req: 'fixture',
      rows: values,
      next: null,
      pending: false,
      cursor,
      window: {
        atTop: true,
        cachedEnd,
        above: 0,
        timeline: {
          supported: true,
          older: !!cursor,
          newest: sample.at,
          oldest: sample.at,
          months: [],
          positions: [],
        },
      },
    });
    callbacks[0]!(answer([sample], false, frontier));
    await Promise.resolve();
    expect(watches).toHaveLength(1);
    sub.window({ key: sample.key }, 0, 2);
    await Promise.resolve();
    expect(watches[1]!.fetch).toBe(false);
    callbacks[1]!(answer([sample], true));
    await Promise.resolve();
    expect(watches[2]).toMatchObject({ fetch: true, cursor: frontier });
    const merged = { ...sample, others: sample.others + 1 };
    callbacks[2]!(answer([merged], true));
    await Promise.resolve();
    expect(rows.mock.lastCall).toEqual([[merged], true, true]);
    expect(deliver).toEqual(['rows', 'timeline', 'rows', 'timeline', 'rows', 'timeline']);
    sub.close();
  });
});
