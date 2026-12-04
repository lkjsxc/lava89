import { afterEach, expect, it, vi } from 'vitest';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { clockOf, dayOf, fullTime } from '../src/shared/format.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { renderNote } from '../src/views/note.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { refreshNoteTimes } from '../src/views/stamp-time.ts';
import { setup as setupAct, targetAct } from './acts-fixture.ts';

const now = new Date(2026, 10, 15, 12).getTime();
const world = createWorld(now);
const base = noteRow(world, world.notes[0]!, { me: '' });
const setup = (dated = true) => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const settings = createSettings();
  const env = {
    instance: 'note-time',
    settings,
    engine: { accounts: createSignal({ accounts: [] }) },
  } as unknown as ViewEnv;
  const list = document.createElement('div');
  const rows = createRowList(list, env, dated);
  const time = () => list.querySelector<HTMLTimeElement>('.nhead time');
  return { settings, rows, list, time };
};

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  setLang('en');
});

it.each(['en', 'ja'] as const)('honors relative time in dated feeds (%s)', (lang) => {
  setLang(lang);
  const { settings, rows, time } = setup();
  const note = { ...base, at: now - 3 * 60_000, repostedBy: undefined };
  rows.draw([note]);
  expect(time()?.textContent).toBe(clockOf(note.at));
  settings.patch({ relativeTime: true });
  rows.clear(); // Feed settings changes invalidate the rendered rows.
  rows.draw([note]);
  expect(time()?.textContent).toBe(lang === 'ja' ? '3分前' : '3m');
  const stamp = time();
  vi.mocked(Date.now).mockReturnValue(now + 60_000);
  rows.draw([{ ...note, counts: { ...note.counts, replies: 9 } }]);
  expect(time()).toBe(stamp);
  expect(time()?.textContent).toBe(lang === 'ja' ? '4分前' : '4m');
  expect(time()?.title).toBe(fullTime(note.at));
  settings.patch({ relativeTime: false });
  rows.clear();
  rows.draw([note]);
  expect(time()?.textContent).toBe(clockOf(note.at));
  rows.dispose();
  settings.dispose();
});

it.each([
  [new Date(2020, 0, 2, 9, 5).getTime(), new Date(2026, 10, 14, 8).getTime()],
  [new Date(2026, 10, 14, 23, 59).getTime(), new Date(2026, 10, 15, 0, 1).getTime()],
  [now, new Date(2026, 10, 16, 0, 1).getTime()],
])('retains the original date across repost days (%s, %s)', (at, repostAt) => {
  const { settings, rows, list, time } = setup();
  const note = { ...base, at, repostedBy: { at: repostAt, actors: [base.author], others: 0 } };
  rows.draw([note]);
  if (dayOf(repostAt) !== dayOf(now))
    expect(list.querySelector('.day')?.textContent).toBe(dayOf(repostAt));
  const expected = `${dayOf(at)} ${clockOf(at)}`;
  expect(time()?.textContent).toBe(expected);
  rows.draw([{ ...note, author: { ...note.author, name: 'Updated name' } }]);
  expect(time()?.textContent).toBe(expected);
  expect(time()?.title).toBe(fullTime(at));
  rows.dispose();
  settings.dispose();
});

it('shortens same-day reposts and measures relative age from authorship', () => {
  const { settings, rows, time } = setup();
  const at = now - 2 * 86_400_000;
  const note = { ...base, at, repostedBy: { at: at + 60_000, actors: [base.author], others: 0 } };
  rows.draw([note]);
  expect(time()?.textContent).toBe(clockOf(at));
  settings.patch({ relativeTime: true });
  rows.clear();
  rows.draw([note]);
  expect(time()?.textContent).toBe('2d');
  rows.dispose();
  settings.dispose();
});

it.each(['en', 'ja'] as const)(
  'shares the clock while keeping action and post timestamps distinct (%s)',
  (lang) => {
    setLang(lang);
    const { settings, rows, list, time } = setup();
    settings.patch({ relativeTime: true });
    const at = now - 8 * 60_000;
    const actionAt = now - 2 * 60_000;
    const note = {
      ...base,
      at,
      repostedBy: {
        at: now - 60_000,
        actors: [{ ...base.author, followed: true }],
        others: 3,
        acts: [{ ...targetAct('repost'), actor: base.author, at: actionAt }],
      },
    };
    rows.draw([note]);
    const action = list.querySelector<HTMLTimeElement>('.rline > time');
    const post = time();
    expect(action?.title).toBe(fullTime(actionAt));
    expect(post?.title).toBe(fullTime(at));
    expect(action?.textContent).toBe(lang === 'ja' ? '2分前' : '2m');
    expect(post?.textContent).toBe(lang === 'ja' ? '8分前' : '8m');
    refreshNoteTimes(list, now + 60_000);
    expect(list.querySelector('.rline > time')).toBe(action);
    expect(time()).toBe(post);
    expect(action?.textContent).toBe(lang === 'ja' ? '3分前' : '3m');
    expect(post?.textContent).toBe(lang === 'ja' ? '9分前' : '9m');
    rows.dispose();
    settings.dispose();
  },
);

it('keeps profile action placement while using the terminal post time in its header', () => {
  const { settings, rows, time } = setup(false);
  const postAt = now - 3 * 86_400_000;
  const at = now - 120_000;
  rows.draw([{ ...base, postAt, at, repostedBy: undefined }]);
  expect(time()?.title).toBe(fullTime(postAt));
  expect(time()?.textContent).toBe(`${dayOf(postAt)} ${clockOf(postAt)}`);
  rows.dispose();
  settings.dispose();
});

it('opens the named act rather than the aggregate or original post, and falls through on protocol 14', () => {
  const { env, open } = setupAct();
  const author = { ...base.author, name: 'Original author' };
  const newest = { ...base.author, pubkey: 'a'.repeat(64), name: 'Newest' };
  const named = { ...base.author, pubkey: 'b'.repeat(64), name: 'Named actor', followed: true };
  const at = now - 120000;
  const row = {
    ...base,
    author,
    at: now - 900000,
    repostedBy: {
      actors: [newest, named],
      others: 2,
      at: now - 60000,
      acts: [
        { ...targetAct('repost'), actor: newest, at: now - 60000 },
        { ...targetAct('repost'), actor: named, at },
      ],
    },
  };
  const old = renderNote(row, env);
  expect(old.querySelector('.rline > time')?.getAttribute('title')).toBe(fullTime(at));
  expect(old.querySelector('.rline > .tmoment')).toBeNull();
  (env.engine.info as unknown as { set(v: unknown): void }).set({ engine: 'mock', version: 15 });
  const el = renderNote(row, env);
  const action = el.querySelector<HTMLButtonElement>('.rline > .tmoment')!;
  const post = el.querySelector<HTMLButtonElement>('.nhead > .tmoment')!;
  expect(action.title).toBe(fullTime(at));
  action.click();
  expect(open).toHaveBeenLastCalledWith(
    'their-home',
    { pubkey: named.pubkey, at, title: `Named actor ${dayOf(at)} ${clockOf(at)}` },
    { split: false, background: false },
  );
  post.click();
  expect(open).toHaveBeenLastCalledWith(
    'their-home',
    {
      pubkey: author.pubkey,
      at: row.at,
      title: `Original author ${dayOf(row.at)} ${clockOf(row.at)}`,
    },
    { split: false, background: false },
  );
});
