import { expect, it } from 'vitest';
import { SELF } from '../src/engine/mock/people.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { sendCountAction, withCountActions } from '../src/views/count-actions.ts';

it('mock counts use the protocol partial flag', () => {
  const world = createWorld(1_800_000_000_000);
  const note = world.notes[0];
  if (!note) throw new Error('fixture missing');
  note.partial = true;
  expect(noteRow(world, note, { me: SELF.author.pubkey }).counts.partial).toBe(true);
  note.partial = false;
  expect(noteRow(world, note, { me: SELF.author.pubkey }).counts.partial).toBe(false);
});

it('unknown legacy counts start optimistic reactions and reposts at one', async () => {
  const world = createWorld(1_800_000_000_000);
  const note = world.notes[0];
  if (!note) throw new Error('fixture missing');
  note.partial = true;
  note.reactions.clear();
  note.reposts = [];
  note.mineReposted = false;
  const row = noteRow(world, note, { me: SELF.author.pubkey });
  const act = () => Promise.resolve({ ok: true } as never);
  const reaction = { k: 'reaction', emoji: '+' } as const;
  const repost = { k: 'repost' } as const;
  const presses = [reaction, repost].map((what) =>
    sendCountAction(SELF.author.pubkey, row.id, what, act, () => undefined),
  );
  try {
    expect(row.counts.reactions).toBe(0);
    expect(withCountActions(row, SELF.author.pubkey).counts.reactions).toBe(1);
    expect(withCountActions(row, SELF.author.pubkey).counts.reposts).toBe(1);
  } finally {
    await Promise.all(presses);
  }
});
