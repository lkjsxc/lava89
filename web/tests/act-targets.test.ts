import { expect, it } from 'vitest';
import { mockAct, mutateAct } from '../src/engine/mock/act-targets.ts';
import { notifications } from '../src/engine/mock/lists.ts';
import { byHandle, SELF } from '../src/engine/mock/people.ts';
import { select } from '../src/engine/mock/query.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { NoteRow } from '../src/engine/protocol.ts';

const NOW = 1794000000000;

it('aligns distinct exact act ids with grouped notification actors', () => {
  const world = createWorld(NOW);
  const row = notifications(world, { source: 'notifications', account: SELF.author.pubkey }).find(
    (n) => n.target?.act?.eventKind === 7 && n.actors.length === 3,
  );
  expect(row).toBeDefined();
  expect(row?.acts?.map((act) => act.actor.pubkey)).toEqual(row?.actors.map((a) => a.pubkey));
  const ids = row?.acts?.map((act) => act.id) ?? [];
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{64}$/);
  expect(ids).not.toContain(row?.target?.id);
  expect(ids).not.toContain(row?.target?.act?.id);
});

it('mutates a reaction or repost independently, scopes own state and undoes only that reader', () => {
  const w = createWorld(NOW);
  const note = w.byId.get(w.tags.get('tiles') ?? '')!;
  const me = SELF.author.pubkey;
  const other = byHandle('aoi').author.pubkey;
  const actor = byHandle('kenji').author;
  const before = noteRow(w, note, { me }).counts;
  for (const kind of [6, 7, 16] as const) {
    const get = (account: string) => mockAct(w, note.id, actor, kind, account);
    const id = get(me).id;
    expect(mutateAct(w, me, { k: 'reaction', id, emoji: '⭐' })).toBe(true);
    expect(mutateAct(w, other, { k: 'reaction', id, emoji: '⭐' })).toBe(true);
    expect(mutateAct(w, me, { k: 'repost', id })).toBe(true);
    expect(get(me).counts).toEqual({ reactions: 2, reposts: 1 });
    expect(get(me).reactions[0]?.mine).toBe(true);
    expect(get(me).mine.reposted).toBe(true);
    expect(get(other).mine.reposted).toBe(false);
    expect(mutateAct(w, other, { k: 'delete', id, of: 'repost' })).toBe(false);
    expect(mutateAct(w, me, { k: 'delete', id, of: 'reaction', emoji: '⭐' })).toBe(true);
    expect(get(me).reactions[0]?.mine).toBe(false);
    expect(get(other).reactions[0]?.mine).toBe(true);
    expect(mutateAct(w, me, { k: 'delete', id, of: 'repost' })).toBe(true);
    expect(get(me).counts).toEqual({ reactions: 1, reposts: 0 });
  }
  expect(noteRow(w, note, { me }).counts).toEqual(before);
  expect(mutateAct(w, me, { k: 'repost', id: 'f'.repeat(64) })).toBe(false);
});

it('gives repost-of-repost an independent kind-16 id on the profile', () => {
  const w = createWorld(NOW);
  const notes = select(
    w,
    {
      source: 'profile',
      pubkey: byHandle('aoi').author.pubkey,
      show: 'reposts',
    },
    SELF.author.pubkey,
  )
    .map((entry) => entry.row())
    .filter((row): row is NoteRow => row.kind === 'note');
  const nested = notes.find((n) => n.actOn?.eventKind === 6);
  expect(nested?.act?.eventKind).toBe(16);
  expect(nested?.act?.id).not.toBe(nested?.actOn?.id);
  expect(nested?.act?.id).not.toBe(nested?.id);
});

it('replays the ordinary snapshot with exact act ids after a scoped same-query visit', async () => {
  const { harness } = await import('./public-snapshots-support.ts');
  const { vi } = await import('vitest');
  vi.useFakeTimers();
  localStorage.clear();
  const clients: ReturnType<typeof harness>[] = [];
  const client = () => {
    const h = harness();
    clients.push(h);
    return h;
  };
  try {
    const w = createWorld(NOW);
    const query = {
      source: 'profile',
      pubkey: byHandle('aoi').author.pubkey,
      show: 'reactions',
      account: SELF.author.pubkey,
    } as const;
    const row = select(w, query, query.account)
      .map((entry) => entry.row())
      .find((r): r is NoteRow => r.kind === 'note' && !!r.actOn)!;
    expect(row.act?.id).toBeTruthy();
    const first = client();
    first.open(query);
    first.emit({ t: 'cache.policy', sub: 'one', allow: true });
    first.rows([row]);
    first.transport.close();
    const scoped = client();
    scoped.transport.post({ t: 'open', sub: 'one', query });
    scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 1000 }, before: 0, after: 60 });
    scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
    const timed = { ...row, readingAt: 1000, act: { ...row.act!, id: 'f'.repeat(64) } };
    scoped.rows([timed]);
    expect(scoped.messages.at(-1)).toMatchObject({ t: 'rows', rows: [timed] });
    await vi.advanceTimersByTimeAsync(201);
    scoped.transport.close();
    const cold = client();
    cold.open(query);
    await vi.advanceTimersByTimeAsync(0);
    expect(cold.messages.filter((m) => m.t === 'rows').map((m) => m.rows)).toMatchObject([
      [
        {
          id: row.id,
          act: { id: row.act?.id, eventKind: row.act?.eventKind },
          actOn: { id: row.actOn?.id, eventKind: row.actOn?.eventKind },
        },
      ],
    ]);
  } finally {
    for (const h of clients) h.transport.close();
    vi.clearAllTimers();
    vi.useRealTimers();
    localStorage.clear();
  }
});
