import { expect, it } from 'vitest';
import type { NoteRow, ProfileRow, Row } from '../src/engine/protocol.ts';
import { type MutedLine, planMuted } from '../src/views/muted-plan.ts';

const note = (id: string, over: Partial<NoteRow> = {}): NoteRow =>
  ({ kind: 'note', key: id, id, ...over }) as NoteRow;
const hidden = (id: string, role?: 'reply' | 'focus'): NoteRow =>
  note(id, {
    hidden: { reason: 'muted-person', revealable: true },
    ...(role ? { thread: { role } } : {}),
  } as Partial<NoteRow>);
const shown = (id: string): NoteRow =>
  note(id, { revealed: { reason: 'muted-person' }, thread: { role: 'reply' } } as Partial<NoteRow>);
const keys = (rows: readonly { key: string }[]) => rows.map((r) => r.key);

it('timelines skip muted notes without a placeholder, and keep other hidden reasons', () => {
  const other = note('lang', {
    hidden: { reason: 'language', revealable: true },
  } as Partial<NoteRow>);
  expect(keys(planMuted('timeline', [note('a'), hidden('m'), other], false))).toEqual([
    'a',
    'lang',
  ]);
});

it('a muted profile has one bar under its header, with the hidden notes out of the list', () => {
  const head = { kind: 'profile', key: 'p', muted: true } as unknown as ProfileRow;
  const rows: Row[] = [head, hidden('m1'), note('ok'), hidden('m2')];
  const out = planMuted('profile', rows, false);
  expect(keys(out)).toEqual(['p', 'muted:profile', 'ok']);
  const bar = out[1] as MutedLine;
  expect(bar).toMatchObject({ shown: false, keys: ['m1', 'm2'] });
  // Shown on purpose: the same bar says Hide and the notes are ordinary rows.
  const on = planMuted('profile', [head, shown('m1')], true);
  expect(keys(on)).toEqual(['p', 'muted:profile', 'm1']);
  expect((on[1] as MutedLine).shown).toBe(true);
  expect((on[2] as NoteRow).revealed).toBeUndefined();
  // A profile that is not muted gets no bar.
  expect(
    keys(planMuted('profile', [{ ...head, muted: false } as ProfileRow, note('x')], false)),
  ).toEqual(['p', 'x']);
});

it('muted replies of a thread collapse to one line per run', () => {
  const focus = note('f', { thread: { role: 'focus' } } as Partial<NoteRow>);
  const reply = note('r', { thread: { role: 'reply' } } as Partial<NoteRow>);
  const out = planMuted(
    'thread',
    [focus, hidden('m1', 'reply'), hidden('m2', 'reply'), reply, hidden('m3', 'reply')],
    false,
  );
  expect(keys(out)).toEqual(['f', 'muted:m1', 'r', 'muted:m3']);
  expect((out[1] as MutedLine).n).toBe(2);
  expect((out[3] as MutedLine).n).toBe(1);
  const on = planMuted('thread', [focus, shown('m1')], true);
  expect(keys(on)).toEqual(['f', 'muted:m1', 'm1']);
  expect((on[1] as MutedLine).shown).toBe(true);
});
