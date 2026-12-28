// Reaction disclosure, the Activity tab, attribution and the missing-source placeholder, on the mock engine's data.
import { afterEach, expect, it, vi } from 'vitest';
import { openActivityFeed } from '../src/engine/activity-feed.ts';
import type { ActivityOutput, ActivityQuery } from '../src/engine/activity-types.ts';
import { activityInput, MISSING_NOTE_ID } from '../src/engine/mock/activity.ts';
import { notifications } from '../src/engine/mock/lists.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { noteRow } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { activityRow } from '../src/views/activity.ts';
import { reactionChips } from '../src/views/note-actions.ts';
import { renderNotification } from '../src/views/notification.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { setup } from './acts-fixture.ts';

const NOW = 1794000000000;
const me = SELF.author.pubkey;
afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  setLang('en');
});

/** The mock engine's own answers behind engine.activity, with every watch recorded. `hold` keeps the first answer
 * pending until `settle()`; `page` clamps the page size so a short list still has a next page. */
function engineWith(options: { hold?: boolean; page?: number } = {}) {
  const world = createWorld(NOW);
  const queries: ActivityQuery[] = [];
  let active = 0;
  let serial = 0;
  let late: (() => void) | undefined;
  const core = { world, now: () => NOW, post: (_m: unknown) => {} };
  const watch = vi.fn((query: ActivityQuery, listen: (o: ActivityOutput) => void) => {
    queries.push(query);
    const req = `t-${++serial}`;
    const answer = (pending: boolean): void => {
      core.post = (m) => listen({ ...(m as ActivityOutput), pending });
      activityInput(core as never, {
        t: 'activity',
        req,
        query: { ...query, limit: options.page ?? query.limit },
      });
    };
    active++;
    let released = false;
    const release = (): void => {
      if (!released) active--;
      released = true;
    };
    // As the client does (client-activity.ts): a settled answer closes its own request.
    const send = listen;
    listen = (o) => (send(o), o.pending || release());
    if (options.hold) {
      answer(true);
      late = () => answer(false);
    } else answer(false);
    return release;
  });
  const { env } = setup();
  const full = {
    ...env,
    visible: createSignal(true),
    engine: {
      ...env.engine,
      me: () => me,
      accounts: createSignal({ accounts: [] }),
      activity: { watch },
    },
  } as unknown as ViewEnv;
  return { world, env: full, watch, queries, active: () => active, settle: () => late?.() };
}
const tiles = (world: ReturnType<typeof createWorld>) =>
  noteRow(world, world.byId.get(world.tags.get('tiles') ?? '')!, { me });

it('a collapsed note starts no watch; opening watches with fetch:true, closing releases', () => {
  const { world, env, watch, queries, active, settle } = engineWith({ hold: true });
  const chips = reactionChips(tiles(world), env)!;
  document.body.append(chips);
  const toggle = chips.querySelector<HTMLButtonElement>('.reactors-toggle')!;
  expect(chips.firstElementChild).toBe(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(watch).not.toHaveBeenCalled();
  toggle.click();
  // The note is also reposted: its reposters open in the same panel, each list with its own watch.
  expect(queries.map((q) => [q.kind, q.fetch, q.offset, q.limit])).toEqual([
    ['reposters', true, 0, 10],
    ['reactors', true, 0, 10],
  ]);
  expect(toggle.title).toBe('Hide who reacted and reposted');
  expect(active()).toBe(2);
  expect(chips.querySelector('.rpanel')?.textContent).toContain('Loading');
  toggle.click(); // closed while still waiting: the watches are released
  expect(active()).toBe(0);
  toggle.click();
  expect(active()).toBe(2);
  settle();
  expect(chips.querySelectorAll('.rgroup').length).toBeGreaterThanOrEqual(2);
  expect(chips.querySelector('.rgmark img')).not.toBeNull(); // the custom emoji is its picture
  // Every line starts with what that person did (owner Post 353282); the keyboard stops at the first of a kind only.
  const lines = [...chips.querySelectorAll('.ractor')];
  expect(lines.every((line) => line.firstElementChild?.matches('.rgmark'))).toBe(true);
  expect(lines.every((line) => line.firstElementChild?.childNodes.length)).toBe(true);
  for (const group of chips.querySelectorAll('.rgroup:not(.reposts)'))
    expect(group.querySelectorAll('.rgmark [tabindex="0"]').length).toBeLessThanOrEqual(1);
  toggle.click();
  expect(active()).toBe(0);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(watch).toHaveBeenCalledTimes(4);
});

it('finishes a read the list was hidden during, so no "Loading" stays under everyone who reacted', () => {
  const seen: IntersectionObserverCallback[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(fn: IntersectionObserverCallback) {
        seen.push(fn);
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    const { world, env, queries, active, settle } = engineWith({ hold: true });
    const chips = reactionChips(tiles(world), env)!;
    document.body.append(chips);
    chips.querySelector<HTMLButtonElement>('.reactors-toggle')!.click();
    const panel = chips.querySelector('.rpanel')!;
    const show = (isIntersecting: boolean) => {
      for (const fn of seen)
        fn([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    };
    expect(panel.textContent).toContain('Loading');
    show(false); // the tab moved to another tile, or the row was scrolled away
    expect(active()).toBe(0);
    const asked = queries.length;
    show(true);
    expect(queries.slice(asked).map((q) => q.fetch)).toEqual(Array(asked).fill(true));
    settle();
    expect(
      queries
        .slice(asked)
        .map((q) => q.kind)
        .sort(),
    ).toEqual(['reactors', 'reposters']);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('More pages the retained list with fetch:false', () => {
  const { world, env, queries } = engineWith({ page: 4 });
  const chips = reactionChips(tiles(world), env)!;
  document.body.append(chips);
  chips.querySelector<HTMLButtonElement>('.reactors-toggle')!.click();
  const more = chips.querySelector<HTMLButtonElement>('.rmore')!;
  expect(more).not.toBeNull();
  more.click();
  const reactors = queries.filter((q) => q.kind === 'reactors');
  expect(reactors).toHaveLength(2);
  expect(reactors[1]).toMatchObject({ fetch: false, offset: 4 });
  expect(reactors.filter((q) => q.fetch).length).toBe(1);
});

it('names the actors as "A and N others" in both languages, one icon per type', () => {
  const { world, env } = engineWith();
  const note = tiles(world);
  const actor = { pubkey: 'b'.repeat(64), npub: 'npub1alice', name: 'Alice' };
  const row = (others: number, type: 'repost' | 'zap' | 'quote') => ({
    kind: 'following' as const,
    key: `k${others}${type}`,
    id: note.id,
    actor,
    type,
    others,
    at: NOW,
    note,
  });
  // The words, without the compact "+N" a short row shows in their place (act-short.ts).
  const line = (r: ReturnType<typeof row>) => {
    const el = activityRow(r, env).querySelector('.nwho')?.cloneNode(true) as HTMLElement;
    for (const m of el.querySelectorAll('.ashort-mark')) m.remove();
    return el.textContent;
  };
  // A repost or reaction row is short (the icon says it); its whole sentence is the title.
  expect(line(row(2, 'repost'))).toBe('Alice and 2 others');
  expect(activityRow(row(2, 'repost'), env).querySelector('.nwho')?.getAttribute('title')).toBe(
    'Alice and 2 others reposted',
  );
  expect(line(row(1, 'zap'))).toBe('Alice and 1 other zapped');
  expect(line(row(0, 'quote'))).toBe('Alice quoted');
  setLang('ja');
  expect(line(row(2, 'repost'))).toBe('Alice ほか2人');
  expect(activityRow(row(2, 'repost'), env).querySelector('.nwho')?.getAttribute('title')).toBe(
    'Alice ほか2人がリポスト',
  );
  expect(line(row(0, 'quote'))).toBe('Aliceが引用');
});

it('keeps a missing note as a row with a placeholder and a way to open it by id', () => {
  const { env } = engineWith();
  const open = env.open as ReturnType<typeof vi.fn>;
  const actor = { pubkey: 'b'.repeat(64), npub: 'npub1alice', name: 'Alice' };
  for (const [lang, words] of [
    ['en', 'Note not loaded yet'],
    ['ja', 'ノートをまだ読み込めていません'],
  ] as const) {
    setLang(lang);
    const el = activityRow(
      {
        kind: 'following',
        key: 'm',
        id: MISSING_NOTE_ID,
        actor,
        type: 'reaction',
        others: 0,
        at: NOW,
      },
      env,
    );
    expect(el.querySelector('.minimissing')?.textContent).toContain(words);
    el.querySelector<HTMLButtonElement>('.minimissing button')!.click();
    expect(open).toHaveBeenLastCalledWith('thread', { id: MISSING_NOTE_ID }, expect.anything());
  }
});

it('the Activity feed opens and moves the retained window by key', async () => {
  const { env, queries, active } = engineWith({ page: 3 });
  const rows = vi.fn();
  const sub = openActivityFeed(env.engine, me, { rows, patch: vi.fn() });
  sub.window('top', 0, 3);
  sub.visible(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(queries).toHaveLength(1);
  expect(queries[0]).toMatchObject({
    kind: 'following',
    account: me,
    fetch: true,
    cursor: { key: '' },
    window: { anchor: 'top', before: 0, after: 3 },
  });
  const first = rows.mock.lastCall![0];
  expect(first).toHaveLength(3);
  sub.window({ key: first[2].key }, 3, 3);
  await Promise.resolve();
  await Promise.resolve();
  expect(queries[1]).toMatchObject({
    kind: 'following',
    fetch: false,
    window: { anchor: { key: first[2].key }, before: 3, after: 3 },
  });
  expect(rows.mock.lastCall![0].length).toBeGreaterThan(3);
  sub.close();
  expect(active()).toBe(0);
});

it('notification targets are the timeline note; a missing one keeps a placeholder', () => {
  const { world, env } = engineWith();
  const rows = notifications(world, { source: 'notifications', account: me });
  const missing = rows.find((r) => r.target?.id === MISSING_NOTE_ID)!;
  expect(missing.source).toBeUndefined();
  expect(renderNotification(missing, env).querySelector('.minimissing')?.textContent).toContain(
    'Note not loaded yet',
  );
  // A reaction, repost or zap shows its note as the timeline draws it: the same article, its actions, edge to edge.
  for (const type of ['reaction', 'repost', 'zap'] as const) {
    const row = rows.find((r) => r.type === type && r.source)!;
    const note = renderNotification(row, env).querySelector('.nsrc > article.note');
    expect(note?.getAttribute('data-note')).toBe(row.source?.id);
    expect(note?.querySelector('.acts')).not.toBeNull();
    expect(note?.closest('.notif')?.querySelector('.minicard')).toBeNull();
  }
  // A quote is itself the note, its quoted note inside it as on the timeline; nothing drawn twice above it.
  const quote = rows.find((r) => r.type === 'mention' && r.source?.quotes.length)!;
  const card = renderNotification(quote, env);
  expect(card.matches('article.note')).toBe(true);
  expect(card.querySelector('.quote')).not.toBeNull();
  expect(card.querySelector('.minicard')).toBeNull();
});
