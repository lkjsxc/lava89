import { afterEach, expect, it, vi } from 'vitest';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { NoteRow, Poll } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { bodySig, patchNote, renderNote } from '../src/views/note.ts';
import type { ViewEnv } from '../src/views/registry.ts';

const env = () =>
  ({
    instance: 'poll-test',
    settings: createSettings(),
    engine: { accounts: createSignal({ accounts: [] }) },
    open: vi.fn(),
  }) as unknown as ViewEnv;
const row = (): NoteRow & { poll: Poll } => {
  const world = createWorld(Date.now());
  const source = world.notes.find((n) => n.poll);
  const drawn = source && noteRow(world, source, { me: '' });
  if (!drawn?.poll) throw new Error('poll fixture not found');
  return { ...drawn, poll: drawn.poll };
};
const numbers = (el: HTMLElement): (string | undefined)[] =>
  [...el.querySelectorAll('.popts > li')].map((li) => li.querySelector('.pnum')?.textContent);
afterEach(() => document.body.replaceChildren());

it('draws a poll as a post with its options, results and end, and can be answered', () => {
  const el = renderNote(row(), env());
  expect(el.querySelector('.text')?.textContent).toContain('Which client');
  expect(el.querySelector('.ctx')).toBeNull();
  expect(el.querySelector('.generic-face')).toBeNull();
  expect(numbers(el)).toEqual(['7 58%', '4 33%', '1 8%', '0 0%']);
  expect(el.querySelectorAll('.pmine')).toHaveLength(1);
  expect(el.querySelector('.pfoot')?.textContent).toMatch(/^12 voted · Ends /);
  expect(el.querySelector('button.a-reply')).not.toBeNull();
});

it('says nothing about votes no relay has answered for, and that there are none once one has', () => {
  const base = row();
  const unread: Poll = {
    ...base.poll,
    options: base.poll.options.map((o) => ({ ...o, votes: 0, mine: false })),
    voters: 0,
    read: 'no',
    endsAt: undefined,
  };
  const el = renderNote({ ...base, poll: unread }, env());
  expect(numbers(el)).toEqual([undefined, undefined, undefined, undefined]);
  expect(el.querySelector<HTMLElement>('.pfoot')?.hidden).toBe(true);
  const none = renderNote({ ...base, poll: { ...unread, read: 'yes', multiple: true } }, env());
  expect(none.querySelector('.pfoot')?.textContent).toBe('No votes yet · Several choices allowed');
});

it('moves the numbers in place when a vote arrives', () => {
  const view = env();
  const before = row();
  const el = renderNote(before, view);
  const kept = el.querySelector('.plabel');
  const options = before.poll.options.map((o) => ({ ...o, votes: o.id === 'd' ? 12 : 0 }));
  const after = { ...before, poll: { ...before.poll, options, read: 'partial' as const } };
  expect(bodySig(after)).toBe(bodySig(before));
  patchNote(el, after, view);
  expect(el.querySelector('.plabel')).toBe(kept);
  expect(numbers(el)).toEqual(['0+ 0%', '0+ 0%', '0+ 0%', '12+ 100%']);
  const last = el.querySelector<HTMLElement>('.popts > :last-child');
  expect(last?.style.getPropertyValue('--share')).toBe('100%');
});
