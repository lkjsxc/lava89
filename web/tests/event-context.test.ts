import { afterEach, expect, it } from 'vitest';
import type { EventContextLink, NoteRow } from '../src/engine/protocol.ts';
import { contextCard, directParent } from '../src/views/event-context.ts';
import { renderNote } from '../src/views/note.ts';
import { note, setup, targetAct } from './acts-fixture.ts';

afterEach(() => document.body.replaceChildren());

const terminal = (): NoteRow => ({
  ...note(),
  act: undefined,
  actOn: undefined,
  id: 'd'.repeat(64),
});
const reaction = (links: readonly EventContextLink[]): NoteRow => {
  const act = targetAct();
  return {
    ...terminal(),
    key: act.id,
    id: act.id,
    author: act.actor,
    eventKind: act.eventKind,
    selfAct: act,
    eventContext: links,
    segments: [],
  };
};
const ok = (row: NoteRow, relation: EventContextLink['relation']): EventContextLink => ({
  id: row.id,
  relation,
  state: 'ok',
  note: row,
});

it('renders the actual reaction and its direct target instead of interpreting the reaction as a note', () => {
  const { env, open } = setup();
  const end = terminal();
  const target = reaction([ok(end, 'reaction')]);
  const repost = targetAct('repost');
  const row: NoteRow = {
    ...terminal(),
    id: repost.id,
    key: repost.id,
    eventKind: repost.eventKind,
    selfAct: repost,
    segments: [],
    eventContext: [ok(target, 'repost')],
  };
  const el = renderNote(row, env);
  expect(el.querySelector(`[data-context-id="${target.id}"] .act-chip`)?.textContent).toBe('⭐');
  const nested = el.querySelector<HTMLElement>(`[data-context-id="${end.id}"]`)!;
  expect(nested.textContent).toContain('The terminal note.');
  nested.click();
  expect(open).toHaveBeenLastCalledWith(
    'thread',
    { id: end.id },
    { split: false, background: false },
  );
  expect(el.dataset.note).toBe(repost.id);
});

it('shows explicit cut and cycle states and opens only the exact cut id', () => {
  const { env, open } = setup();
  const id = terminal().id;
  const cut = contextCard({ id, relation: 'reaction', state: 'cut' }, env);
  expect(cut.dataset.contextState).toBe('cut');
  cut.querySelector('button')?.click();
  expect(open).toHaveBeenLastCalledWith('thread', { id }, { split: false, background: false });
  const cycle = contextCard({ id, relation: 'quote', state: 'cycle' }, env);
  expect(cycle.dataset.contextState).toBe('cycle');
  expect(cycle.querySelector('button')).toBeNull();
});

it('uses authoritative missing/late parent state rather than stale legacy fields', () => {
  const end = terminal();
  const parent = reaction([]);
  const legacy = { id: parent.id, state: 'loading' as const };
  for (const state of ['loading', 'missing', 'error'] as const) {
    const row: NoteRow = {
      ...end,
      replyTo: legacy,
      eventContext: [{ id: parent.id, relation: 'reply', state }],
    };
    expect(directParent(row)?.state).toBe(state);
  }
  const row: NoteRow = { ...end, replyTo: legacy, eventContext: [ok(parent, 'reply')] };
  expect(directParent(row)?.note?.selfAct?.id).toBe(parent.id);
});

it('names an event without text by its title, never by an empty card', () => {
  const { env } = setup();
  const card = (alt?: string) => {
    const face = { type: 'generic', form: 'empty', tags: [], moreTags: 0, ...(alt ? { alt } : {}) };
    const row = { ...terminal(), eventKind: 30311, segments: [], face } as NoteRow;
    return contextCard(ok(row, 'zap'), env).querySelector('.minitext')?.textContent;
  };
  expect(card('Glass Radio')).toBe('Glass Radio');
  expect(card()).not.toBe('');
});
