// What a reply answers, drawn above it in timelines and notifications, for every ReferenceState, on the mock engine's
// direct-reply fixtures (src/engine/mock/fixtures-direct-replies.ts).
import { afterEach, expect, it } from 'vitest';
import { notifications } from '../src/engine/mock/lists.ts';
import { select } from '../src/engine/mock/query.ts';
import { ME } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import type { NoteRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { renderNote } from '../src/views/note.ts';
import { renderNotification } from '../src/views/notification.ts';
import { setup } from './acts-fixture.ts';

afterEach(() => {
  document.body.replaceChildren();
  setLang('en');
});

const world = createWorld(1_800_000_000_000);
const timeline = select(world, { source: 'global' }, ME).map((entry) => entry.row());
const news = notifications(world, { source: 'notifications', account: ME });
const row = (n: number) => timeline.find((r) => r.kind === 'note' && r.id === idOf(n)) as NoteRow;
const news1 = (n: number) => news.find((r) => r.note?.id === idOf(n))!;

it('a timeline reply draws its parent above it as a readable pair that opens the parent', () => {
  const { env } = setup();
  const el = renderNote(row(9801), env);
  const parent = el.querySelector<HTMLElement>(':scope > .rparent')!;
  expect(parent.dataset.parent).toBe(idOf(9800));
  // Above the reply's own row, its last line, so the thread line runs into the reply's face.
  expect(parent.nextElementSibling?.classList.contains('nrow')).toBe(true);
  expect(parent.querySelector('.rptext')?.textContent).toContain(
    'Reply context: original with media',
  );
  expect(parent.querySelectorAll('.refmedia .mbox')).toHaveLength(1); // its picture, drawn small
  parent.querySelector<HTMLElement>('.rptext')!.click();
  expect(env.open).toHaveBeenCalledWith('thread', { id: idOf(9800) }, expect.anything());
  expect(env.open).toHaveBeenCalledTimes(1); // the reply itself did not open as well
});

it('goes one parent up only: the parent of a chained reply draws no parent of its own', () => {
  const { env } = setup();
  const el = renderNote(row(9802), env);
  expect(el.querySelectorAll('.rparent')).toHaveLength(1);
  expect(el.querySelector('.rparent')?.textContent).toContain('Reply context: direct answer');
  expect(el.querySelector('.rparent .rpline')).toBeNull();
});

const LINES = {
  missing: ['Replying to a note not found', '返信先のノートが見つかりません', true],
  deleted: ['Replying to a deleted note', '削除されたノートへの返信です', false],
  muted: ['Replying to a muted note', 'ミュートしたノートへの返信です', true],
  loading: ['Loading replied-to note…', '返信先のノートを読み込んでいます…', true],
  expired: ['Replying to an expired note', '期限切れのノートへの返信です', false],
  error: ["Couldn't load the replied-to note", '返信先のノートを読み込めませんでした', true],
} as const;

it('every other state is one calm line in the parent place, the same in timelines and notifications', () => {
  for (const [i, state] of Object.keys(LINES).entries()) {
    const [en, ja, openable] = LINES[state as keyof typeof LINES];
    for (const [lang, words] of [
      ['en', en],
      ['ja', ja],
    ] as const) {
      setLang(lang);
      const { env } = setup();
      for (const el of [renderNote(row(9810 + i), env), renderNotification(news1(9810 + i), env)]) {
        const line = el.querySelector<HTMLElement>(':scope > .rpline')!;
        expect(line.dataset.state).toBe(state);
        expect(line.textContent).toContain(words);
        expect(el.querySelector('.rparent')).toBeNull(); // never an empty box
        // A muted parent shows nothing of itself; Open leads to the thread, where the usual Show is.
        const open = line.querySelector<HTMLButtonElement>('.rpopen');
        expect(!!open).toBe(openable);
        open?.click();
      }
      if (openable)
        expect(env.open).toHaveBeenLastCalledWith(
          'thread',
          { id: idOf(9820 + i) },
          expect.anything(),
        );
      else expect(env.open).not.toHaveBeenCalled();
    }
  }
});

it('a reply notification is the reply itself with its parent once, from the note or else the reference', () => {
  const { env } = setup();
  const notif = news1(9801);
  const el = renderNotification(notif, env);
  expect(el.matches('article.note')).toBe(true);
  expect(el.dataset.note).toBe(idOf(9801));
  expect(el.querySelectorAll('.rparent')).toHaveLength(1);
  const timeline = renderNote(row(9801), env);
  const unread = renderNotification({ ...notif, unread: true }, env);
  expect(unread.classList.contains('unread')).toBe(true);
  unread.classList.remove('unread');
  expect(unread.className).toBe(timeline.className);
  expect(unread.querySelector('.rparent')?.className).toBe(
    timeline.querySelector('.rparent')?.className,
  );
  // A note without replyTo takes the parent from `reference` (kind reply) instead.
  const bare = { ...notif, note: { ...notif.note!, replyTo: undefined } };
  const from = renderNotification({ ...bare, source: bare.note }, env);
  expect(from.querySelector<HTMLElement>('.rparent')?.dataset.parent).toBe(idOf(9800));
  // No reference kind, no inferred parent.
  const none = { ...bare, source: bare.note, reference: { ...notif.reference!, kind: undefined } };
  expect(renderNotification(none, env).querySelector('.rparent, .rpline')).toBeNull();
});

it('a reply inside a thread draws no parent: the thread already shows it', () => {
  const { env } = setup();
  const r = { ...row(9801), thread: { role: 'reply' } } as NoteRow;
  expect(renderNote(r, env).querySelector('.rparent, .rpline')).toBeNull();
});
