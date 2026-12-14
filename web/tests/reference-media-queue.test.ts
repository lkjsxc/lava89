// Pictures in quiet references and in Following Activity wait in the list's image lane like a note's own (owner Post
// 258113): nothing loads until the lane starts it, a warned or sensitive picture is never queued, and a reference's
// video without a poster does not read its metadata.
import { afterEach, expect, it } from 'vitest';
import type { FollowingActivityRow } from '../src/engine/activity-types.ts';
import { byHandle } from '../src/engine/mock/people.ts';
import { select } from '../src/engine/mock/query.ts';
import { ME } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { EventContextLink, Media, NoteRow } from '../src/engine/protocol.ts';
import { activityRow } from '../src/views/activity-row.ts';
import { renderNote } from '../src/views/note.ts';
import type { NoteImageQueue } from '../src/views/note-image-queue.ts';
import { setup } from './acts-fixture.ts';

afterEach(() => document.body.replaceChildren());

const NOW = 1_800_000_000_000;
function reactionRow(): NoteRow & { eventContext: [EventContextLink & { state: 'ok' }] } {
  const w = createWorld(NOW);
  const q = { source: 'profile', show: 'all', pubkey: byHandle('aoi').author.pubkey } as const;
  const row = select(w, q, ME)
    .map((entry) => entry.row())
    .find((r): r is NoteRow => r.kind === 'note' && r.selfAct?.type === 'reaction');
  if (row?.eventContext?.[0]?.state !== 'ok') throw new Error('fixture reaction missing');
  return row as never;
}
function lane() {
  const boxes: HTMLElement[] = [];
  const queue: NoteImageQueue = (box) => void boxes.push(box);
  return { boxes, queue };
}
const withTarget = (row: ReturnType<typeof reactionRow>, note: NoteRow): NoteRow => ({
  ...row,
  eventContext: [{ ...row.eventContext[0], note }],
});

it("a reaction target's pictures wait in the lane; without one they load as before", () => {
  const { env } = setup();
  const row = reactionRow();
  const target = row.eventContext[0].note;
  expect(target.media.length).toBeGreaterThan(0);
  const { boxes, queue } = lane();
  const el = renderNote(row, env, false, { queueImage: queue });
  const shown = [...el.querySelectorAll<HTMLElement>('.refmedia .mbox')];
  expect(shown).toHaveLength(target.media.length);
  expect(boxes).toEqual(shown);
  expect(el.querySelector('.refmedia img')).toBeNull();
  const direct = renderNote(row, env);
  expect(direct.querySelectorAll('.refmedia img')).toHaveLength(target.media.length);
});

it('the same picture in a note and in its reference is queued twice, never loaded directly', () => {
  const { env } = setup();
  const row = reactionRow();
  const target = row.eventContext[0].note;
  const { boxes, queue } = lane();
  const el = renderNote({ ...row, media: [target.media[0]!] }, env, false, { queueImage: queue });
  expect(boxes).toHaveLength(1 + target.media.length);
  expect(boxes[0]!.getAttribute('href')).toBe(boxes[1]!.getAttribute('href'));
  expect(el.querySelector('.mbox img')).toBeNull();
});

it('a warned reference queues nothing; a sensitive picture waits behind its reveal', () => {
  const { env } = setup();
  const row = reactionRow();
  const target = row.eventContext[0].note;
  const warned = lane();
  renderNote(withTarget(row, { ...target, cw: 'spoiler' }), env, false, {
    queueImage: warned.queue,
  });
  expect(warned.boxes).toEqual([]);
  const sensitive = lane();
  const media = target.media.map((m): Media => ({ ...m, sensitive: true }));
  const el = renderNote(withTarget(row, { ...target, media }), env, false, {
    queueImage: sensitive.queue,
  });
  expect(sensitive.boxes).toEqual([]);
  expect(el.querySelectorAll('.refmedia .mbox.cw')).toHaveLength(media.length);
});

it("a reference's video without a poster waits for a press", () => {
  const { env } = setup();
  const row = reactionRow();
  const target = row.eventContext[0].note;
  const video: Media = { type: 'video', url: 'https://media.example/clip.mp4' };
  const el = renderNote(withTarget(row, { ...target, media: [video] }), env);
  expect(el.querySelector<HTMLVideoElement>('.refmedia video')?.getAttribute('preload')).toBe(
    'none',
  );
  // A note's own video keeps reading its metadata, as before.
  const own = renderNote({ ...target, media: [video] }, env);
  expect(own.querySelector('video')?.getAttribute('preload')).toBe('metadata');
});

it('an Activity row queues its full note and its reference pictures', () => {
  const { env } = setup();
  const row = reactionRow();
  const target = row.eventContext[0].note;
  const base = { kind: 'following', key: target.id, actor: row.author, others: 0, at: row.at };
  const { boxes, queue } = lane();
  // The act is on this very note: drawn in full, its pictures in the lane.
  const full = {
    ...base,
    id: target.id,
    type: 'repost',
    note: target,
    eventContext: [{ id: target.id, relation: 'repost', state: 'ok', note: target }],
  } as unknown as FollowingActivityRow;
  const el = activityRow(full, env, false, queue);
  expect(boxes).toHaveLength(target.media.length);
  expect(el.querySelector('.mbox img')).toBeNull();
  // The act is on an act: the act's card, and the note it is on, small; still in the lane.
  boxes.length = 0;
  const nested = {
    ...base,
    id: target.id,
    type: 'reaction',
    note: target,
    eventContext: [{ id: row.id, relation: 'reaction', state: 'ok', note: row }],
  } as unknown as FollowingActivityRow;
  const card = activityRow(nested, env, false, queue);
  expect(card.querySelectorAll('.refmedia .mbox')).toHaveLength(target.media.length);
  expect(boxes).toHaveLength(target.media.length);
  expect(card.querySelector('.mbox img')).toBeNull();
});
