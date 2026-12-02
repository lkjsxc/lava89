import { expect, it } from 'vitest';
import { notifications } from '../src/engine/mock/lists.ts';
import { select } from '../src/engine/mock/query.ts';
import { ME } from '../src/engine/mock/rows.ts';
import { createWorld, idOf } from '../src/engine/mock/world.ts';
import type { NoteRow, NotificationRow } from '../src/engine/protocol.ts';
import { capturePublicWindow, mergePublicRow } from '../src/engine/public-snapshot-model.ts';
import {
  heldPublicReferences,
  invalidatePublicRow,
} from '../src/engine/public-snapshot-reconcile.ts';
import { normalizeRow } from '../src/engine/public-snapshot-reference.ts';
import { knownPerson, learnRows } from '../src/shared/people.ts';
import { note } from './public-snapshots-support.ts';

it('mock global and notifications agree on all direct-parent states and the chain cap', () => {
  const w = createWorld(1_800_000_000_000);
  const timeline = select(w, { source: 'global' }, ME).map((entry) => entry.row());
  const news = notifications(w, { source: 'notifications', account: ME });
  const lookup = (n: number) => {
    const row = timeline.find((row) => row.kind === 'note' && row.id === idOf(n)) as NoteRow;
    const notification = news.find((row) => row.note?.id === idOf(n));
    expect(row).toBeDefined();
    expect(notification?.source).toEqual(notification?.note);
    expect(notification?.note?.replyTo).toEqual(row.replyTo);
    expect(notification?.reference?.state).toBe(row.replyTo?.state);
    return row.replyTo;
  };
  const direct = lookup(9801);
  expect(direct?.state).toBe('ok');
  expect(direct?.note?.id).toBe(idOf(9800));
  expect(direct?.note?.media).toHaveLength(1);
  expect(direct?.note?.segments.length).toBeGreaterThan(0);
  const chained = lookup(9802);
  expect(chained?.note?.id).toBe(idOf(9801));
  expect(chained?.note?.replyTo?.id).toBe(idOf(9800));
  expect(chained?.note?.replyTo?.note).toBeUndefined();
  for (const [i, state] of [
    'missing',
    'deleted',
    'muted',
    'loading',
    'expired',
    'error',
  ].entries()) {
    expect(lookup(9810 + i)).toEqual({ id: idOf(9820 + i), state });
    expect(news.find((row) => row.note?.id === idOf(9810 + i))?.reference).toEqual({
      id: idOf(9820 + i),
      kind: 'reply',
      state,
    });
  }
});

it('merges hydrated parent profiles only when still visible and invalidates all copies', () => {
  const parent: NoteRow = {
    ...note('2'.repeat(64)),
    author: { ...note().author, pubkey: '8'.repeat(64), profileId: '9'.repeat(64) },
  };
  const child: NoteRow = {
    ...note(),
    replyTo: { id: parent.id, state: 'ok', author: parent.author, excerpt: 'parent', note: parent },
  };
  const notification: NotificationRow = {
    kind: 'notification',
    key: 'n:reply',
    type: 'reply',
    actors: [child.author],
    others: 0,
    at: child.at,
    unread: true,
    note: child,
    source: child,
    reference: { id: parent.id, kind: 'reply', state: 'ok', note: parent },
  };
  const cold = {
    ...parent,
    author: { ...parent.author, profileId: undefined, name: '', picture: undefined },
  };
  const coldChild: NoteRow = {
    ...child,
    replyTo: { id: parent.id, state: 'ok', author: cold.author, excerpt: 'parent', note: cold },
  };
  const next: NotificationRow = {
    ...notification,
    note: coldChild,
    source: coldChild,
    reference: { id: parent.id, kind: 'reply', state: 'ok', note: cold },
  };
  const merged = mergePublicRow(notification, next) as NotificationRow;
  expect(merged.note?.replyTo?.author).toEqual(parent.author);
  expect(merged.source?.replyTo?.note?.author).toEqual(parent.author);
  expect(merged.reference?.note?.author).toEqual(parent.author);
  expect(heldPublicReferences([notification])[0]?.profiles).toContainEqual({
    pubkey: parent.author.pubkey,
    id: parent.author.profileId,
  });
  expect(heldPublicReferences([notification])[0]?.quotes).toContainEqual({ id: parent.id });
  learnRows([notification]);
  expect(knownPerson(parent.author.pubkey)).toEqual(parent.author);
  const invalid = invalidatePublicRow(notification, {
    keys: new Set(),
    profiles: new Set(),
    quotes: new Set([parent.id]),
  }) as NotificationRow;
  expect(invalid.note?.replyTo).toEqual({ id: parent.id, state: 'deleted' });
  expect(invalid.source?.replyTo).toEqual(invalid.note?.replyTo);
  expect(invalid.reference).toEqual({ id: parent.id, kind: 'reply', state: 'deleted' });
  const muted: NoteRow = { ...child, replyTo: { id: parent.id, state: 'muted' } };
  const redacted = mergePublicRow(notification, {
    ...notification,
    note: muted,
    source: muted,
    reference: { id: parent.id, kind: 'reply', state: 'muted' },
  }) as NotificationRow;
  expect(redacted.note?.replyTo).toEqual(muted.replyTo);
  expect(redacted.reference?.note).toBeUndefined();
  expect(capturePublicWindow([child], undefined, true, true)?.rows).toEqual([child]);
  expect(
    capturePublicWindow(
      [
        {
          ...child,
          replyTo: {
            ...child.replyTo!,
            state: 'ok',
            author: parent.author,
            excerpt: '',
            note: { ...parent, expiresAt: 5000 },
          },
        },
      ],
      undefined,
      true,
      true,
    ),
  ).toBeUndefined();
  const legacy = {
    ...child,
    replyTo: { id: parent.id, author: parent.author, excerpt: 'old' },
  } as unknown as NoteRow;
  expect((normalizeRow(legacy) as NoteRow).replyTo).toEqual({ id: parent.id, state: 'loading' });
});
