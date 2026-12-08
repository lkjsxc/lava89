import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MuteRow, NoteRow, Row, SubState } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { BATCH_MS } from '../src/views/mute-batch.ts';
import { createMutedView } from '../src/views/muted-view.ts';
import { mutesEntry } from '../src/views/settings-mutes.ts';
import { person, setup } from './wishes-support.ts';

const word = (w: string, visibility?: 'public' | 'private'): MuteRow => ({
  kind: 'mute',
  key: `mute:word:${w}`,
  target: { k: 'word', word: w },
  ...(visibility ? { visibility } : {}),
});
const ready = {
  phase: 'live',
  privateLists: { phase: 'ready', pending: 0, failed: 0 },
} as SubState;
const cleanup: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  setLang('en');
});
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function fixture(rows: readonly Row[], state: SubState = ready) {
  const f = setup();
  const view = mutesEntry(f.env);
  cleanup.push(view.dispose);
  f.el.append(view.entry.node);
  const list = f.requests.find(({ query }) => query.source === 'mutes')!;
  list.handlers.state?.(state);
  list.handlers.rows(rows, true, true);
  const edits = () =>
    (f.act.mock.calls as unknown[][]).map(([a]) => a as { a: string; edits?: unknown[] });
  return { ...f, view, edits };
}

it('a visibility change sends one mute.edit, and a burst of choices is one publish', async () => {
  const f = fixture([word('spoiler', 'public'), word('airdrop', 'public')]);
  const choose = (w: string, v: string) =>
    f.el
      .querySelector<HTMLElement>(`[data-key="mute:word:${w}"] [data-visibility="${v}"]`)!
      .click();
  choose('spoiler', 'private');
  expect(f.edits()).toHaveLength(0); // batched, not sent per press
  choose('airdrop', 'private');
  vi.advanceTimersByTime(BATCH_MS + 1);
  expect(f.edits()).toEqual([
    {
      a: 'mute.edit',
      as: person.pubkey,
      edits: [
        { target: { k: 'word', word: 'spoiler' }, on: true, visibility: 'private' },
        { target: { k: 'word', word: 'airdrop' }, on: true, visibility: 'private' },
      ],
    },
  ]);
  // The choice shows at once, before the engine's rows arrive.
  expect(
    f.el
      .querySelector('[data-key="mute:word:spoiler"] [data-visibility="private"]')
      ?.getAttribute('aria-pressed'),
  ).toBe('true');
});

it('says what public and private mean, groups the rows and offers the choice when adding', () => {
  const f = fixture([word('spoiler', 'private')]);
  expect(f.el.textContent).toContain(
    'Public mutes are visible to anyone. Private mutes are encrypted so only you can read them.',
  );
  expect(f.el.querySelector('[data-group="word"]')?.hasAttribute('hidden')).toBe(false);
  expect(f.el.querySelector('[data-group="person"]')?.hasAttribute('hidden')).toBe(true);
  const chosen = f.el.querySelector('.madd [aria-pressed="true"]') as HTMLElement;
  expect(chosen.dataset.visibility).toBe('private');
  const field = f.el.querySelector<HTMLInputElement>('.madd input')!;
  field.value = '#spam';
  f.el
    .querySelector<HTMLFormElement>('.madd')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  vi.advanceTimersByTime(BATCH_MS + 1);
  expect(f.edits()[0]?.edits).toEqual([
    { target: { k: 'hashtag', tag: 'spam' }, on: true, visibility: 'private' },
  ]);
});

it('adds publicly with the reason when the signer cannot encrypt, and never calls an unread list empty', () => {
  const f = fixture([], {
    phase: 'live',
    privateLists: { phase: 'unsupported', pending: 0, failed: 0 },
  } as SubState);
  expect(
    (f.el.querySelector('.madd [aria-pressed="true"]') as HTMLElement).dataset.visibility,
  ).toBe('public');
  expect(f.el.querySelector<HTMLButtonElement>('.madd [data-visibility="private"]')?.disabled).toBe(
    true,
  );
  expect(f.el.textContent).toContain('Your sign-in method cannot encrypt');
  expect(f.el.textContent).not.toContain('Nothing is muted.');
  f.el.querySelector<HTMLInputElement>('.madd input')!.value = 'spoiler';
  f.el
    .querySelector<HTMLFormElement>('.madd')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  vi.advanceTimersByTime(BATCH_MS + 1);
  expect(f.edits()[0]?.edits).toEqual([
    { target: { k: 'word', word: 'spoiler' }, on: true, visibility: 'public' },
  ]);
});

it('says nothing is muted only when the private part is known', () => {
  const f = fixture([]);
  expect(f.el.textContent).toContain('Nothing is muted.');
});

it('Show asks to show muted notes in this view and never edits the mute list', async () => {
  const f = setup();
  const reveal = vi.fn(async (_from: Element, _key: string, _on: boolean) => true);
  Object.assign(f.engine, { reveal });
  const hidden = (id: string): NoteRow =>
    ({
      kind: 'note',
      key: id,
      id,
      thread: { role: 'reply' },
      hidden: { reason: 'muted-person', revealable: true },
    }) as unknown as NoteRow;
  let rows: Row[] = [hidden('r1'), hidden('r2')];
  const state = {} as { mutedShown?: boolean };
  const sync = vi.fn();
  const view = createMutedView('thread', f.env, f.el, state, vi.fn(), {
    rows: () => rows,
    sync,
  });
  const line = view.line({
    kind: 'muted-line',
    key: 'muted:r1',
    of: 'replies',
    n: 2,
    shown: false,
    keys: ['r1', 'r2'],
  });
  expect(line.textContent).toBe('2 muted replies·Show');
  line.querySelector<HTMLElement>('[data-f="muted-show"]')!.click();
  expect(state.mutedShown).toBe(true);
  expect(reveal.mock.calls.map((c) => [c[1], c[2]])).toEqual([
    ['r1', true],
    ['r2', true],
  ]);
  expect(f.act).not.toHaveBeenCalled();
  rows = [...rows, hidden('r3')]; // a later arrival is shown too
  view.plan(rows);
  expect(reveal.mock.calls.at(-1)?.slice(1)).toEqual(['r3', true]);
  expect(f.act).not.toHaveBeenCalled();
});
