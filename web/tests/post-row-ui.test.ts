// Act rows, the quick reaction and the nested-context lines (owner, 2026-12-03; docs/design.md "Act rows").
import { afterEach, expect, it, vi } from 'vitest';
import { createSettings, parseQuickReaction } from '../src/shared/settings.ts';
import { kv } from '../src/shared/storage.ts';
import { actControls } from '../src/views/act-controls.ts';
import { contextCard, contextLine } from '../src/views/event-context.ts';
import { UNDO_MS } from '../src/views/held.ts';
import { actionRow } from '../src/views/note-actions.ts';
import { actor, note, other, reader, setup, targetAct } from './acts-fixture.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

function signedIn(as = actor.pubkey) {
  const { env, open } = setup();
  const sent: unknown[] = [];
  Object.assign(env, { settings: createSettings(as) });
  Object.assign(env.engine, {
    me: () => as,
    accounts: {
      get: () => ({ active: as, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  document.body.append(env.layer);
  return { env, open, sent };
}
const kinds = (el: Element): string[] =>
  [...el.children].map((b) => b.className.match(/actx-(react|pick|repost|more)\b/)?.[1] ?? '?');

it('draws Like, emoji, Repost and then ⋯, and ⋯ opens the act itself by its own id', () => {
  const { env, open } = signedIn();
  const act = targetAct();
  const el = actControls(act, env);
  document.body.append(el);
  expect(kinds(el)).toEqual(['react', 'pick', 'repost', 'more']);
  el.querySelector<HTMLElement>('.actx-more')!.click();
  const items = [...env.layer.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((i) => i.textContent)).toEqual([
    'Open this reaction',
    'Copy link',
    'Copy ID',
    `Mute ${reader.name}`,
  ]);
  items[0]!.click();
  expect(open).toHaveBeenCalledWith('thread', { id: act.id });
});

it('keeps ⋯ usable signed out, and off only for a row without an exact id', () => {
  const { env } = setup();
  const live = actControls(targetAct('repost'), env);
  expect(live.querySelector('.actx-more')!.getAttribute('aria-disabled')).toBeNull();
  expect(live.querySelector('.actx-react')!.getAttribute('aria-disabled')).toBe('true');
  const legacy = actControls({ ...targetAct(), id: '' }, env);
  expect(legacy.querySelector('.actx-more')!.getAttribute('aria-disabled')).toBe('true');
});

it('keeps the quick reaction per account and refuses what is not a reaction', () => {
  const a = createSettings(actor.pubkey);
  a.patch({ quickReaction: { emoji: '🎉' } });
  expect(a.get().quickReaction).toEqual({ emoji: '🎉' });
  expect(createSettings(other.pubkey).get().quickReaction).toBeNull();
  expect(createSettings('').get().quickReaction).toBeNull();
  // The device's own settings are untouched.
  expect(kv.get('settings')).toBeUndefined();
  a.patch({ quickReaction: null });
  expect(createSettings(actor.pubkey).get().quickReaction).toBeNull();
  expect(parseQuickReaction({ emoji: '❤️' })).toBeNull();
  expect(parseQuickReaction({ emoji: ':pien:' })).toBeNull();
  expect(parseQuickReaction({ emoji: ':pien:', url: 'https://e.example/p.png' })).toEqual({
    emoji: ':pien:',
    url: 'https://e.example/p.png',
  });
  expect(parseQuickReaction('🎉')).toBeNull();
});

it("an act's Like sends the chosen quick reaction to the act's id, and takes it back by the same id", async () => {
  vi.useFakeTimers();
  const { env, sent } = signedIn();
  env.settings.patch({ quickReaction: { emoji: '🎉' } });
  const act = targetAct();
  const el = actControls(act, env);
  document.body.append(el);
  const like = (): HTMLElement => el.querySelector<HTMLElement>('.actx-react')!;
  expect(like().querySelector('.qface')?.textContent).toBe('🎉');
  like().click();
  expect(like().getAttribute('aria-pressed')).toBe('true');
  await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
  expect(sent).toEqual([
    {
      a: 'publish',
      as: actor.pubkey,
      what: { k: 'reaction', id: act.id, emoji: '🎉', url: undefined },
    },
  ]);
  // Once the engine reports it as the reader's own, Like takes it back.
  const mine = { ...act, reactions: [{ emoji: '🎉', count: 1, mine: true }] };
  const again = actControls(mine, env);
  document.body.append(again);
  expect(again.querySelector('.actx-react')!.getAttribute('aria-pressed')).toBe('true');
  again.querySelector<HTMLElement>('.actx-react')!.click();
  await vi.advanceTimersByTimeAsync(10);
  expect(sent.at(-1)).toEqual({
    a: 'publish',
    as: actor.pubkey,
    what: { k: 'delete', id: act.id, of: 'reaction', emoji: '🎉', url: '' },
  });
});

it("a note's Like shows and sends the quick reaction; the heart stays the default", async () => {
  vi.useFakeTimers();
  const { env, sent } = signedIn();
  const row = { ...note(), act: undefined, actOn: undefined, eventKind: undefined };
  const plain = actionRow(row, env)!;
  expect(plain.querySelector('.a-heart .qface')).toBeNull();
  expect(plain.querySelector('.a-heart')!.getAttribute('aria-label')).toBe('React');
  env.settings.patch({ quickReaction: { emoji: '🙏' } });
  const acts = actionRow(row, env, true, plain)!;
  const heart = acts.querySelector<HTMLElement>('.a-heart')!;
  expect(heart.querySelector('.qface')?.textContent).toBe('🙏');
  expect(heart.getAttribute('aria-label')).toBe('React with 🙏');
  heart.click();
  await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
  expect(sent).toEqual([
    {
      a: 'publish',
      as: actor.pubkey,
      what: { k: 'reaction', id: row.id, emoji: '🙏', url: undefined },
    },
  ]);
});

it('a cut is one quiet line that opens the rest; unavailable states are short lines', () => {
  const { env, open } = setup();
  const cut = contextLine('9'.repeat(64), 'cut', env);
  expect(cut.className).toBe('cline c-cut');
  expect(cut.textContent).toBe('…');
  expect(cut.querySelector('button')!.getAttribute('aria-label')).toBe('Open the rest');
  cut.querySelector<HTMLElement>('button')!.click();
  expect(open).toHaveBeenCalledWith('thread', { id: '9'.repeat(64) }, expect.any(Object));
  expect(contextLine('1'.repeat(64), 'deleted', env).textContent).toBe('Deleted.');
  expect(contextLine('1'.repeat(64), 'deleted', env).querySelector('button')).toBeNull();
  expect(contextLine('1'.repeat(64), 'missing', env).textContent).toBe('Not found.Open');
  // A nested event inside a card ends in the cut where the view's depth runs out.
  const act = targetAct();
  const card = contextCard(
    {
      id: act.id,
      relation: 'repost',
      state: 'ok',
      note: {
        ...note(),
        id: act.id,
        selfAct: act,
        eventContext: [{ id: '9'.repeat(64), relation: 'reaction', state: 'cut' }],
      },
    },
    env,
  );
  expect(card.querySelector('.minitext .actx')).not.toBeNull();
  expect(card.querySelector('.minibody > .cline.c-cut')).not.toBeNull();
});
