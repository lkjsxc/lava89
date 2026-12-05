import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { externalPostFixtures } from '../src/engine/mock/fixtures-external-posts.ts';
import type { NoteRow, Query } from '../src/engine/protocol.ts';
import { mergePublicRow } from '../src/engine/public-snapshot-model.ts';
import { readPublicSnapshot, snapshotIdentity } from '../src/engine/public-snapshot-store.ts';
import { PUBLIC_SNAPSHOT_FLUSH_MS } from '../src/engine/public-snapshots.ts';
import { harness, note, query, savePublic } from './public-snapshots-support.ts';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it('keeps external post states live and omits their bodies on ordinary or scoped replay', async () => {
  const post = externalPostFixtures.ready;
  const generic = {
    source: 'https://example.test',
    url: 'https://example.test',
    kind: 'page',
  } as const;
  const card = { source: post.url, url: post.url, kind: 'post', post } as const;
  const live: NoteRow = { ...note(), previews: [card, generic] };
  await savePublic([live]);

  const ordinary = harness();
  ordinary.open(query);
  await vi.advanceTimersByTimeAsync(0);
  expect(ordinary.messages).toContainEqual(
    expect.objectContaining({
      t: 'rows',
      rows: [expect.objectContaining({ previews: [generic] })],
    }),
  );
  ordinary.transport.close();

  const scoped = harness();
  scoped.transport.post({ t: 'open', sub: 'one', query });
  scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 500 }, before: 0, after: 60 });
  await vi.advanceTimersByTimeAsync(0);
  expect(scoped.messages).toHaveLength(0);
  scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
  scoped.rows([{ ...live, readingAt: 500 }]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(scoped.messages.at(-1)).toMatchObject({
    t: 'rows',
    rows: [{ previews: [card, generic] }],
  });
  scoped.transport.close();

  for (const state of ['unavailable', 'restricted'] as const) {
    const next: NoteRow = {
      ...live,
      previews: [{ ...card, kind: 'link', post: externalPostFixtures[state] }],
    };
    expect(mergePublicRow(live, next)).toMatchObject({ previews: next.previews });
  }
});

it('replaces a cached body with the covered slot and does not carry old previews', async () => {
  const original: NoteRow = {
    ...note(),
    previews: [{ source: 'https://example.test', url: 'https://example.test', kind: 'page' }],
  };
  const covered: NoteRow = {
    ...note(),
    segments: [],
    hidden: { reason: 'muted-word', revealable: true, detail: 'fixture' },
  };
  expect(mergePublicRow(original, covered)).toEqual(covered);
  await savePublic();
  const h = harness();
  h.open();
  h.emit({ t: 'cache.policy', sub: 'one', allow: true });
  h.rows([covered]);
  await vi.advanceTimersByTimeAsync(250);
  expect(readPublicSnapshot(snapshotIdentity(query, 'en', true), 'top')).toBeUndefined();
  h.transport.close();
});

it.each([{ revealed: { reason: 'muted-person' } }, { expiresAt: 1_000_000 }])(
  'does not persist a revealed or expiring body',
  async (extra) => {
    const h = harness();
    h.open();
    h.emit({ t: 'cache.policy', sub: 'one', allow: true });
    h.rows([{ ...note(), ...extra }]);
    await vi.advanceTimersByTimeAsync(250);
    expect(readPublicSnapshot(snapshotIdentity(query, 'en', true), 'top')).toBeUndefined();
    h.transport.close();
  },
);

it('captures and replays the zap mark only in the matching ordinary or scoped window', async () => {
  const scoped = { ...query, account: 'd'.repeat(64) };
  const marked = { ...note(), mine: { ...note().mine, zapped: true } };
  await savePublic([marked]);
  const mark = async (next = query) => {
    const h = harness();
    h.open(next);
    await vi.advanceTimersByTimeAsync(0);
    const rows = h.messages.find((message) => message.t === 'rows');
    h.transport.close();
    return rows;
  };
  expect(await mark()).toMatchObject({ rows: [{ mine: { zapped: true } }] });
  expect(await mark(scoped)).toBeUndefined();
  const timed = harness();
  timed.transport.post({ t: 'open', sub: 'one', query });
  timed.transport.post({ t: 'window', sub: 'one', anchor: { at: 500 }, before: 0, after: 60 });
  await vi.advanceTimersByTimeAsync(0);
  expect(timed.messages).toHaveLength(0);
  timed.emit({ t: 'cache.policy', sub: 'one', allow: true });
  const live = { ...marked, readingAt: 500 };
  timed.rows([live]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(timed.messages.at(-1)).toMatchObject({ t: 'rows', rows: [live] });
  timed.transport.close();
  const other = harness();
  other.open(scoped);
  other.emit({ t: 'cache.policy', sub: 'one', allow: true });
  other.rows([note()]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  other.transport.close();
  const otherRows = await mark(scoped);
  expect(otherRows).toMatchObject({ rows: [{ mine: note().mine }] });
  expect(otherRows?.rows[0]).not.toHaveProperty('mine.zapped');
  expect(await mark()).toMatchObject({ rows: [{ mine: { zapped: true } }] });
});

it('keeps the ordinary Articles hub head when a scoped window of the same query arrives', async () => {
  const articles = { source: 'global', show: 'articles' } as const;
  const publicArticle = {
    ...note(),
    eventKind: 30023,
    article: {
      identifier: 'fixture-article',
      address: 'naddr1public',
      title: 'Community garden',
      topics: ['gardening'],
      chars: 16,
      blocks: [],
    },
  };
  const live = harness();
  live.open(articles);
  live.emit({ t: 'cache.policy', sub: 'one', allow: true });
  live.rows([publicArticle]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  live.transport.close();

  const scoped = harness();
  scoped.transport.post({ t: 'open', sub: 'one', query: articles });
  scoped.transport.post({ t: 'window', sub: 'one', anchor: { at: 500 }, before: 0, after: 60 });
  await vi.advanceTimersByTimeAsync(0);
  expect(scoped.messages).toHaveLength(0);
  scoped.emit({ t: 'cache.policy', sub: 'one', allow: true });
  const earlier = {
    ...publicArticle,
    key: '2'.repeat(64),
    id: '2'.repeat(64),
    readingAt: 500,
    article: { ...publicArticle.article, title: 'Winter garden' },
  };
  scoped.rows([earlier]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  expect(scoped.messages.at(-1)).toMatchObject({ t: 'rows', rows: [earlier] });
  scoped.transport.close();

  const reopened = harness();
  reopened.open(articles);
  await vi.advanceTimersByTimeAsync(0);
  expect(reopened.messages.at(-1)).toMatchObject({
    t: 'rows',
    rows: [expect.objectContaining({ key: publicArticle.key, article: publicArticle.article })],
  });
  reopened.transport.close();
});

it('releases a held article thread when the live focus changes revision', async () => {
  const thread: Query = { source: 'thread', ref: 'naddr1discussion' };
  const first = { ...note(), eventKind: 30023, thread: { role: 'focus', depth: 0 } } as const;
  const second = { ...first, id: '5'.repeat(64), key: '5'.repeat(64) };
  const reply = {
    ...note('2'.repeat(64)),
    eventKind: 1111,
    thread: { role: 'reply', depth: 1 },
  } as const;
  const nested = { ...reply, id: '6'.repeat(64), key: '6'.repeat(64) };
  const warm = harness();
  warm.open(thread);
  warm.emit({ t: 'cache.policy', sub: 'one', allow: true });
  warm.rows([first, reply, nested]);
  await vi.advanceTimersByTimeAsync(PUBLIC_SNAPSHOT_FLUSH_MS + 1);
  warm.transport.close();

  const cold = harness();
  cold.open(thread);
  await vi.advanceTimersByTimeAsync(0);
  expect(cold.messages.at(-1)).toMatchObject({ t: 'rows', rows: [first, reply, nested] });
  cold.emit({ t: 'cache.policy', sub: 'one', allow: true });
  cold.rows([first, reply]);
  cold.post.mockClear();
  cold.emit({
    t: 'patch',
    sub: 'one',
    ops: [
      { op: 'remove', key: first.key },
      { op: 'insert', before: reply.key, rows: [second] },
    ],
  });
  expect(cold.messages.at(-1)).toMatchObject({ t: 'rows', rows: [second, reply] });
  expect(cold.post).not.toHaveBeenCalled();
  cold.transport.close();
});
