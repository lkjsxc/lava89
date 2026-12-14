// Quiet references (a reaction's target, a repost's original, a replied-to note) keep their look and offer Reply,
// Repost and ⋯ that act on the referenced note, never on the act that brought it into view (owner Post 258113). Their
// pictures are drawn small. Following Activity draws each row as a notification does (owner Post 258132).
import { afterEach, expect, it, vi } from 'vitest';
import type { FollowingActivityRow } from '../src/engine/activity-types.ts';
import { activityInput } from '../src/engine/mock/activity.ts';
import { byHandle, SELF } from '../src/engine/mock/people.ts';
import { select } from '../src/engine/mock/query.ts';
import { ME } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import type { NoteRow } from '../src/engine/protocol.ts';
import { activityRow } from '../src/views/activity-row.ts';
import { renderNote } from '../src/views/note.ts';
import { plainName } from '../src/views/parts.ts';
import { actor, setup } from './acts-fixture.ts';

afterEach(() => document.body.replaceChildren());

const NOW = 1_800_000_000_000;
function signedIn() {
  const { env } = setup();
  const sent: unknown[] = [];
  Object.assign(env.engine, {
    me: () => actor.pubkey,
    accounts: {
      get: () => ({ active: actor.pubkey, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  env.settings.set({ ...env.settings.get(), reactionGrace: false });
  document.body.append(env.layer);
  return { env, sent, open: env.open as ReturnType<typeof vi.fn> };
}
const choose = (env: { layer: HTMLElement }, label: string): void => {
  const item = [...env.layer.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.startsWith(label),
  );
  if (!item) throw new Error(`no menu item ${label}`);
  item.click();
};
/** aoi's profile All: a reaction and a repost drawn as rows of their own, each with the note it is on. */
function profileActs(): NoteRow[] {
  const w = createWorld(NOW);
  const q = { source: 'profile', show: 'all', pubkey: byHandle('aoi').author.pubkey } as const;
  return select(w, q, ME)
    .map((entry) => entry.row())
    .filter((row): row is NoteRow => row.kind === 'note' && row.selfAct !== undefined);
}

it('a reaction target and a repost original keep their quiet card, with Reply, Repost and ⋯ on that note', async () => {
  const rows = profileActs();
  expect(rows.map((r) => r.selfAct?.type)).toEqual(['reaction', 'repost']);
  for (const row of rows) {
    const { env, sent, open } = signedIn();
    const target = row.eventContext?.[0];
    if (target?.state !== 'ok') throw new Error('fixture target missing');
    const el = renderNote(row, env);
    document.body.append(el);
    // The act itself has no action line; its target is the quiet card, with three controls and small pictures.
    expect(el.querySelector(':scope > .nrow > .nmain > .acts')).toBeNull();
    const card = el.querySelector<HTMLElement>('.minicard[data-context-id]')!;
    expect(card.dataset.contextId).toBe(target.id);
    const acts = card.querySelector<HTMLElement>('.minihead > .ref-acts')!;
    expect([...acts.children].map((b) => b.className.match(/a-(\w+)/)?.[1])).toEqual([
      'reply',
      'repost',
      'more',
    ]);
    expect(card.querySelectorAll('.refmedia .mbox')).toHaveLength(target.note.media.length);
    expect(card.querySelector('.tholds')).toBeNull();

    acts.querySelector<HTMLElement>('.a-reply')!.click();
    expect(open).toHaveBeenLastCalledWith(
      'thread',
      expect.objectContaining({ id: target.id, reply: true }),
    );
    acts.querySelector<HTMLElement>('.a-repost')!.click();
    choose(env, 'Repost');
    await Promise.resolve();
    expect(sent).toContainEqual({
      a: 'publish',
      as: actor.pubkey,
      what: { k: 'repost', id: target.id },
    });
    acts.querySelector<HTMLElement>('.a-more')!.click();
    choose(env, 'Open as JSON');
    expect(open).toHaveBeenLastCalledWith('event-json', { id: target.id });
    acts.querySelector<HTMLElement>('.a-more')!.click();
    choose(env, `Mute ${plainName(target.note.author)}`);
    await Promise.resolve();
    expect(sent).toContainEqual(
      expect.objectContaining({
        a: 'mute',
        target: { k: 'person', pubkey: target.note.author.pubkey },
      }),
    );
    // Nothing was ever aimed at the act's own id or its author.
    expect(JSON.stringify(sent)).not.toContain(row.id);
    expect(JSON.stringify(sent)).not.toContain(row.author.pubkey);
  }
});

it('a replied-to note above a reply keeps its pair, draws its picture small and acts on the parent', async () => {
  const w = createWorld(NOW);
  const reply = select(w, { source: 'global' }, ME)
    .map((entry) => entry.row())
    .find((r) => r.kind === 'note' && r.id === idOf(9801)) as NoteRow;
  const { env, sent, open } = signedIn();
  const el = renderNote(reply, env);
  document.body.append(el);
  const parent = el.querySelector<HTMLElement>(':scope > .rparent')!;
  expect(parent.querySelectorAll('.refmedia .mbox')).toHaveLength(1);
  const acts = parent.querySelector<HTMLElement>('.rphead > .ref-acts')!;
  acts.querySelector<HTMLElement>('.a-reply')!.click();
  expect(open).toHaveBeenCalledTimes(1); // the parent's own press did not open as well
  expect(open).toHaveBeenLastCalledWith(
    'thread',
    expect.objectContaining({ id: idOf(9800), reply: true }),
  );
  acts.querySelector<HTMLElement>('.a-repost')!.click();
  choose(env, 'Repost');
  await Promise.resolve();
  expect(sent).toEqual([{ a: 'publish', as: actor.pubkey, what: { k: 'repost', id: idOf(9800) } }]);
});

it('a warned reference keeps its pictures covered, as its text', () => {
  const w = createWorld(NOW);
  const [row] = profileActs();
  const target = row?.eventContext?.[0];
  if (!row || target?.state !== 'ok') throw new Error('fixture target missing');
  const warned = {
    ...row,
    eventContext: [{ ...target, note: { ...target.note, cw: 'spoiler' } }],
  };
  void w;
  const { env } = signedIn();
  const card = renderNote(warned, env).querySelector('.minicard')!;
  expect(card.querySelector('.refmedia')).toBeNull();
  expect(card.querySelector('.tholds')).not.toBeNull();
  expect(card.querySelector('.ref-acts')).not.toBeNull();
});

/** Every page of the mock's Following Activity. */
function following(): FollowingActivityRow[] {
  const world = createWorld(NOW);
  const rows: FollowingActivityRow[] = [];
  let next: number | null = 0;
  const core = {
    world,
    now: () => NOW,
    post: (m: { rows: FollowingActivityRow[]; next: number | null }) => {
      rows.push(...m.rows);
      next = m.next;
    },
  };
  while (next !== null) {
    const offset: number = next;
    next = null;
    activityInput(core as never, {
      t: 'activity',
      req: `r${offset}`,
      query: { kind: 'following', account: SELF.author.pubkey, limit: 100, offset },
    });
  }
  return rows;
}

it('Activity draws a reaction, repost or zap with its note as the timeline draws it, under a notification line', () => {
  const rows = following();
  const { env } = signedIn();
  for (const type of ['reaction', 'repost', 'zap'] as const) {
    // The mock's zaps follow the wall clock; a zap row has the same shape as a reaction row without its act.
    const like = rows.find((r) => r.type === (type === 'zap' ? 'reaction' : type) && r.note)!;
    const row = type === 'zap' ? { ...like, type, acts: undefined, emoji: undefined } : like;
    const el = activityRow(row, env);
    expect(el.matches('.notif.actrow')).toBe(true);
    expect(el.querySelector(':scope > .nmain > .nfaces > .nwho')).not.toBeNull();
    const note = el.querySelector(':scope > .nsrc > article.note');
    expect(note?.getAttribute('data-note')).toBe(row.id);
    expect(note?.querySelector('.acts')).not.toBeNull();
    expect(el.querySelector('.minicard')).toBeNull();
    // The repost attribution appears once, in the row's own line.
    if (type === 'repost') expect(note?.querySelector('.rline')).toBeNull();
  }
});

it('Activity draws a reply as the followed person’s own post with the note it answers above it', () => {
  const rows = following();
  const { env, open } = signedIn();
  const row = rows.find((r) => r.type === 'reply' && r.source && r.note)!;
  const el = activityRow(row, env);
  const note = el.querySelector<HTMLElement>(':scope > .nsrc > article.note')!;
  expect(note.dataset.note).toBe(row.source?.id);
  expect(note.querySelector<HTMLElement>(':scope > .rparent')?.dataset.parent).toBe(row.id);
  // Without the post (an older engine), the note it answers is drawn alone.
  const older = activityRow({ ...row, source: undefined }, env);
  expect(older.querySelector<HTMLElement>('.nsrc > article.note')?.dataset.note).toBe(row.id);
  // A press on the line opens the post itself.
  el.querySelector<HTMLElement>('.nfaces')!.click();
  expect(open).toHaveBeenLastCalledWith('thread', { id: row.source?.id }, expect.anything());
});

it('Activity never draws the note further down in place of an exact act it cannot show', () => {
  const rows = following();
  const { env } = signedIn();
  const row = rows.find((r) => r.type === 'reaction' && r.note)!;
  const full = (r: FollowingActivityRow) =>
    activityRow(r, env).querySelector<HTMLElement>(':scope > .nsrc > article.note')?.dataset.note;
  // A followed person reacted to a muted person's reaction B on visible note C: B stays one muted line, C is not shown.
  for (const state of ['muted', 'missing', 'deleted'] as const) {
    const muted: FollowingActivityRow = {
      ...row,
      eventContext: [{ id: 'b'.repeat(64), relation: 'reaction', state }],
    };
    const el = activityRow(muted, env);
    expect(full(muted)).toBeUndefined();
    expect(el.querySelector(`.cline.c-${state}`)?.getAttribute('data-context-id')).toBe(
      'b'.repeat(64),
    );
    expect(el.querySelector('.ref-acts, .nsrc .acts')).toBeNull();
  }
  // The exact edge is the note itself, shown: the full note. No exact edge (an older engine): the note as well.
  const note = row.note!;
  expect(
    full({ ...row, eventContext: [{ id: row.id, relation: 'reaction', state: 'ok', note }] }),
  ).toBe(row.id);
  expect(full({ ...row, eventContext: undefined })).toBe(row.id);
});
