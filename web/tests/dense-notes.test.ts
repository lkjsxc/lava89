// The two switches that pack a timeline (owner Post 438365): the buttons under notes, and the reactions on them. The
// styles are the shipped ones, so a button that goes must be found in the "…" menu instead.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NoteRow } from '../src/engine/protocol.ts';
import { DEFAULT_SETTINGS, parseSettings } from '../src/shared/settings.ts';
import { patchNote, renderNote } from '../src/views/note.ts';
import { createHost } from '../src/wm/host.ts';
import { actor, note, setup } from './acts-fixture.ts';

const css = readFileSync('src/ui/dense.css', 'utf8');
let host: ReturnType<typeof createHost>;
beforeEach(() => {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  host = createHost();
});
afterEach(() => {
  host.look(DEFAULT_SETTINGS);
  host.dispose();
  localStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

const reacted = (over: Partial<NoteRow> = {}): NoteRow => {
  const row = note();
  return {
    ...row,
    thread: undefined,
    reactions: [{ emoji: '🎉', count: 3, mine: false }],
    counts: { ...row.counts, reactions: 3, reposts: 7 },
    mine: { ...row.mine, bookmarked: false, reposted: false },
    ...over,
  };
};
function draw(row: NoteRow, settings: { noteButtons?: boolean; noteReactions?: boolean }) {
  const { env, open } = setup();
  const sent: unknown[] = [];
  Object.assign(env.engine, {
    me: () => actor.pubkey,
    accounts: {
      get: () => ({ active: actor.pubkey, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  env.settings.patch(settings);
  host.look(env.settings.get());
  const el = renderNote(row, env);
  document.body.append(el, env.layer);
  const shown = (): string[] =>
    [...el.querySelectorAll<HTMLElement>('.nmain > .acts > .act')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => b.className.match(/a-(\w+)/)?.[1] ?? '');
  const menu = (): string[] => {
    el.querySelector<HTMLElement>('.acts > .a-more')?.click();
    return [...env.layer.querySelectorAll('[role="menuitem"]')].map(
      (i) => i.firstChild?.textContent ?? '',
    );
  };
  const choose = (label: string): void =>
    [...env.layer.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((i) => i.firstChild?.textContent === label)
      ?.click();
  return { env, open, el, sent, shown, menu, choose };
}
const BUTTONS = ['Reply', 'Repost', 'Quote', 'React', 'React with an emoji', 'Bookmark', 'Zap'];

it('draws both unless a reader switched them off', () => {
  expect(parseSettings({})).toMatchObject({ noteButtons: true, noteReactions: true });
  const { el, shown, menu } = draw(reacted(), {});
  expect(shown()).toEqual(['reply', 'repost', 'heart', 'zap', 'smile', 'bookmark', 'more']);
  expect(el.querySelectorAll('.chips > .rchip')).toHaveLength(1);
  expect(menu().filter((label) => BUTTONS.includes(label))).toEqual([]);
});

it('leaves only "…" without the buttons, and its menu does what each of them did', () => {
  const { el, env, open, sent, shown, menu, choose } = draw(reacted(), { noteButtons: false });
  expect(shown()).toEqual(['more']);
  // Reactions are the other switch.
  expect(el.querySelectorAll('.chips > .rchip')).toHaveLength(1);
  expect(menu().slice(0, BUTTONS.length)).toEqual(BUTTONS);
  // The longer menu is never taller than the screen; it scrolls.
  expect(document.querySelector<HTMLElement>('[role="menu"]')?.style.maxHeight).toBe(
    `${innerHeight - 8}px`,
  );
  // The counts went with the buttons, so the menu has them.
  const reposts = [...env.layer.querySelectorAll('.menu button')].find((i) =>
    i.textContent?.startsWith('Repost'),
  );
  expect(reposts?.querySelector('.mcount')?.textContent).toBe('7');
  choose('React');
  expect(sent).toHaveLength(1);
  menu();
  choose('Reply');
  expect(open).toHaveBeenLastCalledWith('thread', expect.objectContaining({ reply: true }));
});

it('keeps the keys working: what a hidden button opens stands at the "…"', () => {
  const { el, env } = draw(reacted(), { noteButtons: false });
  const more = el.querySelector<HTMLElement>('.acts > .a-more')!;
  const at = vi.spyOn(more, 'getBoundingClientRect');
  el.querySelector<HTMLElement>('.acts > .a-repost')!.click();
  expect(env.layer.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
  expect(at).toHaveBeenCalled();
});

it('takes the reactions away through redraws, and the heart carries their number', () => {
  const row = reacted();
  const { el, env } = draw(row, { noteReactions: false });
  expect(el.querySelector('.chips')).toBeNull();
  expect(el.querySelector('.a-heart')?.textContent).toBe('3');
  patchNote(el, { ...row, reactions: [{ emoji: '🎉', count: 4, mine: false }] }, env);
  expect(el.querySelector('.chips')).toBeNull();
});

it('keeps both on the note a thread was opened on', () => {
  const row = reacted({ thread: { role: 'focus' } as NoteRow['thread'] });
  const { el, shown } = draw(row, { noteButtons: false, noteReactions: false });
  expect(shown()).toHaveLength(7);
  expect(el.querySelectorAll('.chips > .rchip')).toHaveLength(1);
});
