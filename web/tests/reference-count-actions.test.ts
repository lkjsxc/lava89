// Quiet references act on their own note (owner Post 258113), so the list draws their pending repost the way it draws a
// note's own: the opposite press is offered at once and cancels it, and another account never sees it.
import { afterEach, expect, it, vi } from 'vitest';
import type { FollowingActivityRow } from '../src/engine/activity-types.ts';
import { byHandle } from '../src/engine/mock/people.ts';
import { select } from '../src/engine/mock/query.ts';
import { ME } from '../src/engine/mock/rows.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { NoteRow } from '../src/engine/protocol.ts';
import { actionableIds, projectCountActions } from '../src/views/count-nested.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { actor, setup } from './acts-fixture.ts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});

const NOW = 1_800_000_000_000;
const OTHER = 'e'.repeat(64);
function reactionRow(): NoteRow {
  const w = createWorld(NOW);
  const q = { source: 'profile', show: 'all', pubkey: byHandle('aoi').author.pubkey } as const;
  const row = select(w, q, ME)
    .map((entry) => entry.row())
    .find((r): r is NoteRow => r.kind === 'note' && r.selfAct?.type === 'reaction');
  if (!row) throw new Error('fixture reaction missing');
  return row;
}
function signedIn() {
  const { env } = setup();
  const sent: unknown[] = [];
  let active = actor.pubkey;
  Object.assign(env.engine, {
    me: () => active,
    accounts: {
      get: () => ({ active, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  env.settings.set({ ...env.settings.get(), reactionGrace: true });
  document.body.append(env.layer);
  const list = document.createElement('div');
  document.body.append(list);
  const rows = createRowList(list, env, false);
  cleanup.push(() => rows.dispose());
  return { env, sent, list, rows, switchTo: (as: string) => void (active = as) };
}
const card = (list: HTMLElement, id: string) =>
  list.querySelector<HTMLElement>(`.minicard[data-context-id="${id}"] .ref-acts`)!;
const menu = (env: { layer: HTMLElement }) =>
  [...env.layer.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((b) => b.textContent);
const choose = (env: { layer: HTMLElement }, label: string): void => {
  const item = [...env.layer.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (b) => b.textContent === label,
  );
  if (!item) throw new Error(`no menu item ${label}: ${menu(env).join(', ')}`);
  item.click();
};

it('tracks and projects every note a row can act on, within the reference depth', () => {
  const row = reactionRow();
  const target = row.eventContext?.[0];
  if (target?.state !== 'ok') throw new Error('fixture target missing');
  expect([...actionableIds(row)]).toEqual([row.id, target.id]);
  expect(projectCountActions(row, actor.pubkey)).toBe(row);
  // An Activity row: the followed person's own post, the note it answers and the exact edge are each actionable.
  const following = {
    kind: 'following',
    key: target.id,
    id: target.id,
    type: 'reply',
    actor: row.author,
    others: 0,
    at: row.at,
    source: { ...row, eventContext: undefined, id: 'f'.repeat(64) },
    note: target.note,
    eventContext: row.eventContext,
  } as unknown as FollowingActivityRow;
  expect([...actionableIds(following)].sort()).toEqual(['f'.repeat(64), target.id].sort());
});

it("a reaction target's pending repost is drawn at once; pressing again undoes it; nothing is sent", async () => {
  vi.useFakeTimers();
  const f = signedIn();
  const row = reactionRow();
  const target = row.eventContext?.[0];
  if (target?.state !== 'ok') throw new Error('fixture target missing');
  expect(target.note.mine.reposted).toBe(false);
  f.rows.draw([row]);
  card(f.list, target.id).querySelector<HTMLElement>('.a-repost')!.click();
  choose(f.env, 'Repost');
  await vi.advanceTimersByTimeAsync(0);
  // The list redrew the nested note on its own id: it now reads as reposted, and offers the opposite press.
  const repost = card(f.list, target.id).querySelector<HTMLElement>('.a-repost')!;
  expect(repost.getAttribute('aria-pressed')).toBe('true');
  expect(repost.getAttribute('aria-busy')).toBe('true');
  repost.click();
  expect(menu(f.env)).toContain('Undo repost');
  choose(f.env, 'Undo repost');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.sent).toEqual([]);
  expect(card(f.list, target.id).querySelector('.a-repost')!.getAttribute('aria-pressed')).toBe(
    'false',
  );
});

it('a press held for one account is not drawn for another, and is sent once for the one who made it', async () => {
  vi.useFakeTimers();
  const f = signedIn();
  const row = reactionRow();
  const target = row.eventContext?.[0];
  if (target?.state !== 'ok') throw new Error('fixture target missing');
  f.rows.draw([row]);
  card(f.list, target.id).querySelector<HTMLElement>('.a-repost')!.click();
  choose(f.env, 'Repost');
  await vi.advanceTimersByTimeAsync(0);
  f.switchTo(OTHER);
  f.rows.draw([row]);
  expect(card(f.list, target.id).querySelector('.a-repost')!.getAttribute('aria-pressed')).toBe(
    'false',
  );
  f.switchTo(actor.pubkey);
  f.rows.draw([row]);
  expect(card(f.list, target.id).querySelector('.a-repost')!.getAttribute('aria-pressed')).toBe(
    'true',
  );
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.sent).toEqual([
    { a: 'publish', as: actor.pubkey, what: { k: 'repost', id: target.id } },
  ]);
});
