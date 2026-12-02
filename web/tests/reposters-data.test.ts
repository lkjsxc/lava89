import { expect, it } from 'vitest';
import { mutateAct } from '../src/engine/mock/act-targets.ts';
import { activityInput } from '../src/engine/mock/activity.ts';
import { REPOSTER_FIXTURES } from '../src/engine/mock/fixtures-reposters.ts';
import { byHandle, SELF } from '../src/engine/mock/people.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import type { ActivityOutput, ActivityQuery, ReposterRow } from '../src/engine/protocol.ts';

const now = 1794000000000;
function harness() {
  const world = createWorld(now);
  const ask = (
    id: string,
    options: Partial<Extract<ActivityQuery, { kind: 'reposters' }>> = {},
  ) => {
    let output: ActivityOutput | undefined;
    const core = {
      world,
      now: () => now,
      post: (msg: ActivityOutput) => {
        output = msg;
      },
    };
    activityInput(core as never, {
      t: 'activity',
      req: 'reposters',
      query: { kind: 'reposters', id, ...options },
    });
    if (!output) throw new Error('no activity response');
    return output as ActivityOutput & { rows: readonly ReposterRow[] };
  };
  return { world, ask };
}

it('projects empty and single pages with exact identities shared by note rows', () => {
  const { world, ask } = harness();
  expect(ask(idOf(REPOSTER_FIXTURES.empty), { fetch: true })).toEqual({
    t: 'activity',
    req: 'reposters',
    rows: [],
    next: null,
    pending: false,
  });
  const id = idOf(REPOSTER_FIXTURES.one);
  const note = world.byId.get(id)!;
  const me = byHandle('aoi').author.pubkey;
  const row = ask(id, { account: me }).rows[0]!;
  expect(row.kind).toBe('reposters');
  expect(row.key).toBe(me);
  expect(row.act).toMatchObject({
    eventKind: 6,
    type: 'repost',
    mine: { own: true, reposted: false },
  });
  expect(row.act).toEqual(noteRow(world, note, { me }).repostedBy?.acts?.[0]);
  expect(row.act.id).not.toEqual(id);
  expect(mutateAct(world, me, { k: 'reaction', id: row.act.id, emoji: '⭐' })).toBe(true);
  expect(ask(id, { account: me }).rows[0]?.act.counts.reactions).toBe(1);
  expect(note.reactions.size).toBe(0);
});

it('pages 65 distinct authors newest first, retains long names and respects viewer mutes', () => {
  const { world, ask } = harness();
  const id = idOf(REPOSTER_FIXTURES.many);
  const first = ask(id, { limit: 40 });
  const second = ask(id, { offset: first.next!, limit: 40 });
  expect(first.next).toBe(40);
  expect(second.next).toBeNull();
  const all = [...first.rows, ...second.rows];
  expect(all).toHaveLength(65);
  expect(new Set(all.map((r) => r.key)).size).toBe(65);
  expect(all.every((row, i) => !i || row.at <= all[i - 1]!.at)).toBe(true);
  expect(all[0]?.author.name.length).toBeGreaterThan(40);
  expect(ask(id, { limit: 1 }).rows[0]?.act.id).toBe(all[0]?.act.id);
  world.state.mutes.push({ k: 'person', pubkey: all[0]!.key });
  const muted = ask(id, { account: SELF.author.pubkey, limit: 100 });
  expect(muted.rows).toHaveLength(64);
  expect(muted.rows.some((row) => row.key === all[0]?.key)).toBe(false);
  expect(ask(id, { limit: 100 }).rows).toHaveLength(65);
});

it('keeps a kind-16 repost of a non-note and exposes its own counts', () => {
  const { world, ask } = harness();
  const id = idOf(REPOSTER_FIXTURES.generic);
  expect(world.byId.get(id)?.eventKind).toBe(30311);
  expect(ask(id).rows[0]?.act).toMatchObject({
    eventKind: 16,
    type: 'repost',
    counts: { reposts: 0, reactions: 0 },
  });
});
